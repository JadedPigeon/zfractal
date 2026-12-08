// Renders escape-time fractals with a full-screen fragment shader. One
// program is compiled per (formula, julia, coloring, values, df64)
// combination, on first use, and cached.

import { hexToRgb } from '../../color/palette';
import {
  COLORING_IDS,
  COLOR_MAP_IDS,
  type Coloring,
  type ColorMap,
  TRAP_SHAPE_IDS,
  type TrapShape,
} from '../../core/state';
import { split64 } from '../../render/df64';
import { FULLSCREEN_VS, type Rect, createProgram, drawFullscreen, uniformGetter } from '../../render/gl';
import { buildShader } from '../../render/shaderIncludes';
import type { CompiledFormula } from '../../formula/glsl';
import { type FormulaKey, formulaInfo } from '../formulas';
import fragTemplate from './escape.frag.glsl?raw';
import recolorSrc from './recolor.frag.glsl?raw';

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
  /**
   * Iterate in df64 (double-float) for deep zoom. Ignored for Multibrot and
   * typed formulas, and when no df64 guard level works on this GPU (see dfGuard).
   */
  double: boolean;
  /** The typed formula; required when formula is 'custom'. */
  custom: CompiledFormula | null;
}

interface Compiled {
  prog: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

/** Formulas with a df64 version in the shader (see iterateDF). */
export function supportsDouble(formula: FormulaKey): boolean {
  return formulaInfo(formula).family === 'escape' && formula !== 'multibrot' && formula !== 'custom';
}

export class EscapeRenderer {
  private programs = new Map<string, Compiled>();
  /** GLSL of the typed formula the cached 'custom:' programs were built with. */
  private customGlsl = '';
  private vao: WebGLVertexArrayObject;
  /**
   * df64 guard level that works on this GPU (from the df64 probe), or null if
   * none does, in which case everything renders in single precision.
   */
  dfGuard: number | null = null;

  constructor(private gl: WebGL2RenderingContext) {
    this.vao = gl.createVertexArray();
    this.floatTargets = gl.getExtension('EXT_color_buffer_float') !== null;
  }

  /** Whether `params` will actually render in df64. */
  usesDouble(params: Pick<EscapeParams, 'double' | 'formula'>): boolean {
    return params.double && this.dfGuard !== null && supportsDouble(params.formula);
  }

  private program(params: EscapeParams, values: boolean): Compiled {
    const df = this.usesDouble(params);
    const custom = params.formula === 'custom';
    if (custom && !params.custom) throw new Error('No formula has been typed in yet');
    if (custom && params.custom!.glsl !== this.customGlsl) {
      // A new typed formula: the old one's programs won't be needed again.
      for (const [key, p] of this.programs) {
        if (key.startsWith('custom:')) {
          this.gl.deleteProgram(p.prog);
          this.programs.delete(key);
        }
      }
      this.customGlsl = params.custom!.glsl;
    }
    const key = `${params.formula}:${params.julia}:${params.coloring}:${values}:${df}`;
    let p = this.programs.get(key);
    if (!p) {
      // The marker is a line of its own in the template.
      const template = custom ? fragTemplate.replace(/^\/\/#custom$/m, () => params.custom!.glsl) : fragTemplate;
      const src = buildShader(template, {
        FORMULA: formulaInfo(params.formula).id,
        JULIA: params.julia ? 1 : 0,
        COLORING: COLORING_IDS[params.coloring],
        VALUES: values ? 1 : 0,
        DF: df ? 1 : 0,
        DF_GUARD: this.dfGuard ?? 1,
      });
      const prog = createProgram(this.gl, FULLSCREEN_VS, src);
      p = { prog, u: uniformGetter(this.gl, prog) };
      this.programs.set(key, p);
    }
    return p;
  }

  /**
   * Draw the picture whose frame is `frame` (in the current framebuffer's
   * pixels; it may extend past the framebuffer's edges). `center` is the
   * complex point at the frame's middle; `upp` is complex units per pixel.
   * By default the whole frame is drawn; `viewport` limits drawing to part
   * of it, e.g. one band of a big image.
   */
  render(
    params: EscapeParams,
    center: [number, number],
    upp: number,
    frame: Rect,
    palette: WebGLTexture,
    viewport: Rect = frame,
  ): void {
    this.draw(params, center, upp, frame, palette, false, viewport);
  }

  /** True if this GPU can render to float textures, which recoloring needs. */
  get canRecolor(): boolean {
    return this.floatTargets;
  }

  /**
   * Compute the fractal once into an offscreen float buffer (one sample per
   * pixel). After this, recolor() can redraw it with a new palette offset
   * without iterating again.
   */
  renderValues(params: EscapeParams, center: [number, number], upp: number, w: number, h: number): void {
    const { gl } = this;
    this.ensureValueTarget(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.valueFbo);
    this.draw(params, center, upp, { x: 0, y: 0, w, h }, null, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Color the stored values into the current framebuffer. */
  recolor(insideColor: string, colorOffset: number, palette: WebGLTexture, w: number, h: number): void {
    const { gl } = this;
    if (!this.recolorProg) {
      const prog = createProgram(gl, FULLSCREEN_VS, recolorSrc);
      this.recolorProg = { prog, u: uniformGetter(gl, prog) };
    }
    const { prog, u } = this.recolorProg;
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog);
    const [r, g, b] = hexToRgb(insideColor);
    gl.uniform3f(u('u_inside'), r / 255, g / 255, b / 255);
    gl.uniform1f(u('u_colorOffset'), colorOffset);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, palette);
    gl.uniform1i(u('u_palette'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.valueTex);
    gl.uniform1i(u('u_values'), 1);
    drawFullscreen(gl, this.vao);
    // Unbind so the next renderValues() never writes to a bound texture.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  private floatTargets: boolean;
  private valueTex: WebGLTexture | null = null;
  private valueFbo: WebGLFramebuffer | null = null;
  private valueSize = [0, 0];
  private recolorProg: Compiled | null = null;

  private ensureValueTarget(w: number, h: number): void {
    const { gl } = this;
    if (this.valueTex && this.valueSize[0] === w && this.valueSize[1] === h) return;
    if (!this.valueTex) {
      this.valueTex = gl.createTexture();
      this.valueFbo = gl.createFramebuffer();
    }
    gl.bindTexture(gl.TEXTURE_2D, this.valueTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.valueFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.valueTex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      this.floatTargets = false;
      throw new Error(`Float render target not supported (status 0x${status.toString(16)})`);
    }
    this.valueSize = [w, h];
  }

  private draw(
    params: EscapeParams,
    center: [number, number],
    upp: number,
    frame: Rect,
    palette: WebGLTexture | null,
    values: boolean,
    viewport: Rect = frame,
  ): void {
    const { gl } = this;
    const { prog, u } = this.program(params, values);
    gl.viewport(viewport.x, viewport.y, viewport.w, viewport.h);
    gl.useProgram(prog);
    // The shader maps pixels through the frame, independent of the viewport.
    gl.uniform2f(u('u_origin'), frame.x, frame.y);
    gl.uniform2f(u('u_resolution'), frame.w, frame.h);
    gl.uniform2f(u('u_center'), center[0], center[1]);
    gl.uniform4f(u('u_centerDF'), ...split64(center[0]), ...split64(center[1]));
    gl.uniform4f(u('u_cDF'), ...split64(params.c[0]), ...split64(params.c[1]));
    gl.uniform1f(u('u_one'), 1);
    gl.uniform1f(u('u_upp'), upp);
    gl.uniform1i(u('u_maxIter'), params.maxIter);
    gl.uniform2f(u('u_c'), params.c[0], params.c[1]);
    gl.uniform1f(u('u_power'), params.power);
    gl.uniform1f(u('u_degree'), params.custom?.degree ?? 2);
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
