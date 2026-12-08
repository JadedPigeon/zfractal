// Keeping heavy renders responsive and within the GPU's time limit.
//
// Windows resets the graphics driver when one GPU job runs for ~2 s, and
// deep df64 zooms can easily exceed that in one full-screen draw. So:
//  - while the view moves, draw at a reduced resolution chosen from how
//    long recent drafts took (DraftScaler);
//  - when it settles, sharpen in horizontal bands sized from the measured
//    cost per sample (CostModel), one band per animation frame;
//  - big exports render band by band into an offscreen buffer (renderImage).
// Timings come from forcing the GPU to finish (a 1-pixel read), because
// Firefox doesn't expose GPU timer queries.

import type { Rect } from './gl';

/** Run `draw`, wait for the GPU to finish it, and return the time taken in ms. */
export function timeGpu(gl: WebGL2RenderingContext, draw: () => void): number {
  const t0 = performance.now();
  draw();
  const px = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return performance.now() - t0;
}

/** Picks the draft resolution divisor so drafts take about `targetMs`. */
export class DraftScaler {
  /** 1 = full resolution, 2 = half width and height, ... */
  scale = 1;

  constructor(
    private targetMs = 25,
    private maxScale = 8,
  ) {}

  /** Feed the time the last draft took at the current scale. */
  update(ms: number): void {
    const ratio = ms / this.targetMs;
    // Cost goes with pixel count, i.e. 1/scale^2. Leave small wobbles alone.
    if (ratio > 1.6 || (ratio < 0.5 && this.scale > 1)) {
      this.scale = Math.min(this.maxScale, Math.max(1, this.scale * Math.sqrt(ratio)));
      if (this.scale < 1.1) this.scale = 1;
    }
  }
}

/** Running estimate of GPU time per sample (pixel x anti-aliasing sample). */
export class CostModel {
  private msPerSample = 0;

  get known(): boolean {
    return this.msPerSample > 0;
  }

  update(ms: number, samples: number): void {
    if (samples <= 0) return;
    const m = ms / samples;
    this.msPerSample = this.msPerSample > 0 ? 0.5 * this.msPerSample + 0.5 * m : m;
  }

  /** Rows of `samplesPerRow` each that fit in `targetMs`, at least 1. */
  rowsFor(targetMs: number, samplesPerRow: number, fallbackRows = 8): number {
    if (!this.known) return fallbackRows;
    return Math.max(1, Math.floor(targetMs / (this.msPerSample * samplesPerRow)));
  }
}

/**
 * Offscreen buffer that is copied onto the canvas when ready: low-resolution
 * drafts (stretched with linear filtering) and full-quality pictures
 * sharpened band by band (shown all at once, so no tearing).
 */
export class OffscreenTarget {
  private tex: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private size = [0, 0];

  constructor(private gl: WebGL2RenderingContext) {}

  /** Bind a w x h buffer to draw into. */
  bind(w: number, h: number): void {
    const { gl } = this;
    if (!this.tex) {
      this.tex = gl.createTexture();
      this.fbo = gl.createFramebuffer();
    }
    if (this.size[0] !== w || this.size[1] !== h) {
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
      this.size = [w, h];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
  }

  /** Stretch the buffer over the whole canvas (W x H) and rebind the canvas. */
  present(W: number, H: number): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, this.size[0], this.size[1], 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}

/**
 * Draws a picture whose frame is `frame` (in the bound framebuffer's pixels;
 * it may extend past its edges), only within `viewport`. Both renderers'
 * render() methods fit this once their parameters are filled in.
 */
export type DrawFn = (frame: Rect, viewport: Rect) => void;

export interface RenderImageOptions {
  width: number;
  height: number;
  draw: DrawFn;
  /** Samples per pixel the draw takes (anti-aliasing), for cost estimates. */
  samplesPerPixel: number;
  /** Shared cost estimate (seeded from screen renders of the same view). */
  cost: CostModel;
  /** GPU time to aim for per band. */
  targetMs?: number;
  /**
   * Draw in the biggest bands, skipping cost estimates: for pictures whose
   * cost doesn't grow with pixels (L-system lines are all drawn per band).
   */
  fullBands?: boolean;
  onProgress?: (done: number) => void;
  isCancelled?: () => boolean;
}

const MAX_BAND_ROWS = 512;

/**
 * Render an image of any size (up to the GPU's width limit) band by band,
 * yielding to the browser between bands. Returns top-to-bottom RGBA rows, or
 * null if cancelled.
 */
export async function renderImage(gl: WebGL2RenderingContext, o: RenderImageOptions): Promise<ImageData | null> {
  const { width: W, height: H, samplesPerPixel: spp } = o;
  const targetMs = o.targetMs ?? 60;
  const bandRows = Math.min(MAX_BAND_ROWS, H);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, bandRows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

  const image = new ImageData(W, H);
  const band = new Uint8Array(W * bandRows * 4);
  try {
    let y = 0; // rows done, counted from the bottom (GL's origin)
    // Start small to measure before committing to big bands.
    let rows = o.fullBands ? bandRows : Math.min(8, H);
    while (y < H) {
      if (o.isCancelled?.()) return null;
      rows = Math.min(rows, H - y, bandRows);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      // Shift the frame down so the band's rows land at the buffer's bottom.
      const ms = timeGpu(gl, () => o.draw({ x: 0, y: -y, w: W, h: H }, { x: 0, y: 0, w: W, h: rows }));
      if (!o.fullBands) o.cost.update(ms, W * rows * spp);
      gl.readPixels(0, 0, W, rows, gl.RGBA, gl.UNSIGNED_BYTE, band);
      // GL rows go bottom-up; ImageData rows go top-down.
      for (let r = 0; r < rows; r++) {
        const src = band.subarray(r * W * 4, (r + 1) * W * 4);
        image.data.set(src, (H - 1 - (y + r)) * W * 4);
      }
      y += rows;
      o.onProgress?.(y / H);
      if (!o.fullBands) rows = o.cost.rowsFor(targetMs, W * spp);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      // Let the page repaint (progress bar) and handle input between bands.
      await new Promise((r) => setTimeout(r, 0));
    }
    return image;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
  }
}

/** Encode ImageData as PNG and download it. */
export async function downloadPng(image: ImageData, filename: string): Promise<void> {
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  c.getContext('2d')!.putImageData(image, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('PNG encoding failed (image may be too large for this browser)');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
