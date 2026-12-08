import { describe, expect, it } from 'vitest';
import {
  type Complex,
  ROOT_PRESETS,
  decodeRoots,
  encodeRoots,
  newtonBasin,
  rootsOfUnity,
} from '../src/fractals/newton/newtonMath';

const CUBE = rootsOfUnity(3);
const A1: Complex = [1, 0];

describe('rootsOfUnity', () => {
  it('gives n points on the unit circle, starting at 1', () => {
    const r = rootsOfUnity(4);
    expect(r).toEqual([
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]);
  });

  it('has presets for z^2 - 1 through z^8 - 1', () => {
    expect(Object.keys(ROOT_PRESETS)).toEqual(['z² − 1', 'z³ − 1', 'z⁴ − 1', 'z⁵ − 1', 'z⁶ − 1', 'z⁷ − 1', 'z⁸ − 1']);
  });
});

describe('newtonBasin', () => {
  it('converges to the nearest root from close by, in few steps', () => {
    for (let k = 0; k < 3; k++) {
      const [x, y] = CUBE[k];
      const r = newtonBasin([x * 1.1, y * 1.1], CUBE, A1, 50);
      expect(r.root).toBe(k);
      expect(r.iterations).toBeLessThan(6);
    }
  });

  it('sends the positive real axis to the root at 1', () => {
    for (const x of [0.3, 2, 10, 1000]) expect(newtonBasin([x, 0], CUBE, A1, 100).root).toBe(0);
  });

  it('respects the 3-fold symmetry of z^3 - 1', () => {
    const z: Complex = [0.37, -0.81];
    const a = (2 * Math.PI) / 3;
    const rotated: Complex = [z[0] * Math.cos(a) - z[1] * Math.sin(a), z[0] * Math.sin(a) + z[1] * Math.cos(a)];
    const r0 = newtonBasin(z, CUBE, A1, 100);
    const r1 = newtonBasin(rotated, CUBE, A1, 100);
    expect(r1.root).toBe((r0.root + 1) % 3);
    expect(r1.iterations).toBe(r0.iterations);
  });

  it('gives up at the critical point z = 0 (Newton step undefined)', () => {
    expect(newtonBasin([0, 0], CUBE, A1, 50).root).toBe(-1);
  });

  it('converges more slowly with a small relaxation factor', () => {
    const fast = newtonBasin([1.5, 0.2], CUBE, A1, 500);
    const slow = newtonBasin([1.5, 0.2], CUBE, [0.3, 0], 500);
    expect(slow.root).toBe(fast.root);
    expect(slow.iterations).toBeGreaterThan(fast.iterations);
  });
});

describe('root encoding', () => {
  it('round-trips', () => {
    const roots: Complex[] = [
      [1, 0],
      [-0.5, 0.8660254037844],
      [0.1234567890123, -2.5],
    ];
    expect(decodeRoots(encodeRoots(roots))).toEqual(roots);
  });

  it('rejects malformed input and bad counts', () => {
    expect(decodeRoots('')).toBeNull();
    expect(decodeRoots('1,0')).toBeNull(); // one root
    expect(decodeRoots('1,0;x,1')).toBeNull();
    expect(decodeRoots('1,0;2')).toBeNull();
    expect(decodeRoots('1,0;2,')).toBeNull();
    expect(decodeRoots(Array(9).fill('1,0').join(';'))).toBeNull();
  });
});
