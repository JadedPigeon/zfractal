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

export const PALETTES: Palette[] = [
  {
    name: 'Ocean fire',
    stops: [
      { pos: 0.0, color: [0, 7, 100] },
      { pos: 0.16, color: [32, 107, 203] },
      { pos: 0.42, color: [237, 255, 255] },
      { pos: 0.6425, color: [255, 170, 0] },
      { pos: 0.8575, color: [0, 2, 0] },
    ],
  },
];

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
