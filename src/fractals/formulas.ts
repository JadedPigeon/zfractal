// Every fractal the app can draw. `family` says which renderer draws it;
// `id` is that renderer's shader variant (FORMULA in escape.frag.glsl,
// NOVA in newton.frag.glsl; unused for IFS).

import type { View } from '../core/view';

export type FormulaKey =
  | 'mandelbrot'
  | 'burningShip'
  | 'tricorn'
  | 'multibrot'
  | 'custom'
  | 'newton'
  | 'nova'
  | 'ifs'
  | 'lsystem';
export type Family = 'escape' | 'newton' | 'ifs' | 'lsystem';

export interface FormulaInfo {
  key: FormulaKey;
  label: string;
  family: Family;
  id: number;
  /** Starting view for the main picture. */
  home: View;
  /** Starting view for its Julia sets, or null if it has none. */
  juliaHome: View | null;
}

/** Starting view for escape-time Julia sets. */
export const JULIA_HOME: View = { cx: 0, cy: 0, radius: 1.5 };

export const FORMULAS: FormulaInfo[] = [
  {
    key: 'mandelbrot',
    label: 'Mandelbrot  z² + c',
    family: 'escape',
    id: 0,
    home: { cx: -0.5, cy: 0, radius: 1.5 },
    juliaHome: JULIA_HOME,
  },
  {
    key: 'burningShip',
    label: 'Burning Ship',
    family: 'escape',
    id: 1,
    home: { cx: -0.4, cy: 0.45, radius: 1.2 },
    juliaHome: JULIA_HOME,
  },
  {
    key: 'tricorn',
    label: 'Tricorn  conj(z)² + c',
    family: 'escape',
    id: 2,
    home: { cx: -0.3, cy: 0, radius: 1.5 },
    juliaHome: JULIA_HOME,
  },
  {
    key: 'multibrot',
    label: 'Multibrot  zⁿ + c',
    family: 'escape',
    id: 3,
    home: { cx: 0, cy: 0, radius: 1.5 },
    juliaHome: JULIA_HOME,
  },
  {
    key: 'custom',
    label: 'Your formula',
    family: 'escape',
    id: 4,
    home: { cx: -0.5, cy: 0, radius: 2 },
    juliaHome: { cx: 0, cy: 0, radius: 2 },
  },
  {
    key: 'newton',
    label: 'Newton  z − a·p/p′',
    family: 'newton',
    id: 0,
    home: { cx: 0, cy: 0, radius: 1.5 },
    juliaHome: null,
  },
  {
    key: 'nova',
    label: 'Nova  z − a·p/p′ + c',
    family: 'newton',
    id: 1,
    home: { cx: -0.3, cy: 0, radius: 1.05 },
    juliaHome: { cx: 0, cy: 0, radius: 2 },
  },
  {
    key: 'ifs',
    label: 'IFS  (chaos game)',
    family: 'ifs',
    id: 0,
    // The maps' reference square, [-1, 1]², with a little room around it.
    home: { cx: 0, cy: 0, radius: 1.08 },
    juliaHome: null,
  },
  {
    key: 'lsystem',
    label: 'L-system',
    family: 'lsystem',
    id: 0,
    // Drawings are scaled into [-1, 1]², like IFS.
    home: { cx: 0, cy: 0, radius: 1.08 },
    juliaHome: null,
  },
];

export const ESCAPE_FORMULAS = FORMULAS.filter((f) => f.family === 'escape');

export function formulaInfo(key: FormulaKey): FormulaInfo {
  return FORMULAS.find((f) => f.key === key) ?? FORMULAS[0];
}

export function isFormulaKey(s: string): s is FormulaKey {
  return FORMULAS.some((f) => f.key === s);
}

/** Short name for titles, e.g. "Mandelbrot". */
export function shortName(key: FormulaKey): string {
  return formulaInfo(key).label.split('  ')[0];
}
