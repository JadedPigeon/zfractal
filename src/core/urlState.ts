// AppState <-> URL hash, so any view can be bookmarked, shared or reloaded.
// Numbers use JS's shortest round-trip formatting, so nothing is lost.
// Fields left at their defaults are mostly omitted to keep links short.

import { CUSTOM, decodeStops, encodeStops, hexToRgb, presetStops, rgbToHex } from '../color/palette';
import { formulaInfo, isFormulaKey } from '../fractals/formulas';
import { decodeRoots, encodeRoots } from '../fractals/newton/newtonMath';
import { decodeMaps, encodeMaps } from '../fractals/ifs/ifsMath';
import { type LineColoring, MAX_DEPTH, MAX_TEXT } from '../fractals/lsystem/lsystem';
import {
  type AppState,
  COLORINGS,
  COLOR_MAPS,
  type Coloring,
  type ColorMap,
  LINE_COLORINGS,
  NEWTON_COLORINGS,
  type NewtonColoring,
  TRAP_SHAPES,
  type TrapShape,
  defaultState,
  homeView,
} from './state';

const oneOf = <T extends string>(values: Record<string, T>, s: string | null): T | null =>
  s !== null && (Object.values(values) as string[]).includes(s) ? (s as T) : null;

export function encodeState(s: AppState): string {
  const d = defaultState();
  const q = new URLSearchParams();
  q.set('f', s.formula);
  if (s.formula === 'multibrot') q.set('p', String(s.power));
  if (s.julia) {
    q.set('j', '1');
    q.set('cr', String(s.cRe));
    q.set('ci', String(s.cIm));
  }
  q.set('x', String(s.view.cx));
  q.set('y', String(s.view.cy));
  q.set('r', String(s.view.radius));
  if (!s.autoIter) q.set('it', String(s.maxIter));

  if (s.coloring !== d.coloring) q.set('cm', s.coloring);
  if (s.colorMap !== d.colorMap) q.set('map', s.colorMap);
  if (s.palette === CUSTOM) q.set('pg', encodeStops(s.stops));
  else q.set('pal', s.palette);
  if (s.insideColor !== d.insideColor) q.set('in', s.insideColor.slice(1));
  q.set('cc', String(s.colorCycle));
  if (s.colorOffset !== 0) q.set('co', String(s.colorOffset));
  if (s.coloring === 'distance') q.set('ew', String(s.edgeWidth));
  if (s.coloring === 'trap') {
    q.set('ts', s.trapShape);
    q.set('tx', String(s.trapX));
    q.set('ty', String(s.trapY));
    if (s.trapShape === 'circle') q.set('tr', String(s.trapSize));
  }
  if (s.coloring === 'stripe') q.set('sd', String(s.stripeDensity));

  if (s.formula === 'custom') {
    q.set('fx', s.customFormula);
    if (s.customStart !== d.customStart) q.set('z0', s.customStart);
  }
  if (formulaInfo(s.formula).family === 'newton') {
    q.set('rt', encodeRoots(s.roots));
    if (s.relaxRe !== 1 || s.relaxIm !== 0) {
      q.set('ar', String(s.relaxRe));
      q.set('ai', String(s.relaxIm));
    }
    if (s.newtonColoring !== d.newtonColoring) q.set('nc', s.newtonColoring);
    if (s.shading !== d.shading) q.set('sh', String(s.shading));
  }
  if (s.formula === 'ifs') {
    q.set('im', encodeMaps(s.ifsMaps));
    q.set('ia', s.ifsAuto ? '1' : '0');
    if (s.ifsColorSpeed !== d.ifsColorSpeed) q.set('ics', String(s.ifsColorSpeed));
    if (s.ifsBrightness !== d.ifsBrightness) q.set('ib', String(s.ifsBrightness));
    if (s.ifsGamma !== d.ifsGamma) q.set('ig', String(s.ifsGamma));
  }
  if (s.formula === 'lsystem') {
    q.set('la', s.lsAxiom);
    q.set('lr', s.lsRules);
    q.set('lan', String(s.lsAngle));
    q.set('lh', String(s.lsHeading));
    q.set('ld', String(s.lsDepth));
    q.set('ldr', s.lsDraw);
    if (s.lsWidth !== d.lsWidth) q.set('lw', String(s.lsWidth));
    q.set('lc', s.lsColoring);
  }
  return q.toString();
}

/** Apply a hash on top of `base`. Missing or malformed fields keep base values. */
export function decodeState(hash: string, base: AppState): AppState {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const num = (k: string, fallback: number, ok: (n: number) => boolean = () => true) => {
    const raw = q.get(k);
    if (raw === null || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && ok(n) ? n : fallback;
  };
  const text = (k: string, fallback: string, max = MAX_FORMULA_LENGTH) => {
    const raw = q.get(k);
    return raw !== null && raw.trim() !== '' && raw.length <= max ? raw : fallback;
  };
  const f = q.get('f');
  const it = q.get('it');

  // Palette: an edited gradient travels as `pg`, a preset by name as `pal`.
  let palette = base.palette;
  let stops = base.stops;
  const pg = q.get('pg');
  const custom = pg ? decodeStops(pg) : null;
  const preset = presetStops(q.get('pal') ?? '');
  if (custom) {
    palette = CUSTOM;
    stops = custom;
  } else if (preset) {
    palette = q.get('pal')!;
    stops = preset;
  }

  const inside = q.get('in');
  const formula = f && isFormulaKey(f) ? f : base.formula;
  const julia = q.get('j') === '1';
  // A link without a view (e.g. "#f=newton") starts at that fractal's home.
  const fallbackView = q.has('x') || q.has('y') || q.has('r') ? base.view : homeView({ formula, julia });

  return {
    ...base,
    formula,
    power: num('p', base.power, (n) => n >= 1 && n <= 16),
    julia,
    cRe: num('cr', base.cRe),
    cIm: num('ci', base.cIm),
    view: {
      cx: num('x', fallbackView.cx),
      cy: num('y', fallbackView.cy),
      radius: num('r', fallbackView.radius, (n) => n > 0),
    },
    autoIter: it === null,
    maxIter: num('it', base.maxIter, (n) => n >= 1 && n <= 1e6),
    coloring: oneOf<Coloring>(COLORINGS, q.get('cm')) ?? base.coloring,
    colorMap: oneOf<ColorMap>(COLOR_MAPS, q.get('map')) ?? base.colorMap,
    palette,
    stops,
    insideColor: inside && /^[0-9a-f]{6}$/i.test(inside) ? rgbToHex(hexToRgb(inside)) : base.insideColor,
    colorCycle: num('cc', base.colorCycle, (n) => n > 0),
    colorOffset: num('co', 0),
    edgeWidth: num('ew', base.edgeWidth, (n) => n > 0),
    trapShape: oneOf<TrapShape>(TRAP_SHAPES, q.get('ts')) ?? base.trapShape,
    trapX: num('tx', base.trapX),
    trapY: num('ty', base.trapY),
    trapSize: num('tr', base.trapSize, (n) => n >= 0),
    stripeDensity: num('sd', base.stripeDensity, (n) => n > 0),
    roots: decodeRoots(q.get('rt') ?? '') ?? base.roots,
    relaxRe: num('ar', base.relaxRe),
    relaxIm: num('ai', base.relaxIm),
    newtonColoring: oneOf<NewtonColoring>(NEWTON_COLORINGS, q.get('nc')) ?? base.newtonColoring,
    shading: num('sh', base.shading, (n) => n >= 0),
    // Kept as typed; a formula that doesn't parse is reported in the panel.
    customFormula: text('fx', base.customFormula),
    customStart: text('z0', base.customStart),
    ifsMaps: decodeMaps(q.get('im') ?? '') ?? base.ifsMaps,
    ifsAuto: q.has('ia') ? q.get('ia') === '1' : base.ifsAuto,
    ifsColorSpeed: num('ics', base.ifsColorSpeed, (n) => n >= 0 && n <= 1),
    ifsBrightness: num('ib', base.ifsBrightness, (n) => n > 0),
    ifsGamma: num('ig', base.ifsGamma, (n) => n > 0),
    // Kept as typed; mistakes are reported in the panel.
    lsAxiom: text('la', base.lsAxiom, MAX_TEXT),
    lsRules: q.has('lr') && q.get('lr')!.length <= MAX_TEXT ? q.get('lr')! : base.lsRules,
    lsAngle: num('lan', base.lsAngle),
    lsHeading: num('lh', base.lsHeading),
    lsDepth: num('ld', base.lsDepth, (n) => Number.isInteger(n) && n >= 0 && n <= MAX_DEPTH),
    lsDraw: q.has('ldr') && q.get('ldr')!.length <= 50 ? q.get('ldr')! : base.lsDraw,
    lsWidth: num('lw', base.lsWidth, (n) => n > 0 && n <= 100),
    lsColoring: oneOf<LineColoring>(LINE_COLORINGS, q.get('lc')) ?? base.lsColoring,
  };
}

/** Longest typed formula accepted from a link. */
const MAX_FORMULA_LENGTH = 500;
