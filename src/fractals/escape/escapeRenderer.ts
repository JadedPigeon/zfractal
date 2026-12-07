// Renders escape-time fractals with a full-screen fragment shader.

import { type View, unitsPerPixel } from '../../core/view';
import { FULLSCREEN_VS, createProgram, drawFullscreen, uniformGetter } from '../../render/gl';
import fragSrc from './mandelbrot.frag.glsl?raw';

export interface EscapeParams {
  maxIter: number;
  colorScale: number;
  colorOffset: number;
}

export class EscapeRenderer {
  private prog: WebGLProgram;
  private u: (name: string) => WebGLUniformLocation | null;
  private vao: WebGLVertexArrayObject;

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, FULLSCREEN_VS, fragSrc);
    this.u = uniformGetter(gl, this.prog);
    this.vao = gl.createVertexArray();
  }

  /**
   * Draw into the current framebuffer. `cssW`/`cssH` are the viewport size in
   * CSS pixels (what View math uses); `devW`/`devH` in device pixels.
   */
  render(
    view: View,
    params: EscapeParams,
    palette: WebGLTexture,
    cssW: number,
    cssH: number,
    devW: number,
    devH: number,
  ): void {
    const { gl, u } = this;
    gl.viewport(0, 0, devW, devH);
    gl.useProgram(this.prog);
    gl.uniform2f(u('u_resolution'), devW, devH);
    gl.uniform2f(u('u_center'), view.cx, view.cy);
    gl.uniform1f(u('u_upp'), unitsPerPixel(view, cssW, cssH) * (cssW / devW));
    gl.uniform1i(u('u_maxIter'), params.maxIter);
    gl.uniform1f(u('u_colorScale'), params.colorScale);
    gl.uniform1f(u('u_colorOffset'), params.colorOffset);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, palette);
    gl.uniform1i(u('u_palette'), 0);
    drawFullscreen(gl, this.vao);
  }
}

/** Iteration budget that grows with magnification. */
export function autoIterations(zoom: number): number {
  return Math.round(200 + 120 * Math.max(0, Math.log10(zoom)));
}
