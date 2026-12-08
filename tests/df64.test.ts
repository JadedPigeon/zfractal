// Double-float ("df64") arithmetic: two float32 values (hi + lo) acting as
// one number with ~48 bits of precision. The JS version in src/render/df64.ts
// rounds every operation to float32 exactly like the GPU does, so these tests
// check the algorithm itself; selftest.html checks the GPU's copy of it.

import { describe, expect, it } from 'vitest';
import { type DF, dfAdd, dfMul, dfSqr, dfSub, dfToNumber, split64 } from '../src/render/df64';

// Deterministic pseudo-random numbers so failures are reproducible.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** Relative error, measured against the larger of |expected| and 1e-300. */
const relErr = (got: number, want: number) => Math.abs(got - want) / Math.max(Math.abs(want), 1e-300);

/** About 2^-44: comfortably looser than df64's ~2^-48, far tighter than float32's 2^-24. */
const DF_TOL = 6e-14;

describe('split64', () => {
  it('stores a double as hi + lo float32 values', () => {
    for (const x of [Math.PI, -0.7436438870371587, 1 / 3, 1e-9 + 1, 123456.789012345]) {
      const [hi, lo] = split64(x);
      expect(Math.fround(hi)).toBe(hi);
      expect(Math.fround(lo)).toBe(lo);
      expect(relErr(hi + lo, x)).toBeLessThan(1e-14);
    }
  });
});

describe('df64 arithmetic matches 64-bit doubles', () => {
  const r = rng(12345);
  const cases: [number, number][] = Array.from({ length: 2000 }, () => [
    (r() * 4 - 2) * 10 ** Math.floor(r() * 6 - 3),
    (r() * 4 - 2) * 10 ** Math.floor(r() * 6 - 3),
  ]);

  it('add', () => {
    for (const [a, b] of cases) {
      const got = dfToNumber(dfAdd(split64(a), split64(b)));
      // Cancellation can make the result tiny; measure against the inputs' size.
      expect(Math.abs(got - (a + b)) / Math.max(Math.abs(a), Math.abs(b))).toBeLessThan(DF_TOL);
    }
  });

  it('subtract', () => {
    for (const [a, b] of cases) {
      const got = dfToNumber(dfSub(split64(a), split64(b)));
      expect(Math.abs(got - (a - b)) / Math.max(Math.abs(a), Math.abs(b))).toBeLessThan(DF_TOL);
    }
  });

  it('multiply', () => {
    for (const [a, b] of cases) {
      expect(relErr(dfToNumber(dfMul(split64(a), split64(b))), a * b)).toBeLessThan(DF_TOL);
    }
  });

  it('square', () => {
    for (const [a] of cases) {
      expect(relErr(dfToNumber(dfSqr(split64(a))), a * a)).toBeLessThan(DF_TOL);
    }
  });

  it('keeps a tiny difference that float32 loses entirely', () => {
    const one: DF = split64(1);
    const nearOne: DF = split64(1 + 1e-12);
    const d = dfToNumber(dfSub(nearOne, one));
    expect(relErr(d, 1e-12)).toBeLessThan(1e-3);
    // Plain float32 can't even tell the two apart.
    expect(Math.fround(1 + 1e-12) - Math.fround(1)).toBe(0);
  });
});

describe('a deep-zoom Mandelbrot orbit', () => {
  // Two neighboring pixels 1e-12 apart near Seahorse Valley: df64 must keep
  // them distinct and track the double-precision orbit closely.
  const cx = -0.7436438870371587;
  const cy = 0.1318259042053120;

  const orbitDouble = (x0: number, y0: number, n: number) => {
    let x = 0;
    let y = 0;
    for (let i = 0; i < n; i++) [x, y] = [x * x - y * y + x0, 2 * x * y + y0];
    return [x, y];
  };

  const orbitDf = (x0: number, y0: number, n: number) => {
    const c: [DF, DF] = [split64(x0), split64(y0)];
    let x: DF = [0, 0];
    let y: DF = [0, 0];
    for (let i = 0; i < n; i++) {
      const xx = dfSqr(x);
      const yy = dfSqr(y);
      const xy = dfMul(x, y);
      x = dfAdd(dfSub(xx, yy), c[0]);
      y = dfAdd(dfAdd(xy, xy), c[1]);
    }
    return [dfToNumber(x), dfToNumber(y)];
  };

  it('tracks the double orbit for 50 iterations', () => {
    const want = orbitDouble(cx, cy, 50);
    const got = orbitDf(cx, cy, 50);
    expect(Math.abs(got[0] - want[0])).toBeLessThan(1e-9);
    expect(Math.abs(got[1] - want[1])).toBeLessThan(1e-9);
  });

  it('tells apart points 1e-12 apart', () => {
    const a = orbitDf(cx, cy, 50);
    const b = orbitDf(cx + 1e-12, cy, 50);
    const wantA = orbitDouble(cx, cy, 50);
    const wantB = orbitDouble(cx + 1e-12, cy, 50);
    const gotGap = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const wantGap = Math.hypot(wantB[0] - wantA[0], wantB[1] - wantA[1]);
    expect(wantGap).toBeGreaterThan(0);
    expect(relErr(gotGap, wantGap)).toBeLessThan(0.05);
  });
});
