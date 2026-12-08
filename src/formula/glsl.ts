// Turns a parsed formula into GLSL for the escape-time shader (FORMULA 4):
//
//   vec2 customIterate(vec2 z, vec2 c)                 the next z
//   void customJacobians(vec2 z, vec2 c, out mat2 Jz, out mat2 Jc)
//   vec2 customStart(vec2 c, out mat2 J0)              z0 for the c-plane
//
// The Jacobians (2x2 real matrices, columns = derivatives along x and y)
// drive distance-estimate coloring. They're computed alongside the value,
// one step at a time (forward-mode differentiation), so they're exact even
// for functions like abs and conj that have no complex derivative.
// The complex helpers used here (csq, cmul, cdiv, cexp, ...) live in
// escape.frag.glsl.

import { FormulaError, type Node, type Var, parseFormula } from './parse';

export interface CompiledFormula {
  /** Text the user typed. */
  source: string;
  start: string;
  glsl: string;
  /**
   * Growth rate of |z| per step for large z (the polynomial degree in z), used
   * to keep smooth coloring smooth. 2 when it can't be worked out.
   */
  degree: number;
}

/** Parse and compile; throws FormulaError (saying which field) on a typing mistake. */
export function compileFormula(source: string, start: string): CompiledFormula {
  const step = parseFormula(source, ['z', 'c']);
  let z0: Node;
  try {
    z0 = parseFormula(start, ['c']);
  } catch (err) {
    if (err instanceof FormulaError) err.field = 'start';
    throw err;
  }
  const glsl = [
    valueFunction('vec2 customIterate(vec2 z, vec2 c)', step),
    jacobianFunction('void customJacobians(vec2 z, vec2 c, out mat2 Jz, out mat2 Jc)', step, ['z', 'c'], ['Jz', 'Jc']),
    jacobianFunction('vec2 customStart(vec2 c, out mat2 J0)', z0, ['c'], ['J0'], true),
  ].join('\n\n');
  return { source, start, glsl, degree: estimateDegree(step) };
}

// ---------------------------------------------------------------- code generation

const fmt = (x: number) => {
  // GLSL float literals need a decimal point or exponent.
  const s = String(x);
  return /[.eE]/.test(s) ? s : `${s}.0`;
};
const cnum = (re: number, im: number) => `vec2(${fmt(re)}, ${fmt(im)})`;

/** Integer powers up to this get exact repeated multiplication. */
const MAX_INT_POWER = 16;

class Emitter {
  lines: string[] = [];
  private n = 0;

  tmp(expr: string): string {
    const name = `t${this.n++}`;
    this.lines.push(`  vec2 ${name} = ${expr};`);
    return name;
  }
}

/** Constant exponent of `n`, if it's a real number. */
function realConst(n: Node): number | null {
  if (n.kind === 'num' && n.im === 0) return n.re;
  if (n.kind === 'neg') {
    const v = realConst(n.arg);
    return v === null ? null : -v;
  }
  return null;
}

/** z^k for an integer k >= 1, by repeated squaring. */
function intPower(e: Emitter, a: string, k: number): string {
  let result: string | null = null;
  let base = a;
  while (k > 0) {
    if (k & 1) result = result ? e.tmp(`cmul(${result}, ${base})`) : base;
    k >>= 1;
    if (k) base = e.tmp(`cmul(${base}, ${base})`);
  }
  return result!;
}

/**
 * Holomorphic functions: GLSL for f(a), and for f'(a) given a and the
 * variable `v` already holding f(a).
 */
const HOLOMORPHIC: Record<string, { value: (a: string) => string; deriv: (a: string, v: string) => string }> = {
  sin: { value: (a) => `csin(${a})`, deriv: (a) => `ccos(${a})` },
  cos: { value: (a) => `ccos(${a})`, deriv: (a) => `-csin(${a})` },
  tan: { value: (a) => `ctan(${a})`, deriv: (a) => `cdiv(vec2(1.0, 0.0), csq(ccos(${a})))` },
  sinh: { value: (a) => `csinh(${a})`, deriv: (a) => `ccosh(${a})` },
  cosh: { value: (a) => `ccosh(${a})`, deriv: (a) => `csinh(${a})` },
  exp: { value: (a) => `cexp(${a})`, deriv: (_a, v) => v },
  log: { value: (a) => `clog(${a})`, deriv: (a) => `cdiv(vec2(1.0, 0.0), ${a})` },
  sqrt: { value: (a) => `csqrt(${a})`, deriv: (_a, v) => `cdiv(vec2(0.5, 0.0), ${v})` },
};

function valueOf(e: Emitter, n: Node): string {
  switch (n.kind) {
    case 'num':
      return cnum(n.re, n.im);
    case 'var':
      return n.name;
    case 'neg':
      return e.tmp(`-${valueOf(e, n.arg)}`);
    case 'bin': {
      if (n.op === '^') return powerValue(e, n.left, n.right);
      const a = valueOf(e, n.left);
      const b = valueOf(e, n.right);
      if (n.op === '+' || n.op === '-') return e.tmp(`${a} ${n.op} ${b}`);
      return e.tmp(n.op === '*' ? `cmul(${a}, ${b})` : `cdiv(${a}, ${b})`);
    }
    case 'call': {
      const a = valueOf(e, n.arg);
      if (n.fn in HOLOMORPHIC) return e.tmp(HOLOMORPHIC[n.fn].value(a));
      return e.tmp(NON_HOLOMORPHIC[n.fn].value(a));
    }
  }
}

/** a^k for a nonzero integer k (possibly negative). */
function intPowerSigned(e: Emitter, a: string, k: number): string {
  const p = intPower(e, a, Math.abs(k));
  return k > 0 ? p : e.tmp(`cdiv(vec2(1.0, 0.0), ${p})`);
}

function powerValue(e: Emitter, baseNode: Node, expNode: Node): string {
  const k = realConst(expNode);
  const a = valueOf(e, baseNode);
  if (k !== null && Number.isInteger(k) && Math.abs(k) <= MAX_INT_POWER) {
    return k === 0 ? cnum(1, 0) : intPowerSigned(e, a, k);
  }
  if (k !== null) return e.tmp(`cpowr(${a}, ${fmt(k)})`);
  // a^b = exp(b log a) for a complex exponent.
  const b = valueOf(e, expNode);
  return e.tmp(`cexp(cmul(${b}, clog(${a})))`);
}

/** Functions without a complex derivative: value and derivative rules. */
const NON_HOLOMORPHIC: Record<string, { value: (a: string) => string; deriv: (a: string, da: string) => string }> = {
  abs: { value: (a) => `abs(${a})`, deriv: (a, da) => `vec2(${a}.x < 0.0 ? -1.0 : 1.0, ${a}.y < 0.0 ? -1.0 : 1.0) * ${da}` },
  mag: { value: (a) => `vec2(length(${a}), 0.0)`, deriv: (a, da) => `vec2(dot(${a}, ${da}) / max(length(${a}), 1e-30), 0.0)` },
  conj: { value: (a) => `vec2(${a}.x, -${a}.y)`, deriv: (_a, da) => `vec2(${da}.x, -${da}.y)` },
  re: { value: (a) => `vec2(${a}.x, 0.0)`, deriv: (_a, da) => `vec2(${da}.x, 0.0)` },
  im: { value: (a) => `vec2(${a}.y, 0.0)`, deriv: (_a, da) => `vec2(${da}.y, 0.0)` },
};

function valueFunction(signature: string, tree: Node): string {
  const e = new Emitter();
  const v = valueOf(e, tree);
  return [`${signature} {`, ...e.lines, `  return ${v};`, '}'].join('\n');
}

// ---- forward-mode derivatives

/** Partial derivative directions: x and y of each variable. */
type Dir = 'zx' | 'zy' | 'cx' | 'cy';

/** A value and its partial derivatives; a missing direction means zero. */
interface Dual {
  v: string;
  d: Partial<Record<Dir, string>>;
}

/** Apply `f` to each nonzero derivative of `src`. */
function mapDerivs(e: Emitter, src: Dual, f: (da: string) => string): Dual['d'] {
  return Object.fromEntries(Object.entries(src.d).map(([k, da]) => [k, e.tmp(f(da!))]));
}

function dualOf(e: Emitter, n: Node, dirs: Dir[]): Dual {
  switch (n.kind) {
    case 'num':
      return { v: cnum(n.re, n.im), d: {} };
    case 'var': {
      const d: Dual['d'] = {};
      for (const dir of dirs) {
        if (dir[0] === n.name) d[dir] = dir[1] === 'x' ? 'vec2(1.0, 0.0)' : 'vec2(0.0, 1.0)';
      }
      return { v: n.name, d };
    }
    case 'neg': {
      const a = dualOf(e, n.arg, dirs);
      return { v: e.tmp(`-${a.v}`), d: mapDerivs(e, a, (da) => `-${da}`) };
    }
    case 'bin': {
      if (n.op === '^') return powerDual(e, n.left, n.right, dirs);
      const a = dualOf(e, n.left, dirs);
      const b = dualOf(e, n.right, dirs);
      const d: Dual['d'] = {};
      if (n.op === '+' || n.op === '-') {
        const v = e.tmp(`${a.v} ${n.op} ${b.v}`);
        for (const dir of dirs) {
          const da = a.d[dir];
          const db = b.d[dir];
          if (da && db) d[dir] = e.tmp(`${da} ${n.op} ${db}`);
          else if (da) d[dir] = da;
          else if (db) d[dir] = n.op === '+' ? db : e.tmp(`-${db}`);
        }
        return { v, d };
      }
      if (n.op === '*') {
        const v = e.tmp(`cmul(${a.v}, ${b.v})`);
        for (const dir of dirs) {
          const terms = [];
          if (a.d[dir]) terms.push(`cmul(${a.d[dir]}, ${b.v})`);
          if (b.d[dir]) terms.push(`cmul(${a.v}, ${b.d[dir]})`);
          if (terms.length) d[dir] = e.tmp(terms.join(' + '));
        }
        return { v, d };
      }
      // Division: (a/b)' = (a' - (a/b) b') / b
      const v = e.tmp(`cdiv(${a.v}, ${b.v})`);
      for (const dir of dirs) {
        const da = a.d[dir];
        const db = b.d[dir];
        if (!da && !db) continue;
        const num = da && db ? `${da} - cmul(${v}, ${db})` : da ? da : `-cmul(${v}, ${db})`;
        d[dir] = e.tmp(`cdiv(${num}, ${b.v})`);
      }
      return { v, d };
    }
    case 'call': {
      const a = dualOf(e, n.arg, dirs);
      if (n.fn in HOLOMORPHIC) {
        const rule = HOLOMORPHIC[n.fn];
        const v = e.tmp(rule.value(a.v));
        if (Object.keys(a.d).length === 0) return { v, d: {} };
        // Chain rule with the complex derivative f'(a).
        const fp = e.tmp(rule.deriv(a.v, v));
        return { v, d: mapDerivs(e, a, (da) => `cmul(${fp}, ${da})`) };
      }
      const rule = NON_HOLOMORPHIC[n.fn];
      return { v: e.tmp(rule.value(a.v)), d: mapDerivs(e, a, (da) => rule.deriv(a.v, da)) };
    }
  }
}

function powerDual(e: Emitter, baseNode: Node, expNode: Node, dirs: Dir[]): Dual {
  const k = realConst(expNode);
  const a = dualOf(e, baseNode, dirs);
  if (k !== null) {
    if (k === 0) return { v: cnum(1, 0), d: {} };
    if (k === 1) return a;
    let v: string;
    let fp: string; // k a^(k-1)
    if (Number.isInteger(k) && Math.abs(k) <= MAX_INT_POWER) {
      const pkm1 = k - 1 === 0 ? cnum(1, 0) : intPowerSigned(e, a.v, k - 1);
      v = e.tmp(`cmul(${pkm1}, ${a.v})`);
      fp = e.tmp(`${fmt(k)} * ${pkm1}`);
    } else {
      v = e.tmp(`cpowr(${a.v}, ${fmt(k)})`);
      fp = e.tmp(`${fmt(k)} * cpowr(${a.v}, ${fmt(k - 1)})`);
    }
    return { v, d: mapDerivs(e, a, (da) => `cmul(${fp}, ${da})`) };
  }
  // a^b = exp(b log a), differentiated as such.
  const rewritten: Node = {
    kind: 'call',
    fn: 'exp',
    arg: { kind: 'bin', op: '*', left: expNode, right: { kind: 'call', fn: 'log', arg: baseNode } },
  };
  return dualOf(e, rewritten, dirs);
}

function jacobianFunction(signature: string, tree: Node, vars: Var[], outs: string[], returnsValue = false): string {
  const e = new Emitter();
  const dirs = vars.flatMap((v) => [`${v}x`, `${v}y`] as Dir[]);
  const r = dualOf(e, tree, dirs);
  const zero = 'vec2(0.0)';
  const body = vars.map(
    (v, i) => `  ${outs[i]} = mat2(${r.d[`${v}x` as Dir] ?? zero}, ${r.d[`${v}y` as Dir] ?? zero});`,
  );
  return [`${signature} {`, ...e.lines, ...body, ...(returnsValue ? [`  return ${r.v};`] : []), '}'].join('\n');
}

// ---------------------------------------------------------------- degree

/** Polynomial degree in z, or NaN when it isn't a polynomial-like expression. */
function degreeOf(n: Node): number {
  switch (n.kind) {
    case 'num':
      return 0;
    case 'var':
      return n.name === 'z' ? 1 : 0;
    case 'neg':
      return degreeOf(n.arg);
    case 'bin': {
      const a = degreeOf(n.left);
      if (n.op === '^') {
        const k = realConst(n.right);
        return k === null ? (a === 0 && degreeOf(n.right) === 0 ? 0 : NaN) : a * k;
      }
      const b = degreeOf(n.right);
      if (n.op === '+' || n.op === '-') return Math.max(a, b);
      return n.op === '*' ? a + b : a - b;
    }
    case 'call': {
      const a = degreeOf(n.arg);
      if (['abs', 'mag', 'conj', 're', 'im'].includes(n.fn)) return a;
      return a === 0 ? 0 : NaN; // sin(z) etc. grow faster than any power
    }
  }
}

/** Degree to use for smooth coloring, between 1.1 and 16 (2 if unknown). */
export function estimateDegree(tree: Node): number {
  const d = degreeOf(tree);
  return Number.isFinite(d) && d > 1 ? Math.min(16, Math.max(1.1, d)) : 2;
}
