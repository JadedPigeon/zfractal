import { describe, expect, it } from 'vitest';
import {
  PALETTES,
  type Stop,
  decodeStops,
  encodeStops,
  hexToRgb,
  paletteTextureData,
  rgbToHex,
  samplePalette,
} from '../src/color/palette';

const stops: Stop[] = [
  { pos: 0.25, color: [0, 0, 0] },
  { pos: 0.75, color: [200, 100, 50] },
];

describe('cyclic palette', () => {
  it('hits stop colors exactly', () => {
    expect(samplePalette(stops, 0.25)).toEqual([0, 0, 0]);
    expect(samplePalette(stops, 0.75)).toEqual([200, 100, 50]);
  });

  it('interpolates between stops', () => {
    expect(samplePalette(stops, 0.5)).toEqual([100, 50, 25]);
  });

  it('wraps from the last stop back to the first', () => {
    // 0.0 is halfway between 0.75 and 1.25 (the first stop, wrapped).
    expect(samplePalette(stops, 0)).toEqual([100, 50, 25]);
    expect(samplePalette(stops, 1)).toEqual([100, 50, 25]);
    expect(samplePalette(stops, -0.5)).toEqual([100, 50, 25]);
  });

  it('builds RGBA texture data', () => {
    const d = paletteTextureData(stops, 4);
    expect(d.length).toBe(16);
    expect([...d.slice(4, 8)]).toEqual([0, 0, 0, 255]); // i=1 -> t=0.25
  });
});

describe('palette encoding', () => {
  it('converts hex colors both ways', () => {
    expect(hexToRgb('#206bcb')).toEqual([32, 107, 203]);
    expect(rgbToHex([32, 107, 203])).toBe('#206bcb');
    expect(hexToRgb('nonsense')).toEqual([0, 0, 0]);
  });

  it('round-trips stops through the URL form', () => {
    const encoded = encodeStops(PALETTES[0].stops);
    expect(encoded).toMatch(/^[0-9a-f-]+$/);
    const decoded = decodeStops(encoded)!;
    expect(decoded.map((s) => s.color)).toEqual(PALETTES[0].stops.map((s) => s.color));
    decoded.forEach((s, i) => expect(s.pos).toBeCloseTo(PALETTES[0].stops[i].pos, 4));
  });

  it('rejects malformed stop strings', () => {
    expect(decodeStops('')).toBeNull();
    expect(decodeStops('0000ffffff')).toBeNull(); // only one stop
    expect(decodeStops('0000ffffff-xyz')).toBeNull();
  });

  it('every preset has at least two stops inside [0, 1)', () => {
    for (const p of PALETTES) {
      expect(p.stops.length).toBeGreaterThanOrEqual(2);
      for (const s of p.stops) expect(s.pos >= 0 && s.pos < 1).toBe(true);
    }
  });
});
