// Parser for typed formulas like "z^2 + sin(c)/c".
//
// Grammar (loosest to tightest):
//   sum      = product (("+" | "-") product)*
//   product  = unary (("*" | "/" | implicit) unary)*      e.g. 2z, 3(z + 1)
//   unary    = "-" unary | power
//   power    = primary ("^" unary)?                       right-assoc: z^2^3 = z^(2^3)
//   primary  = number | number "i" | name | name "(" sum ")" | "(" sum ")"
// So -z^2 = -(z^2) and 2z^2 = 2(z^2), as in ordinary math.

export type FnName = (typeof FUNCTIONS)[number];
export const FUNCTIONS = [
  'sin',
  'cos',
  'tan',
  'sinh',
  'cosh',
  'exp',
  'log',
  'sqrt',
  'abs',
  'mag',
  'conj',
  're',
  'im',
] as const;

/** What each function does, for the help text and error messages. */
export const FUNCTION_HELP: Record<FnName, string> = {
  sin: 'sine',
  cos: 'cosine',
  tan: 'tangent',
  sinh: 'hyperbolic sine',
  cosh: 'hyperbolic cosine',
  exp: 'e to the power',
  log: 'natural log',
  sqrt: 'square root',
  abs: 'absolute value of each part: |re| + |im|·i (Burning Ship style)',
  mag: 'magnitude |z|, as a real number',
  conj: 'complex conjugate',
  re: 'real part',
  im: 'imaginary part (as a real number)',
};

export type Var = 'z' | 'c';

export type Node =
  | { kind: 'num'; re: number; im: number }
  | { kind: 'var'; name: Var }
  | { kind: 'neg'; arg: Node }
  | { kind: 'bin'; op: '+' | '-' | '*' | '/' | '^'; left: Node; right: Node }
  | { kind: 'call'; fn: FnName; arg: Node };

/** A problem in the typed formula, at character `pos` (0-based) of the original text. */
export class FormulaError extends Error {
  /** Which text box the problem is in. */
  field: 'formula' | 'start' = 'formula';

  constructor(
    message: string,
    readonly pos: number,
  ) {
    super(message);
  }
}

type Tok =
  | { t: 'num'; value: number; imag: boolean; pos: number }
  | { t: 'name'; value: string; pos: number }
  | { t: 'op'; value: string; pos: number }
  | { t: 'end'; pos: number };

/** Characters people may paste instead of plain ASCII operators. */
const OP_ALIASES: Record<string, string> = { '−': '-', '×': '*', '·': '*', '÷': '/' };

function lex(src: string, offset: number): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const pos = offset + i;
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      // "2i" is an imaginary number, but "2in" is not (that's 2 times "in").
      const imag = src[i] === 'i' && !/[A-Za-z0-9_]/.test(src[i + 1] ?? '');
      if (imag) i++;
      toks.push({ t: 'num', value: Number(num[0]), imag, pos });
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (name) {
      toks.push({ t: 'name', value: name[0], pos });
      i += name[0].length;
      continue;
    }
    if (src.startsWith('**', i)) {
      toks.push({ t: 'op', value: '^', pos });
      i += 2;
      continue;
    }
    const op = OP_ALIASES[ch] ?? ch;
    if ('+-*/^()'.includes(op)) {
      toks.push({ t: 'op', value: op, pos });
      i++;
      continue;
    }
    throw new FormulaError(`Unexpected character '${ch}'`, pos);
  }
  toks.push({ t: 'end', pos: offset + src.length });
  return toks;
}

/**
 * Parse `text` into a tree. `vars` lists the variable names allowed (e.g.
 * only c for a starting value). A leading "z =" is allowed and ignored.
 */
export function parseFormula(text: string, vars: readonly Var[] = ['z', 'c']): Node {
  const prefix = /^\s*z\s*(=|:=|<-|←)/.exec(text);
  const offset = prefix ? prefix[0].length : 0;
  const toks = lex(text.slice(offset), offset);
  let k = 0;
  const peek = () => toks[k];
  const next = () => toks[k++];
  const isOp = (tok: Tok, v: string) => tok.t === 'op' && tok.value === v;

  if (peek().t === 'end') throw new FormulaError('The formula is empty', peek().pos);

  function sum(): Node {
    let left = product();
    for (;;) {
      const tok = peek();
      if (isOp(tok, '+') || isOp(tok, '-')) {
        next();
        left = { kind: 'bin', op: (tok as { value: '+' | '-' }).value, left, right: product() };
      } else return left;
    }
  }

  function product(): Node {
    let left = unary();
    for (;;) {
      const tok = peek();
      if (isOp(tok, '*') || isOp(tok, '/')) {
        next();
        left = { kind: 'bin', op: (tok as { value: '*' | '/' }).value, left, right: unary() };
      } else if (tok.t === 'num' || tok.t === 'name' || isOp(tok, '(')) {
        // Implicit multiplication: 2z, 3(z + 1), z c.
        left = { kind: 'bin', op: '*', left, right: unary() };
      } else return left;
    }
  }

  function unary(): Node {
    if (isOp(peek(), '-')) {
      next();
      return { kind: 'neg', arg: unary() };
    }
    if (isOp(peek(), '+')) {
      next();
      return unary();
    }
    return power();
  }

  function power(): Node {
    const base = primary();
    if (isOp(peek(), '^')) {
      next();
      return { kind: 'bin', op: '^', left: base, right: unary() };
    }
    return base;
  }

  function primary(): Node {
    const tok = next();
    if (tok.t === 'num') return tok.imag ? { kind: 'num', re: 0, im: tok.value } : { kind: 'num', re: tok.value, im: 0 };
    if (tok.t === 'name') {
      const name = tok.value;
      if ((FUNCTIONS as readonly string[]).includes(name)) {
        if (!isOp(peek(), '(')) throw new FormulaError(`'${name}' needs parentheses, like ${name}(z)`, peek().pos);
        const open = next();
        const arg = sum();
        if (!isOp(peek(), ')')) throw new FormulaError(`Missing ')' for the '(' at position ${open.pos + 1}`, peek().pos);
        next();
        return { kind: 'call', fn: name as FnName, arg };
      }
      if ((vars as readonly string[]).includes(name)) return { kind: 'var', name: name as Var };
      if (name === 'i') return { kind: 'num', re: 0, im: 1 };
      if (name === 'pi') return { kind: 'num', re: Math.PI, im: 0 };
      if (name === 'e') return { kind: 'num', re: Math.E, im: 0 };
      if (isOp(peek(), '(')) {
        throw new FormulaError(`Unknown function '${name}'. Available: ${FUNCTIONS.join(', ')}`, tok.pos);
      }
      const allowed = [...vars, 'i', 'pi', 'e'].join(', ');
      // "zc" or "cz": two letters typed together.
      const hint = /^[zc]{2,}$/.test(name) ? ` (to multiply, write ${name.split('').join('*')})` : '';
      throw new FormulaError(`Unknown name '${name}'${hint}. Use ${allowed}`, tok.pos);
    }
    if (isOp(tok, '(')) {
      const inner = sum();
      if (!isOp(peek(), ')')) throw new FormulaError(`Missing ')' for the '(' at position ${tok.pos + 1}`, peek().pos);
      next();
      return inner;
    }
    if (tok.t === 'end') throw new FormulaError('The formula ends too early', tok.pos);
    throw new FormulaError(`Unexpected '${tok.value}'`, tok.pos);
  }

  const tree = sum();
  const rest = peek();
  if (rest.t !== 'end') {
    throw new FormulaError(isOp(rest, ')') ? "Unexpected ')'" : `Unexpected '${rest.value}'`, rest.pos);
  }
  return tree;
}

/** Fully parenthesized text of a tree (for tests and debugging). */
export function formatNode(n: Node): string {
  switch (n.kind) {
    case 'num':
      return n.im === 0 ? String(n.re) : n.re === 0 ? `${n.im}i` : `(${n.re}+${n.im}i)`;
    case 'var':
      return n.name;
    case 'neg':
      return `(-${formatNode(n.arg)})`;
    case 'bin':
      return `(${formatNode(n.left)} ${n.op} ${formatNode(n.right)})`;
    case 'call':
      return `${n.fn}(${formatNode(n.arg)})`;
  }
}
