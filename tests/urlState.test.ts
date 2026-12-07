import { describe, expect, it } from 'vitest';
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
