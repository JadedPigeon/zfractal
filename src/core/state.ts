// Everything that describes what's on screen. Kept flat so the parameter
// panel can bind to fields directly and the URL can carry all of it.

import { type FormulaKey, JULIA_HOME, formulaInfo } from '../fractals/escape/formulas';
import type { View } from './view';

export interface AppState {
  formula: FormulaKey;
  /** Exponent for Multibrot. */
  power: number;
  julia: boolean;
  cRe: number;
  cIm: number;
  view: View;
  autoIter: boolean;
  maxIter: number;
  /** Smoothed iterations per full trip through the palette. */
  colorCycle: number;
  /** Palette shift, 0..1. */
  colorOffset: number;
  palette: string;
}

export function defaultState(): AppState {
  return {
    formula: 'mandelbrot',
    power: 3,
    julia: false,
    cRe: -0.8,
    cIm: 0.156,
    view: { ...formulaInfo('mandelbrot').home },
    autoIter: true,
    maxIter: 200,
    colorCycle: 48,
    colorOffset: 0,
    palette: 'Ocean fire',
  };
}

export function homeView(s: Pick<AppState, 'formula' | 'julia'>): View {
  return { ...(s.julia ? JULIA_HOME : formulaInfo(s.formula).home) };
}
