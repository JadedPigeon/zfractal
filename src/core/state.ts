// Everything that describes what's on screen. Kept flat so the parameter
// panel can bind to fields directly and the URL can carry all of it.

import { type Stop, PALETTES, cloneStops } from '../color/palette';
import { type FormulaKey, formulaInfo } from '../fractals/formulas';
import { type Complex, rootsOfUnity } from '../fractals/newton/newtonMath';
import { IFS_PRESETS, type IfsMap, cloneMaps } from '../fractals/ifs/ifsMath';
import { LSYSTEM_PRESETS, type LineColoring } from '../fractals/lsystem/lsystem';
import type { View } from './view';

/** How escaping points get their color. Values are the shader's COLORING define. */
export const COLORINGS = {
  'Smooth iterations': 'smooth',
  'Distance (crisp edges)': 'distance',
  'Orbit trap': 'trap',
  'Stripes': 'stripe',
} as const;
export type Coloring = (typeof COLORINGS)[keyof typeof COLORINGS];
export const COLORING_IDS: Record<Coloring, number> = { smooth: 0, distance: 1, trap: 2, stripe: 3 };

/** How the smooth iteration count is stretched before it picks a palette color. */
export const COLOR_MAPS = { Linear: 'linear', 'Square root': 'sqrt', Log: 'log' } as const;
export type ColorMap = (typeof COLOR_MAPS)[keyof typeof COLOR_MAPS];
export const COLOR_MAP_IDS: Record<ColorMap, number> = { linear: 0, sqrt: 1, log: 2 };

export const TRAP_SHAPES = { Point: 'point', Cross: 'cross', Line: 'line', Circle: 'circle' } as const;
export type TrapShape = (typeof TRAP_SHAPES)[keyof typeof TRAP_SHAPES];
export const TRAP_SHAPE_IDS: Record<TrapShape, number> = { point: 0, cross: 1, line: 2, circle: 3 };

/** Newton coloring: by the root reached, or by how many steps it took. */
export const NEWTON_COLORINGS = { 'By root': 'roots', 'By iterations': 'iterations' } as const;
export type NewtonColoring = (typeof NEWTON_COLORINGS)[keyof typeof NEWTON_COLORINGS];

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

  coloring: Coloring;
  colorMap: ColorMap;
  /** Preset name, or CUSTOM once the gradient has been edited. */
  palette: string;
  stops: Stop[];
  /** Color of points inside the set (and of edges in distance mode). */
  insideColor: string;
  /** Smoothed iterations per full trip through the palette. */
  colorCycle: number;
  /** Palette shift, 0..1. */
  colorOffset: number;
  /** Distance mode: width of the dark edge band, in pixels. */
  edgeWidth: number;
  trapShape: TrapShape;
  trapX: number;
  trapY: number;
  /** Circle trap radius. */
  trapSize: number;
  /** Stripes: how many stripes per turn around the origin. */
  stripeDensity: number;

  // ---- Newton and Nova
  /** Roots of the polynomial, 2 to 8. */
  roots: Complex[];
  /** Relaxation factor a (complex); 1 is plain Newton's method. */
  relaxRe: number;
  relaxIm: number;
  newtonColoring: NewtonColoring;
  /** By-root coloring: how much slow convergence darkens, 0..1. */
  shading: number;

  // ---- Typed formula ("Your formula")
  /** Next z, in terms of z and c, e.g. "z^2 + c". */
  customFormula: string;
  /** Starting z for the main picture, in terms of c, e.g. "0". */
  customStart: string;

  // ---- IFS (chaos game)
  ifsMaps: IfsMap[];
  /** Probabilities by area (true) or from each map's weight. */
  ifsAuto: boolean;
  /** 0..1: how quickly points take on the color of the map that moved them. */
  ifsColorSpeed: number;
  ifsBrightness: number;
  /** Higher lifts the faint parts. */
  ifsGamma: number;

  // ---- L-system
  lsAxiom: string;
  /** One rule per line, e.g. "F = F+F--F+F". */
  lsRules: string;
  /** Turn angle, degrees. */
  lsAngle: number;
  /** Starting direction, degrees (0 = right, 90 = up). */
  lsHeading: number;
  lsDepth: number;
  /** Letters that draw a line. */
  lsDraw: string;
  /** Line width in screen pixels (exports keep the same proportions). */
  lsWidth: number;
  lsColoring: LineColoring;
}

/** How L-system lines get their colors. */
export const LINE_COLORINGS = { 'Along the path': 'path', 'By branch depth': 'branch' } as const;

/** The L-system shown first. */
export const DEFAULT_LSYSTEM = LSYSTEM_PRESETS.find((p) => p.name === 'Fractal plant')!;

/** The IFS shown first: the Barnsley fern. */
export const DEFAULT_IFS = IFS_PRESETS.find((p) => p.name === 'Barnsley fern')!;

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
    coloring: 'smooth',
    colorMap: 'linear',
    palette: PALETTES[0].name,
    stops: cloneStops(PALETTES[0].stops),
    insideColor: '#000000',
    colorCycle: 48,
    colorOffset: 0,
    edgeWidth: 2,
    trapShape: 'cross',
    trapX: 0,
    trapY: 0,
    trapSize: 0.5,
    stripeDensity: 5,
    roots: rootsOfUnity(3),
    relaxRe: 1,
    relaxIm: 0,
    newtonColoring: 'roots',
    shading: 0.5,
    customFormula: 'z^2 + c',
    customStart: '0',
    ifsMaps: cloneMaps(DEFAULT_IFS.maps),
    ifsAuto: DEFAULT_IFS.auto,
    ifsColorSpeed: 0.5,
    ifsBrightness: 1,
    ifsGamma: 1.5,
    lsAxiom: DEFAULT_LSYSTEM.axiom,
    lsRules: DEFAULT_LSYSTEM.rules,
    lsAngle: DEFAULT_LSYSTEM.angle,
    lsHeading: DEFAULT_LSYSTEM.heading,
    lsDepth: DEFAULT_LSYSTEM.depth,
    lsDraw: DEFAULT_LSYSTEM.draw,
    lsWidth: 1.5,
    lsColoring: DEFAULT_LSYSTEM.coloring,
  };
}

export function homeView(s: Pick<AppState, 'formula' | 'julia'>): View {
  const f = formulaInfo(s.formula);
  return { ...(s.julia && f.juliaHome ? f.juliaHome : f.home) };
}
