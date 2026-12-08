// The chaos game and the "flame-lite" look, as plain code (no DOM, no GPU):
// the Web Worker runs it, the export uses its CPU tone map, and the tests
// and self-test page use both as references.
//
// Each step picks a map at random, moves the point, and blends the point's
// color coordinate toward that map's own (so regions inherit the colors of
// the maps that made them). Every pixel counts its hits and sums their
// colors. The picture is then a log tone map of the hit counts: brightness
// follows log(hits), scaled so the brightest pixels (a high percentile, not
// the single hottest one) are white.

import { type IfsMap, pickTable, probabilities } from './ifsMath';

/** Everything the chaos game needs, in plain numbers (sent to the worker). */
export interface ChaosSpec {
  maps: IfsMap[];
  autoWeights: boolean;
  /** 0..1: how far each step moves the color toward the map's color. */
  colorSpeed: number;
  /** Center of the image, in frame coordinates. */
  cx: number;
  cy: number;
  /** Frame units per pixel. */
  upp: number;
  width: number;
  height: number;
  seed: number;
}

/** Palette position of map k out of n. */
export const mapColor = (k: number, n: number) => k / n;

/** Steps taken before plotting, so the point is on the attractor first. */
const BURN_IN = 100;
/** A point this far out means some map blew up; start over from the origin. */
const DIVERGED = 1e9;

/**
 * Hit counts and color sums for every pixel, interleaved: acc[2i] is pixel
 * i's hit count, acc[2i + 1] the sum of its colors. Rows run bottom-up (row
 * 0 is the bottom, as in WebGL), so it uploads to a texture as is.
 */
export class Accumulator {
  readonly acc: Float32Array;
  /** Steps taken (plotted or not). */
  points = 0;
  /** Steps that landed inside the image. */
  hits = 0;

  private x = 0;
  private y = 0;
  private color = 0;
  private rng: number;
  private skip = BURN_IN;
  private table: Uint8Array;
  private coef: Float64Array;

  constructor(readonly spec: ChaosSpec) {
    this.acc = new Float32Array(2 * spec.width * spec.height);
    // xorshift32 needs a nonzero state.
    this.rng = spec.seed | 0 || 1;
    this.table = pickTable(probabilities(spec.maps, spec.autoWeights));
    // Per map: a, b, c, d, e, f, s·color, in one flat array for speed.
    const n = spec.maps.length;
    const s = Math.min(1, Math.max(0, spec.colorSpeed));
    this.coef = new Float64Array(8 * n);
    spec.maps.forEach((m, k) => {
      this.coef.set([m.a, m.b, m.c, m.d, m.e, m.f, s * mapColor(k, n)], 8 * k);
    });
  }

  /** Take `n` steps of the chaos game. */
  run(n: number): void {
    const { acc, table, coef } = this;
    const { width: w, height: h, upp, cx, cy } = this.spec;
    const keep = 1 - Math.min(1, Math.max(0, this.spec.colorSpeed));
    const inv = 1 / upp;
    const x0 = cx - (w / 2) * upp;
    const y0 = cy - (h / 2) * upp;
    let { x, y, color, rng, skip } = this;
    let hits = 0;
    for (let i = 0; i < n; i++) {
      rng ^= rng << 13;
      rng ^= rng >>> 17;
      rng ^= rng << 5;
      const k = table[rng >>> 20] << 3;
      const nx = coef[k] * x + coef[k + 1] * y + coef[k + 4];
      y = coef[k + 2] * x + coef[k + 3] * y + coef[k + 5];
      x = nx;
      color = color * keep + coef[k + 6];
      if (skip > 0) {
        skip--;
        continue;
      }
      const px = (x - x0) * inv;
      const py = (y - y0) * inv;
      if (px >= 0 && px < w && py >= 0 && py < h) {
        const at = 2 * ((py | 0) * w + (px | 0));
        acc[at] += 1;
        acc[at + 1] += color;
        hits++;
      }
    }
    // A map that stretches can throw the point off to infinity (or NaN,
    // which never plots); restart from the origin.
    if (!(Math.abs(x) < DIVERGED && Math.abs(y) < DIVERGED)) {
      x = y = color = 0;
      skip = BURN_IN;
    }
    Object.assign(this, { x, y, color, rng, skip });
    this.points += n;
    this.hits += hits;
  }
}

// ---------------------------------------------------------------- tone map

/** Share of lit pixels allowed to be brighter than the white point. */
export const WHITE_PERCENTILE = 0.995;

/**
 * The hit count that counts as full brightness: the WHITE_PERCENTILE
 * percentile of the lit pixels' counts (to within 1/8 octave), so a few
 * very hot pixels don't make everything else dim. At least 1.
 */
export function whitePoint(acc: Float32Array): number {
  // A float32's exponent and top 3 mantissa bits bucket counts by 1/8 octave.
  const bits = new Int32Array(acc.buffer, acc.byteOffset, acc.length);
  const hist = new Uint32Array(2048);
  let lit = 0;
  for (let i = 0; i < acc.length; i += 2) {
    if (acc[i] > 0) {
      hist[bits[i] >> 20]++;
      lit++;
    }
  }
  if (lit === 0) return 1;
  const want = lit * WHITE_PERCENTILE;
  let seen = 0;
  for (let b = 0; b < hist.length; b++) {
    if (seen + hist[b] >= want) {
      // Interpolate within the bucket, so the white point moves smoothly as
      // points pile up instead of jumping by whole buckets.
      const lo = 2 ** ((b >> 3) - 127) * (1 + (b & 7) / 8);
      const hi = 2 ** ((b >> 3) - 127) * (1 + ((b & 7) + 1) / 8);
      return Math.max(1, lo + ((hi - lo) * (want - seen)) / hist[b]);
    }
    seen += hist[b];
  }
  return 1;
}

/**
 * Dynamic range of the tone map: a pixel at 1/RANGE of the white point's
 * density still shows faintly (about a tenth of full brightness).
 */
export const RANGE = 1000;
const LOG_RANGE = Math.log1p(RANGE);

/**
 * Log brightness 0..1 (before the user's settings) of a pixel with `hits`
 * hits. It depends on density relative to the white point, not on raw
 * counts, so the picture looks the same however many points were drawn,
 * only less grainy. Mirrored by ifs.frag.glsl.
 */
export function logLevel(hits: number, white: number): number {
  return hits > 0 ? Math.min(1, Math.log1p((RANGE * hits) / white) / LOG_RANGE) : 0;
}

/** Display settings for the tone map (none of them need a new chaos game). */
export interface ToneSettings {
  /** Multiplies the log brightness before clamping. */
  brightness: number;
  /** Brightness is raised to 1/gamma: higher lifts the faint parts. */
  gamma: number;
  /** Palette shift, 0..1. */
  offset: number;
  /** Background color, 0..255. */
  background: [number, number, number];
}

/** Brightness 0..1 for a pixel with `hits` hits. Mirrored by ifs.frag.glsl. */
export function brightnessOf(hits: number, white: number, t: Pick<ToneSettings, 'brightness' | 'gamma'>): number {
  if (hits <= 0) return 0;
  return Math.min(1, Math.max(0, logLevel(hits, white) * t.brightness)) ** (1 / t.gamma);
}

/**
 * Sample a palette texture's data (RGBA8, `size` texels, wrapping) the way
 * the GPU does with linear filtering: texel centers at (i + 0.5) / size.
 */
export function samplePaletteData(data: Uint8Array, t: number): [number, number, number] {
  const size = data.length / 4;
  const u = (t - Math.floor(t)) * size - 0.5;
  const i0 = Math.floor(u);
  const f = u - i0;
  const a = (((i0 % size) + size) % size) * 4;
  const b = (((i0 + 1) % size) + size) % size * 4;
  return [0, 1, 2].map((k) => data[a + k] * (1 - f) + data[b + k] * f) as [number, number, number];
}

/**
 * The finished picture on the CPU: top-down RGBA rows (as ImageData wants),
 * from bottom-up accumulator rows. Used for PNG export and as the reference
 * for the GPU tone map.
 */
export function toneMap(
  acc: Float32Array,
  width: number,
  height: number,
  white: number,
  t: ToneSettings,
  palette: Uint8Array,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(width * height * 4);
  const [br, bg, bb] = t.background;
  for (let row = 0; row < height; row++) {
    const src = row * width;
    const dst = (height - 1 - row) * width;
    for (let i = 0; i < width; i++) {
      const n = acc[2 * (src + i)];
      const o = 4 * (dst + i);
      out[o + 3] = 255;
      const a = brightnessOf(n, white, t);
      if (a === 0) {
        out[o] = br;
        out[o + 1] = bg;
        out[o + 2] = bb;
        continue;
      }
      const [r, g, b] = samplePaletteData(palette, acc[2 * (src + i) + 1] / n + t.offset);
      out[o] = br + (r - br) * a;
      out[o + 1] = bg + (g - bg) * a;
      out[o + 2] = bb + (b - bb) * a;
    }
  }
  return out;
}

// ---------------------------------------------------------------- convergence

/**
 * Tracks how much the picture still changes between snapshots. Each pixel's
 * log brightness (before the user's brightness and gamma) is kept at 16-bit
 * precision; the change is the mean absolute difference over pixels lit in
 * either snapshot, on a 0..1 scale.
 */
export class ChangeMeter {
  private prev: Uint16Array;
  private first = true;

  constructor(pixels: number) {
    this.prev = new Uint16Array(pixels);
  }

  /** Change since the previous call (Infinity on the first). */
  update(acc: Float32Array, white: number): number {
    const { prev } = this;
    let sum = 0;
    let lit = 0;
    for (let i = 0, j = 0; j < prev.length; i += 2, j++) {
      const n = acc[i];
      const v = n > 0 ? Math.round(65535 * logLevel(n, white)) : 0;
      const p = prev[j];
      if (v > 0 || p > 0) {
        sum += Math.abs(v - p);
        lit++;
      }
      prev[j] = v;
    }
    const was = this.first;
    this.first = false;
    if (was) return Infinity;
    return lit > 0 ? sum / lit / 65535 : 0;
  }
}

/** Mean change per snapshot below which the picture counts as finished. */
export const CONVERGED = 0.004;
