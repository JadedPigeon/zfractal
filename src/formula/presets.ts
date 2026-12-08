// Starting points for typed formulas: known escape-time fractals written in
// the formula language, each with a view that frames it.

import type { View } from '../core/view';

export interface FormulaPreset {
  name: string;
  formula: string;
  start: string;
  view: View;
}

export const FORMULA_PRESETS: FormulaPreset[] = [
  { name: 'Mandelbrot', formula: 'z^2 + c', start: '0', view: { cx: -0.5, cy: 0, radius: 1.5 } },
  {
    name: 'Celtic',
    formula: 'abs(re(z^2)) + i*im(z^2) + c',
    start: '0',
    view: { cx: -0.5, cy: 0, radius: 1.6 },
  },
  {
    name: 'Perpendicular Burning Ship',
    formula: '(re(z) - i*abs(im(z)))^2 + c',
    start: '0',
    view: { cx: -0.5, cy: 0, radius: 1.6 },
  },
  { name: 'Lambda', formula: 'c*z*(1 - z)', start: '0.5', view: { cx: 1, cy: 0, radius: 2.2 } },
  {
    name: 'Magnet I',
    formula: '((z^2 + c - 1)/(2z + c - 2))^2',
    start: '0',
    view: { cx: 1.5, cy: 0, radius: 2.6 },
  },
  { name: 'Sine', formula: 'c*sin(z)', start: 'pi/2', view: { cx: 0, cy: 0, radius: 4 } },
];
