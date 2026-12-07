// AppState <-> URL hash, so any view can be bookmarked, shared or reloaded.
// Numbers use JS's shortest round-trip formatting, so nothing is lost.

import { isFormulaKey } from '../fractals/escape/formulas';
import type { AppState } from './state';

export function encodeState(s: AppState): string {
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
  q.set('cc', String(s.colorCycle));
  if (s.colorOffset !== 0) q.set('co', String(s.colorOffset));
  q.set('pal', s.palette);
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
  const f = q.get('f');
  const it = q.get('it');
  return {
    ...base,
    formula: f && isFormulaKey(f) ? f : base.formula,
    power: num('p', base.power, (n) => n >= 1 && n <= 16),
    julia: q.get('j') === '1',
    cRe: num('cr', base.cRe),
    cIm: num('ci', base.cIm),
    view: {
      cx: num('x', base.view.cx),
      cy: num('y', base.view.cy),
      radius: num('r', base.view.radius, (n) => n > 0),
    },
    autoIter: it === null,
    maxIter: num('it', base.maxIter, (n) => n >= 1 && n <= 1e6),
    colorCycle: num('cc', base.colorCycle, (n) => n > 0),
    colorOffset: num('co', 0),
    palette: q.get('pal') ?? base.palette,
  };
}
