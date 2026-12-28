import type { CustomLayerInterface, CustomRenderMethodInput } from 'maplibre-gl';
import { SERIES_ORDER, SERIES_SPECS, type SeriesSpec } from './trains-reexport';
import { TRAIN_PALETTE } from './train-palette';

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
/**
 * Stride de realCarsBuf: 8 floats por coche individual muestreado sobre la polilínea:
 * [mercX, mercY, headingRad, rowIdx, colIdx (1=cabeza,2=intermedio,3=cola), occPct, selected, carLenM]
 */
export const REAL_CAR_STRIDE = 8;

export interface SharedTrainLayerProvider {
  getRealTrainsBuffer: () => Float32Array;
  getTrainCount: () => number;
  getRealCarsBuffer?: () => Float32Array;
  getCarCount?: () => number;
  getSelectedTrainIdx?: () => number;
  getTrainCars?: (idx: number) => number;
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

export function getPxPerMeter(zoom: number): number {
  const worldSize = 512 * Math.pow(2, zoom);
  const mPerPx = (40075016.68 * 0.7615) / worldSize;
  return 1 / mPerPx;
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

export const ATLAS_CELL_W = 128;
export const ATLAS_CELL_H = 64;
// Col 0: cápsula (< 13.5), Cols 1-3: alzado simplificado (13.5-15), Cols 4-6: alzado detallado (>= 15)
export const ATLAS_COLS = 7;
const SIL_W_PX = 38;
const SIL_H_PX = 18;
const CAR_W_PX = 18;
const CAR_H_PX = 9;
const CAR_GAP_PX = 1.5;

function drawDetailedCoach(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  lineColor: string,
  kind: 'lead' | 'mid' | 'tail',
  spec: SeriesSpec,
  detailed: boolean
): void {
  const cw = 120;
  const ch = spec.doubleDeck ? 46 : 38;
  const x = cx - cw * 0.5;
  const y = cy - ch * 0.5;
  const r = 6;
  const p = TRAIN_PALETTE;

  ctx.save();
  // Sombra suave bajo el coche sobre la vía
  ctx.fillStyle = 'rgba(2, 6, 23, 0.42)';
  ctx.beginPath();
  ctx.roundRect(x - 1, y + 3, cw + 2, ch, r);
  ctx.fill();

  // Contorno oscuro para definir la silueta sobre satélite PNOA
  ctx.fillStyle = p.outlineDark;
  ctx.beginPath();
  ctx.roundRect(x - 1.5, y - 1.5, cw + 3, ch + 3, r + 1);
  ctx.fill();

  // Faldón inferior oscuro
  ctx.fillStyle = p.skirtDark;
  ctx.beginPath();
  ctx.roundRect(x + 2, y + ch - 7, cw - 4, 7, 3);
  ctx.fill();

  // Bogies oscuros bajo los extremos
  ctx.fillStyle = p.bogieDark;
  ctx.fillRect(x + 12, y + ch - 5, 18, 5);
  ctx.fillRect(x + cw - 30, y + ch - 5, 18, 5);
  if (detailed) {
    ctx.fillStyle = p.pantographGray;
    ctx.beginPath();
    ctx.arc(x + 16, y + ch - 2, 2.2, 0, Math.PI * 2);
    ctx.arc(x + 26, y + ch - 2, 2.2, 0, Math.PI * 2);
    ctx.arc(x + cw - 26, y + ch - 2, 2.2, 0, Math.PI * 2);
    ctx.arc(x + cw - 16, y + ch - 2, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Carrocería blanca propia con ligero sombreado superior/inferior
  const bodyGrad = ctx.createLinearGradient(x, y, x, y + ch - 5);
  bodyGrad.addColorStop(0, p.roofGray);
  bodyGrad.addColorStop(0.18, p.bodyWhite);
  bodyGrad.addColorStop(0.85, p.bodyWhite);
  bodyGrad.addColorStop(1, p.bodyShadow);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.roundRect(x, y, cw, ch - 5, r);
  ctx.fill();

  // Franja fina superior con el color de la línea para identificar C-1..C-10
  ctx.fillStyle = lineColor;
  ctx.fillRect(x + 6, y + 1.5, cw - 12, 2.5);

  // Franjas bajas características: morada (lila) ancha + roja fina paralela
  const stripeY = y + ch - 13;
  ctx.fillStyle = p.stripePurple;
  ctx.fillRect(x + 2, stripeY, cw - 4, 4.2);
  ctx.fillStyle = p.stripeRed;
  ctx.fillRect(x + 2, stripeY - 2.6, cw - 4, 1.8);

  // Banda continua de ventanillas oscuras
  const winTop = spec.doubleDeck ? y + 13.5 : y + 7.5;
  const winH = spec.doubleDeck ? 7.5 : 10.5;
  const winX = kind === 'tail' ? x + 16 : x + 4;
  const winW = kind === 'lead' || kind === 'tail' ? cw - 20 : cw - 8;
  ctx.fillStyle = p.windowDark;
  ctx.beginPath();
  ctx.roundRect(winX, winTop, winW, winH, 2.5);
  ctx.fill();

  // Segunda fila de ventanillas en series de dos pisos (450/451)
  if (spec.doubleDeck) {
    ctx.fillStyle = p.windowDark;
    ctx.beginPath();
    ctx.roundRect(winX, y + 5, winW, 6, 2);
    ctx.fill();
  }

  // Cortes verticales blancos de puertas en vista detallada
  if (detailed) {
    const doors = Math.max(2, spec.doorsPerSide);
    for (let d = 0; d < doors; d++) {
      const dx = winX + ((winW - 8) * (d + 0.5)) / doors;
      ctx.fillStyle = p.doorCutWhite;
      ctx.fillRect(dx, winTop - 1, 5.5, winH + 5);
      ctx.fillStyle = p.doorEdgeGray;
      ctx.fillRect(dx + 2.4, winTop, 0.9, winH + 3);
    }
    // Pantógrafo gris en el techo del coche intermedio (o cabeza en series de 3 puertas como 446/447)
    if (kind === 'mid' || spec.doorsPerSide >= 3) {
      ctx.strokeStyle = p.pantographGray;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 10, y + 0.5);
      ctx.lineTo(cx - 3, y - 4);
      ctx.lineTo(cx + 5, y - 4);
      ctx.lineTo(cx + 10, y + 0.5);
      ctx.stroke();
    }
  }

  // Frontal de cabina rojo inclinado con parabrisas oscuro redondeado y luces según sentido
  if (kind === 'lead') {
    ctx.fillStyle = p.cabinRed;
    ctx.beginPath();
    ctx.moveTo(x + cw - 20, y);
    ctx.lineTo(x + cw - 6, y);
    ctx.quadraticCurveTo(x + cw + 1, y + 2, x + cw, y + ch - 6);
    ctx.lineTo(x + cw - 24, y + ch - 6);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = p.windowDark;
    ctx.beginPath();
    ctx.roundRect(x + cw - 15, y + 4, 11, 13, 3.5);
    ctx.fill();

    ctx.fillStyle = p.headlightWhite;
    ctx.beginPath();
    ctx.arc(x + cw - 3, y + ch - 11, 2.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'tail') {
    ctx.fillStyle = p.cabinRedDark;
    ctx.beginPath();
    ctx.moveTo(x + 20, y);
    ctx.lineTo(x + 6, y);
    ctx.quadraticCurveTo(x - 1, y + 2, x, y + ch - 6);
    ctx.lineTo(x + 24, y + ch - 6);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = p.windowDark;
    ctx.beginPath();
    ctx.roundRect(x + 4, y + 4, 11, 13, 3.5);
    ctx.fill();

    ctx.fillStyle = p.taillightRed;
    ctx.beginPath();
    ctx.arc(x + 3, y + ch - 11, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function buildLineAtlasCanvas(lines: LineAtlasSpec[]): HTMLCanvasElement {
  const count = Math.max(1, lines.length);
  const seriesCount = SERIES_ORDER.length;
  const totalRows = count * seriesCount;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_CELL_W * ATLAS_COLS;
  canvas.height = ATLAS_CELL_H * totalRows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  lines.forEach((line, lIdx) => {
    const color = line.color || '#e30613';
    const textColor = isLightColor(color) ? '#0f172a' : '#ffffff';

    SERIES_ORDER.forEach((sId, sIdx) => {
      const row = lIdx * seriesCount + sIdx;
      const y0 = row * ATLAS_CELL_H;
      const cy = y0 + ATLAS_CELL_H * 0.5;
      const spec = SERIES_SPECS[sId];

      // Columna 0: Vista superior cápsula para zoom bajo
      const cx0 = ATLAS_CELL_W * 0.5;
      const sw = 106;
      const sh = spec.doubleDeck ? 46 : 42;
      const sx = cx0 - sw * 0.5;
      const sy = cy - sh * 0.5;
      ctx.save();
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.beginPath();
      ctx.roundRect(sx, sy + 3, sw, sh, 15);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(sx - 2.5, sy - 2.5, sw + 5, sh + 5, 17);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, 14);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.fillRect(sx + 10, sy + 3, sw - 32, 8);

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(sx + sw - 22, sy + 4, 18, sh - 8, 8);
      ctx.fill();

      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(sx + sw - 9, cy, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(sx + 5, cy, 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = textColor;
      ctx.font = line.id.length >= 3 ? '800 18px system-ui, sans-serif' : '800 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(line.id, cx0 - 9, cy + 1);
      ctx.restore();

      drawDetailedCoach(ctx, ATLAS_CELL_W * 1.5, cy, color, 'lead', spec, false);
      drawDetailedCoach(ctx, ATLAS_CELL_W * 2.5, cy, color, 'mid', spec, false);
      drawDetailedCoach(ctx, ATLAS_CELL_W * 3.5, cy, color, 'tail', spec, false);
      drawDetailedCoach(ctx, ATLAS_CELL_W * 4.5, cy, color, 'lead', spec, true);
      drawDetailedCoach(ctx, ATLAS_CELL_W * 5.5, cy, color, 'mid', spec, true);
      drawDetailedCoach(ctx, ATLAS_CELL_W * 6.5, cy, color, 'tail', spec, true);
    });
  });

  return canvas;
}

export interface TrainWebGLLayer extends CustomLayerInterface {
  getRenderedCount: () => number;
  getLastError: () => number;
  getClusters: () => Array<{ mercX: number; mercY: number; count: number }>;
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
  if (v_occ < 0.0) {
    float tf = clamp(-v_occ, 0.35, 1.0);
    gl_FragColor = vec4(col * tex.a * tf, tex.a * tf);
  } else {
    gl_FragColor = vec4(col * tex.a, tex.a);
  }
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
  const mat32 = new Float32Array(16);
  const MAX_ANCHORS = 128;
  const anchorMercX = new Float32Array(MAX_ANCHORS);
  const anchorMercY = new Float32Array(MAX_ANCHORS);
  const anchorCounts = new Uint16Array(MAX_ANCHORS);
  let anchorCount = 0;
  let mapRef: {
    getZoom?: () => number;
    getBounds?: () => {
      getWest: () => number;
      getEast: () => number;
      getSouth: () => number;
      getNorth: () => number;
    };
  } | null = null;
  let lastRenderedCount = 0;
  let lastGlError = 0;
  const lineCount = Math.max(1, lines.length);
  const seriesCount = SERIES_ORDER.length;
  const totalRows = lineCount * seriesCount;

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

    onAdd(map, gl) {
      mapRef = map as unknown as typeof mapRef;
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

      // Capacidad máxima para hasta 6 coches articulados por tren
      const needed = totalTrains * 6 * VERTS_PER_TRAIN * FLOATS_PER_VERTEX;
      if (vertexData.length < needed) {
        vertexData = new Float32Array(needed);
      }

      const selectedIdx = provider.getSelectedTrainIdx ? provider.getSelectedTrainIdx() : -1;
      const zoom = mapRef?.getZoom ? mapRef.getZoom() : 10;
      const isConvoy = zoom >= 13.5;

      // Frustum culling por bounding box de Mercator del viewport actual
      let minMercX = 0;
      let maxMercX = 1;
      let minMercY = 0;
      let maxMercY = 1;
      if (mapRef?.getBounds) {
        const b = mapRef.getBounds();
        const [wx, ny] = lonLatToMercator(b.getWest() - 0.04, b.getNorth() + 0.03);
        const [ex, sy] = lonLatToMercator(b.getEast() + 0.04, b.getSouth() - 0.03);
        minMercX = wx;
        maxMercX = ex;
        minMercY = ny;
        maxMercY = sy;
      }

      const vStep = 1 / totalRows;
      let visibleTrains = 0;
      let totalQuads = 0;
      let cursor = 0;

      const pushQuad = (
        mercX: number,
        mercY: number,
        cxOff: number,
        hw: number,
        hh: number,
        cosH: number,
        sinH: number,
        uMin: number,
        uMax: number,
        vTop: number,
        vBot: number,
        occ: number,
        sel: number
      ) => {
        const l = cxOff - hw;
        const r = cxOff + hw;
        const t = -hh;
        const b = hh;

        const tlx = l * cosH - t * sinH;
        const tly = l * sinH + t * cosH;
        const trx = r * cosH - t * sinH;
        const try_ = r * sinH + t * cosH;
        const blx = l * cosH - b * sinH;
        const bly = l * sinH + b * cosH;
        const brx = r * cosH - b * sinH;
        const bry = r * sinH + b * cosH;

        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = tlx; vertexData[cursor++] = tly;
        vertexData[cursor++] = uMin; vertexData[cursor++] = vTop;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;

        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = trx; vertexData[cursor++] = try_;
        vertexData[cursor++] = uMax; vertexData[cursor++] = vTop;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;

        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = blx; vertexData[cursor++] = bly;
        vertexData[cursor++] = uMin; vertexData[cursor++] = vBot;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;

        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = blx; vertexData[cursor++] = bly;
        vertexData[cursor++] = uMin; vertexData[cursor++] = vBot;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;

        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = trx; vertexData[cursor++] = try_;
        vertexData[cursor++] = uMax; vertexData[cursor++] = vTop;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;

        vertexData[cursor++] = mercX; vertexData[cursor++] = mercY;
        vertexData[cursor++] = brx; vertexData[cursor++] = bry;
        vertexData[cursor++] = uMax; vertexData[cursor++] = vBot;
        vertexData[cursor++] = occ; vertexData[cursor++] = sel;
        totalQuads++;
      };

      const worldSize = 512 * Math.pow(2, zoom);
      anchorCount = 0;
      const clusterZoomParam = typeof window !== 'undefined'
        ? Number(new URLSearchParams(window.location.search).get('clusterZoom'))
        : NaN;
      const clusterThreshold = Number.isFinite(clusterZoomParam) && clusterZoomParam > 0 ? clusterZoomParam : 9.5;
      const clusterMode = zoom < clusterThreshold;
      const spreadMode = !clusterMode && !isConvoy;

      const colW = 1 / ATLAS_COLS;
      if (isConvoy && provider.getRealCarsBuffer && provider.getCarCount) {
        const carsBuf = provider.getRealCarsBuffer();
        const carCount = provider.getCarCount();
        // Proporciones reales por coche según serie (19.6 m – 26.6 m)
        const mPerPx = (40075016.68 * 0.7613) / worldSize;
        const carWidPx = Math.max(7.5, Math.min(20, 5.2 / mPerPx));
        const colBase = zoom >= 15.0 ? 3 : 0;
        for (let i = 0; i < carCount; i++) {
          const b = i * REAL_CAR_STRIDE;
          const mercX = carsBuf[b];
          const mercY = carsBuf[b + 1];
          if (mercX < minMercX || mercX > maxMercX || mercY < minMercY || mercY > maxMercY) {
            continue;
          }
          const heading = carsBuf[b + 2];
          const cosH = Math.cos(heading);
          const sinH = Math.sin(heading);
          const rowIdx = Math.max(0, Math.min(totalRows - 1, Math.round(carsBuf[b + 3])));
          const colIdx = colBase + Math.max(1, Math.min(3, Math.round(carsBuf[b + 4])));
          const occ = carsBuf[b + 5];
          const sel = carsBuf[b + 6];
          const carLenM = carsBuf[b + 7] || 20.0;
          const carLenPx = Math.max(14, Math.min(58, (carLenM + 1.2) / mPerPx));
          const scale = sel > 0.5 ? 1.15 : 1.0;
          const vTop = rowIdx * vStep;
          const vBot = (rowIdx + 1) * vStep;
          pushQuad(
            mercX,
            mercY,
            0,
            carLenPx * 0.5 * scale,
            carWidPx * 0.5 * scale,
            cosH,
            sinH,
            colIdx * colW,
            (colIdx + 1) * colW,
            vTop,
            vBot,
            occ,
            sel
          );
          visibleTrains++;
        }
      } else {
        for (let i = 0; i < totalTrains; i++) {
          const base = i * REAL_TRAIN_STRIDE;
          const status = buf[base + 5];
          if (status <= 0) continue;

          const mercX = buf[base];
          const mercY = buf[base + 1];
          if (mercX < minMercX || mercX > maxMercX || mercY < minMercY || mercY > maxMercY) {
            continue;
          }

          let perpShiftPx = 0;
          if (clusterMode || spreadMode) {
            const threshPx = clusterMode ? 14 : 12;
            let matchedIdx = -1;
            for (let a = 0; a < anchorCount; a++) {
              const dxPx = (mercX - anchorMercX[a]) * worldSize;
              const dyPx = (mercY - anchorMercY[a]) * worldSize;
              if (dxPx * dxPx + dyPx * dyPx < threshPx * threshPx) {
                matchedIdx = a;
                break;
              }
            }
            if (matchedIdx >= 0) {
              const c = anchorCounts[matchedIdx];
              anchorCounts[matchedIdx] = c + 1;
              if (clusterMode) {
                continue;
              }
              const sign = c % 2 === 1 ? 1 : -1;
              const tier = Math.ceil(c / 2);
              perpShiftPx = sign * tier * 11;
            } else if (anchorCount < MAX_ANCHORS) {
              anchorMercX[anchorCount] = mercX;
              anchorMercY[anchorCount] = mercY;
              anchorCounts[anchorCount] = 1;
              anchorCount++;
            }
          }

          const heading = buf[base + 2];
          const cosH = Math.cos(heading);
          const sinH = Math.sin(heading);
          const shiftMercX = perpShiftPx !== 0 ? mercX + (-sinH * perpShiftPx) / worldSize : mercX;
          const shiftMercY = perpShiftPx !== 0 ? mercY + (cosH * perpShiftPx) / worldSize : mercY;
          const lineIdx = Math.max(0, Math.min(lineCount - 1, Math.round(buf[base + 3])));
          const occ = buf[base + 4];
          const sel = i === selectedIdx ? 1.0 : 0.0;
          const scale = sel > 0.5 ? 1.2 : 1.0;
          const vTop = (lineIdx * seriesCount) * vStep;
          const vBot = (lineIdx * seriesCount + 1) * vStep;

          if (!isConvoy) {
            pushQuad(
              shiftMercX,
              shiftMercY,
              0,
              SIL_W_PX * 0.5 * scale,
              SIL_H_PX * 0.5 * scale,
              cosH,
              sinH,
              0.0,
              colW,
              vTop,
              vBot,
              occ,
              sel
            );
          } else {
            const cars = Math.max(3, Math.min(6, provider.getTrainCars ? provider.getTrainCars(i) : 4));
            const stepPx = (CAR_W_PX + CAR_GAP_PX) * scale;
            const startOff = ((cars - 1) * 0.5) * stepPx;
            for (let c = 0; c < cars; c++) {
              const cxOff = startOff - c * stepPx;
              const colIdx = c === 0 ? 1 : c === cars - 1 ? 3 : 2;
              pushQuad(
                mercX,
                mercY,
                cxOff,
                CAR_W_PX * 0.5 * scale,
                CAR_H_PX * 0.5 * scale,
                cosH,
                sinH,
                colIdx * colW,
                (colIdx + 1) * colW,
                vTop,
                vBot,
                occ,
                sel
              );
            }
          }

          visibleTrains++;
        }
      }

      lastRenderedCount = visibleTrains;
      if (totalQuads === 0) return;

      const rawMat = options.defaultProjectionData?.mainMatrix ?? options.modelViewProjectionMatrix;
      for (let i = 0; i < 16; i++) mat32[i] = rawMat[i];
      const canvasEl = gl.canvas as HTMLCanvasElement;
      const vw = canvasEl?.clientWidth || gl.drawingBufferWidth / (window.devicePixelRatio || 1);
      const vh = canvasEl?.clientHeight || gl.drawingBufferHeight / (window.devicePixelRatio || 1);

      gl.useProgram(program);
      gl.uniformMatrix4fv(uMatrix, false, mat32);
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

      gl.drawArrays(gl.TRIANGLES, 0, totalQuads * VERTS_PER_TRAIN);
      lastGlError = gl.getError();
    },
    getClusters: () => {
      const out: Array<{ mercX: number; mercY: number; count: number }> = [];
      for (let a = 0; a < anchorCount; a++) {
        if (anchorCounts[a] > 1) {
          out.push({ mercX: anchorMercX[a], mercY: anchorMercY[a], count: anchorCounts[a] });
        }
      }
      return out;
    },
  };
}
