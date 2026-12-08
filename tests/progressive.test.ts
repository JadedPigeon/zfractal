import { describe, expect, it } from 'vitest';
import { CostModel, DraftScaler } from '../src/render/progressive';

describe('DraftScaler', () => {
  it('stays at full resolution when drafts are fast', () => {
    const s = new DraftScaler(25);
    s.update(5);
    s.update(10);
    expect(s.scale).toBe(1);
  });

  it('lowers resolution when drafts are slow, in proportion to the cost', () => {
    const s = new DraftScaler(25);
    s.update(100); // 4x too slow -> half resolution (1/4 the pixels)
    expect(s.scale).toBeCloseTo(2);
  });

  it('ignores small wobbles around the target', () => {
    const s = new DraftScaler(25);
    s.update(100);
    const before = s.scale;
    s.update(30);
    s.update(20);
    expect(s.scale).toBe(before);
  });

  it('comes back to full resolution once drafts get cheap again', () => {
    const s = new DraftScaler(25);
    s.update(400);
    expect(s.scale).toBeGreaterThan(3);
    for (let i = 0; i < 10; i++) s.update(2);
    expect(s.scale).toBe(1);
  });

  it('never goes past the maximum', () => {
    const s = new DraftScaler(25, 8);
    s.update(1e6);
    expect(s.scale).toBe(8);
  });
});

describe('CostModel', () => {
  it('uses the fallback until it has a measurement', () => {
    const c = new CostModel();
    expect(c.rowsFor(40, 1000, 8)).toBe(8);
  });

  it('sizes bands to fit the time budget', () => {
    const c = new CostModel();
    c.update(10, 1_000_000); // 1e-5 ms per sample
    // 40 ms / (1e-5 ms * 2000 samples per row) = 2000 rows
    expect(c.rowsFor(40, 2000)).toBe(2000);
  });

  it('always allows at least one row', () => {
    const c = new CostModel();
    c.update(1000, 10);
    expect(c.rowsFor(40, 5000)).toBe(1);
  });
});
