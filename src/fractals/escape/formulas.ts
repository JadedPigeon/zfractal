// The built-in escape-time formulas. `id` is the FORMULA define the shader
// template switches on (see escape.frag.glsl).

import type { View } from '../../core/view';

export type FormulaKey = 'mandelbrot' | 'burningShip' | 'tricorn' | 'multibrot';

export interface FormulaInfo {
  key: FormulaKey;
  label: string;
  id: number;
  /** Starting view for the parameter plane (the "Mandelbrot-like" picture). */
  home: View;
}

export const FORMULAS: FormulaInfo[] = [
  { key: 'mandelbrot', label: 'Mandelbrot  z² + c', id: 0, home: { cx: -0.5, cy: 0, radius: 1.5 } },
  { key: 'burningShip', label: 'Burning Ship', id: 1, home: { cx: -0.4, cy: 0.45, radius: 1.2 } },
  { key: 'tricorn', label: 'Tricorn  conj(z)² + c', id: 2, home: { cx: -0.3, cy: 0, radius: 1.5 } },
  { key: 'multibrot', label: 'Multibrot  zⁿ + c', id: 3, home: { cx: 0, cy: 0, radius: 1.5 } },
];

/** Starting view for any Julia set. */
export const JULIA_HOME: View = { cx: 0, cy: 0, radius: 1.5 };

export function formulaInfo(key: FormulaKey): FormulaInfo {
  return FORMULAS.find((f) => f.key === key) ?? FORMULAS[0];
}

export function isFormulaKey(s: string): s is FormulaKey {
  return FORMULAS.some((f) => f.key === s);
}
