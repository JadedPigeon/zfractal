import { describe, expect, it } from 'vitest';
import { compileFormula, estimateDegree } from '../src/formula/glsl';
import { FormulaError, formatNode, parseFormula } from '../src/formula/parse';

const p = (s: string) => formatNode(parseFormula(s));

/** The error a formula raises, as [message, position]. */
function errorOf(s: string, vars?: ('z' | 'c')[]): [string, number] {
  try {
    parseFormula(s, vars);
  } catch (err) {
    if (err instanceof FormulaError) return [err.message, err.pos];
    throw err;
  }
  throw new Error(`no error for ${s}`);
}

describe('parseFormula', () => {
  it('follows the usual precedence', () => {
    expect(p('z^2 + c')).toBe('((z ^ 2) + c)');
    expect(p('1 + 2*3')).toBe('(1 + (2 * 3))');
    expect(p('-z^2')).toBe('(-(z ^ 2))');
    expect(p('z^2^3')).toBe('(z ^ (2 ^ 3))');
    expect(p('z^-1')).toBe('(z ^ (-1))');
    expect(p('a - b - c'.replace(/[ab]/g, 'z'))).toBe('((z - z) - c)');
    expect(p('z/c/2')).toBe('((z / c) / 2)');
  });

  it('understands implicit multiplication', () => {
    expect(p('2z')).toBe('(2 * z)');
    expect(p('2z^2')).toBe('(2 * (z ^ 2))');
    expect(p('3(z + 1)')).toBe('(3 * (z + 1))');
    expect(p('z c')).toBe('(z * c)');
  });

  it('reads numbers, imaginary numbers and constants', () => {
    expect(p('1.5e-3')).toBe('0.0015');
    expect(p('.5')).toBe('0.5');
    expect(p('0.3i')).toBe('0.3i');
    expect(p('i')).toBe('1i');
    expect(p('pi')).toBe(String(Math.PI));
    expect(p('e')).toBe(String(Math.E));
  });

  it('reads functions and unicode operators', () => {
    expect(p('sin(z) × cos(c)')).toBe('(sin(z) * cos(c))');
    expect(p('z − c ÷ 2')).toBe('(z - (c / 2))');
    expect(p('z**2')).toBe('(z ^ 2)');
    expect(p('conj(abs(z)^2) + c')).toBe('(conj((abs(z) ^ 2)) + c)');
  });

  it('ignores a leading "z ="', () => {
    expect(p('z = z^2 + c')).toBe('((z ^ 2) + c)');
    expect(p('  z ← z + c')).toBe('(z + c)');
  });

  it('explains mistakes, with the position', () => {
    expect(errorOf('')).toEqual(['The formula is empty', 0]);
    expect(errorOf('z^2 +')).toEqual(['The formula ends too early', 5]);
    expect(errorOf('(z + c')).toEqual(["Missing ')' for the '(' at position 1", 6]);
    expect(errorOf('z + c)')).toEqual(["Unexpected ')'", 5]);
    expect(errorOf('sni(z)')[0]).toMatch(/^Unknown function 'sni'\. Available: sin, cos/);
    expect(errorOf('sin z')).toEqual(["'sin' needs parentheses, like sin(z)", 4]);
    expect(errorOf('z + x')).toEqual(["Unknown name 'x'. Use z, c, i, pi, e", 4]);
    expect(errorOf('zc')[0]).toBe("Unknown name 'zc' (to multiply, write z*c). Use z, c, i, pi, e");
    expect(errorOf('z + $')).toEqual(["Unexpected character '$'", 4]);
    expect(errorOf('z = z + $')).toEqual(["Unexpected character '$'", 8]);
  });

  it('only allows the listed variables', () => {
    expect(errorOf('z + c', ['c'])).toEqual(["Unknown name 'z'. Use c, i, pi, e", 0]);
  });
});

describe('estimateDegree', () => {
  const d = (s: string) => estimateDegree(parseFormula(s));
  it('finds the polynomial degree in z', () => {
    expect(d('z^2 + c')).toBe(2);
    expect(d('z^3 + c')).toBe(3);
    expect(d('c*z*(1 - z)')).toBe(2);
    expect(d('conj(abs(z)^2) + c')).toBe(2);
    expect(d('((z^2 + c - 1)/(2z + c - 2))^2')).toBe(2); // Magnet I
    expect(d('z^2.5 + c')).toBe(2.5);
    expect(d('z^1.05 + c')).toBe(1.1); // kept away from 1 (smooth coloring divides by log)
  });

  it('falls back to 2 when there is no simple degree', () => {
    expect(d('sin(z) * c')).toBe(2);
    expect(d('z^c')).toBe(2);
    expect(d('z + c')).toBe(2);
    expect(d('(z^2 + c - 1)/(2z + c - 2)')).toBe(2); // degree 1
  });
});

describe('compileFormula', () => {
  it('produces the three GLSL functions', () => {
    const f = compileFormula('z^2 + c', '0');
    expect(f.glsl).toContain('vec2 customIterate(vec2 z, vec2 c)');
    expect(f.glsl).toContain('void customJacobians(vec2 z, vec2 c, out mat2 Jz, out mat2 Jc)');
    expect(f.glsl).toContain('vec2 customStart(vec2 c, out mat2 J0)');
    expect(f.degree).toBe(2);
  });

  it('writes float literals GLSL accepts', () => {
    const f = compileFormula('2z + 3', '1');
    expect(f.glsl).toContain('vec2(2.0, 0.0)');
    expect(f.glsl).toContain('vec2(3.0, 0.0)');
    expect(f.glsl).not.toMatch(/vec2\(\d+, /);
  });

  it('gives a constant start a zero Jacobian', () => {
    const f = compileFormula('z^2 + c', '0.5');
    expect(f.glsl).toContain('J0 = mat2(vec2(0.0), vec2(0.0));');
  });

  it('says which field a mistake is in', () => {
    const where = (formula: string, start: string) => {
      try {
        compileFormula(formula, start);
      } catch (err) {
        return (err as FormulaError).field;
      }
      return null;
    };
    expect(where('z^2 +', '0')).toBe('formula');
    expect(where('z^2 + c', 'z')).toBe('start');
    expect(where('z^2 + c', '0')).toBeNull();
  });
});
