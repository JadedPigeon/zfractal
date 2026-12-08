// L-systems: start from a string (the axiom), rewrite every symbol by its
// rule `depth` times, then read the result as turtle moves:
//   draw letters (F by default)  forward one step, drawing a line
//   the same letters in lowercase  forward one step without drawing
//   + / -   turn left / right by the angle
//   |       turn around
//   [ / ]   remember / go back to the position and direction
// Other symbols (X, Y, ...) only steer the rewriting.
//
// Nothing here builds the rewritten string, which grows exponentially:
// line counts per depth come from counting, and the turtle walks the rules
// with a stack. The finished drawing is scaled into the frame [-1, 1]²
// (the home view), whatever the turtle's own size.

export interface LSystemSpec {
  axiom: string;
  /** One rule per line (or separated by ';'), e.g. "F = F+F--F+F". */
  rules: string;
  /** Turn angle in degrees. */
  angle: number;
  /** Starting direction in degrees (0 = right, 90 = up). */
  heading: number;
  depth: number;
  /** Letters that draw a line. */
  draw: string;
}

export type LSystemField = 'axiom' | 'rules' | 'draw';

/** A mistake in the typed text, with where it is (for pointing at it). */
export class LSystemError extends Error {
  constructor(
    message: string,
    readonly field: LSystemField,
    readonly pos: number,
  ) {
    super(message);
  }
}

export type Rules = Map<string, string>;

const TURTLE = '+-|[]';
export const MAX_DEPTH = 30;
export const MAX_TEXT = 2000;

/** Check that brackets pair up; `offset` places positions within the field. */
function checkBrackets(text: string, field: LSystemField, offset: number) {
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '[') open.push(i);
    else if (text[i] === ']') {
      if (open.length === 0) throw new LSystemError('This ] has no [ before it', field, offset + i);
      open.pop();
    }
  }
  if (open.length) throw new LSystemError('This [ is never closed with ]', field, offset + open[open.length - 1]);
}

/** Parse rules like "F = F+F-F" (one per line or separated by ';'). */
export function parseRules(text: string): Rules {
  const rules: Rules = new Map();
  if (text.length > MAX_TEXT) throw new LSystemError(`Rules are limited to ${MAX_TEXT} characters`, 'rules', MAX_TEXT);
  let at = 0;
  for (const entry of text.split(/[\n;]/)) {
    const start = at;
    at += entry.length + 1;
    if (entry.trim() === '') continue;
    const m = /^(\s*)(\S)(\s*(?:=|->|→)\s*)(.*?)\s*$/.exec(entry);
    if (!m) throw new LSystemError('Write each rule as a symbol, =, and what it becomes, e.g. F = F+F-F', 'rules', start);
    const [, lead, symbol, middle, body] = m;
    const symbolAt = start + lead.length;
    if (TURTLE.includes(symbol)) throw new LSystemError(`${symbol} is a turtle command and can't have a rule`, 'rules', symbolAt);
    if (rules.has(symbol)) throw new LSystemError(`There's already a rule for ${symbol}`, 'rules', symbolAt);
    checkBrackets(body, 'rules', symbolAt + 1 + middle.length);
    rules.set(symbol, body.replace(/\s+/g, ''));
  }
  return rules;
}

/** Check the axiom and draw letters (the rules are checked by parseRules). */
export function checkAxiom(axiom: string, draw: string): void {
  if (axiom.trim() === '') throw new LSystemError('The axiom is empty: type where the turtle starts, e.g. F', 'axiom', 0);
  if (axiom.length > MAX_TEXT) throw new LSystemError(`The axiom is limited to ${MAX_TEXT} characters`, 'axiom', MAX_TEXT);
  checkBrackets(axiom, 'axiom', 0);
  const bad = [...draw].findIndex((c) => TURTLE.includes(c));
  if (bad >= 0) throw new LSystemError(`${draw[bad]} is a turtle command, not a letter to draw with`, 'draw', bad);
}

/** Symbols the turtle draws with, and the ones it moves with without drawing. */
function letters(draw: string) {
  const d = new Set([...draw.replace(/\s+/g, '')]);
  const move = new Set([...d].map((c) => c.toLowerCase()).filter((c) => !d.has(c)));
  return { draw: d, move };
}

/**
 * Lines drawn at each depth from 0 to `maxDepth`, counted without
 * rewriting anything (they can be astronomically large: Infinity is fine).
 */
export function lineCounts(axiom: string, rules: Rules, draw: string, maxDepth: number): number[] {
  const { draw: d } = letters(draw);
  return grow(axiom, rules, (c) => (d.has(c) ? 1 : 0), maxDepth);
}

/** Length of the rewritten string at each depth: the turtle's work, lines or not. */
export function symbolCounts(axiom: string, rules: Rules, maxDepth: number): number[] {
  return grow(axiom, rules, () => 1, maxDepth);
}

/** Total weight of the rewritten string's symbols at each depth. */
function grow(axiom: string, rules: Rules, weight: (c: string) => number, maxDepth: number): number[] {
  const symbols = new Set([...axiom, ...[...rules.values()].join(''), ...rules.keys()]);
  let count = new Map([...symbols].map((c) => [c, weight(c)]));
  const base = new Map(count);
  const total = (m: Map<string, number>) => [...axiom].reduce((s, c) => s + m.get(c)!, 0);
  const out = [total(count)];
  for (let k = 1; k <= maxDepth; k++) {
    const next = new Map<string, number>();
    for (const c of symbols) {
      const body = rules.get(c);
      next.set(c, body === undefined ? base.get(c)! : [...body].reduce((s, x) => s + count.get(x)!, 0));
    }
    count = next;
    out.push(total(count));
  }
  return out;
}

/** The deepest depth up to `wanted` whose drawing has at most `cap` lines (at least 0). */
export function pickDepth(counts: number[], wanted: number, cap: number): number {
  for (let k = Math.min(wanted, counts.length - 1); k > 0; k--) if (counts[k] <= cap) return k;
  return 0;
}

/**
 * Symbols the turtle may read per allowed line. Bounds the work when rules
 * grow the string without drawing much (e.g. X = XX with no draw letters).
 */
export const SYMBOLS_PER_LINE = 8;

/** Numbers per line in Drawing.lines: x0, y0, x1, y1, position along the path, branch depth. */
export const FLOATS_PER_LINE = 6;

export interface Drawing {
  /** FLOATS_PER_LINE numbers per line, in frame coordinates. */
  lines: Float32Array<ArrayBuffer>;
  count: number;
  /** The depth actually drawn (less than asked for if the cap was hit). */
  depth: number;
  /** Lines the requested depth would have had. */
  wanted: number;
}

/**
 * Rewrite and walk the turtle. Draws the deepest whole picture with at most
 * `cap` lines. Throws LSystemError for mistakes in the text.
 */
export function buildDrawing(spec: LSystemSpec, cap: number): Drawing {
  checkAxiom(spec.axiom, spec.draw);
  const rules = parseRules(spec.rules);
  const axiom = spec.axiom.replace(/\s+/g, '');
  const wantedDepth = Math.max(0, Math.min(MAX_DEPTH, Math.round(spec.depth)));
  const counts = lineCounts(axiom, rules, spec.draw, wantedDepth);
  const work = symbolCounts(axiom, rules, wantedDepth);
  // A depth whose string is too long to walk counts as too many lines.
  const affordable = counts.map((c, k) => (work[k] <= SYMBOLS_PER_LINE * cap ? c : Infinity));
  const depth = pickDepth(affordable, wantedDepth, cap);
  const n = Math.min(counts[depth], cap);
  const { draw, move } = letters(spec.draw);

  const pts = new Float64Array(4 * n);
  const branch = new Uint16Array(n);
  let count = 0;
  let x = 0;
  let y = 0;
  let dir = (spec.heading * Math.PI) / 180;
  const turn = (spec.angle * Math.PI) / 180;
  let level = 0;
  let maxLevel = 0;
  const saved: number[] = [];

  // Rewriting stack: strings being read, where we are in each, and their depth.
  const strs: string[] = [axiom];
  const pos: number[] = [0];
  const depths: number[] = [depth];
  while (strs.length) {
    const top = strs.length - 1;
    const s = strs[top];
    if (pos[top] >= s.length) {
      strs.pop();
      pos.pop();
      depths.pop();
      continue;
    }
    const c = s[pos[top]++];
    const d = depths[top];
    const body = d > 0 ? rules.get(c) : undefined;
    if (body !== undefined) {
      strs.push(body);
      pos.push(0);
      depths.push(d - 1);
      continue;
    }
    if (draw.has(c) || move.has(c)) {
      const nx = x + Math.cos(dir);
      const ny = y + Math.sin(dir);
      if (draw.has(c) && count < n) {
        const o = 4 * count;
        pts[o] = x;
        pts[o + 1] = y;
        pts[o + 2] = nx;
        pts[o + 3] = ny;
        branch[count++] = level;
        // The deepest drawn branch (brackets may go deeper without drawing).
        if (level > maxLevel) maxLevel = level;
      }
      x = nx;
      y = ny;
    } else if (c === '+') dir += turn;
    else if (c === '-') dir -= turn;
    else if (c === '|') dir += Math.PI;
    else if (c === '[') {
      saved.push(x, y, dir);
      level++;
    } else if (c === ']' && saved.length) {
      dir = saved.pop()!;
      y = saved.pop()!;
      x = saved.pop()!;
      level--;
    }
  }

  // Fit into [-1, 1]², centered, with a small margin.
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < 4 * count; i += 2) {
    x0 = Math.min(x0, pts[i]);
    x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]);
    y1 = Math.max(y1, pts[i + 1]);
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const s = (Math.max(x1 - x0, y1 - y0, 1e-9) / 2) * 1.04;
  const lines = new Float32Array(FLOATS_PER_LINE * count);
  for (let k = 0; k < count; k++) {
    const o = FLOATS_PER_LINE * k;
    lines[o] = (pts[4 * k] - cx) / s;
    lines[o + 1] = (pts[4 * k + 1] - cy) / s;
    lines[o + 2] = (pts[4 * k + 2] - cx) / s;
    lines[o + 3] = (pts[4 * k + 3] - cy) / s;
    lines[o + 4] = count > 1 ? k / (count - 1) : 0;
    lines[o + 5] = maxLevel > 0 ? branch[k] / maxLevel : 0;
  }
  return { lines, count, depth, wanted: counts[wantedDepth] };
}

// ---------------------------------------------------------------- presets

export type LineColoring = 'path' | 'branch';

export interface LSystemPreset extends LSystemSpec {
  name: string;
  coloring: LineColoring;
}

export const LSYSTEM_PRESETS: LSystemPreset[] = [
  { name: 'Koch snowflake', axiom: 'F--F--F', rules: 'F = F+F--F+F', angle: 60, heading: 0, depth: 5, draw: 'F', coloring: 'path' },
  { name: 'Heighway dragon', axiom: 'FX', rules: 'X = X+YF+\nY = -FX-Y', angle: 90, heading: 0, depth: 14, draw: 'F', coloring: 'path' },
  { name: 'Hilbert curve', axiom: 'A', rules: 'A = +BF-AFA-FB+\nB = -AF+BFB+FA-', angle: 90, heading: 0, depth: 6, draw: 'F', coloring: 'path' },
  { name: 'Gosper curve', axiom: 'A', rules: 'A = A-B--B+A++AA+B-\nB = +A-BB--B-A++A+B', angle: 60, heading: 0, depth: 4, draw: 'AB', coloring: 'path' },
  { name: 'Sierpinski arrowhead', axiom: 'A', rules: 'A = B-A-B\nB = A+B+A', angle: 60, heading: 0, depth: 7, draw: 'AB', coloring: 'path' },
  { name: 'Lévy C curve', axiom: 'F', rules: 'F = +F--F+', angle: 45, heading: 0, depth: 14, draw: 'F', coloring: 'path' },
  { name: 'Fractal plant', axiom: 'X', rules: 'X = F+[[X]-X]-F[-FX]+X\nF = FF', angle: 25, heading: 65, depth: 6, draw: 'F', coloring: 'branch' },
  { name: 'Bush', axiom: 'F', rules: 'F = FF-[-F+F+F]+[+F-F-F]', angle: 22.5, heading: 90, depth: 4, draw: 'F', coloring: 'branch' },
  { name: 'Twig', axiom: 'F', rules: 'F = F[+F]F[-F][F]', angle: 20, heading: 90, depth: 5, draw: 'F', coloring: 'branch' },
];

export function lsystemPreset(name: string): LSystemPreset | undefined {
  return LSYSTEM_PRESETS.find((p) => p.name === name);
}
