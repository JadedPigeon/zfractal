import { describe, expect, it } from 'vitest';
import {
  FLOATS_PER_LINE,
  LSYSTEM_PRESETS,
  LSystemError,
  type LSystemSpec,
  MAX_TEXT,
  SYMBOLS_PER_LINE,
  buildDrawing,
  checkAxiom,
  lineCounts,
  lsystemPreset,
  parseRules,
  pickDepth,
  symbolCounts,
} from '../src/fractals/lsystem/lsystem';

const spec = (o: Partial<LSystemSpec>): LSystemSpec => ({
  axiom: 'F',
  rules: '',
  angle: 90,
  heading: 0,
  depth: 0,
  draw: 'F',
  ...o,
});

/** Lines as [x0, y0, x1, y1, path, branch] tuples. */
const linesOf = (d: ReturnType<typeof buildDrawing>) =>
  Array.from({ length: d.count }, (_, k) => Array.from(d.lines.subarray(FLOATS_PER_LINE * k, FLOATS_PER_LINE * (k + 1))));

function errorOf(f: () => unknown): LSystemError {
  try {
    f();
  } catch (err) {
    if (err instanceof LSystemError) return err;
    throw err;
  }
  throw new Error('expected an LSystemError');
}

describe('rule parsing', () => {
  it('reads rules one per line, by ;, and with -> or →, ignoring spaces', () => {
    const r = parseRules('F = F + F\n\n  X->[X]Y ;Y → -F');
    expect([...r]).toEqual([
      ['F', 'F+F'],
      ['X', '[X]Y'],
      ['Y', '-F'],
    ]);
    expect(parseRules('').size).toBe(0);
    expect(parseRules('A =').get('A')).toBe('');
  });

  it('points at mistakes', () => {
    let e = errorOf(() => parseRules('F = F\nnonsense'));
    expect(e.field).toBe('rules');
    expect(e.pos).toBe(6);
    expect(e.message).toMatch(/symbol, =/);

    e = errorOf(() => parseRules('F = F\n  + = F'));
    expect(e.pos).toBe(8);
    expect(e.message).toMatch(/turtle command/);

    e = errorOf(() => parseRules('F = F; F = FF'));
    expect(e.pos).toBe(7);
    expect(e.message).toMatch(/already a rule/);

    // Positions of unpaired brackets, in the whole text.
    e = errorOf(() => parseRules('X = F\nF = F]F'));
    expect('X = F\nF = F]F'[e.pos]).toBe(']');
    e = errorOf(() => parseRules('F =  F[[F]'));
    expect(e.pos).toBe(6);

    e = errorOf(() => parseRules('F'.repeat(MAX_TEXT + 1)));
    expect(e.message).toMatch(/limited/);
  });

  it('checks the axiom and drawing letters', () => {
    expect(errorOf(() => checkAxiom('  ', 'F')).field).toBe('axiom');
    const e = errorOf(() => checkAxiom('F]', 'F'));
    expect([e.field, e.pos]).toEqual(['axiom', 1]);
    const d = errorOf(() => checkAxiom('F', 'F+'));
    expect([d.field, d.pos]).toEqual(['draw', 1]);
    expect(() => checkAxiom('F[+F]', 'FG')).not.toThrow();
  });
});

describe('counting lines', () => {
  it('matches what the turtle draws, for every preset', () => {
    for (const p of LSYSTEM_PRESETS) {
      const counts = lineCounts(p.axiom, parseRules(p.rules), p.draw, p.depth);
      for (let depth = 0; depth <= p.depth; depth++) {
        const d = buildDrawing({ ...p, depth }, 1e7);
        expect(d.count, `${p.name} at depth ${depth}`).toBe(counts[depth]);
        expect(d.depth).toBe(depth);
      }
    }
  });

  it('knows the textbook counts', () => {
    const koch = lsystemPreset('Koch snowflake')!;
    expect(lineCounts(koch.axiom, parseRules(koch.rules), 'F', 4)).toEqual([3, 12, 48, 192, 768]);
    const dragon = lsystemPreset('Heighway dragon')!;
    expect(lineCounts(dragon.axiom, parseRules(dragon.rules), 'F', 10)[10]).toBe(1024);
    const hilbert = lsystemPreset('Hilbert curve')!;
    expect(lineCounts(hilbert.axiom, parseRules(hilbert.rules), 'F', 5)[5]).toBe(4 ** 5 - 1);
    // Far beyond anything drawable, still counted.
    expect(lineCounts('F', parseRules('F = ' + 'F'.repeat(100)), 'F', 30)[30]).toBeCloseTo(1e60, -50);
  });

  it('picks the deepest depth under the cap', () => {
    expect(pickDepth([3, 12, 48, 192, 768], 4, 200)).toBe(3);
    expect(pickDepth([3, 12, 48, 192, 768], 4, 1000)).toBe(4);
    expect(pickDepth([3, 12, 48, 192, 768], 2, 1000)).toBe(2);
    expect(pickDepth([3, 12], 1, 2)).toBe(0);
  });

  it('stops at the line limit, reporting what was asked for', () => {
    const koch = lsystemPreset('Koch snowflake')!;
    const d = buildDrawing({ ...koch, depth: 12 }, 1e5);
    expect(d.depth).toBe(7);
    expect(d.count).toBe(3 * 4 ** 7);
    expect(d.wanted).toBe(3 * 4 ** 12);
  });

  it('also stops when the string grows without drawing much', () => {
    // 2^30 symbols, no lines at all: must not walk them.
    const s = spec({ axiom: 'XF', rules: 'X = XX', depth: 30 });
    expect(symbolCounts('XF', parseRules('X = XX'), 3)).toEqual([2, 3, 5, 9]);
    const t0 = performance.now();
    const d = buildDrawing(s, 1000);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(d.count).toBe(1);
    expect(2 ** d.depth + 1).toBeLessThanOrEqual(SYMBOLS_PER_LINE * 1000);
    expect(d.depth).toBeGreaterThan(10);
  });
});

describe('the turtle', () => {
  it('turns, branches and moves without drawing', () => {
    // Up, then a branch to the left, then up again from where the branch began.
    const d = buildDrawing(spec({ axiom: 'F[+F]F', heading: 90 }), 100);
    const l = linesOf(d);
    expect(d.count).toBe(3);
    const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 5);
    // Line 0 ends where lines 1 and 2 start.
    near(l[1][0], l[0][2]);
    near(l[1][1], l[0][3]);
    near(l[2][0], l[0][2]);
    near(l[2][1], l[0][3]);
    // The branch goes left, the others up.
    expect(l[1][2]).toBeLessThan(l[1][0]);
    near(l[2][2], l[2][0]);
    expect(l[2][3]).toBeGreaterThan(l[2][1]);
    // Branch depth: only the bracketed line is in a branch.
    expect(l.map((x) => x[5])).toEqual([0, 1, 0]);

    // Lowercase moves without drawing; | turns around.
    const gap = linesOf(buildDrawing(spec({ axiom: 'FfF' }), 100));
    expect(gap.length).toBe(2);
    expect(gap[1][0] - gap[0][2]).toBeCloseTo(gap[0][2] - gap[0][0], 5);
    const back = linesOf(buildDrawing(spec({ axiom: 'F|F' }), 100));
    near(back[1][2], back[0][0]);
  });

  it('closes the Koch snowflake and fits drawings into the frame', () => {
    const koch = lsystemPreset('Koch snowflake')!;
    const l = linesOf(buildDrawing(koch, 1e6));
    const first = l[0];
    const last = l[l.length - 1];
    expect(last[2]).toBeCloseTo(first[0], 4);
    expect(last[3]).toBeCloseTo(first[1], 4);
    for (const p of LSYSTEM_PRESETS) {
      const d = buildDrawing(p, 1e6);
      let maxAbs = 0;
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const line of linesOf(d)) {
        for (const [x, y] of [line.slice(0, 2), line.slice(2, 4)]) {
          maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y));
          [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
        }
      }
      // The long side spans the frame less a small margin, centered.
      expect(maxAbs, p.name).toBeCloseTo(1 / 1.04, 4);
      expect((x0 + x1) / 2).toBeCloseTo(0, 4);
      expect((y0 + y1) / 2).toBeCloseTo(0, 4);
    }
  });

  it('draws every dragon line the same length', () => {
    const dragon = lsystemPreset('Heighway dragon')!;
    const l = linesOf(buildDrawing({ ...dragon, depth: 10 }, 1e6));
    expect(l.length).toBe(1024);
    const len = (x: number[]) => Math.hypot(x[2] - x[0], x[3] - x[1]);
    for (const x of l) expect(len(x)).toBeCloseTo(len(l[0]), 4);
  });

  it('colors along the path from 0 to 1 and branches by depth', () => {
    const l = linesOf(buildDrawing(lsystemPreset('Koch snowflake')!, 1e6));
    expect(l[0][4]).toBe(0);
    expect(l[l.length - 1][4]).toBe(1);
    for (let k = 1; k < l.length; k++) expect(l[k][4]).toBeGreaterThan(l[k - 1][4]);
    const plant = linesOf(buildDrawing(lsystemPreset('Fractal plant')!, 1e6));
    const levels = plant.map((x) => x[5]);
    expect(Math.min(...levels)).toBe(0);
    expect(Math.max(...levels)).toBe(1);
  });

  it('rejects mistakes before drawing', () => {
    expect(errorOf(() => buildDrawing(spec({ rules: 'F = F]' }), 100)).field).toBe('rules');
    expect(errorOf(() => buildDrawing(spec({ axiom: '' }), 100)).field).toBe('axiom');
    // Nothing to draw is fine: an empty drawing.
    expect(buildDrawing(spec({ axiom: 'X' }), 100).count).toBe(0);
  });
});
