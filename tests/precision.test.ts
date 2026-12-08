import { describe, expect, it } from 'vitest';
import { atPrecisionLimit, relativeSpacing, wantsDouble } from '../src/core/precision';

describe('precision switching', () => {
  it('measures spacing against coordinates of at least 1', () => {
    expect(relativeSpacing(0.1, 0.2, 1e-6)).toBe(1e-6);
    expect(relativeSpacing(-4, 0, 1e-6)).toBe(2.5e-7);
  });

  it('auto uses single precision when zoomed out and double when zoomed in', () => {
    expect(wantsDouble('auto', -0.5, 0, 1e-3)).toBe(false);
    expect(wantsDouble('auto', -0.5, 0, 1e-8)).toBe(true);
  });

  it('respects a forced mode', () => {
    expect(wantsDouble('single', -0.5, 0, 1e-12)).toBe(false);
    expect(wantsDouble('double', -0.5, 0, 1)).toBe(true);
  });

  it('flags the limit of each precision', () => {
    expect(atPrecisionLimit(false, -0.5, 0, 1e-8)).toBe(true);
    expect(atPrecisionLimit(true, -0.5, 0, 1e-8)).toBe(false);
    expect(atPrecisionLimit(true, -0.5, 0, 1e-15)).toBe(true);
  });
});
