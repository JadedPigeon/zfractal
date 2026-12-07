import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEW, panByPixels, pixelToComplex, zoomAt, zoomLevel } from '../src/core/view';

const W = 800;
const H = 600;

describe('view math', () => {
  it('maps the viewport center to the view center', () => {
    expect(pixelToComplex(DEFAULT_VIEW, W / 2, H / 2, W, H)).toEqual([-0.5, 0]);
  });

  it('spans 2*radius across the shorter side, with y pointing up', () => {
    const [, top] = pixelToComplex(DEFAULT_VIEW, W / 2, 0, W, H);
    const [, bottom] = pixelToComplex(DEFAULT_VIEW, W / 2, H, W, H);
    expect(top).toBeCloseTo(1.5);
    expect(bottom).toBeCloseTo(-1.5);
  });

  it('keeps the point under the cursor fixed while zooming', () => {
    const px = 123;
    const py = 456;
    const before = pixelToComplex(DEFAULT_VIEW, px, py, W, H);
    for (const f of [2, 0.5, 1000, 1e-3]) {
      const v = zoomAt(DEFAULT_VIEW, px, py, W, H, f);
      const after = pixelToComplex(v, px, py, W, H);
      expect(after[0]).toBeCloseTo(before[0], 12);
      expect(after[1]).toBeCloseTo(before[1], 12);
      expect(zoomLevel(v)).toBeCloseTo(f);
    }
  });

  it('moves content with the drag', () => {
    const grabbed = pixelToComplex(DEFAULT_VIEW, 100, 100, W, H);
    const v = panByPixels(DEFAULT_VIEW, 30, -20, W, H);
    const now = pixelToComplex(v, 130, 80, W, H);
    expect(now[0]).toBeCloseTo(grabbed[0], 12);
    expect(now[1]).toBeCloseTo(grabbed[1], 12);
  });
});
