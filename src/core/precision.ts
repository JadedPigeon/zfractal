// When to switch from float32 to df64 (double-float), and where df64 itself
// runs out. Both depend on the pixel spacing relative to the size of the
// numbers involved: the iteration's values are of order 1, so coordinates
// smaller than 1 don't buy any extra resolution.

export type PrecisionMode = 'auto' | 'single' | 'double';

/** Pixel spacing (relative) below which float32 starts to show blocks. */
export const SINGLE_LIMIT = 2e-6;
/** Pixel spacing (relative) below which even df64 starts to show blocks. */
export const DOUBLE_LIMIT = 5e-14;

/** Pixel spacing relative to the size of the coordinates. */
export function relativeSpacing(cx: number, cy: number, upp: number): number {
  return upp / Math.max(1, Math.abs(cx), Math.abs(cy));
}

/** Should this view be iterated in df64? */
export function wantsDouble(mode: PrecisionMode, cx: number, cy: number, upp: number): boolean {
  if (mode !== 'auto') return mode === 'double';
  return relativeSpacing(cx, cy, upp) < SINGLE_LIMIT;
}

/** True once zooming further will look blocky at the precision in use. */
export function atPrecisionLimit(usingDouble: boolean, cx: number, cy: number, upp: number): boolean {
  return relativeSpacing(cx, cy, upp) < (usingDouble ? DOUBLE_LIMIT : SINGLE_LIMIT);
}
