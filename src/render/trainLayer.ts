export interface SharedBufferProvider {
  getTrainsBuffer: () => Float32Array;
}

/**
 * Capa personalizada WebGL de MapLibre (CustomLayerInterface) que lee
 * directamente del Float32Array compartido WASM↔JS sin usar GeoJSON setData.
 */
export function createTrainCustomLayer(provider: SharedBufferProvider) {
  let program: WebGLProgram | null = null;
  let posBuffer: WebGLBuffer | null = null;

  return {
    id: 'cercanias-trains-webgl',
    type: 'custom' as const,
    renderingMode: '2d' as const,

    onAdd(_map: unknown, gl: WebGLRenderingContext) {
      const vs = `
        uniform mat4 u_matrix;
        attribute vec2 a_pos;
        void main() {
          gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
          gl_PointSize = 14.0;
        }
      `;
      const fs = `
        precision mediump float;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          if (dot(d, d) > 0.25) discard;
          gl_FragColor = vec4(0.89, 0.02, 0.07, 1.0);
        }
      `;
      const vShader = gl.createShader(gl.VERTEX_SHADER)!;
      gl.shaderSource(vShader, vs);
      gl.compileShader(vShader);
      const fShader = gl.createShader(gl.FRAGMENT_SHADER)!;
      gl.shaderSource(fShader, fs);
      gl.compileShader(fShader);
      program = gl.createProgram()!;
      gl.attachShader(program, vShader);
      gl.attachShader(program, fShader);
      gl.linkProgram(program);
      posBuffer = gl.createBuffer();
    },

    render(gl: WebGLRenderingContext, matrix: number[]) {
      if (!program || !posBuffer) return;
      const buf = provider.getTrainsBuffer();
      if (buf.length === 0) return;

      const count = buf.length / 8;
      const coords = new Float32Array(count * 2);
      let active = 0;
      for (let i = 0; i < buf.length; i += 8) {
        if (buf[i + 4] <= 0) continue;
        // Mercator x, y aproximado para WebGL
        const lon = buf[i + 1];
        const lat = buf[i];
        const x = (lon + 180) / 360;
        const sinLat = Math.sin((lat * Math.PI) / 180);
        const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
        coords[active * 2] = x;
        coords[active * 2 + 1] = y;
        active++;
      }
      if (active === 0) return;

      gl.useProgram(program);
      const uMat = gl.getUniformLocation(program, 'u_matrix');
      gl.uniformMatrix4fv(uMat, false, matrix);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, coords.subarray(0, active * 2), gl.DYNAMIC_DRAW);
      const aPos = gl.getAttribLocation(program, 'a_pos');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, active);
    },
  };
}
