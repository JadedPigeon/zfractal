// Checks whether the GPU's df64 (double-float) math really delivers ~48 bits
// of precision, for each DF_GUARD level in df64.glsl, by running a few dozen
// operations on the GPU and comparing with JS doubles. Some shader compilers
// (e.g. ANGLE on Direct3D) "optimize" the error-free transformations away, so
// the app calls pickDfGuard() at startup and only zooms past float32's limit
// if some guard level works.

import { split64 } from './df64';
import df64TestSrc from './df64test.frag.glsl?raw';
import { FULLSCREEN_VS, createProgram, drawFullscreen, uniformGetter } from './gl';
import { buildShader } from './shaderIncludes';

export const DF_GUARDS = [0, 1, 2];
/** ~2^-44: looser than df64's ~2^-48, far tighter than float32's ~6e-8. */
export const DF_TOL = 6e-14;
/** Max distance from the exact orbit after 50 Mandelbrot iterations. */
export const ORBIT_TOL = 1e-9;

export interface ProbeResult {
  guard: number;
  /** Worst relative errors of add/multiply and subtract/square. */
  addMul: number;
  subSqr: number;
  /** Worst distance from the exact deep-zoom orbit. */
  orbit: number;
  ok: boolean;
}

const SIDE = 8; // 8x8 = 64 cases per pass
const ORBIT_ITERS = 50;

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** Run the probe for one guard level. Throws if float render targets are missing. */
export function probeDf64(gl: WebGL2RenderingContext, guard: number): ProbeResult {
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no float render targets');
  const prog = createProgram(gl, FULLSCREEN_VS, buildShader(df64TestSrc, { DF_GUARD: guard }));
  const u = uniformGetter(gl, prog);
  const vao = gl.createVertexArray();
  const textures: WebGLTexture[] = [];

  const makeTex = (data: Float32Array | null) => {
    const t = gl.createTexture();
    textures.push(t);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, SIDE, SIDE, 0, gl.RGBA, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return t;
  };
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, makeTex(null), 0);

  /** One pass over 64 inputs (4 floats each); returns 64 x 4 output floats. */
  const runPass = (mode: number, inputs: number[][]) => {
    const inTex = makeTex(new Float32Array(inputs.flat()));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, SIDE, SIDE);
    gl.useProgram(prog);
    gl.uniform1f(u('u_one'), 1);
    gl.uniform1i(u('u_mode'), mode);
    gl.uniform1i(u('u_iters'), ORBIT_ITERS);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, inTex);
    gl.uniform1i(u('u_in'), 0);
    drawFullscreen(gl, vao);
    const out = new Float32Array(SIDE * SIDE * 4);
    gl.readPixels(0, 0, SIDE, SIDE, gl.RGBA, gl.FLOAT, out);
    return Array.from({ length: SIDE * SIDE }, (_, i) => [...out.slice(i * 4, i * 4 + 4)]);
  };

  try {
    const r = rng(12345);
    const pairs: [number, number][] = Array.from({ length: SIDE * SIDE }, () => [
      (r() * 4 - 2) * 10 ** Math.floor(r() * 6 - 3),
      (r() * 4 - 2) * 10 ** Math.floor(r() * 6 - 3),
    ]);
    const packed = pairs.map(([a, b]) => [...split64(a), ...split64(b)]);

    let addMul = 0;
    runPass(0, packed).forEach(([sh, sl, ph, pl], i) => {
      const [a, b] = pairs[i];
      addMul = Math.max(addMul, Math.abs(sh + sl - (a + b)) / Math.max(Math.abs(a), Math.abs(b)));
      addMul = Math.max(addMul, Math.abs(ph + pl - a * b) / Math.abs(a * b));
    });

    let subSqr = 0;
    runPass(1, packed).forEach(([dh, dl, qh, ql], i) => {
      const [a, b] = pairs[i];
      subSqr = Math.max(subSqr, Math.abs(dh + dl - (a - b)) / Math.max(Math.abs(a), Math.abs(b)));
      subSqr = Math.max(subSqr, Math.abs(qh + ql - a * a) / (a * a));
    });

    // 64 points 1e-12 apart near Seahorse Valley, 50 Mandelbrot iterations each.
    const cx = -0.7436438870371587;
    const cy = 0.131825904205312;
    const cs = Array.from({ length: SIDE * SIDE }, (_, i) => [
      cx + (i % SIDE) * 1e-12,
      cy + Math.floor(i / SIDE) * 1e-12,
    ]);
    let orbit = 0;
    runPass(2, cs.map(([x, y]) => [...split64(x), ...split64(y)])).forEach(([xh, xl, yh, yl], i) => {
      const [x0, y0] = cs[i];
      let x = 0;
      let y = 0;
      for (let k = 0; k < ORBIT_ITERS; k++) [x, y] = [x * x - y * y + x0, 2 * x * y + y0];
      orbit = Math.max(orbit, Math.hypot(xh + xl - x, yh + yl - y));
    });

    const e = gl.getError();
    if (e !== gl.NO_ERROR) throw new Error(`WebGL error 0x${e.toString(16)}`);
    // `!(x < tol)` so NaN counts as a failure.
    const ok = !(addMul >= DF_TOL) && !(subSqr >= DF_TOL) && !(orbit >= ORBIT_TOL) && !isNaN(addMul + subSqr + orbit);
    return { guard, addMul, subSqr, orbit, ok };
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const t of textures) gl.deleteTexture(t);
    gl.deleteFramebuffer(fbo);
    gl.deleteProgram(prog);
    gl.deleteVertexArray(vao);
  }
}

/**
 * Guard levels the app tries, in order. Level 0 only saves a few
 * instructions and is known to fail under ANGLE/Direct3D, so start at 1.
 */
const PICK_ORDER = [1, 2];

/** The first guard level whose df64 math works on this GPU, or null if none does. */
export function pickDfGuard(gl: WebGL2RenderingContext): { guard: number | null; results: ProbeResult[] } {
  const results: ProbeResult[] = [];
  for (const g of PICK_ORDER) {
    try {
      const res = probeDf64(gl, g);
      results.push(res);
      if (res.ok) return { guard: g, results };
    } catch (err) {
      console.warn(`df64 probe (guard ${g}) failed:`, err);
      return { guard: null, results };
    }
  }
  return { guard: null, results };
}

const CACHE_KEY = 'zfractal.df64';

/**
 * pickDfGuard, remembered in localStorage per browser version and GPU, so
 * the probe (a few shader compiles) runs only once per setup.
 */
export function pickDfGuardCached(gl: WebGL2RenderingContext): number | null {
  const id = `${navigator.userAgent}|${gl.getParameter(gl.RENDERER)}|${gl.getParameter(gl.VERSION)}`;
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    if (cached && cached.id === id) return cached.guard;
  } catch {
    // Ignore a corrupt cache entry; it gets rewritten below.
  }
  const { guard } = pickDfGuard(gl);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ id, guard }));
  } catch {
    // Storage may be full or disabled; we'll just probe again next time.
  }
  return guard;
}
