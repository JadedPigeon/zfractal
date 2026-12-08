// Iterated function systems: a handful of affine maps
//     (x, y)  ->  (a·x + b·y + e,  c·x + d·y + f)
// picked at random with given probabilities (the "chaos game"). The points
// visited trace out the system's attractor.
//
// All maps live in one shared frame: the reference square [-1, 1]², which the
// home view shows. A map is drawn (and edited) as the image of that square,
// a parallelogram; three of its corners fix the map.

export interface IfsMap {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  /** Relative weight (used when probabilities are not automatic). */
  p: number;
}

export type Point = [number, number];

export const MIN_MAPS = 2;
export const MAX_MAPS = 10;

export function apply(m: IfsMap, [x, y]: Point): Point {
  return [m.a * x + m.b * y + m.e, m.c * x + m.d * y + m.f];
}

export function det(m: IfsMap): number {
  return m.a * m.d - m.b * m.c;
}

/** Largest stretch factor of the map's linear part (its spectral norm). */
export function stretch(m: IfsMap): number {
  // Singular values of [[a, b], [c, d]]: sqrt of the eigenvalues of AᵀA.
  const p = m.a * m.a + m.c * m.c;
  const q = m.a * m.b + m.c * m.d;
  const r = m.b * m.b + m.d * m.d;
  const mid = (p + r) / 2;
  const rad = Math.sqrt(((p - r) / 2) ** 2 + q * q);
  return Math.sqrt(mid + rad);
}

/**
 * Probability of picking each map. Automatic: proportional to how much area
 * the map keeps (|det|), so the picture fills evenly; maps that squash to a
 * line (like the fern's stem) still get a small share.
 */
export function probabilities(maps: IfsMap[], auto: boolean): number[] {
  if (maps.length === 0) return [];
  let w: number[];
  if (auto) {
    const areas = maps.map((m) => Math.abs(det(m)));
    const floor = Math.max(0.01 * Math.max(...areas), 1e-6);
    w = areas.map((x) => Math.max(x, floor));
  } else {
    w = maps.map((m) => (Number.isFinite(m.p) && m.p > 0 ? m.p : 0));
  }
  const total = w.reduce((s, x) => s + x, 0);
  return total > 0 ? w.map((x) => x / total) : maps.map(() => 1 / maps.length);
}

/** Bits of the random number used to pick a map (a table of 2^bits slots). */
export const PICK_BITS = 12;

/**
 * Lookup table for picking maps with one random number: map k fills a share
 * of the slots matching its probability, and every map with a probability
 * above zero gets at least one slot.
 */
export function pickTable(probs: number[], bits = PICK_BITS): Uint8Array {
  const size = 1 << bits;
  const slots = probs.map((p) => (p > 0 ? Math.max(1, Math.round(p * size)) : 0));
  // Fix rounding so the slots add up exactly, adjusting the biggest share.
  let diff = size - slots.reduce((s, x) => s + x, 0);
  while (diff !== 0) {
    const k = slots.indexOf(Math.max(...slots));
    const step = diff > 0 ? 1 : -1;
    slots[k] += step;
    diff -= step;
  }
  const table = new Uint8Array(size);
  let at = 0;
  slots.forEach((n, k) => {
    table.fill(k, at, at + n);
    at += n;
  });
  return table;
}

// ---------------------------------------------------------------- corners

/** The reference square's corners: lower-left, lower-right, upper-left, upper-right. */
export const FRAME_CORNERS: Point[] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

/** Where the map sends the reference square's corners (same order as FRAME_CORNERS). */
export function corners(m: IfsMap): Point[] {
  return FRAME_CORNERS.map((p) => apply(m, p));
}

/** Round to 6 decimals, so edited maps keep links short and round-trip exactly. */
export const tidy = (x: number) => Math.round(x * 1e6) / 1e6 + 0;

/**
 * The map that sends the square's lower-left, lower-right and upper-left
 * corners to o, x and y (the fourth corner follows).
 */
export function mapFromCorners(o: Point, x: Point, y: Point, p: number): IfsMap {
  // Each side of the square is 2 long.
  const a = (x[0] - o[0]) / 2;
  const c = (x[1] - o[1]) / 2;
  const b = (y[0] - o[0]) / 2;
  const d = (y[1] - o[1]) / 2;
  return { a, b, c, d, e: o[0] + a + b, f: o[1] + c + d, p };
}

/**
 * Move corner `k` (0-2: see FRAME_CORNERS) to `to`, keeping the other two of
 * the first three corners where they are.
 */
export function moveCorner(m: IfsMap, k: number, to: Point): IfsMap {
  const [o, x, y] = corners(m);
  const pts = [o, x, y];
  pts[k] = to;
  return tidyMap(mapFromCorners(pts[0], pts[1], pts[2], m.p));
}

/**
 * Turn and resize the parallelogram about its center so its upper-right
 * corner lands on `to` (no skewing).
 */
export function turnCorner(m: IfsMap, to: Point): IfsMap {
  const center: Point = [m.e, m.f];
  const [, , , from] = corners(m);
  const v: Point = [from[0] - center[0], from[1] - center[1]];
  const w: Point = [to[0] - center[0], to[1] - center[1]];
  const n = v[0] * v[0] + v[1] * v[1];
  if (n === 0) return m;
  // Complex ratio w / v: a rotation plus a uniform scale.
  const re = (w[0] * v[0] + w[1] * v[1]) / n;
  const im = (w[1] * v[0] - w[0] * v[1]) / n;
  return tidyMap({
    ...m,
    a: re * m.a - im * m.c,
    b: re * m.b - im * m.d,
    c: im * m.a + re * m.c,
    d: im * m.b + re * m.d,
  });
}

/** Move the whole parallelogram so its center lands on `to`. */
export function moveCenter(m: IfsMap, to: Point): IfsMap {
  return tidyMap({ ...m, e: to[0], f: to[1] });
}

/** The parallelogram's outline, in drawing order: corners 0, 1, 3, 2. */
export function outline(m: IfsMap): Point[] {
  const [o, x, y, xy] = corners(m);
  return [o, x, xy, y];
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * Which map's parallelogram is at point p: of those containing it, the
 * smallest; failing that, the one whose outline passes closest, within
 * `tol` (so flat maps, like the fern's stem, can be picked too). -1 if none.
 */
export function pickMap(maps: IfsMap[], p: Point, tol: number): number {
  let best = -1;
  let bestArea = Infinity;
  maps.forEach((m, k) => {
    const D = det(m);
    if (Math.abs(D) < 1e-12) return;
    // Solve A·u = p − t for the point's place u in the reference square.
    const qx = p[0] - m.e;
    const qy = p[1] - m.f;
    const ux = (m.d * qx - m.b * qy) / D;
    const uy = (-m.c * qx + m.a * qy) / D;
    if (Math.max(Math.abs(ux), Math.abs(uy)) <= 1 && Math.abs(D) < bestArea) {
      best = k;
      bestArea = Math.abs(D);
    }
  });
  if (best >= 0) return best;
  let bestDist = tol;
  maps.forEach((m, k) => {
    const pts = outline(m);
    for (let i = 0; i < 4; i++) {
      const d = distToSegment(p, pts[i], pts[(i + 1) % 4]);
      if (d <= bestDist) {
        bestDist = d;
        best = k;
      }
    }
  });
  return best;
}

function tidyMap(m: IfsMap): IfsMap {
  return { a: tidy(m.a), b: tidy(m.b), c: tidy(m.c), d: tidy(m.d), e: tidy(m.e), f: tidy(m.f), p: m.p };
}

// ---------------------------------------------------------------- presets

export interface IfsPreset {
  name: string;
  maps: IfsMap[];
  /** Probabilities automatic (by area) rather than from each map's weight. */
  auto: boolean;
}

type Coeffs = [a: number, b: number, c: number, d: number, e: number, f: number, p?: number];

/**
 * Re-express textbook maps (in their own coordinates) in the shared frame:
 * the box [x0, x1] x [y0, y1] that holds the attractor is centered and
 * scaled into [-1, 1]², with a small margin. The linear parts stay the same.
 * (The boxes below were measured with the chaos game; tests check the fit.)
 */
function fitToFrame(coeffs: Coeffs[], box: [number, number, number, number]): IfsMap[] {
  const [x0, x1, y0, y1] = box;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const s = (Math.max(x1 - x0, y1 - y0) / 2) * 1.04;
  // g(u) = (f(s·u + center) − center) / s
  return coeffs.map(([a, b, c, d, e, f, p = 1]) =>
    tidyMap({
      a,
      b,
      c,
      d,
      e: (a * cx + b * cy + e - cx) / s,
      f: (c * cx + d * cy + f - cy) / s,
      p,
    }),
  );
}

const h = Math.sqrt(3) / 2;

export const IFS_PRESETS: IfsPreset[] = [
  {
    name: 'Sierpinski triangle',
    auto: true,
    maps: fitToFrame(
      [
        [0.5, 0, 0, 0.5, 0, 0],
        [0.5, 0, 0, 0.5, 0.5, 0],
        [0.5, 0, 0, 0.5, 0.25, h / 2],
      ],
      [0, 1, 0, h],
    ),
  },
  {
    name: 'Barnsley fern',
    auto: false,
    maps: fitToFrame(
      [
        [0, 0, 0, 0.16, 0, 0, 0.01],
        [0.85, 0.04, -0.04, 0.85, 0, 1.6, 0.85],
        [0.2, -0.26, 0.23, 0.22, 0, 1.6, 0.07],
        [-0.15, 0.28, 0.26, 0.24, 0, 0.44, 0.07],
      ],
      [-2.182, 2.6558, 0, 9.9983],
    ),
  },
  {
    name: 'Maple leaf',
    auto: false,
    maps: fitToFrame(
      [
        [0.14, 0.01, 0, 0.51, -0.08, -1.31, 0.1],
        [0.43, 0.52, -0.45, 0.5, 1.49, -0.75, 0.35],
        [0.45, -0.49, 0.47, 0.47, -1.62, -0.74, 0.35],
        [0.49, 0, 0, 0.51, 0.02, 1.62, 0.2],
      ],
      [-3.4683, 3.3287, -3.3235, 3.3028],
    ),
  },
  {
    name: 'Heighway dragon',
    auto: true,
    maps: fitToFrame(
      [
        // z -> (1 + i)z/2  and  z -> 1 − (1 − i)z/2
        [0.5, -0.5, 0.5, 0.5, 0, 0],
        [-0.5, -0.5, 0.5, -0.5, 1, 0],
      ],
      [-0.3334, 1.1667, -0.3334, 0.6667],
    ),
  },
  {
    name: 'Lévy C curve',
    auto: true,
    maps: fitToFrame(
      [
        // z -> (1 + i)z/2  and  z -> 1 + (1 − i)(z − 1)/2
        [0.5, -0.5, 0.5, 0.5, 0, 0],
        [0.5, 0.5, -0.5, 0.5, 0.5, 0.5],
      ],
      [-0.5, 1.5, -0.25, 1],
    ),
  },
  {
    name: 'Sierpinski carpet',
    auto: true,
    maps: fitToFrame(
      [0, 1, 2]
        .flatMap((i) => [0, 1, 2].map((j) => [i, j]))
        .filter(([i, j]) => !(i === 1 && j === 1))
        .map(([i, j]): Coeffs => [1 / 3, 0, 0, 1 / 3, i / 3, j / 3]),
      [0, 1, 0, 1],
    ),
  },
];

export function ifsPreset(name: string): IfsPreset | undefined {
  return IFS_PRESETS.find((p) => p.name === name);
}

export function cloneMaps(maps: IfsMap[]): IfsMap[] {
  return maps.map((m) => ({ ...m }));
}

// ---------------------------------------------------------------- URL form

/** "a,b,c,d,e,f,p;..." for the URL. */
export function encodeMaps(maps: IfsMap[]): string {
  return maps.map((m) => [m.a, m.b, m.c, m.d, m.e, m.f, m.p].join(',')).join(';');
}

/** Parse encodeMaps output; null if malformed or the count is out of range. */
export function decodeMaps(s: string): IfsMap[] | null {
  const parts = s.split(';');
  if (parts.length < MIN_MAPS || parts.length > MAX_MAPS) return null;
  const maps: IfsMap[] = [];
  for (const part of parts) {
    const v = part.split(',');
    if (v.length !== 7 || v.some((x) => x.trim() === '')) return null;
    const n = v.map(Number);
    if (!n.every(Number.isFinite) || n[6] < 0) return null;
    const [a, b, c, d, e, f, p] = n;
    maps.push({ a, b, c, d, e, f, p });
  }
  return maps;
}
