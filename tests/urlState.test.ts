import { describe, expect, it } from 'vitest';
import { CUSTOM, PALETTES } from '../src/color/palette';
import { type AppState, defaultState } from '../src/core/state';
import { decodeState, encodeState } from '../src/core/urlState';
import { IFS_PRESETS, cloneMaps } from '../src/fractals/ifs/ifsMath';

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

  it('round-trips Newton settings', () => {
    const s: AppState = {
      ...defaultState(),
      formula: 'newton',
      view: { cx: 0.1, cy: -0.2, radius: 0.75 },
      roots: [
        [1, 0],
        [-0.25, 0.9],
        [0.123456789, -1.5],
        [0, 0],
      ],
      relaxRe: 0.85,
      relaxIm: -0.3,
      newtonColoring: 'iterations',
      shading: 1.25,
    };
    expect(decodeState(encodeState(s), defaultState())).toEqual(s);
  });

  it('round-trips a typed formula, including symbols that need escaping', () => {
    const s: AppState = {
      ...defaultState(),
      formula: 'custom',
      customFormula: 'z^2 + sin(c)/c - 0.3i & #?=',
      customStart: 'c/2 + 1',
    };
    expect(decodeState(encodeState(s), defaultState())).toEqual(s);
  });

  it('round-trips IFS settings, including edited maps', () => {
    const maple = IFS_PRESETS.find((p) => p.name === 'Maple leaf')!;
    const s: AppState = {
      ...defaultState(),
      formula: 'ifs',
      view: { cx: 0.25, cy: -0.1, radius: 0.3 },
      ifsMaps: [...cloneMaps(maple.maps), { a: 0.123457, b: -0.5, c: 1e-6, d: 0.3, e: -0.75, f: 0.000001, p: 0.42 }],
      ifsAuto: true,
      ifsColorSpeed: 0.85,
      ifsBrightness: 1.7,
      ifsGamma: 2.25,
      insideColor: '#112233',
    };
    expect(decodeState(encodeState(s), defaultState())).toEqual(s);
    // Defaults too (probabilities by weight is written explicitly).
    const d: AppState = { ...defaultState(), formula: 'ifs', view: { cx: 0, cy: 0, radius: 1.08 } };
    expect(decodeState(encodeState(d), defaultState())).toEqual(d);
    expect(encodeState(d)).toMatch(/(^|&)ia=0(&|$)/);
  });

  it('starts a bare IFS link at its home view with the default fern, and ignores bad maps', () => {
    const s = decodeState('#f=ifs&im=1,2,3&ia=1&ics=5&ib=-1', defaultState());
    expect(s.view).toEqual({ cx: 0, cy: 0, radius: 1.08 });
    expect(s.ifsMaps).toEqual(defaultState().ifsMaps);
    expect(s.ifsAuto).toBe(true);
    expect(s.ifsColorSpeed).toBe(defaultState().ifsColorSpeed);
    expect(s.ifsBrightness).toBe(defaultState().ifsBrightness);
  });

  it('round-trips L-system settings, including multi-line rules and text with a mistake', () => {
    const s: AppState = {
      ...defaultState(),
      formula: 'lsystem',
      view: { cx: -0.3, cy: 0.2, radius: 0.05 },
      lsAxiom: 'F++F++F',
      lsRules: 'F = F-F++F-F\nX -> [X];  Y=+-|',
      lsAngle: 61.5,
      lsHeading: -12.25,
      lsDepth: 7,
      lsDraw: 'FG',
      lsWidth: 2.75,
      lsColoring: 'branch',
    };
    expect(decodeState(encodeState(s), defaultState())).toEqual(s);
    // Mistakes travel as typed; the panel points them out.
    const bad: AppState = { ...s, lsRules: 'F = F]' };
    expect(decodeState(encodeState(bad), defaultState())).toEqual(bad);
    const d: AppState = { ...defaultState(), formula: 'lsystem', view: { cx: 0, cy: 0, radius: 1.08 } };
    expect(decodeState(encodeState(d), defaultState())).toEqual(d);
  });

  it('ignores bad L-system numbers and starts a bare link at home', () => {
    const s = decodeState('#f=lsystem&ld=2.5&lw=-1&lc=rainbow&la=', defaultState());
    expect(s.view).toEqual({ cx: 0, cy: 0, radius: 1.08 });
    expect(s.lsDepth).toBe(defaultState().lsDepth);
    expect(s.lsWidth).toBe(defaultState().lsWidth);
    expect(s.lsColoring).toBe(defaultState().lsColoring);
    expect(s.lsAxiom).toBe(defaultState().lsAxiom);
    expect(decodeState('#f=lsystem&ld=99', defaultState()).lsDepth).toBe(defaultState().lsDepth);
  });

  it('keeps L-system fields out of other links', () => {
    const hash = encodeState({ ...defaultState(), lsDepth: 3, lsWidth: 4 });
    expect(hash).not.toMatch(/(^|&)(la|lr|lan|lh|ld|ldr|lw|lc)=/);
  });

  it('keeps IFS fields out of other links', () => {
    const hash = encodeState({ ...defaultState(), ifsAuto: true, ifsGamma: 3 });
    expect(hash).not.toMatch(/(^|&)(im|ia|ics|ib|ig)=/);
  });

  it("starts at the fractal's home view when the link has no view", () => {
    expect(decodeState('#f=newton', defaultState()).view).toEqual({ cx: 0, cy: 0, radius: 1.5 });
    expect(decodeState('#f=burningShip', defaultState()).view).toEqual({ cx: -0.4, cy: 0.45, radius: 1.2 });
  });

  it('keeps Newton fields out of escape-time links', () => {
    const hash = encodeState({ ...defaultState(), relaxRe: 0.5 });
    expect(hash).not.toMatch(/(^|&)(rt|ar|ai|nc|sh)=/);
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
