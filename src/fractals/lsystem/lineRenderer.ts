// Draws an L-system's lines with the GPU: one instanced, anti-aliased quad
// per line over a background color. The lines are uploaded once per drawing;
// moving the view only changes uniforms.

import { hexToRgb } from '../../color/palette';
import { type Rect, createProgram, uniformGetter } from '../../render/gl';
import { type Drawing, FLOATS_PER_LINE, type LineColoring } from './lsystem';
import fragSrc from './lines.frag.glsl?raw';
import vertSrc from './lines.vert.glsl?raw';

/**
 * Lines run through this much of the palette, start to end (or trunk to
 * tips). Less than all of it, so the ends differ in cyclic palettes, where
 * the last color is the first.
 */
export const PALETTE_SPAN = 0.8;

export interface LineParams {
  /** Half the line width, in pixels of the picture being drawn. */
  halfWidth: number;
  coloring: LineColoring;
  /** Palette shift, 0..1. */
  offset: number;
  /** Background, "#rrggbb". */
  background: string;
}

export class LineRenderer {
  private prog: WebGLProgram;
  private u: (name: string) => WebGLUniformLocation | null;
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private count = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, vertSrc, fragSrc);
    this.u = uniformGetter(gl, this.prog);
    this.vao = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const stride = FLOATS_PER_LINE * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
  }

  /** Lines to draw from now on. */
  setDrawing(d: Drawing): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, d.lines, gl.STATIC_DRAW);
    this.count = d.count;
  }

  /**
   * Same contract as EscapeRenderer.render: the picture centered on
   * `center` at `upp` frame units per pixel fills `frame` (in the bound
   * framebuffer's pixels), and only `viewport` is touched.
   */
  render(
    p: LineParams,
    center: [number, number],
    upp: number,
    frame: Rect,
    palette: WebGLTexture,
    viewport: Rect = frame,
  ): void {
    const { gl, u } = this;
    gl.viewport(frame.x, frame.y, frame.w, frame.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(viewport.x, viewport.y, viewport.w, viewport.h);
    const [r, g, b] = hexToRgb(p.background);
    gl.clearColor(r / 255, g / 255, b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.count > 0) {
      gl.useProgram(this.prog);
      gl.uniform2f(u('u_center'), center[0], center[1]);
      gl.uniform1f(u('u_upp'), upp);
      gl.uniform2f(u('u_frameSize'), frame.w, frame.h);
      gl.uniform1f(u('u_halfWidth'), p.halfWidth);
      gl.uniform1i(u('u_coloring'), p.coloring === 'path' ? 0 : 1);
      gl.uniform1f(u('u_span'), PALETTE_SPAN);
      gl.uniform1f(u('u_offset'), p.offset);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, palette);
      gl.uniform1i(u('u_palette'), 0);
      gl.enable(gl.BLEND);
      // Blend color by alpha, but keep the target opaque.
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.bindVertexArray(this.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }
    gl.disable(gl.SCISSOR_TEST);
  }
}
