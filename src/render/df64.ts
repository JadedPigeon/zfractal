// Double-float ("df64") arithmetic in JS, rounding every step to float32 with
// Math.fround so it behaves exactly like the GPU version in df64.glsl. A DF is
// [hi, lo]: two float32 values whose sum carries about 48 bits of precision.
//
// Used to split doubles for the GPU (split64), and by the unit tests to check
// the algorithms. Algorithms: Dekker / Knuth error-free transformations, as in
// the classic "double-single" GPU technique.

export type DF = [number, number];

const f = Math.fround;

/** Split a JS double into the nearest float32 plus a float32 remainder. */
export function split64(x: number): DF {
  const hi = f(x);
  return [hi, f(x - hi)];
}

export function dfToNumber(a: DF): number {
  return a[0] + a[1];
}

/** a + b = s + e exactly (Knuth's two-sum). */
function twoSum(a: number, b: number): DF {
  const s = f(a + b);
  const v = f(s - a);
  const e = f(f(a - f(s - v)) + f(b - v));
  return [s, e];
}

/** Like twoSum, assuming |a| >= |b|. */
function quickTwoSum(a: number, b: number): DF {
  const s = f(a + b);
  return [s, f(b - f(s - a))];
}

/** Split a float32 into two halves of 12 significant bits each (Dekker). */
function split(a: number): DF {
  const t = f(4097 * a); // 4097 = 2^12 + 1
  const hi = f(t - f(t - a));
  return [hi, f(a - hi)];
}

/** a * b = p + e exactly. */
function twoProd(a: number, b: number): DF {
  const p = f(a * b);
  const [ah, al] = split(a);
  const [bh, bl] = split(b);
  const e = f(f(f(f(f(ah * bh) - p) + f(ah * bl)) + f(al * bh)) + f(al * bl));
  return [p, e];
}

export function dfAdd(a: DF, b: DF): DF {
  const [s, e0] = twoSum(a[0], b[0]);
  const [t, e1] = twoSum(a[1], b[1]);
  const [s1, e2] = quickTwoSum(s, f(e0 + t));
  return quickTwoSum(s1, f(e2 + e1));
}

export function dfSub(a: DF, b: DF): DF {
  return dfAdd(a, [-b[0], -b[1]]);
}

export function dfMul(a: DF, b: DF): DF {
  const [p, e] = twoProd(a[0], b[0]);
  return quickTwoSum(p, f(e + f(f(a[0] * b[1]) + f(a[1] * b[0]))));
}

export function dfSqr(a: DF): DF {
  return dfMul(a, a);
}
