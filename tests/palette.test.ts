import { describe, expect, it } from 'vitest';
import { type Stop, paletteTextureData, samplePalette } from '../src/color/palette';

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
