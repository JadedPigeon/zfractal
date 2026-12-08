// Newton's method on a polynomial given by its roots, p(z) = (z - r1)...(z - rn).
// Since p'/p = sum of 1/(z - rk), one Newton step is
//     z  <-  z - a / sum(1/(z - rk))
// with relaxation a (a = 1 is plain Newton). Nova adds c after each step.
// This JS version mirrors newton.frag.glsl; tests and the self-test page
// use it as a reference.

export type Complex = [number, number];

export const MAX_ROOTS = 8;
export const MIN_ROOTS = 2;
/** Squared distance to a root that counts as arrived. Matches the shader. */
export const CONVERGED2 = 1e-9;

/** The n-th roots of unity: roots of z^n - 1. */
export function rootsOfUnity(n: number): Complex[] {
  return Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    // Round away float noise like cos(pi/2) = 6e-17 to keep links tidy
    // (adding 0 turns -0 into 0).
    const r = (x: number) => Math.round(x * 1e12) / 1e12 + 0;
    return [r(Math.cos(a)), r(Math.sin(a))] as Complex;
  });
}

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/** Preset polynomials z^n - 1 by label. */
export const ROOT_PRESETS: Record<string, Complex[]> = Object.fromEntries(
  Array.from({ length: MAX_ROOTS - 1 }, (_, i) => {
    const n = i + 2;
    return [`z${SUPERSCRIPTS[n]} − 1`, rootsOfUnity(n)];
  }),
);

/** "x,y;x,y;..." for the URL. */
export function encodeRoots(roots: Complex[]): string {
  return roots.map(([x, y]) => `${x},${y}`).join(';');
}

/** Parse encodeRoots output; null if malformed or the count is out of range. */
export function decodeRoots(s: string): Complex[] | null {
  const parts = s.split(';');
  if (parts.length < MIN_ROOTS || parts.length > MAX_ROOTS) return null;
  const roots: Complex[] = [];
  for (const p of parts) {
    const xy = p.split(',');
    if (xy.length !== 2 || xy.some((v) => v.trim() === '')) return null;
    const [x, y] = xy.map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    roots.push([x, y]);
  }
  return roots;
}

export interface NewtonResult {
  /** Index of the root reached, or -1 if none within maxIter. */
  root: number;
  /** Steps taken until within CONVERGED2 of the root. */
  iterations: number;
}

/** Run Newton's method from z0 (the CPU reference for the shader's Newton mode). */
export function newtonBasin(z0: Complex, roots: Complex[], relax: Complex, maxIter: number): NewtonResult {
  let [x, y] = z0;
  for (let i = 0; i < maxIter; i++) {
    let sx = 0;
    let sy = 0;
    let best = Infinity;
    let which = -1;
    for (let k = 0; k < roots.length; k++) {
      const dx = x - roots[k][0];
      const dy = y - roots[k][1];
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        which = k;
      }
      // 1/d = conj(d)/|d|^2
      sx += dx / d2;
      sy -= dy / d2;
    }
    if (best < CONVERGED2) return { root: which, iterations: i };
    // step = a / s = a * conj(s)/|s|^2
    const s2 = sx * sx + sy * sy;
    const qx = sx / s2;
    const qy = -sy / s2;
    x -= relax[0] * qx - relax[1] * qy;
    y -= relax[0] * qy + relax[1] * qx;
    if (!Number.isFinite(x) || !Number.isFinite(y)) break;
  }
  return { root: -1, iterations: maxIter };
}
