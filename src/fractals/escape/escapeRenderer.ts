// Renders escape-time fractals with a full-screen fragment shader. One
// program is compiled per (formula, julia, coloring) combination and cached.

import { hexToRgb } from '../../color/palette';
import {
  COLORING_IDS,
  COLOR_MAP_IDS,
  type Coloring,
  type ColorMap,
  TRAP_SHAPE_IDS,
  type TrapShape,
} from '../../core/state';
import { FULLSCREEN_VS, createProgram, drawFullscreen, uniformGetter } from '../../render/gl';
import { type FormulaKey, formulaInfo } from './formulas';
import fragTemplate from './escape.frag.glsl?raw';

export interface EscapeParams {
  formula: FormulaKey;
  julia: boolean;
  c: [number, number];
  power: number;
  maxIter: number;
  /** Anti-aliasing: aa x aa samples per pixel (1 = off). */
  aa: number;
  coloring: Coloring;
  colorMap: ColorMap;
  colorScale: number;
  colorOffset: number;
  insideColor: string;
  edgeWidth: number;
  trapShape: TrapShape;
  trap: [number, number];
  trapSize: number;
  stripeDensity: number;
}

/** Where to draw, in device pixels (origin at the canvas's lower-left). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Compiled {
  prog: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

export class EscapeRenderer {
  private programs = new Map<string, Compiled>();
  private vao: WebGLVertexArrayObject;

  constructor(private gl: WebGL2RenderingContext) {
    this.vao = gl.createVertexArray();
  }

  private program(formula: FormulaKey, julia: boolean, coloring: Coloring): Compiled {
    const key = `${formula}:${julia}:${coloring}`;
    let p = this.programs.get(key);
    if (!p) {
      const defines =
        `#define FORMULA ${formulaInfo(formula).id}\n` +
        `#define JULIA ${julia ? 1 : 0}\n` +
        `#define COLORING ${COLORING_IDS[coloring]}\n`;
      const src = fragTemplate.replace(/^(#version[^\n]*\n)/, `$1${defines}`);
      const prog = createProgram(this.gl, FULLSCREEN_VS, src);
      p = { prog, u: uniformGetter(this.gl, prog) };
      this.programs.set(key, p);
    }
    return p;
  }

  /**
   * Draw into `rect` of the current framebuffer. `center` is the complex point
   * at the rect's middle; `upp` is complex units per device pixel.
   */
  render(
    params: EscapeParams,
    center: [number, number],
    upp: number,
    rect: Rect,
    palette: WebGLTexture,
  ): void {
    const { gl } = this;
    const { prog, u } = this.program(params.formula, params.julia, params.coloring);
    gl.viewport(rect.x, rect.y, rect.w, rect.h);
    gl.useProgram(prog);
    gl.uniform2f(u('u_origin'), rect.x, rect.y);
    gl.uniform2f(u('u_resolution'), rect.w, rect.h);
    gl.uniform2f(u('u_center'), center[0], center[1]);
    gl.uniform1f(u('u_upp'), upp);
    gl.uniform1i(u('u_maxIter'), params.maxIter);
    gl.uniform2f(u('u_c'), params.c[0], params.c[1]);
    gl.uniform1f(u('u_power'), params.power);
    gl.uniform1i(u('u_aa'), Math.max(1, Math.round(params.aa)));

    gl.uniform1f(u('u_colorScale'), params.colorScale);
    gl.uniform1f(u('u_colorOffset'), params.colorOffset);
    gl.uniform1i(u('u_colorMap'), COLOR_MAP_IDS[params.colorMap]);
    const [r, g, b] = hexToRgb(params.insideColor);
    gl.uniform3f(u('u_inside'), r / 255, g / 255, b / 255);
    gl.uniform1f(u('u_edgeWidth'), params.edgeWidth);
    gl.uniform1i(u('u_trapShape'), TRAP_SHAPE_IDS[params.trapShape]);
    gl.uniform2f(u('u_trap'), params.trap[0], params.trap[1]);
    gl.uniform1f(u('u_trapSize'), params.trapSize);
    gl.uniform1f(u('u_stripeDensity'), params.stripeDensity);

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
