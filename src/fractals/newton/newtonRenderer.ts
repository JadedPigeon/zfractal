// Renders Newton and Nova fractals with a full-screen fragment shader, one
// program per (variant, julia, coloring) combination, compiled on first use.
// Single precision only: these stay detailed but get blocky past ~1e5x.

import { hexToRgb } from '../../color/palette';
import type { NewtonColoring } from '../../core/state';
import { FULLSCREEN_VS, type Rect, createProgram, drawFullscreen, uniformGetter } from '../../render/gl';
import { buildShader } from '../../render/shaderIncludes';
import { type FormulaKey, formulaInfo } from '../formulas';
import { type Complex, MAX_ROOTS } from './newtonMath';
import fragTemplate from './newton.frag.glsl?raw';

export interface NewtonParams {
  /** 'newton' or 'nova'. */
  formula: FormulaKey;
  /** Nova only: pixel is the starting z, c is fixed. */
  julia: boolean;
  c: Complex;
  roots: Complex[];
  relax: Complex;
  maxIter: number;
  aa: number;
  /** Nova always colors by iterations. */
  coloring: NewtonColoring;
  colorScale: number;
  colorOffset: number;
  shading: number;
  insideColor: string;
}

interface Compiled {
  prog: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

export class NewtonRenderer {
  private programs = new Map<string, Compiled>();
  private vao: WebGLVertexArrayObject;

  constructor(private gl: WebGL2RenderingContext) {
    this.vao = gl.createVertexArray();
  }

  private program(p: NewtonParams): Compiled {
    const nova = formulaInfo(p.formula).id === 1;
    const julia = nova && p.julia;
    const coloring = nova || p.coloring === 'iterations' ? 1 : 0;
    const key = `${nova}:${julia}:${coloring}`;
    let c = this.programs.get(key);
    if (!c) {
      const src = buildShader(fragTemplate, { NOVA: nova ? 1 : 0, JULIA: julia ? 1 : 0, COLORING: coloring });
      const prog = createProgram(this.gl, FULLSCREEN_VS, src);
      c = { prog, u: uniformGetter(this.gl, prog) };
      this.programs.set(key, c);
    }
    return c;
  }

  /** Same contract as EscapeRenderer.render. */
  render(
    p: NewtonParams,
    center: [number, number],
    upp: number,
    frame: Rect,
    palette: WebGLTexture,
    viewport: Rect = frame,
  ): void {
    const { gl } = this;
    const { prog, u } = this.program(p);
    gl.viewport(viewport.x, viewport.y, viewport.w, viewport.h);
    gl.useProgram(prog);
    gl.uniform2f(u('u_origin'), frame.x, frame.y);
    gl.uniform2f(u('u_resolution'), frame.w, frame.h);
    gl.uniform2f(u('u_center'), center[0], center[1]);
    gl.uniform1f(u('u_upp'), upp);
    gl.uniform1i(u('u_maxIter'), p.maxIter);
    gl.uniform1i(u('u_aa'), Math.max(1, Math.round(p.aa)));

    const n = Math.min(p.roots.length, MAX_ROOTS);
    const flat = new Float32Array(2 * MAX_ROOTS);
    for (let k = 0; k < n; k++) flat.set(p.roots[k], 2 * k);
    gl.uniform2fv(u('u_roots'), flat);
    gl.uniform1i(u('u_nRoots'), n);
    gl.uniform2f(u('u_relax'), p.relax[0], p.relax[1]);
    gl.uniform2f(u('u_c'), p.c[0], p.c[1]);

    gl.uniform1f(u('u_colorScale'), p.colorScale);
    gl.uniform1f(u('u_colorOffset'), p.colorOffset);
    gl.uniform1f(u('u_shading'), p.shading);
    const [r, g, b] = hexToRgb(p.insideColor);
    gl.uniform3f(u('u_inside'), r / 255, g / 255, b / 255);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, palette);
    gl.uniform1i(u('u_palette'), 0);
    drawFullscreen(gl, this.vao);
  }
}
