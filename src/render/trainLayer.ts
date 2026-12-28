import type { CustomLayerInterface, CustomRenderMethodInput } from 'maplibre-gl';

export interface LineAtlasSpec {
  id: string;
  color: string;
}

/**
 * Stride de realTrainsBuf: 6 floats por tren:
 * [mercX, mercY, headingRad, lineIdx, occPct, status]
 * status: 0 = inactivo, 1 = parado en estación, 2 = en marcha.
 */
export const REAL_TRAIN_STRIDE = 6;

export interface SharedTrainLayerProvider {
  getRealTrainsBuffer: () => Float32Array;
  getTrainCount: () => number;
  getSelectedTrainIdx?: () => number;
}

/**
 * Mantiene una vista Float32Array sobre la memoria WASM y la recrea
 * automáticamente si wasmMemory.buffer crece/se desvincula o cambia ptr/len.
 */
export class WasmFloat32View {
  private buffer: ArrayBufferLike | null = null;
  private ptr = -1;
  private len = -1;
  private view: Float32Array = new Float32Array(0);
  public recreations = 0;

  get(memory: { buffer: ArrayBufferLike }, ptr: number, len: number): Float32Array {
    if (this.buffer !== memory.buffer || this.ptr !== ptr || this.len !== len) {
      this.buffer = memory.buffer;
      this.ptr = ptr;
      this.len = len;
      this.view = len > 0 ? new Float32Array(memory.buffer, ptr, len) : new Float32Array(0);
      this.recreations++;
    }
    return this.view;
  }
}

export function lonLatToMercator(lon: number, lat: number): [number, number] {
  const clampedLat = Math.max(-85.051129, Math.min(85.051129, lat));
  const x = (lon + 180) / 360;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
  return [x, y];
}

function isLightColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 165;
}

const ATLAS_CELL_W = 88;
const ATLAS_CELL_H = 52;
const PILL_W_PX = 34;
const PILL_H_PX = 20;

function buildLineAtlasCanvas(lines: LineAtlasSpec[]): HTMLCanvasElement {
  const count = Math.max(1, lines.length);
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_CELL_W;
  canvas.height = ATLAS_CELL_H * count;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  lines.forEach((line, idx) => {
    const y0 = idx * ATLAS_CELL_H;
    const cx = ATLAS_CELL_W / 2;
    const cy = y0 + ATLAS_CELL_H / 2;
    const w = 72;
    const h = 38;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const r = 12;

    // Sombra suave exterior
    ctx.save();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
    ctx.beginPath();
    ctx.roundRect(x, y + 3, w, h, r);
    ctx.fill();

    // Borde blanco nítido
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(x - 3, y - 3, w + 6, h + 6, r + 3);
    ctx.fill();

    // Cuerpo con color de la línea
    ctx.fillStyle = line.color || '#e30613';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();

    // Texto de línea con alto contraste
    const lightBg = isLightColor(line.color || '#e30613');
    ctx.fillStyle = lightBg ? '#0f172a' : '#ffffff';
    ctx.font = '800 22px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line.id, cx, cy + 1);
    ctx.restore();
  });

  return canvas;
}

export interface TrainWebGLLayer extends CustomLayerInterface {
  getRenderedCount: () => number;
  getLastError: () => number;
}

// 8 floats por vértice: [mercX, mercY, offX_px, offY_px, uvX, uvY, occPct, selected]
const FLOATS_PER_VERTEX = 8;
const VERTS_PER_TRAIN = 6;

const VS_SRC = `
uniform mat4 u_matrix;
uniform vec2 u_viewport;
attribute vec2 a_merc;
attribute vec2 a_offset;
attribute vec2 a_uv;
attribute float a_occ;
attribute float a_selected;
varying vec2 v_uv;
varying float v_occ;
varying float v_selected;
void main() {
  vec4 clip = u_matrix * vec4(a_merc, 0.0, 1.0);
  vec2 ndcOffset = vec2(a_offset.x * 2.0 / u_viewport.x, -a_offset.y * 2.0 / u_viewport.y);
  gl_Position = vec4(clip.xy + ndcOffset * clip.w, clip.z, clip.w);
  v_uv = a_uv;
  v_occ = a_occ;
  v_selected = a_selected;
}
`;

const FS_SRC = `
precision mediump float;
uniform sampler2D u_atlas;
varying vec2 v_uv;
varying float v_occ;
varying float v_selected;
void main() {
  vec4 tex = texture2D(u_atlas, v_uv);
  if (tex.a < 0.05) discard;
  vec3 col = tex.rgb;
  if (v_selected > 0.5) {
    col = mix(col, vec3(0.98, 0.80, 0.08), 0.25);
  }
  gl_FragColor = vec4(col * tex.a, tex.a);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

/**
 * Capa personalizada WebGL de MapLibre GL v6 (CustomLayerInterface) que dibuja
 * cada fotograma directamente desde el Float32Array precalculado sin setData ni
 * asignaciones en el bucle de render.
 */
export function createTrainCustomLayer(
  provider: SharedTrainLayerProvider,
  lines: LineAtlasSpec[] = [{ id: 'C1', color: '#e30613' }]
): TrainWebGLLayer {
  let program: WebGLProgram | null = null;
  let vertexBuf: WebGLBuffer | null = null;
  let atlasTex: WebGLTexture | null = null;
  let uMatrix: WebGLUniformLocation | null = null;
  let uViewport: WebGLUniformLocation | null = null;
  let uAtlas: WebGLUniformLocation | null = null;
  let aMerc = -1;
  let aOffset = -1;
  let aUv = -1;
  let aOcc = -1;
  let aSelected = -1;
  let vertexData = new Float32Array(0);
  let lastRenderedCount = 0;
  let lastGlError = 0;
  const lineCount = Math.max(1, lines.length);

  return {
    id: 'cercanias-trains-webgl',
    type: 'custom' as const,
    renderingMode: '2d' as const,

    getRenderedCount() {
      return lastRenderedCount;
    },

    getLastError() {
      return lastGlError;
    },

    onAdd(_map, gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
      if (!vs || !fs) return;
      program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        program = null;
        return;
      }

      uMatrix = gl.getUniformLocation(program, 'u_matrix');
      uViewport = gl.getUniformLocation(program, 'u_viewport');
      uAtlas = gl.getUniformLocation(program, 'u_atlas');
      aMerc = gl.getAttribLocation(program, 'a_merc');
      aOffset = gl.getAttribLocation(program, 'a_offset');
      aUv = gl.getAttribLocation(program, 'a_uv');
      aOcc = gl.getAttribLocation(program, 'a_occ');
      aSelected = gl.getAttribLocation(program, 'a_selected');

      vertexBuf = gl.createBuffer();

      const atlasCanvas = buildLineAtlasCanvas(lines);
      atlasTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
    },

    onRemove(_map, gl) {
      if (program) gl.deleteProgram(program);
      if (vertexBuf) gl.deleteBuffer(vertexBuf);
      if (atlasTex) gl.deleteTexture(atlasTex);
      program = null;
      vertexBuf = null;
      atlasTex = null;
    },

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      if (!program || !vertexBuf || !atlasTex) return;
      const buf = provider.getRealTrainsBuffer();
      const totalTrains = provider.getTrainCount();
      if (totalTrains <= 0 || buf.length < totalTrains * REAL_TRAIN_STRIDE) {
        lastRenderedCount = 0;
        return;
      }

      const needed = totalTrains * VERTS_PER_TRAIN * FLOATS_PER_VERTEX;
      if (vertexData.length < needed) {
        vertexData = new Float32Array(needed);
      }

      const selectedIdx = provider.getSelectedTrainIdx ? provider.getSelectedTrainIdx() : -1;
      const hw = PILL_W_PX * 0.5;
      const hh = PILL_H_PX * 0.5;
      const vStep = 1 / lineCount;

      let active = 0;
      let cursor = 0;
      for (let i = 0; i < totalTrains; i++) {
        const base = i * REAL_TRAIN_STRIDE;
        const status = buf[base + 5];
        if (status <= 0) continue;

        const mercX = buf[base];
        const mercY = buf[base + 1];
        const lineIdx = Math.max(0, Math.min(lineCount - 1, Math.round(buf[base + 3])));
        const occ = buf[base + 4];
        const sel = i === selectedIdx ? 1.0 : 0.0;
        const vTop = lineIdx * vStep;
        const vBot = (lineIdx + 1) * vStep;

        // 2 triángulos (6 vértices) en espacio de pantalla constante alrededor de (mercX, mercY)
        const scale = sel > 0.5 ? 1.25 : 1.0;
        const l = -hw * scale;
        const r = hw * scale;
        const t = -hh * scale;
        const b = hh * scale;

        // v0 (top-left)
        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = l; vertexData[cursor++] = t;
        vertexData[cursor++] = 0; vertexData[cursor++] = vTop;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;
        // v1 (top-right)
        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = r; vertexData[cursor++] = t;
        vertexData[cursor++] = 1; vertexData[cursor++] = vTop;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;
        // v2 (bottom-left)
        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = l; vertexData[cursor++] = b;
        vertexData[cursor++] = 0; vertexData[cursor++] = vBot;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;
        // v3 (bottom-left)
        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = l; vertexData[cursor++] = b;
        vertexData[cursor++] = 0; vertexData[cursor++] = vBot;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;
        // v4 (top-right)
        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = r; vertexData[cursor++] = t;
        vertexData[cursor++] = 1; vertexData[cursor++] = vTop;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;
        // v5 (bottom-right)
        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = r; vertexData[cursor++] = b;
        vertexData[cursor++] = 1; vertexData[cursor++] = vBot;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;

        active++;
      }

      lastRenderedCount = active;
      if (active === 0) return;

      const mat = options.defaultProjectionData?.mainMatrix ?? options.modelViewProjectionMatrix;
      const canvasEl = gl.canvas as HTMLCanvasElement;
      const vw = canvasEl?.clientWidth || gl.drawingBufferWidth / (window.devicePixelRatio || 1);
      const vh = canvasEl?.clientHeight || gl.drawingBufferHeight / (window.devicePixelRatio || 1);

      gl.useProgram(program);
      gl.uniformMatrix4fv(uMatrix, false, mat);
      gl.uniform2f(uViewport, Math.max(1, vw), Math.max(1, vh));

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.uniform1i(uAtlas, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuf);
      gl.bufferData(gl.ARRAY_BUFFER, vertexData.subarray(0, cursor), gl.DYNAMIC_DRAW);

      const strideBytes = FLOATS_PER_VERTEX * 4;
      gl.enableVertexAttribArray(aMerc);
      gl.vertexAttribPointer(aMerc, 2, gl.FLOAT, false, strideBytes, 0);
      gl.enableVertexAttribArray(aOffset);
      gl.vertexAttribPointer(aOffset, 2, gl.FLOAT, false, strideBytes, 8);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, strideBytes, 16);
      gl.enableVertexAttribArray(aOcc);
      gl.vertexAttribPointer(aOcc, 1, gl.FLOAT, false, strideBytes, 24);
      gl.enableVertexAttribArray(aSelected);
      gl.vertexAttribPointer(aSelected, 1, gl.FLOAT, false, strideBytes, 28);

      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.drawArrays(gl.TRIANGLES, 0, active * VERTS_PER_TRAIN);
      lastGlError = gl.getError();
    },
  };
}
