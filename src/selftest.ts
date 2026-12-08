// Self-test page (selftest.html): compiles and renders every shader variant
// on this machine's real GPU and checks that the different render paths
// agree. Results show on the page and are published on window.__selftest
// for the Playwright test in e2e/.

import {
  type Stop,
  createPaletteTexture,
  hexToRgb,
  paletteTextureData,
  presetStops,
  samplePalette,
} from './color/palette';
import {
  Accumulator,
  type ChaosSpec,
  type ToneSettings,
  samplePaletteData,
  toneMap,
  whitePoint,
} from './fractals/ifs/chaos';
import { type Drawing, FLOATS_PER_LINE, buildDrawing, lsystemPreset } from './fractals/lsystem/lsystem';
import { type LineParams, LineRenderer, PALETTE_SPAN } from './fractals/lsystem/lineRenderer';
import { ifsPreset } from './fractals/ifs/ifsMath';
import { IfsToneMapper, IfsView, type PixelView, newWorker } from './fractals/ifs/ifsView';
import type { JobRequest, WorkerMessage } from './fractals/ifs/job';
import { COLORINGS, type Coloring, defaultState } from './core/state';
import { unitsPerPixel } from './core/view';
import { DF_GUARDS, DF_TOL, ORBIT_TOL, probeDf64 } from './render/df64probe';
import { CostModel, renderImage } from './render/progressive';
import { compileFormula } from './formula/glsl';
import { type EscapeParams, EscapeRenderer, supportsDouble } from './fractals/escape/escapeRenderer';
import { ESCAPE_FORMULAS, type FormulaKey, JULIA_HOME, formulaInfo } from './fractals/formulas';
import { type Complex, newtonBasin, rootsOfUnity } from './fractals/newton/newtonMath';
import { type NewtonParams, NewtonRenderer } from './fractals/newton/newtonRenderer';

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
type Outcome = string | { skip: string };

async function test(name: string, fn: () => Outcome | Promise<Outcome>) {
  const t0 = performance.now();
  try {
    const out = await fn();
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

async function run(gl: WebGL2RenderingContext, dfGuard: number | null) {
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  report.env =
    `${navigator.userAgent}\nGPU as reported by the browser: ${gpu}` +
    (String(gpu).endsWith('or similar')
      ? '\n(Firefox hides the real card name for privacy and shows a similar model; about:support has the real one.)'
      : '');
  envEl.textContent = report.env;

  const renderer = new EscapeRenderer(gl);
  renderer.dfGuard = dfGuard;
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
  /** Pass if at most `allowed` (a fraction) of pixels differ noticeably. */
  const compareImages = (a: Uint8Array, b: Uint8Array, allowed: number) => {
    let differing = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k])));
      if (d > 8) differing++;
    }
    const share = differing / (W * H);
    const msg = `${(share * 100).toFixed(1)}% of pixels differ noticeably (allowed ${allowed * 100}%)`;
    if (share > allowed) fail(msg);
    return msg;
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
      double: false,
      custom: formula === 'custom' ? compileFormula('z^2 + c', '0') : null,
    };
    return { params, center: [view.cx, view.cy] as [number, number], upp: unitsPerPixel(view, W, H) };
  };

  for (const f of ESCAPE_FORMULAS) {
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

  // ---- double precision (df64) rendering
  const noDouble = { skip: 'no working df64 guard level on this GPU' };
  for (const f of ESCAPE_FORMULAS.filter((x) => supportsDouble(x.key))) {
    for (const julia of [false, true]) {
      for (const coloring of Object.values(COLORINGS)) {
        const label = `${f.key} ${julia ? 'julia' : 'plane'} ${coloring}`;
        await test(`double matches single when zoomed out: ${label}`, () => {
          if (dfGuard === null) return noDouble;
          const { params, center, upp } = setup(f.key, julia, coloring);
          renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
          const single = read();
          renderer.render({ ...params, double: true }, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
          checkGl();
          const dbl = read();
          // Chaotic edge pixels may legitimately differ; the bulk must match.
          // Exception: the Burning Ship has large regions of bounded but
          // chaotic orbits, and orbit traps color those by their path, which
          // any rounding change reshuffles. Plain JS shows the same: 7.6%
          // (plane) and 11.8% (Julia) of pixels change between 64-bit and
          // float32 math, almost all of them never escaping.
          const allowed = f.key === 'burningShip' && coloring === 'trap' ? 0.18 : 0.03;
          return compareImages(dbl, single, allowed);
        });
      }
    }
  }

  await test('double shows detail at 1e10x zoom where single is blocky', () => {
    if (dfGuard === null) return noDouble;
    const center: [number, number] = [-0.7436438870371587, 0.131825904205312];
    const upp = 3e-12;
    const { params } = setup('mandelbrot', false, 'smooth');
    const deep = { ...params, maxIter: 3000 };
    renderer.render(deep, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
    const nSingle = distinctColors(read());
    renderer.render({ ...deep, double: true }, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
    checkGl();
    const nDouble = distinctColors(read());
    const msg = `${nDouble} distinct colors in double vs ${nSingle} in single`;
    if (nDouble < 3 * nSingle || nDouble < 200) fail(msg);
    return msg;
  });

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

  for (const double of [false, true]) {
    const name = `banded render (export, sharpening) matches one-shot render, ${double ? 'double' : 'single'}`;
    await test(name, async () => {
      const { params, center, upp } = setup('mandelbrot', false, 'smooth', 2);
      params.double = double;
      if (double && !renderer.usesDouble(params)) return { skip: 'no working df64 on this GPU' };
      renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
      checkGl();
      const whole = read();
      // A tiny time budget forces many thin bands.
      let bands = 0;
      const image = await renderImage(gl, {
        width: W,
        height: H,
        draw: (frame, viewport) => renderer.render(params, center, upp, frame, palette, viewport),
        samplesPerPixel: params.aa * params.aa,
        cost: new CostModel(),
        targetMs: 0.01,
        onProgress: () => bands++,
      });
      checkGl();
      if (!image) fail('render was cancelled');
      if (bands < 3) fail(`expected several bands, got ${bands}`);
      // ImageData rows run top-down, GL rows bottom-up.
      let maxDiff = 0;
      for (let y = 0; y < H; y++) {
        for (let i = 0; i < W * 4; i++) {
          const a = whole[y * W * 4 + i];
          const b = image.data[(H - 1 - y) * W * 4 + i];
          maxDiff = Math.max(maxDiff, Math.abs(a - b));
        }
      }
      if (maxDiff > RECOLOR_TOLERANCE) fail(`banded image differs by up to ${maxDiff}`);
      return `${bands} bands, max difference ${maxDiff}`;
    });
  }

  // ---- Typed formulas
  // The built-in fractals, typed in, must give the same pictures. Distance
  // coloring checks the generated derivatives too.
  const typedTwins: [FormulaKey, string][] = [
    ['mandelbrot', 'z^2 + c'],
    // The same, through the product and quotient rules instead of the power rule.
    ['mandelbrot', 'z*z + c'],
    ['mandelbrot', 'z^2 (z + 2) / (z + 2) + c'], // (not z^3/z: that's 0/0 at the start, z = 0)
    ['burningShip', 'conj(abs(z)^2) + c'], // the app's upright (mirrored) ship
    ['tricorn', 'conj(z)^2 + c'],
  ];
  for (const [builtin, text] of typedTwins) {
    for (const julia of [false, true]) {
      for (const coloring of Object.values(COLORINGS)) {
        await test(`typed "${text}" matches ${builtin}: ${julia ? 'julia' : 'plane'} ${coloring}`, () => {
          const { params, center, upp } = setup(builtin, julia, coloring);
          renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
          const expected = read();
          const typed = { ...params, formula: 'custom' as const, custom: compileFormula(text, '0') };
          renderer.render(typed, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
          checkGl();
          return compareImages(read(), expected, 0.03);
        });
      }
    }
  }

  // Derivatives with respect to c: z^2 + 2c at half the scale is the same
  // picture as the Mandelbrot set, distance estimate included.
  for (const coloring of ['smooth', 'distance'] as const) {
    await test(`typed "z^2 + 2c" at half scale matches mandelbrot: ${coloring}`, () => {
      const { params, center, upp } = setup('mandelbrot', false, coloring);
      renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
      const expected = read();
      const typed = { ...params, formula: 'custom' as const, custom: compileFormula('z^2 + 2c', '0') };
      renderer.render(typed, [center[0] / 2, center[1] / 2], upp / 2, { x: 0, y: 0, w: W, h: H }, palette);
      checkGl();
      return compareImages(read(), expected, 0.03);
    });
  }

  // Starting value and its derivative: starting at z0 = c is the Mandelbrot
  // orbit one step ahead, so with one fewer iteration and the palette shifted
  // back one step it's the same picture.
  await test('typed start z0 = c matches mandelbrot one step ahead: distance', () => {
    const { params, center, upp } = setup('mandelbrot', false, 'distance');
    renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
    const expected = read();
    const typed = {
      ...params,
      formula: 'custom' as const,
      custom: compileFormula('z^2 + c', 'c'),
      maxIter: params.maxIter - 1,
      colorOffset: params.colorOffset + params.colorScale,
    };
    renderer.render(typed, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
    checkGl();
    return compareImages(read(), expected, 0.03);
  });

  // Every function and operator compiles and draws something.
  const everything = 'sin(z) + cos(c) - tan(z/4) * sinh(c) / cosh(z) + exp(-mag(z)) + log(c + 3) + sqrt(z) + abs(z)^2 + conj(z)^2.5 + re(z)*im(c) + z^c + 0.1i';
  for (const coloring of Object.values(COLORINGS)) {
    await test(`typed formula with every function renders: ${coloring}`, () => {
      const { params, center, upp } = setup('custom', false, coloring);
      params.custom = compileFormula(everything, 'c/2');
      renderer.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
      checkGl();
      const n = distinctColors(read());
      if (n < MIN_DISTINCT_COLORS) fail(`image looks blank (${n} distinct colors)`);
      return `${n} distinct colors`;
    });
  }

  // ---- Newton and Nova
  const newton = new NewtonRenderer(gl);
  const newtonSetup = (formula: 'newton' | 'nova', julia: boolean, coloring: NewtonParams['coloring']) => {
    const info = formulaInfo(formula);
    const view = julia && info.juliaHome ? info.juliaHome : info.home;
    const params: NewtonParams = {
      formula,
      julia,
      c: [0.2, 0.1],
      roots: rootsOfUnity(3),
      relax: [1, 0],
      maxIter: 200,
      aa: 1,
      coloring,
      colorScale: 1 / 16,
      colorOffset: 0,
      shading: 0.5,
      insideColor: '#000000',
    };
    return { params, center: [view.cx, view.cy] as Complex, upp: unitsPerPixel(view, W, H) };
  };

  const newtonCases = [
    ['newton', false, 'roots'],
    ['newton', false, 'iterations'],
    ['nova', false, 'iterations'],
    ['nova', true, 'iterations'],
  ] as const;
  for (const [formula, julia, coloring] of newtonCases) {
    for (const aa of [1, 3]) {
      await test(`render: ${formula} ${julia ? 'julia' : 'plane'} ${coloring}${aa > 1 ? ' AA 3x3' : ''}`, () => {
        const { params, center, upp } = newtonSetup(formula, julia, coloring);
        params.aa = aa;
        newton.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, palette);
        checkGl();
        const n = distinctColors(read());
        if (n < MIN_DISTINCT_COLORS) fail(`image looks blank (${n} distinct colors)`);
        return `${n} distinct colors`;
      });
    }
  }

  // Which root each pixel reaches, GPU vs the CPU reference (newtonMath.ts).
  // A rainbow palette gives every root a clearly different color. Pixels on
  // basin boundaries are chaotic, so a few may disagree between float32 and
  // float64; nearly all should match.
  const rainbowStops = presetStops('Rainbow')!;
  const rainbow = createPaletteTexture(gl, rainbowStops);
  const basinCases: [string, Complex[], Complex][] = [
    ['z³ − 1', rootsOfUnity(3), [1, 0]],
    [
      '5 scattered roots, a = 0.8 + 0.3i',
      [
        [0.9, 0.1],
        [-0.4, 0.8],
        [-0.7, -0.6],
        [0.3, -0.9],
        [0.05, 0.02],
      ],
      [0.8, 0.3],
    ],
  ];
  for (const [name, roots, relax] of basinCases) {
    await test(`Newton basins match CPU reference: ${name}`, () => {
      const { params, center, upp } = newtonSetup('newton', false, 'roots');
      Object.assign(params, { roots, relax, shading: 0 });
      newton.render(params, center, upp, { x: 0, y: 0, w: W, h: H }, rainbow);
      checkGl();
      const px = read();
      const colors = roots.map((_, k) => samplePalette(rainbowStops, k / roots.length));
      let agree = 0;
      for (let j = 0; j < H; j++) {
        for (let i = 0; i < W; i++) {
          // Pixel centers, as the shader samples them (rows bottom-up).
          const z: Complex = [center[0] + (i + 0.5 - W / 2) * upp, center[1] + (j + 0.5 - H / 2) * upp];
          const want = newtonBasin(z, roots, relax, params.maxIter).root;
          const o = (j * W + i) * 4;
          // Nearest root color; black means "never converged" (-1).
          let got = -1;
          let best = px[o] + px[o + 1] + px[o + 2];
          colors.forEach((c, k) => {
            const d = Math.abs(px[o] - c[0]) + Math.abs(px[o + 1] - c[1]) + Math.abs(px[o + 2] - c[2]);
            if (d < best) [best, got] = [d, k];
          });
          if (got === want) agree++;
        }
      }
      const frac = agree / (W * H);
      if (frac < 0.97) fail(`only ${(100 * frac).toFixed(1)}% of pixels reach the same root as the CPU`);
      return `${(100 * frac).toFixed(1)}% of pixels agree`;
    });
  }

  await runIfs(gl, base.stops, palette, read, checkGl);
  await runLsystem(gl, base.stops, palette, read, checkGl);
}

// ---------------------------------------------------------------- L-systems

/**
 * CPU version of lines.vert/frag: each line is a rectangle around it (square
 * caps), alpha-blended in order over the background. Rows bottom-up.
 */
function cpuLines(
  d: Drawing,
  p: LineParams,
  center: [number, number],
  upp: number,
  w: number,
  h: number,
  paletteData: Uint8Array,
): Float64Array {
  const bg = hexToRgb(p.background);
  const img = new Float64Array(w * h * 3);
  for (let i = 0; i < w * h; i++) img.set(bg, 3 * i);
  const core = Math.max(p.halfWidth, 0.5);
  const outer = core + 0.5;
  const fade = Math.min(1, 2 * p.halfWidth);
  for (let k = 0; k < d.count; k++) {
    const o = FLOATS_PER_LINE * k;
    // Ends in pixels from the frame's middle.
    const [x0, y0] = [(d.lines[o] - center[0]) / upp, (d.lines[o + 1] - center[1]) / upp];
    const [x1, y1] = [(d.lines[o + 2] - center[0]) / upp, (d.lines[o + 3] - center[1]) / upp];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const [dx, dy] = len > 0 ? [(x1 - x0) / len, (y1 - y0) / len] : [1, 0];
    const t = PALETTE_SPAN * d.lines[o + (p.coloring === 'path' ? 4 : 5)] + p.offset;
    const color = samplePaletteData(paletteData, t);
    const r = outer + core;
    const xs = [Math.floor(Math.min(x0, x1) - r + w / 2), Math.ceil(Math.max(x0, x1) + r + w / 2)];
    const ys = [Math.floor(Math.min(y0, y1) - r + h / 2), Math.ceil(Math.max(y0, y1) + r + h / 2)];
    for (let py = Math.max(0, ys[0]); py < Math.min(h, ys[1]); py++) {
      for (let px = Math.max(0, xs[0]); px < Math.min(w, xs[1]); px++) {
        const qx = px + 0.5 - w / 2 - x0;
        const qy = py + 0.5 - h / 2 - y0;
        const along = qx * dx + qy * dy;
        const across = Math.abs(-qx * dy + qy * dx);
        if (along < -core || along > len + core || across > outer) continue;
        const a = Math.min(1, Math.max(0, core + 0.5 - across)) * fade;
        const i = 3 * (py * w + px);
        for (let c = 0; c < 3; c++) img[i + c] = img[i + c] * (1 - a) + color[c] * a;
      }
    }
  }
  return img;
}

async function runLsystem(
  gl: WebGL2RenderingContext,
  stops: Stop[],
  palette: WebGLTexture,
  read: () => Uint8Array,
  checkGl: () => void,
) {
  const paletteData = paletteTextureData(stops);
  const lines = new LineRenderer(gl);
  const frame = { x: 0, y: 0, w: W, h: H };
  const homeUpp = 2.16 / H;

  const cases: [string, string, number, LineParams, [number, number], number][] = [
    ['Koch snowflake, colored along the path', 'Koch snowflake', 3,
      { halfWidth: 0.75, coloring: 'path', offset: 0.25, background: '#140a28' }, [0, 0], homeUpp],
    ['fractal plant, thin lines colored by branch', 'Fractal plant', 4,
      { halfWidth: 0.3, coloring: 'branch', offset: 0, background: '#000000' }, [0, 0], homeUpp],
    ['Hilbert curve, wide lines, zoomed and panned', 'Hilbert curve', 3,
      { halfWidth: 2, coloring: 'path', offset: 0.6, background: '#203040' }, [0.3, -0.2], homeUpp / 4],
  ];
  for (const [name, preset, depth, p, center, upp] of cases) {
    await test(`L-system lines on the GPU match the CPU version: ${name}`, () => {
      const d = buildDrawing({ ...lsystemPreset(preset)!, depth }, 1e6);
      lines.setDrawing(d);
      lines.render(p, center, upp, frame, palette);
      checkGl();
      const gpu = read();
      const cpu = cpuLines(d, p, center, upp, W, H, paletteData);
      // Rounding (8-bit blending at joints) and pixels right on an edge may differ a little.
      let off = 0;
      let lit = 0;
      const bg = hexToRgb(p.background);
      for (let i = 0; i < W * H; i++) {
        const diff = Math.max(...[0, 1, 2].map((c) => Math.abs(gpu[4 * i + c] - cpu[3 * i + c])));
        if (diff > 4) off++;
        if ([0, 1, 2].some((c) => Math.abs(cpu[3 * i + c] - bg[c]) > 4)) lit++;
      }
      if (lit < 0.03 * W * H) fail(`reference picture is nearly empty (${lit} pixels)`);
      if (off > 0.02 * lit) fail(`${off} of ${lit} drawn pixels differ by more than 4`);
      return `${d.count} lines; ${off} of ${lit} drawn pixels differ by more than 4`;
    });
  }

  await test('L-system export bands (shifted frames) match one full draw', () => {
    const d = buildDrawing(lsystemPreset('Heighway dragon')!, 1e6);
    const p: LineParams = { halfWidth: 1, coloring: 'path', offset: 0.1, background: '#101010' };
    lines.setDrawing(d);
    lines.render(p, [0, 0], homeUpp, frame, palette);
    const whole = read();
    // Like renderImage: each band's rows land at the bottom of the target.
    let worst = 0;
    const BAND = 20;
    for (let y = 0; y < H; y += BAND) {
      const rows = Math.min(BAND, H - y);
      lines.render(p, [0, 0], homeUpp, { x: 0, y: -y, w: W, h: H }, palette, { x: 0, y: 0, w: W, h: rows });
      const band = read();
      for (let i = 0; i < W * rows * 4; i++) worst = Math.max(worst, Math.abs(band[i] - whole[y * W * 4 + i]));
    }
    checkGl();
    if (worst > 1) fail(`bands differ from the full picture by up to ${worst}`);
    return `max difference ${worst}`;
  });

  await test('L-system: a million lines build and draw', () => {
    const t0 = performance.now();
    const d = buildDrawing({ ...lsystemPreset('Koch snowflake')!, depth: 30 }, 1e6);
    const t1 = performance.now();
    lines.setDrawing(d);
    lines.render({ halfWidth: 0.75, coloring: 'path', offset: 0, background: '#000000' }, [0, 0], homeUpp, frame, palette);
    read();
    checkGl();
    const t2 = performance.now();
    if (d.count < 500_000 || d.count > 1e6) fail(`drew ${d.count} lines`);
    return `${d.count.toLocaleString('en-US')} lines (depth ${d.depth}): built in ${(t1 - t0).toFixed(0)} ms, drawn in ${(t2 - t1).toFixed(0)} ms`;
  });
}

// ---------------------------------------------------------------- IFS

/** Max per-channel difference allowed between the GPU tone map and the CPU one. */
const TONE_TOLERANCE = 3;

async function runIfs(
  gl: WebGL2RenderingContext,
  stops: Stop[],
  palette: WebGLTexture,
  read: () => Uint8Array,
  checkGl: () => void,
) {
  const paletteData = paletteTextureData(stops);
  const tone = new IfsToneMapper(gl);
  const fern = ifsPreset('Barnsley fern')!;
  const spec = (over: Partial<ChaosSpec> = {}): ChaosSpec => ({
    maps: fern.maps,
    autoWeights: fern.auto,
    colorSpeed: 0.5,
    cx: 0,
    cy: 0,
    upp: 2.2 / H,
    width: W,
    height: H,
    seed: 1,
    ...over,
  });
  const accumulate = (s: ChaosSpec, points: number) => {
    const a = new Accumulator(s);
    a.run(points);
    return a.acc;
  };
  const pixelView = (s: ChaosSpec): PixelView => ({ cx: s.cx, cy: s.cy, upp: s.upp, width: s.width, height: s.height });
  /** GPU picture (rows bottom-up) vs CPU picture (rows top-down): worst channel difference. */
  const maxDiff = (gpu: Uint8Array, cpu: Uint8ClampedArray) => {
    let worst = 0;
    let at = 0;
    for (let y = 0; y < H; y++) {
      for (let i = 0; i < W * 4; i++) {
        if (i % 4 === 3) continue;
        const d = Math.abs(gpu[y * W * 4 + i] - cpu[(H - 1 - y) * W * 4 + i]);
        if (d > worst) [worst, at] = [d, y * W + (i >> 2)];
      }
    }
    return { worst, where: `(${at % W}, ${Math.floor(at / W)})` };
  };
  const toneCases: [string, ToneSettings, number][] = [
    ['plain', { brightness: 1, gamma: 1, offset: 0, background: [0, 0, 0] }, 400_000],
    ['gamma 2.2, offset 0.3', { brightness: 1, gamma: 2.2, offset: 0.3, background: [0, 0, 0] }, 400_000],
    ['brightness 1.6, gray background', { brightness: 1.6, gamma: 1.5, offset: 0.7, background: [90, 60, 30] }, 400_000],
    ['sparse early frame, gamma 3', { brightness: 0.8, gamma: 3, offset: 0, background: [20, 20, 40] }, 3_000],
  ];
  for (const [name, t, points] of toneCases) {
    await test(`IFS tone map on the GPU matches the CPU (export) version: ${name}`, () => {
      const s = spec();
      const acc = accumulate(s, points);
      const white = whitePoint(acc);
      tone.upload(acc, W, H);
      tone.draw(pixelView(s), pixelView(s), white, t, palette, { x: 0, y: 0, w: W, h: H });
      checkGl();
      const { worst, where } = maxDiff(read(), toneMap(acc, W, H, white, t, paletteData));
      if (worst > TONE_TOLERANCE) fail(`differs by ${worst} at pixel ${where} (allowed ${TONE_TOLERANCE})`);
      return `max difference ${worst}`;
    });
  }

  await test('IFS frame shown after a pan lines up with the moved view', () => {
    // A frame computed at one view, shown 13 pixels left and 7 up of it,
    // must be the CPU picture shifted, with background where it has no data.
    const t: ToneSettings = { brightness: 1, gamma: 1.5, offset: 0.2, background: [40, 0, 0] };
    const s = spec();
    const acc = accumulate(s, 400_000);
    const white = whitePoint(acc);
    const [dx, dy] = [13, 7];
    const moved = { ...pixelView(s), cx: s.cx - dx * s.upp, cy: s.cy + dy * s.upp };
    tone.upload(acc, W, H);
    tone.draw(pixelView(s), moved, white, t, palette, { x: 0, y: 0, w: W, h: H });
    checkGl();
    const gpu = read();
    const cpu = toneMap(acc, W, H, white, t, paletteData);
    let worst = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // Screen pixel (x, y), rows bottom-up, shows frame pixel (x - dx, y + dy).
        const fx = x - dx;
        const fy = y + dy;
        const want = fx >= 0 && fy < H ? cpu.subarray(((H - 1 - fy) * W + fx) * 4) : t.background;
        for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(gpu[(y * W + x) * 4 + k] - want[k]));
      }
    }
    if (worst > TONE_TOLERANCE) fail(`shifted picture differs by up to ${worst}`);
    return `max difference ${worst}`;
  });

  await test('IFS half-size draft is stretched in place, blending neighboring pixels', () => {
    // CPU reference for the stretch: screen pixel x (center x + 0.5) sits at
    // half-size position (x + 0.5) / 2; counts are blended between the two
    // nearest half-size pixel centers in each direction (none past the edge).
    const t: ToneSettings = { brightness: 1, gamma: 1.5, offset: 0.1, background: [0, 0, 30] };
    const full = spec();
    const [hw, hh] = [W / 2, H / 2];
    const half = spec({ width: hw, height: hh, upp: full.upp * 2 });
    const acc = accumulate(half, 400_000);
    const white = whitePoint(acc);
    const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || i >= hw || j >= hh ? 0 : acc[2 * (j * hw + i) + k]);
    const want = new Float32Array(2 * W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / 2 - 0.5;
        const v = (y + 0.5) / 2 - 0.5;
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const [fu, fv] = [u - i, v - j];
        for (let k = 0; k < 2; k++) {
          want[2 * (y * W + x) + k] =
            (1 - fv) * ((1 - fu) * at(i, j, k) + fu * at(i + 1, j, k)) + fv * ((1 - fu) * at(i, j + 1, k) + fu * at(i + 1, j + 1, k));
        }
      }
    }
    tone.upload(acc, hw, hh);
    tone.draw(pixelView(half), pixelView(full), white, t, palette, { x: 0, y: 0, w: W, h: H });
    checkGl();
    const { worst, where } = maxDiff(read(), toneMap(want, W, H, white, t, paletteData));
    if (worst > TONE_TOLERANCE) fail(`differs by ${worst} at pixel ${where}`);
    return `max difference ${worst}`;
  });

  /** Run one job in a fresh worker and collect its messages until it's done. */
  const runWorker = (req: JobRequest) =>
    new Promise<WorkerMessage[]>((resolve, reject) => {
      const worker = newWorker();
      const msgs: WorkerMessage[] = [];
      const timer = setTimeout(() => {
        worker.terminate();
        reject(new Error('worker timed out'));
      }, 20_000);
      worker.onerror = (e) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(`worker failed: ${e.message}`));
      };
      worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
        const m = e.data;
        msgs.push(m);
        if (m.type === 'error' || ('done' in m && m.done)) {
          clearTimeout(timer);
          worker.terminate();
          if (m.type === 'error') reject(new Error(m.message));
          else resolve(msgs);
        }
      };
      worker.postMessage(req);
    });

  await test('IFS worker computes the same counts as the main thread', async () => {
    const s = spec();
    const msgs = await runWorker({ type: 'job', id: 3, mode: 'full', spec: s, points: 1_000_000 });
    const last = msgs.at(-1)!;
    if (last.type !== 'frame') fail(`expected a frame, got ${last.type}`);
    const want = accumulate(s, 1_000_000);
    if (last.width !== W || last.height !== H) fail(`frame is ${last.width}x${last.height}`);
    let differ = 0;
    for (let i = 0; i < want.length; i++) if (last.acc[i] !== want[i]) differ++;
    if (differ) fail(`${differ} of ${want.length} values differ`);
    return `${last.points} points, identical`;
  });

  await test('IFS export (worker, CPU colors) matches the screen (GPU colors)', async () => {
    const t: ToneSettings = { brightness: 1.2, gamma: 2, offset: 0.4, background: [10, 30, 50] };
    const s = spec({ maps: ifsPreset('Heighway dragon')!.maps, autoWeights: true });
    // Enough points to take several slices of work on any machine, so
    // progress gets reported along the way.
    const points = 6_000_000;
    const msgs = await runWorker({ type: 'job', id: 4, mode: 'export', spec: s, tone: t, palette: paletteData, points });
    const last = msgs.at(-1)!;
    if (last.type !== 'image') fail(`expected an image, got ${last.type}`);
    const progress = msgs.flatMap((m) => (m.type === 'progress' ? [m.progress] : []));
    if (progress.length < 3) fail(`only ${progress.length} progress reports`);
    if (progress.some((p, i) => i > 0 && p < progress[i - 1])) fail(`progress went backwards: ${progress.join(', ')}`);
    const acc = accumulate(s, points);
    tone.upload(acc, W, H);
    tone.draw(pixelView(s), pixelView(s), whitePoint(acc), t, palette, { x: 0, y: 0, w: W, h: H });
    checkGl();
    const { worst, where } = maxDiff(read(), last.rgba);
    if (worst > TONE_TOLERANCE) fail(`differs by ${worst} at pixel ${where}`);
    return `max difference ${worst}, ${progress.length} progress reports`;
  });

  await test('IFS view: a quick draft first, then a full picture that finishes by itself', async () => {
    let frames = 0;
    let error = '';
    const view = new IfsView(gl, () => frames++, (m) => (error = m));
    const s = spec({ maps: ifsPreset('Sierpinski triangle')!.maps, autoWeights: true });
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const t0 = performance.now();
      while (!ok()) {
        if (error) fail(error);
        if (performance.now() - t0 > ms) fail(`timed out waiting for ${what} (status ${JSON.stringify(view.status())})`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    view.request(s);
    await waitFor('the draft', () => frames > 0, 5000);
    const draft = view.status().phase;
    if (draft !== 'draft') fail(`first frame was "${draft}", expected a draft`);
    view.settle();
    const t0 = performance.now();
    await waitFor('the full picture', () => view.status().phase === 'finished', 15_000);
    const secs = (performance.now() - t0) / 1000;
    // Asking for the same picture again starts nothing new.
    const before = frames;
    view.request(s);
    view.settle();
    await new Promise((r) => setTimeout(r, 300));
    if (frames !== before || view.busy) fail('asking again for a finished picture recomputed it');
    view.present(pixelView(s), { brightness: 1, gamma: 1, offset: 0, background: [0, 0, 0] }, palette);
    checkGl();
    const px = read();
    let lit = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 30) lit++;
    const points = view.status().points;
    view.stop();
    if (lit < 0.1 * W * H) fail(`picture looks empty (${lit} lit pixels)`);
    return `${frames} frames, finished after ${secs.toFixed(1)} s with ${(points / 1e6).toFixed(1)}M points`;
  });
}

// ---------------------------------------------------------------- df64 precision

/**
 * Try every df64 guard level (see df64.glsl). A level that doesn't work here
 * is reported as SKIP, not FAIL: the app only needs one that does.
 */
async function runPrecision(gl: WebGL2RenderingContext): Promise<number | null> {
  if (!gl.getExtension('EXT_color_buffer_float')) {
    await test('df64 precision', () => ({ skip: 'no float render targets to read results from' }));
    return null;
  }
  const working: number[] = [];
  for (const guard of DF_GUARDS) {
    await test(`df64 precision, guard level ${guard}`, () => {
      const r = probeDf64(gl, guard);
      const detail =
        `add/mul ${r.addMul.toExponential(1)}, sub/sqr ${r.subSqr.toExponential(1)} ` +
        `(need < ${DF_TOL.toExponential(0)}); orbit ${r.orbit.toExponential(1)} ` +
        `(need < ${ORBIT_TOL.toExponential(0)}). float32 alone ≈ 6e-8`;
      if (!r.ok) return { skip: `doesn't work on this GPU: ${detail}` };
      working.push(guard);
      return detail;
    });
  }
  // Same preference as the app's pickDfGuard: level 1, else level 2.
  const chosen = [1, 2].find((g) => working.includes(g)) ?? null;
  await test('df64 precision: a usable guard level works (deep zoom available)', () => {
    if (chosen === null) fail('no usable guard level gives double-float precision here; zoom stops at ~1e5x');
    return `the app will use guard level ${chosen}`;
  });
  return chosen;
}

if (!maybeGl) {
  record('WebGL2 available', 'fail', 'this browser has no WebGL2', 0);
  finish();
} else {
  const gl = maybeGl;
  runPrecision(gl)
    .then((guard) => run(gl, guard))
    .catch((err) => record('self-test crashed', 'fail', String(err), 0))
    .finally(finish);
}
