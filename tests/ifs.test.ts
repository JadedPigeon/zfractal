import { describe, expect, it } from 'vitest';
import { paletteTextureData, presetStops } from '../src/color/palette';
import {
  Accumulator,
  type ChaosSpec,
  ChangeMeter,
  RANGE,
  type ToneSettings,
  brightnessOf,
  logLevel,
  samplePaletteData,
  toneMap,
  whitePoint,
} from '../src/fractals/ifs/chaos';
import {
  FRAME_CORNERS,
  IFS_PRESETS,
  type IfsMap,
  MAX_MAPS,
  MIN_MAPS,
  PICK_BITS,
  apply,
  corners,
  decodeMaps,
  det,
  encodeMaps,
  ifsPreset,
  mapFromCorners,
  moveCenter,
  moveCorner,
  pickMap,
  pickTable,
  probabilities,
  stretch,
  turnCorner,
} from '../src/fractals/ifs/ifsMath';
import { DRAFT_MS, Job, type JobRequest, type Limits } from '../src/fractals/ifs/job';
import { draftScale } from '../src/fractals/ifs/ifsView';

describe('draft size', () => {
  it('aims for about 3 points per pixel, between full size and 1/8', () => {
    // 1920 x 1080 with 0.5M points per draft: ~167k pixels, about 1/3.5 each way.
    const s = draftScale(1920, 1080, 500_000);
    expect((1920 * 1080) / (s * s)).toBeCloseTo(500_000 / 3, -2);
    expect(draftScale(200, 100, 500_000)).toBe(1);
    expect(draftScale(3840, 2160, 1000)).toBe(8);
  });
});

const sierpinski = ifsPreset('Sierpinski triangle')!;
const fern = ifsPreset('Barnsley fern')!;

/** Points of the attractor, by the chaos game in plain JS (independent of Accumulator). */
function attractor(maps: IfsMap[], auto: boolean, n = 200_000): [number, number][] {
  const probs = probabilities(maps, auto);
  const cum = probs.map((_, k) => probs.slice(0, k + 1).reduce((s, x) => s + x, 0));
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let p: [number, number] = [0, 0];
  const out: [number, number][] = [];
  for (let i = 0; i < n + 100; i++) {
    const r = rand();
    const k = cum.findIndex((c) => r < c);
    p = apply(maps[k < 0 ? maps.length - 1 : k], p);
    if (i >= 100) out.push(p);
  }
  return out;
}

const spec = (over: Partial<ChaosSpec> = {}): ChaosSpec => ({
  maps: sierpinski.maps,
  autoWeights: true,
  colorSpeed: 0.5,
  cx: 0,
  cy: 0,
  upp: 2.2 / 64,
  width: 64,
  height: 64,
  seed: 1,
  ...over,
});

const TONE: ToneSettings = { brightness: 1, gamma: 1, offset: 0, background: [10, 20, 30] };

describe('IFS presets', () => {
  it('include the four from the plan, with names unique', () => {
    const names = IFS_PRESETS.map((p) => p.name);
    for (const n of ['Sierpinski triangle', 'Barnsley fern', 'Maple leaf', 'Heighway dragon']) expect(names).toContain(n);
    expect(new Set(names).size).toBe(names.length);
  });

  for (const p of IFS_PRESETS) {
    it(`${p.name}: maps shrink, and the attractor fills the reference square`, () => {
      expect(p.maps.length).toBeGreaterThanOrEqual(MIN_MAPS);
      expect(p.maps.length).toBeLessThanOrEqual(MAX_MAPS);
      for (const m of p.maps) expect(stretch(m)).toBeLessThan(1);
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const [x, y] of attractor(p.maps, p.auto)) {
        [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
      }
      for (const v of [x0, x1, y0, y1]) expect(Math.abs(v)).toBeLessThanOrEqual(1);
      // Centered, and the longer side spans most of the square.
      expect(Math.max(x1 - x0, y1 - y0)).toBeGreaterThan(1.85);
      expect(Math.abs(x0 + x1)).toBeLessThan(0.02);
      expect(Math.abs(y0 + y1)).toBeLessThan(0.02);
    });
  }

  it('keep the textbook fern probabilities', () => {
    expect(probabilities(fern.maps, fern.auto)).toEqual([0.01, 0.85, 0.07, 0.07].map((x) => expect.closeTo(x, 12)));
  });
});

describe('IFS probabilities', () => {
  it('by area: equal maps get equal shares', () => {
    for (const p of probabilities(sierpinski.maps, true)) expect(p).toBeCloseTo(1 / 3, 12);
  });

  it('by area: follow |det|, with a floor for flat maps', () => {
    const probs = probabilities(fern.maps, true);
    expect(probs.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
    const areas = fern.maps.map((m) => Math.abs(det(m)));
    expect(areas[0]).toBe(0); // the stem is a line
    expect(probs[0]).toBeCloseTo((0.01 * areas[1]) / (0.01 * areas[1] + areas[1] + areas[2] + areas[3]), 12);
    expect(probs[2] / probs[1]).toBeCloseTo(areas[2] / areas[1], 12);
  });

  it('by weight: normalized; zero, negative and NaN weights count as zero; all zero means equal', () => {
    const m = sierpinski.maps;
    expect(probabilities([{ ...m[0], p: 2 }, { ...m[1], p: 6 }], false)).toEqual([0.25, 0.75]);
    expect(probabilities([{ ...m[0], p: -1 }, { ...m[1], p: NaN }, { ...m[2], p: 3 }], false)).toEqual([0, 0, 1]);
    expect(probabilities([{ ...m[0], p: 0 }, { ...m[1], p: 0 }], false)).toEqual([0.5, 0.5]);
  });

  it('pick table matches the probabilities to one slot and never drops a map', () => {
    const probs = [0.0001, 0.6, 0.2999, 0.1];
    const t = pickTable(probs);
    expect(t.length).toBe(1 << PICK_BITS);
    const counts = probs.map((_, k) => t.filter((x) => x === k).length);
    expect(counts[0]).toBe(1);
    for (let k = 1; k < probs.length; k++) expect(Math.abs(counts[k] - probs[k] * t.length)).toBeLessThanOrEqual(1);
    expect(pickTable([0, 1]).every((x) => x === 1)).toBe(true);
  });
});

describe('IFS map editing', () => {
  const m: IfsMap = { a: 0.4, b: -0.2, c: 0.3, d: 0.5, e: 0.1, f: -0.3, p: 0.7 };

  it('a map is fixed by three corners of its square', () => {
    const [o, x, y, xy] = corners(m);
    const back = mapFromCorners(o, x, y, m.p);
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'p'] as const) expect(back[k]).toBeCloseTo(m[k], 12);
    // The fourth corner completes the parallelogram.
    expect(xy[0]).toBeCloseTo(x[0] + y[0] - o[0], 12);
    expect(xy[1]).toBeCloseTo(x[1] + y[1] - o[1], 12);
  });

  it('dragging a corner moves only that corner', () => {
    for (const k of [0, 1, 2]) {
      const moved = moveCorner(m, k, [0.25, 0.75]);
      const before = corners(m);
      const after = corners(moved);
      for (let j = 0; j < 3; j++) {
        const want = j === k ? [0.25, 0.75] : before[j];
        expect(after[j][0]).toBeCloseTo(want[0], 5);
        expect(after[j][1]).toBeCloseTo(want[1], 5);
      }
      expect(moved.p).toBe(m.p);
    }
  });

  it('dragging the fourth corner turns and resizes about the center, without skewing', () => {
    const turned = turnCorner(m, [0.9, 0.4]);
    const xy = apply(turned, FRAME_CORNERS[3]);
    expect(xy[0]).toBeCloseTo(0.9, 5);
    expect(xy[1]).toBeCloseTo(0.4, 5);
    expect([turned.e, turned.f]).toEqual([m.e, m.f]);
    // A similarity times the old map: the angle between the sides, and their
    // length ratio, stay the same.
    const angle = (q: IfsMap) => Math.atan2(q.c, q.a) - Math.atan2(q.d, q.b);
    const ratio = (q: IfsMap) => Math.hypot(q.a, q.c) / Math.hypot(q.b, q.d);
    expect(angle(turned)).toBeCloseTo(angle(m), 5);
    expect(ratio(turned)).toBeCloseTo(ratio(m), 5);
  });

  it('dragging the center moves the map; edits round to 6 decimals', () => {
    const moved = moveCenter(m, [0.123456789, -0.5]);
    expect([moved.e, moved.f]).toEqual([0.123457, -0.5]);
    expect([moved.a, moved.b, moved.c, moved.d]).toEqual([m.a, m.b, m.c, m.d]);
  });

  it('a click picks the smallest map containing it, or a flat map near it', () => {
    const maps = sierpinski.maps;
    // Each map's square sits in one corner of the frame.
    const centers = maps.map((q) => apply(q, [0, 0]));
    centers.forEach((c, k) => expect(pickMap(maps, c, 0.01)).toBe(k));
    expect(pickMap(maps, [-0.99, 0.99], 0.01)).toBe(-1);
    // Overlapping maps: the smaller one wins.
    const big: IfsMap = { a: 0.8, b: 0, c: 0, d: 0.8, e: 0, f: 0, p: 1 };
    const small: IfsMap = { a: 0.2, b: 0, c: 0, d: 0.2, e: 0.1, f: 0.1, p: 1 };
    expect(pickMap([big, small], [0.1, 0.1], 0.01)).toBe(1);
    expect(pickMap([small, big], [0.1, 0.1], 0.01)).toBe(0);
    expect(pickMap([big, small], [-0.5, 0.1], 0.01)).toBe(0);
    // The fern's stem squashes the square to a line: picked within the tolerance...
    const stem = fern.maps[0];
    const far = { ...big, e: 5 };
    const mid = apply(stem, [0, 0]);
    expect(pickMap([far, stem], [mid[0] + 0.005, mid[1]], 0.01)).toBe(1);
    expect(pickMap([far, stem], [mid[0] + 0.05, mid[1]], 0.01)).toBe(-1);
    // ...but a map that contains the point beats one that's only near it.
    expect(pickMap([stem, { ...big, e: mid[0], f: mid[1] }], [mid[0] + 0.005, mid[1]], 0.01)).toBe(1);
  });
});

describe('IFS maps in links', () => {
  it('round-trip exactly', () => {
    for (const p of IFS_PRESETS) expect(decodeMaps(encodeMaps(p.maps))).toEqual(p.maps);
  });

  it('reject malformed lists', () => {
    const one = '0.5,0,0,0.5,0,0,1';
    expect(decodeMaps(one)).toBeNull(); // too few
    expect(decodeMaps(Array(MAX_MAPS + 1).fill(one).join(';'))).toBeNull(); // too many
    expect(decodeMaps(`${one};0.5,0,0,0.5,0,0`)).toBeNull(); // missing weight
    expect(decodeMaps(`${one};0.5,0,0,x,0,0,1`)).toBeNull();
    expect(decodeMaps(`${one};0.5,0,0,0.5,,0,1`)).toBeNull();
    expect(decodeMaps(`${one};0.5,0,0,0.5,0,0,-1`)).toBeNull();
    expect(decodeMaps(`${one};${one}`)).toHaveLength(2);
  });
});

describe('chaos game', () => {
  it('is repeatable for a seed, and differs for another seed', () => {
    const a = new Accumulator(spec());
    const b = new Accumulator(spec());
    const c = new Accumulator(spec({ seed: 2 }));
    // Same steps in different chunks give the same result.
    a.run(30_000);
    a.run(20_000);
    b.run(50_000);
    c.run(50_000);
    expect(b.acc).toEqual(a.acc);
    expect(c.acc).not.toEqual(a.acc);
  });

  it('plots every step (after the first 100) when the whole attractor is in view', () => {
    const a = new Accumulator(spec());
    a.run(10_000);
    let total = 0;
    for (let i = 0; i < a.acc.length; i += 2) total += a.acc[i];
    expect(a.hits).toBe(10_000 - 100);
    expect(total).toBe(a.hits);
  });

  it('leaves the Sierpinski triangle\'s middle hole empty and its corners lit', () => {
    const s = spec();
    const a = new Accumulator(s);
    a.run(200_000);
    const at = (x: number, y: number) => {
      const i = Math.floor((x - s.cx) / s.upp + s.width / 2);
      const j = Math.floor((y - s.cy) / s.upp + s.height / 2);
      return a.acc[2 * (j * s.width + i)];
    };
    // The triangle's vertices are the maps' fixed points; the hole is the
    // upside-down middle triangle, around the centroid.
    const t = sierpinski.maps.map((m) => [m.e / (1 - m.a), m.f / (1 - m.d)]);
    const hole = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];
    expect(at(hole[0], hole[1])).toBe(0);
    expect(at(hole[0], hole[1] - 0.15)).toBe(0);
    expect(at(t[0][0] + 0.05, t[0][1] + 0.02)).toBeGreaterThan(0);
    expect(at(t[2][0], t[2][1] - 0.05)).toBeGreaterThan(0);
  });

  it('stores rows bottom-up: the fern\'s tip lands in the top rows', () => {
    const s = spec({ maps: fern.maps, autoWeights: false });
    const a = new Accumulator(s);
    a.run(100_000);
    let top = -1;
    for (let j = 0; j < s.height; j++) {
      for (let i = 0; i < s.width; i++) if (a.acc[2 * (j * s.width + i)] > 0) top = j;
    }
    expect(top).toBeGreaterThan(0.9 * s.height);
  });

  it('colors drift toward each map\'s color', () => {
    const a = new Accumulator(spec({ colorSpeed: 1 }));
    a.run(20_000);
    // Speed 1: each point has exactly its last map's color, k / 3.
    for (let i = 0; i < a.acc.length; i += 2) {
      if (a.acc[i] === 0) continue;
      const mean = a.acc[i + 1] / a.acc[i];
      expect([0, 1 / 3, 2 / 3].some((c) => Math.abs(mean - c) < 1e-5)).toBe(true);
    }
  });

  it('never plots a point that blew up', () => {
    const wild = [{ a: 3, b: 0, c: 0, d: 3, e: 1, f: 0, p: 1 }, ...sierpinski.maps];
    const a = new Accumulator(spec({ maps: wild, autoWeights: false }));
    a.run(50_000);
    expect(a.acc.every(Number.isFinite)).toBe(true);
  });

  it('starts over from the origin after a point blows up', () => {
    const a = new Accumulator(spec());
    a.run(1000);
    // As if a map had thrown the point to infinity and then NaN.
    (a as unknown as { x: number }).x = NaN;
    a.run(1000); // nothing plots; the point is reset at the end
    const before = a.hits;
    a.run(1000);
    expect(a.hits - before).toBe(1000 - 100); // all but the burn-in
  });
});

describe('IFS tone map', () => {
  const acc1 = (counts: number[]) => {
    const a = new Float32Array(2 * counts.length);
    counts.forEach((n, i) => (a[2 * i] = n));
    return a;
  };

  it('white point is a high percentile of the lit pixels', () => {
    const counts = Array.from({ length: 1000 }, (_, i) => i + 1);
    const w = whitePoint(acc1([0, 0, 0, ...counts]));
    expect(w).toBeGreaterThan(995 / 1.1);
    expect(w).toBeLessThan(995 * 1.1);
    expect(whitePoint(acc1([0, 0]))).toBe(1);
    expect(whitePoint(acc1([1, 1, 1]))).toBeGreaterThanOrEqual(1);
  });

  it('brightness depends on density relative to the white point, not on raw counts', () => {
    expect(logLevel(0, 10)).toBe(0);
    expect(logLevel(10, 10)).toBe(1);
    expect(logLevel(50, 10)).toBe(1);
    expect(logLevel(3, 7)).toBeCloseTo(logLevel(3000, 7000), 12);
    expect(logLevel(1, RANGE)).toBeCloseTo(Math.log(2) / Math.log(1 + RANGE), 12);
    // Gamma lifts the faint parts; brightness scales.
    const g1 = brightnessOf(5, 100, { brightness: 1, gamma: 1 });
    expect(brightnessOf(5, 100, { brightness: 1, gamma: 2 })).toBeCloseTo(Math.sqrt(g1), 12);
    expect(brightnessOf(5, 100, { brightness: 0.5, gamma: 1 })).toBeCloseTo(g1 / 2, 12);
  });

  it('samples the palette like linear texture filtering', () => {
    const data = new Uint8Array([0, 0, 0, 255, 200, 100, 40, 255]);
    expect(samplePaletteData(data, 0.25)).toEqual([0, 0, 0]); // texel 0's center
    expect(samplePaletteData(data, 0.75)).toEqual([200, 100, 40]);
    expect(samplePaletteData(data, 0.5)).toEqual([100, 50, 20]);
    expect(samplePaletteData(data, 0)).toEqual([100, 50, 20]); // wraps
  });

  it('draws empty pixels in the background, bright ones in palette colors, top row first', () => {
    const palette = paletteTextureData(presetStops('Rainbow')!);
    // 2 x 2: bottom row (acc row 0) lit, top row empty.
    const acc = new Float32Array([100, 0, 100, 50, 0, 0, 0, 0]);
    const out = toneMap(acc, 2, 2, 100, TONE, palette);
    expect([...out.subarray(0, 8)]).toEqual([10, 20, 30, 255, 10, 20, 30, 255]); // top row
    // Bottom-left: full brightness, color 0 (red); bottom-right: color 0.5
    // (cyan in Rainbow). Within 1 for rounding.
    const near = (got: Uint8ClampedArray, want: number[]) => want.forEach((v, k) => expect(Math.abs(got[k] - v)).toBeLessThanOrEqual(1));
    near(out.subarray(8, 12), [...samplePaletteData(palette, 0), 255]);
    near(out.subarray(12, 16), [...samplePaletteData(palette, 0.5), 255]);
    expect(samplePaletteData(palette, 0.5)[1]).toBeGreaterThan(200);
  });
});

describe('convergence meter', () => {
  it('sees no change in the same picture, or in the same picture with every count doubled', () => {
    const a = new Accumulator(spec());
    a.run(100_000);
    const m = new ChangeMeter(64 * 64);
    expect(m.update(a.acc, whitePoint(a.acc))).toBe(Infinity);
    expect(m.update(a.acc, whitePoint(a.acc))).toBe(0);
    const doubled = a.acc.map((v) => 2 * v);
    expect(m.update(doubled, whitePoint(doubled))).toBeLessThan(1e-4);
  });

  it('sees the change shrink as points pile up', () => {
    const a = new Accumulator(spec());
    const m = new ChangeMeter(64 * 64);
    const changes: number[] = [];
    let n = 20_000;
    for (let i = 0; i < 6; i++) {
      a.run(n);
      n *= 2;
      changes.push(m.update(a.acc, whitePoint(a.acc)));
    }
    expect(changes[5]).toBeLessThan(changes[1] / 3);
  });
});

describe('chaos-game jobs', () => {
  /** A clock that advances 1 ms each time it's read. */
  const fakeClock = () => {
    let t = 0;
    return () => t++;
  };
  const req = (over: Partial<JobRequest> = {}): JobRequest => ({ type: 'job', id: 7, mode: 'full', spec: spec(), ...over });

  it('a draft sends its first frame after DRAFT_MS of work, then keeps sharpening', () => {
    const job = new Job(req({ mode: 'draft' }), fakeClock());
    let first: ReturnType<Job['slice']> = [];
    while (first.length === 0) first = job.slice(5);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ type: 'frame', id: 7, mode: 'draft', done: false, width: 64, height: 64 });
    expect((first[0] as { work: number }).work).toBeGreaterThanOrEqual(DRAFT_MS);
    const rest = [];
    while (!job.done) rest.push(...job.slice(50));
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.at(-1)).toMatchObject({ mode: 'draft', done: true });
  });

  it('checks for newer jobs every few chunks, even if the clock is coarse', () => {
    // A clock that never moves: only the chunk cap ends the slice.
    const job = new Job(req(), () => 0);
    job.slice(10);
    expect(job.chaos.points).toBeGreaterThan(0);
    expect(job.chaos.points).toBeLessThanOrEqual(12 * (1 << 16));
  });

  it("export progress never goes backwards, even when the picture's change wobbles", () => {
    const palette = paletteTextureData(presetStops('Fire')!);
    const limits: Limits = { firstMs: 2, maxMs: 1e6, converged: 0.001 };
    const job = new Job(req({ mode: 'export', tone: TONE, palette }), fakeClock(), limits);
    // Script the measured change per snapshot: it drops, then jumps back up
    // (as it does in real pictures), then drops below the goal.
    const changes = [Infinity, 0.1, 0.05, 0.08, 0.02, 0.04, 0.0005];
    (job as unknown as { meter: { update: () => number } }).meter = { update: () => changes.shift() ?? 0 };
    const progress: number[] = [];
    for (let i = 0; i < 1000 && !job.done; i++) {
      for (const m of job.slice(3)) if (m.type === 'progress') progress.push(m.progress);
    }
    expect(job.done).toBe(true);
    expect(progress.length).toBeGreaterThan(10);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
  });

  it('a full job sends whole frames at doubling work, then stops when the picture stops changing', () => {
    const limits: Limits = { firstMs: 4, maxMs: 1e6, converged: 0.006 };
    const job = new Job(req(), fakeClock(), limits);
    const frames = [];
    while (!job.done) frames.push(...job.slice(50));
    expect(frames.length).toBeGreaterThan(2);
    const points = frames.map((f) => f.type === 'frame' && f.points);
    for (let i = 1; i < points.length - 1; i++) expect(Number(points[i])).toBeGreaterThan(1.5 * Number(points[i - 1]));
    const last = frames.at(-1)!;
    expect(last).toMatchObject({ type: 'frame', done: true, converged: true });
    // Frames are copies: later work doesn't change one already sent.
    const first = frames[0];
    if (first.type !== 'frame') throw new Error('expected a frame');
    expect(first.acc).not.toBe(job.chaos.acc);
  });

  it('a full job stops at its time limit even if not converged', () => {
    const limits: Limits = { firstMs: 2, maxMs: 8, converged: 0 };
    const job = new Job(req(), fakeClock(), limits);
    const frames = [];
    while (!job.done) frames.push(...job.slice(50));
    expect(frames.at(-1)).toMatchObject({ done: true, converged: false });
  });

  it('a fixed-size job takes exactly that many steps', () => {
    const job = new Job(req({ points: 123_456 }), fakeClock());
    const msgs = [];
    while (!job.done) msgs.push(...job.slice(5));
    expect(msgs.at(-1)).toMatchObject({ type: 'frame', done: true, points: 123_456 });
    const direct = new Accumulator(spec());
    direct.run(123_456);
    const last = msgs.at(-1)!;
    if (last.type !== 'frame') throw new Error('expected a frame');
    expect(last.acc).toEqual(direct.acc);
  });

  it('an export reports progress and ends with the tone-mapped image', () => {
    const palette = paletteTextureData(presetStops('Fire')!);
    const job = new Job(req({ mode: 'export', tone: TONE, palette, points: 200_000 }), fakeClock());
    const msgs = [];
    while (!job.done) msgs.push(...job.slice(4));
    const progress = msgs.filter((m) => m.type === 'progress');
    expect(progress.length).toBeGreaterThan(0);
    const last = msgs.at(-1)!;
    if (last.type !== 'image') throw new Error('expected an image');
    const direct = new Accumulator(spec());
    direct.run(200_000);
    expect(last.rgba).toEqual(toneMap(direct.acc, 64, 64, whitePoint(direct.acc), TONE, palette));
  });
});
