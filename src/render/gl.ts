// Small WebGL2 helpers: shader compilation with readable errors and a
// full-screen triangle for fragment-shader rendering.

export class ShaderError extends Error {}

/** A rectangle in device pixels (origin at the framebuffer's lower-left). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Vertex shader for a single triangle that covers the whole viewport. */
export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new ShaderError('createShader failed');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? '';
    gl.deleteShader(sh);
    throw new ShaderError(withSource(log, src));
  }
  return sh;
}

/** Append the offending source lines to a compiler log, so errors are readable. */
function withSource(log: string, src: string): string {
  const lines = src.split('\n');
  const out = [log.trim()];
  for (const m of log.matchAll(/\d+:(\d+):/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= lines.length) out.push(`  ${n}: ${lines[n - 1]}`);
  }
  return out.join('\n');
}

export function createProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? '';
    gl.deleteProgram(prog);
    throw new ShaderError(log);
  }
  return prog;
}

/** Cached uniform-location lookup for one program. */
export function uniformGetter(gl: WebGL2RenderingContext, prog: WebGLProgram) {
  const cache = new Map<string, WebGLUniformLocation | null>();
  return (name: string) => {
    if (!cache.has(name)) cache.set(name, gl.getUniformLocation(prog, name));
    return cache.get(name)!;
  };
}

/** Draw the full-screen triangle with whatever program is bound. */
export function drawFullscreen(gl: WebGL2RenderingContext, vao: WebGLVertexArrayObject): void {
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
