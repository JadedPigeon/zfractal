// Cyclic color gradients. A palette is a list of stops in [0, 1); the color
// between the last stop and the first wraps around, so palettes repeat
// seamlessly when sampled with a REPEAT texture.

export type RGB = [number, number, number];

export interface Stop {
  pos: number;
  color: RGB;
}

export interface Palette {
  name: string;
  stops: Stop[];
}

/** Name used when the stops don't match any preset. */
export const CUSTOM = 'Custom';

const preset = (name: string, entries: [number, string][]): Palette => ({
  name,
  stops: entries.map(([pos, hex]) => ({ pos, color: hexToRgb(hex) })),
});

export const PALETTES: Palette[] = [
  preset('Ocean fire', [
    [0.0, '#000764'],
    [0.16, '#206bcb'],
    [0.42, '#edffff'],
    [0.6425, '#ffaa00'],
    [0.8575, '#000200'],
  ]),
  preset('Fire', [
    [0.0, '#000000'],
    [0.2, '#5c0a00'],
    [0.45, '#e03b00'],
    [0.65, '#ffb000'],
    [0.8, '#fff6c8'],
    [0.9, '#a01e00'],
  ]),
  preset('Ice', [
    [0.0, '#000814'],
    [0.25, '#003566'],
    [0.5, '#4cc9f0'],
    [0.7, '#ffffff'],
    [0.85, '#4361ee'],
  ]),
  preset('Sunset', [
    [0.0, '#1a0533'],
    [0.22, '#7b2d8e'],
    [0.45, '#f25c54'],
    [0.65, '#f7b267'],
    [0.8, '#fff1d0'],
    [0.92, '#3d1a5b'],
  ]),
  preset('Forest', [
    [0.0, '#0b1d0e'],
    [0.25, '#2d6a4f'],
    [0.5, '#95d5b2'],
    [0.65, '#e9f5db'],
    [0.82, '#6b4423'],
  ]),
  preset('Copper', [
    [0.0, '#140a06'],
    [0.3, '#7a3e1d'],
    [0.55, '#e8a36b'],
    [0.7, '#fff0dc'],
    [0.85, '#5a2d14'],
  ]),
  preset('Neon', [
    [0.0, '#0d0221'],
    [0.25, '#ff00a0'],
    [0.5, '#0d0221'],
    [0.75, '#00f0ff'],
  ]),
  preset('Rainbow', [
    [0.0, '#ff0000'],
    [1 / 6, '#ffff00'],
    [2 / 6, '#00ff00'],
    [3 / 6, '#00ffff'],
    [4 / 6, '#0000ff'],
    [5 / 6, '#ff00ff'],
  ]),
  preset('Grayscale', [
    [0.0, '#000000'],
    [0.5, '#ffffff'],
  ]),
];

export function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function cloneStops(stops: Stop[]): Stop[] {
  return stops.map((s) => ({ pos: s.pos, color: [...s.color] as RGB }));
}

export function presetStops(name: string): Stop[] | null {
  const p = PALETTES.find((x) => x.name === name);
  return p ? cloneStops(p.stops) : null;
}

/**
 * Compact, URL-safe form: each stop is 4 digits of position (x10000)
 * followed by 6 hex digits of color, joined with '-'.
 */
export function encodeStops(stops: Stop[]): string {
  return [...stops]
    .sort((a, b) => a.pos - b.pos)
    .map((s) => {
      const p = Math.min(9999, Math.max(0, Math.round(s.pos * 10000)));
      return String(p).padStart(4, '0') + rgbToHex(s.color).slice(1);
    })
    .join('-');
}

/** Parse encodeStops output; returns null if it isn't valid. */
export function decodeStops(s: string): Stop[] | null {
  const parts = s.split('-');
  const stops: Stop[] = [];
  for (const part of parts) {
    const m = /^(\d{4})([0-9a-f]{6})$/i.exec(part);
    if (!m) return null;
    stops.push({ pos: Number(m[1]) / 10000, color: hexToRgb(m[2]) });
  }
  return stops.length >= 2 ? stops : null;
}

/** Sample a cyclic palette at position t (any real number; wraps mod 1). */
export function samplePalette(stops: Stop[], t: number): RGB {
  if (stops.length === 0) return [0, 0, 0];
  if (stops.length === 1) return [...stops[0].color];
  const sorted = [...stops].sort((a, b) => a.pos - b.pos);
  const x = t - Math.floor(t);

  // Find the stop pair surrounding x, wrapping past the end.
  let i = sorted.findIndex((s) => s.pos > x);
  let a: Stop;
  let b: Stop;
  let span: number;
  let d: number;
  if (i === -1 || i === 0) {
    a = sorted[sorted.length - 1];
    b = sorted[0];
    span = b.pos + 1 - a.pos;
    d = x >= a.pos ? x - a.pos : x + 1 - a.pos;
  } else {
    a = sorted[i - 1];
    b = sorted[i];
    span = b.pos - a.pos;
    d = x - a.pos;
  }
  const f = span > 0 ? d / span : 0;
  return [0, 1, 2].map((k) => a.color[k] + (b.color[k] - a.color[k]) * f) as RGB;
}

/** RGBA8 pixel data for a `size` x 1 palette texture. */
export function paletteTextureData(stops: Stop[], size = 1024): Uint8Array {
  const data = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const [r, g, b] = samplePalette(stops, i / size);
    data[i * 4] = Math.round(r);
    data[i * 4 + 1] = Math.round(g);
    data[i * 4 + 2] = Math.round(b);
    data[i * 4 + 3] = 255;
  }
  return data;
}

export function createPaletteTexture(gl: WebGL2RenderingContext, stops: Stop[]): WebGLTexture {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  updatePaletteTexture(gl, tex, stops);
  return tex;
}

export function updatePaletteTexture(
  gl: WebGL2RenderingContext,
  tex: WebGLTexture,
  stops: Stop[],
  size = 1024,
): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    size,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    paletteTextureData(stops, size),
  );
}
