import { describe, expect, it } from 'vitest';
import { CUSTOM, PALETTES } from '../src/color/palette';
import { type AppState, defaultState } from '../src/core/state';
import { decodeState, encodeState } from '../src/core/urlState';

describe('URL state', () => {
  it('round-trips a full state exactly', () => {
    const s: AppState = {
      ...defaultState(),
      formula: 'multibrot',
      power: 3.25,
      julia: true,
      cRe: -0.7269,
      cIm: 0.1889,
      view: { cx: -0.7436438870371587, cy: 0.13182590420531198, radius: 1.234e-9 },
      autoIter: false,
      maxIter: 4321,
      colorCycle: 77,
      colorOffset: 0.42,
    };
    expect(decodeState(encodeState(s), defaultState())).toEqual(s);
  });

  it('round-trips color settings, including an edited gradient', () => {
    const s: AppState = {
      ...defaultState(),
      coloring: 'trap',
      colorMap: 'log',
      palette: CUSTOM,
      stops: [
        { pos: 0, color: [255, 0, 0] },
        { pos: 0.3333, color: [0, 128, 255] },
      ],
      insideColor: '#102030',
      trapShape: 'circle',
      trapX: 0.25,
      trapY: -0.5,
      trapSize: 0.75,
    };
    expect(decodeState(encodeState(s), defaultState())).toEqual(s);
  });

  it('loads a preset palette by name', () => {
    const s = decodeState('#pal=Fire', defaultState());
    expect(s.palette).toBe('Fire');
    expect(s.stops).toEqual(PALETTES.find((p) => p.name === 'Fire')!.stops);
  });

  it('round-trips the default state', () => {
    expect(decodeState(`#${encodeState(defaultState())}`, defaultState())).toEqual(defaultState());
  });

  it('ignores junk and keeps base values', () => {
    const base = defaultState();
    const s = decodeState('#f=nope&x=abc&r=-1&p=999&it=0', base);
    expect(s.formula).toBe(base.formula);
    expect(s.view).toEqual(base.view);
    expect(s.power).toBe(base.power);
    expect(s.maxIter).toBe(base.maxIter);
  });

  it('treats an empty hash as defaults', () => {
    expect(decodeState('', defaultState())).toEqual(defaultState());
  });
});
