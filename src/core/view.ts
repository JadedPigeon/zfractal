// View math for a 2D complex-plane viewport. All pixel coordinates are CSS
// pixels with the origin at the top-left; the complex y axis points up.

export interface View {
  cx: number;
  cy: number;
  /** Half of the viewport's shorter side, in complex units. */
  radius: number;
}

export const DEFAULT_VIEW: View = { cx: -0.5, cy: 0, radius: 1.5 };

/** Complex units per CSS pixel. */
export function unitsPerPixel(v: View, w: number, h: number): number {
  return (2 * v.radius) / Math.min(w, h);
}

export function pixelToComplex(
  v: View,
  px: number,
  py: number,
  w: number,
  h: number,
): [number, number] {
  const upp = unitsPerPixel(v, w, h);
  return [v.cx + (px - w / 2) * upp, v.cy - (py - h / 2) * upp];
}

/** Zoom by `factor` (>1 zooms in) keeping the point under (px, py) fixed. */
export function zoomAt(
  v: View,
  px: number,
  py: number,
  w: number,
  h: number,
  factor: number,
): View {
  const [x, y] = pixelToComplex(v, px, py, w, h);
  const radius = v.radius / factor;
  const upp = (2 * radius) / Math.min(w, h);
  return {
    cx: x - (px - w / 2) * upp,
    cy: y + (py - h / 2) * upp,
    radius,
  };
}

/** Move the view so the content follows a drag of (dx, dy) pixels. */
export function panByPixels(v: View, dx: number, dy: number, w: number, h: number): View {
  const upp = unitsPerPixel(v, w, h);
  return { cx: v.cx - dx * upp, cy: v.cy + dy * upp, radius: v.radius };
}

/** Magnification relative to the default view. */
export function zoomLevel(v: View, home: View = DEFAULT_VIEW): number {
  return home.radius / v.radius;
}
