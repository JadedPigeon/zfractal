// Self-test page (selftest.html): compiles and renders every shader variant
// on this machine's real GPU and checks that the different render paths
// agree. Results show on the page and are published on window.__selftest
// for the Playwright test in e2e/.

import { createPaletteTexture } from './color/palette';
import { COLORINGS, type Coloring, defaultState } from './core/state';
import { unitsPerPixel } from './core/view';
import { split64 } from './render/df64';
import df64TestSrc from './render/df64test.frag.glsl?raw';
import { FULLSCREEN_VS, createProgram, drawFullscreen, uniformGetter } from './render/gl';
import { resolveIncludes } from './render/shaderIncludes';
import { type EscapeParams, EscapeRenderer } from './fractals/escape/escapeRenderer';
import { FORMULAS, type FormulaKey, JULIA_HOME, formulaInfo } from './fractals/escape/formulas';

type Status = 'pass' | 'fail' | 'skip';

export interface TestResult {
  name: string;
  status: Status;
  detail: string;
  ms: number;
}

export interface SelfTestReport {
  done: boolean;
  results: TestResult[];
  passed: number;
  failed: number;
  skipped: number;
  env: string;
}

declare global {
  interface Window {
    __selftest?: SelfTestReport;
  }
}

const W = 96;
const H = 64;
const MIN_DISTINCT_COLORS = 4;
/** Max per-channel difference allowed between the recolor path and a direct render. */
const RECOLOR_TOLERANCE = 2;

const canvas = document.querySelector<HTMLCanvasElement>('#gl')!;
const table = document.querySelector<HTMLTableElement>('#results')!;
const summary = document.querySelector<HTMLDivElement>('#summary')!;
const envEl = document.querySelector<HTMLDivElement>('#env')!;

const report: SelfTestReport = { done: false, results: [], passed: 0, failed: 0, skipped: 0, env: '' };
window.__selftest = report;

canvas.width = W;
canvas.height = H;
const maybeGl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });

function record(name: string, status: Status, detail: string, ms: number) {
  report.results.push({ name, status, detail, ms });
  if (status === 'pass') report.passed++;
  else if (status === 'fail') report.failed++;
  else report.skipped++;
  const row = table.insertRow();
  row.className = status;
  row.insertCell().textContent = status.toUpperCase();
  row.insertCell().textContent = name;
  row.insertCell().textContent = `${ms.toFixed(0)} ms`;
  row.insertCell().textContent = detail;
}

function finish() {
  report.done = true;
  summary.className = report.failed ? 'fail' : 'pass';
  summary.textContent =
    `${report.failed ? 'FAILED' : 'All good'}: ${report.passed} passed, ` +
    `${report.failed} failed, ${report.skipped} skipped`;
}

/** Run `fn`, timing it and turning exceptions into failures. */
async function test(name: string, fn: () => string | { skip: string }) {
  const t0 = performance.now();
  try {
    const out = fn();
    const ms = performance.now() - t0;
    if (typeof out === 'string') record(name, 'pass', out, ms);
    else record(name, 'skip', out.skip, ms);
  } catch (err) {
    record(name, 'fail', err instanceof Error ? err.message : String(err), performance.now() - t0);
  }
  // Let the page repaint between tests.
  await new Promise((r) => setTimeout(r, 0));
}

function fail(msg: string): never {
  throw new Error(msg);
}

async function run(gl: WebGL2RenderingContext) {
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  report.env =
    `${navigator.userAgent}\nGPU as reported by the browser: ${gpu}` +
    (String(gpu).endsWith('or similar')
      ? '\n(Firefox hides the real card name for privacy and shows a similar model; about:support has the real one.)'
      : '');
  envEl.textContent = report.env;

  const renderer = new EscapeRenderer(gl);
  const base = defaultState();
  const palette = createPaletteTexture(gl, base.stops);

  const read = () => {
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  const checkGl = () => {
    const e = gl.getError();
    if (e !== gl.NO_ERROR) fail(`WebGL error 0x${e.toString(16)}`);
  };
  const distinctColors = (px: Uint8Array) => {
    const set = new Set<number>();
    for (let i = 0; i < px.length; i += 4) set.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
    return set.size;
  };

  const setup = (formula: FormulaKey, julia: boolean, coloring: Coloring, aa = 1) => {
    const view = julia ? JULIA_HOME : formulaInfo(formula).home;
    const params: EscapeParams = {
      formula,
      julia,
      c: [base.cRe, base.cIm],
      power: 3,
      maxIter: 200,
      aa,
      coloring,
      colorMap: 'linear',
      colorScale: 1 / 16,
      colorOffset: 0.37,
      insideColor: '#000000',
      edgeWidth: 2,
      trapShape: 'cross',
      trap: [0, 0],
      trapSize: 0.5,
      stripeDensity: 5,
    };
    return { params, center: [view.cx, view.cy] as [number, number], upp: unitsPerPixel(view, W, H) };
  };

  for (const f of FORMULAS) {
    for (const julia of [false, true]) {
      for (const coloring of Object.values(COLORINGS)) {
        const label = `${f.key} ${julia ? 'julia' : 'plane'} ${coloring}`;
        const { params, center, upp } = setup(f.key, julia, coloring);

        let direct: Uint8Array | null = null;
        await test(`render: ${label}`, () => {
          renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
          checkGl();
          direct = read();
          const n = distinctColors(direct);
          if (n < MIN_DISTINCT_COLORS) fail(`image looks blank (${n} distinct colors)`);
          return `${n} distinct colors`;
        });

        await test(`recolor matches render: ${label}`, () => {
          if (!direct) return { skip: 'direct render failed' };
          if (!renderer.canRecolor) return { skip: 'no float render targets (animation falls back to full redraws)' };
          renderer.renderValues(params, center, upp, W, H);
          renderer.recolor(params.insideColor, params.colorOffset, palette, W, H);
          checkGl();
          const px = read();
          let maxDiff = 0;
          let worst = 0;
          for (let i = 0; i < px.length; i++) {
            if (i % 4 === 3) continue;
            const d = Math.abs(px[i] - direct[i]);
            if (d > maxDiff) [maxDiff, worst] = [d, i >> 2];
          }
          if (maxDiff > RECOLOR_TOLERANCE)
            fail(`differs by ${maxDiff} at pixel (${worst % W}, ${Math.floor(worst / W)})`);
          return `max difference ${maxDiff}`;
        });
      }
    }
  }

  await test('anti-aliasing 3x3 renders', () => {
    const { params, center, upp } = setup('mandelbrot', false, 'smooth', 3);
    renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
    checkGl();
    const n = distinctColors(read());
    if (n < MIN_DISTINCT_COLORS) fail(`image looks blank (${n} distinct colors)`);
    return `${n} distinct colors`;
  });

  await test('sub-rectangle render (Julia preview) matches full render', () => {
    // Render the same 32x32 picture at the origin and offset inside the canvas.
    const { params, center } = setup('mandelbrot', true, 'smooth');
    const s = 32;
    const upp = (2 * JULIA_HOME.radius) / s;
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    renderer.render(params, center, upp, { x: 0, y: 0, w: s, h: s }, palette);
    renderer.render(params, center, upp, { x: W - s, y: H - s, w: s, h: s }, palette);
    checkGl();
    const a = new Uint8Array(s * s * 4);
    const b = new Uint8Array(s * s * 4);
    gl.readPixels(0, 0, s, s, gl.RGBA, gl.UNSIGNED_BYTE, a);
    gl.readPixels(W - s, H - s, s, s, gl.RGBA, gl.UNSIGNED_BYTE, b);
    let maxDiff = 0;
    for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]));
    if (maxDiff > RECOLOR_TOLERANCE) fail(`offset copy differs by ${maxDiff}`);
    return `max difference ${maxDiff}`;
  });
}

// ---------------------------------------------------------------- df64 precision

/** Same tolerance as tests/df64.test.ts: ~2^-44, far tighter than float32's ~6e-8. */
const DF_TOL = 6e-14;
const SIDE = 8; // 8x8 = 64 cases per pass

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

async function runPrecision(gl: WebGL2RenderingContext) {
  if (!gl.getExtension('EXT_color_buffer_float')) {
    await test('df64 precision', () => ({ skip: 'no float render targets to read results from' }));
    return;
  }
  const prog = createProgram(gl, FULLSCREEN_VS, resolveIncludes(df64TestSrc));
  const u = uniformGetter(gl, prog);
  const vao = gl.createVertexArray();

  const makeTex = (data: Float32Array | null) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, SIDE, SIDE, 0, gl.RGBA, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return t;
  };
  const outTex = makeTex(null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  /** Run one pass over 64 inputs (4 floats each); returns 64 x 4 output floats. */
  const runPass = (mode: number, inputs: number[][]) => {
    const inTex = makeTex(new Float32Array(inputs.flat()));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, SIDE, SIDE);
    gl.useProgram(prog);
    gl.uniform1f(u('u_one'), 1);
    gl.uniform1i(u('u_mode'), mode);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, inTex);
    gl.uniform1i(u('u_in'), 0);
    drawFullscreen(gl, vao);
    const out = new Float32Array(SIDE * SIDE * 4);
    gl.readPixels(0, 0, SIDE, SIDE, gl.RGBA, gl.FLOAT, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(inTex);
    const e = gl.getError();
    if (e !== gl.NO_ERROR) fail(`WebGL error 0x${e.toString(16)}`);
    return Array.from({ length: SIDE * SIDE }, (_, i) => [...out.slice(i * 4, i * 4 + 4)]);
  };

  const r = rng(12345);
  const pairs: [number, number][] = Array.from({ length: SIDE * SIDE }, () => [
    (r() * 4 - 2) * 10 ** Math.floor(r() * 6 - 3),
    (r() * 4 - 2) * 10 ** Math.floor(r() * 6 - 3),
  ]);
  const packed = pairs.map(([a, b]) => [...split64(a), ...split64(b)]);
  const num = (hi: number, lo: number) => hi + lo;
  const describe = (worst: number) =>
    `worst error ${worst.toExponential(1)} (needs < ${DF_TOL.toExponential(0)}; float32 alone ≈ 6e-8)`;

  await test('df64 precision: add and multiply', () => {
    const out = runPass(0, packed);
    let worst = 0;
    pairs.forEach(([a, b], i) => {
      const [sh, sl, ph, pl] = out[i];
      const scale = Math.max(Math.abs(a), Math.abs(b));
      worst = Math.max(worst, Math.abs(num(sh, sl) - (a + b)) / scale);
      worst = Math.max(worst, Math.abs(num(ph, pl) - a * b) / Math.abs(a * b));
    });
    if (!(worst < DF_TOL)) fail(describe(worst));
    return describe(worst);
  });

  await test('df64 precision: subtract and square', () => {
    const out = runPass(1, packed);
    let worst = 0;
    pairs.forEach(([a, b], i) => {
      const [dh, dl, qh, ql] = out[i];
      const scale = Math.max(Math.abs(a), Math.abs(b));
      worst = Math.max(worst, Math.abs(num(dh, dl) - (a - b)) / scale);
      worst = Math.max(worst, Math.abs(num(qh, ql) - a * a) / (a * a));
    });
    if (!(worst < DF_TOL)) fail(describe(worst));
    return describe(worst);
  });

  await test('df64 precision: deep-zoom Mandelbrot orbits (points 1e-12 apart)', () => {
    const cx = -0.7436438870371587;
    const cy = 0.131825904205312;
    const cs = Array.from({ length: SIDE * SIDE }, (_, i) => [cx + (i % SIDE) * 1e-12, cy + Math.floor(i / SIDE) * 1e-12]);
    const out = runPass(
      2,
      cs.map(([x, y]) => [...split64(x), ...split64(y)] as number[]),
    );
    let worst = 0;
    cs.forEach(([x0, y0], i) => {
      let x = 0;
      let y = 0;
      for (let k = 0; k < 50; k++) [x, y] = [x * x - y * y + x0, 2 * x * y + y0];
      const [xh, xl, yh, yl] = out[i];
      worst = Math.max(worst, Math.hypot(num(xh, xl) - x, num(yh, yl) - y));
    });
    const msg = `worst distance from the exact orbit ${worst.toExponential(1)} (needs < 1e-9)`;
    if (!(worst < 1e-9)) fail(msg);
    return msg;
  });
}

if (!maybeGl) {
  record('WebGL2 available', 'fail', 'this browser has no WebGL2', 0);
  finish();
} else {
  const gl = maybeGl;
  runPrecision(gl)
    .then(() => run(gl))
    .catch((err) => record('self-test crashed', 'fail', String(err), 0))
    .finally(finish);
}
