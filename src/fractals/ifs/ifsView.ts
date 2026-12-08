// The IFS picture on screen: hands chaos-game jobs to a Web Worker and shows
// the frames it sends back, tone mapped on the GPU.
//
// While things change, each change asks for a quick low-resolution draft,
// sized from the measured speed so it has a few points per pixel (sparser
// drafts flicker). Requests that come in before a draft's first frame are
// merged into the next one, so drafts go at the worker's pace; a draft left
// alone keeps sharpening. Once things settle, a full job takes over; its
// frames replace the picture whole as it sharpens, and it stops by itself
// when the picture stops changing. Until a new frame arrives, the last one
// is shown moved and scaled to the current view.
//
// Tone settings (palette, brightness, gamma, background) never need a new
// job: they only change how the stored frame is drawn.

import type { Rect } from '../../render/gl';
import { FULLSCREEN_VS, createProgram, drawFullscreen, uniformGetter } from '../../render/gl';
import { type ChaosSpec, RANGE, type ToneSettings } from './chaos';
import { DRAFT_MS, type FrameMessage, type JobMode, type JobRequest, type WorkerMessage } from './job';
import fragSrc from './ifs.frag.glsl?raw';

/** A picture's place in the plane, in device pixels. */
export interface PixelView {
  cx: number;
  cy: number;
  /** Frame units per pixel. */
  upp: number;
  width: number;
  height: number;
}

export function newWorker(): Worker {
  return new Worker(new URL('./ifs.worker.ts', import.meta.url), { type: 'module' });
}

/** Draws stored hit counts as colors (ifs.frag.glsl). */
export class IfsToneMapper {
  private prog: WebGLProgram;
  private u: (name: string) => WebGLUniformLocation | null;
  private vao: WebGLVertexArrayObject;
  private tex: WebGLTexture;
  private size: [number, number] = [0, 0];

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, FULLSCREEN_VS, fragSrc);
    this.u = uniformGetter(gl, this.prog);
    this.vao = gl.createVertexArray();
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    // Float textures can't be filtered everywhere; the shader filters itself.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** Store a frame's counts (see Accumulator for the layout). */
  upload(acc: Float32Array, width: number, height: number): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.size[0] === width && this.size[1] === height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RG, gl.FLOAT, acc);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, width, height, 0, gl.RG, gl.FLOAT, acc);
      this.size = [width, height];
    }
  }

  /**
   * Draw the stored frame (whose place is `from`) as seen in `to`, into
   * `frame` of the bound framebuffer (only within `viewport`).
   */
  draw(
    from: PixelView,
    to: PixelView,
    white: number,
    t: ToneSettings,
    palette: WebGLTexture,
    frame: Rect,
    viewport: Rect = frame,
  ): void {
    const { gl, u } = this;
    // Texture pixel = frame pixel * scale + shift (exactly 1 and 0 when the
    // views match).
    const scale = to.upp / from.upp;
    const shiftX = (to.cx - from.cx) / from.upp + from.width / 2 - (to.width / 2) * scale;
    const shiftY = (to.cy - from.cy) / from.upp + from.height / 2 - (to.height / 2) * scale;
    gl.viewport(viewport.x, viewport.y, viewport.w, viewport.h);
    gl.useProgram(this.prog);
    gl.uniform2f(u('u_origin'), frame.x, frame.y);
    gl.uniform1f(u('u_scale'), scale);
    gl.uniform2f(u('u_shift'), shiftX, shiftY);
    gl.uniform1f(u('u_white'), white);
    gl.uniform1f(u('u_range'), RANGE);
    gl.uniform1f(u('u_brightness'), t.brightness);
    gl.uniform1f(u('u_invGamma'), 1 / t.gamma);
    gl.uniform1f(u('u_offset'), t.offset);
    gl.uniform3f(u('u_bg'), t.background[0] / 255, t.background[1] / 255, t.background[2] / 255);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(u('u_acc'), 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, palette);
    gl.uniform1i(u('u_palette'), 0);
    drawFullscreen(gl, this.vao);
  }
}

/** What the HUD shows about the picture. */
export interface IfsStatus {
  /** Steps behind the picture on screen. */
  points: number;
  /** 'draft', 'refining', 'finished' or 'stopped' (hit the time limit). */
  phase: 'none' | 'draft' | 'refining' | 'finished' | 'stopped';
}

/** Points per pixel a draft's first frame aims for. */
const DRAFT_DENSITY = 3;
/** Most a draft's width and height are divided by. */
const MAX_DRAFT_SCALE = 8;

/**
 * How much smaller than w x h a draft should be so that `pointsPerDraft`
 * points give about DRAFT_DENSITY per pixel (1 = full size).
 */
export function draftScale(w: number, h: number, pointsPerDraft: number): number {
  const pixels = pointsPerDraft / DRAFT_DENSITY;
  return Math.min(MAX_DRAFT_SCALE, Math.max(1, Math.sqrt((w * h) / pixels)));
}

const keyOf = (s: ChaosSpec) => JSON.stringify(s);

interface Sent {
  id: number;
  mode: JobMode;
  /** Key of the full-size picture it's for (drafts included). */
  key: string;
  /** It has sent at least one frame. */
  framed: boolean;
}

export class IfsView {
  private worker: Worker | null = null;
  private tone: IfsToneMapper;
  private nextId = 1;
  /** The job whose frames are wanted (the last one sent). */
  private current: Sent | null = null;
  /** The last job that ran to its end. */
  private completed: Sent | null = null;
  /** The newest picture asked for. */
  private latest: ChaosSpec | null = null;
  /** A draft was asked for while one was being made. */
  private draftPending = false;
  private frame: FrameMessage | null = null;

  constructor(
    private gl: WebGL2RenderingContext,
    /** Called when a new frame has arrived and should be shown. */
    private onFrame: () => void,
    private onError: (message: string) => void,
  ) {
    this.tone = new IfsToneMapper(gl);
  }

  /** Ask for the picture `spec` (full size). Starts a draft unless it's already in hand. */
  request(spec: ChaosSpec): void {
    const key = keyOf(spec);
    this.latest = spec;
    if (this.current ? this.current.key === key : this.completed?.key === key) return;
    if (this.current?.mode === 'draft' && !this.current.framed) {
      // Wait for that draft's first frame, then draw the newest request.
      this.draftPending = true;
      return;
    }
    this.sendDraft();
  }

  /** Things have settled: compute the newest request properly. */
  settle(): void {
    if (!this.latest) return;
    const key = keyOf(this.latest);
    const job = this.current ?? this.completed;
    if (job?.key === key && job.mode === 'full') return;
    this.draftPending = false;
    this.send('full', this.latest, key);
  }

  /** Stop computing (e.g. another fractal was picked) and forget the picture. */
  stop(): void {
    if (this.current) this.worker?.postMessage({ type: 'stop' });
    this.current = this.completed = this.latest = this.frame = null;
    this.draftPending = false;
  }

  /** Draw the newest frame onto the canvas, as seen in `view`. */
  present(view: PixelView, t: ToneSettings, palette: WebGLTexture): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const f = this.frame;
    if (!f) {
      gl.viewport(0, 0, view.width, view.height);
      gl.clearColor(t.background[0] / 255, t.background[1] / 255, t.background[2] / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    const from: PixelView = { cx: f.spec.cx, cy: f.spec.cy, upp: f.spec.upp, width: f.width, height: f.height };
    this.tone.draw(from, view, f.white, t, palette, { x: 0, y: 0, w: view.width, h: view.height });
  }

  status(): IfsStatus {
    const f = this.frame;
    if (!f) return { points: 0, phase: 'none' };
    const phase =
      f.mode === 'draft' ? 'draft' : !f.done ? 'refining' : f.converged ? 'finished' : 'stopped';
    return { points: f.points, phase };
  }

  /** Whether the worker is still busy on the current picture. */
  get busy(): boolean {
    return this.current !== null;
  }

  /** Measured chaos-game speed, points per ms (a guess until the first frame). */
  private rate = 25_000;

  private sendDraft() {
    const spec = this.latest!;
    const { width: w, height: h } = spec;
    const scale = draftScale(w, h, this.rate * DRAFT_MS);
    const dw = Math.max(1, Math.round(w / scale));
    const dh = Math.max(1, Math.round(h / scale));
    this.draftPending = false;
    this.send('draft', { ...spec, width: dw, height: dh, upp: spec.upp * (w / dw) }, keyOf(spec));
  }

  private send(mode: JobMode, spec: ChaosSpec, key: string) {
    const id = this.nextId++;
    this.current = { id, mode, key, framed: false };
    const req: JobRequest = { type: 'job', id, mode, spec };
    this.ensureWorker().postMessage(req);
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = newWorker();
      this.worker.onmessage = (e: MessageEvent<WorkerMessage>) => this.receive(e.data);
      this.worker.onerror = (e) => {
        e.preventDefault();
        this.current = null;
        this.onError(`IFS worker failed: ${e.message || 'unknown error'}`);
      };
    }
    return this.worker;
  }

  private receive(msg: WorkerMessage) {
    if (!this.current || msg.id !== this.current.id) return; // from a replaced job
    if (msg.type === 'error') {
      this.current = null;
      this.onError(msg.message);
      return;
    }
    if (msg.type !== 'frame') return;
    this.frame = msg;
    this.tone.upload(msg.acc, msg.width, msg.height);
    if (msg.work > 0) this.rate = 0.7 * this.rate + 0.3 * (msg.points / msg.work);
    this.current.framed = true;
    if (msg.done) {
      // Remembered, so asking for the same picture again doesn't start over.
      this.completed = this.current;
      this.current = null;
    }
    if (this.draftPending) this.sendDraft();
    this.onFrame();
  }
}

/**
 * Render a picture of any size in its own worker (CPU tone map), for PNG
 * export and bookmark thumbnails. Resolves to null if cancelled.
 */
export function renderIfsImage(
  spec: ChaosSpec,
  tone: ToneSettings,
  palette: Uint8Array,
  onProgress?: (done: number) => void,
  isCancelled?: () => boolean,
): Promise<ImageData | null> {
  return new Promise((resolve, reject) => {
    const worker = newWorker();
    const end = () => {
      clearInterval(poll);
      worker.terminate();
    };
    const poll = setInterval(() => {
      if (isCancelled?.()) {
        end();
        resolve(null);
      }
    }, 100);
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const msg = e.data;
      if (msg.type === 'progress') onProgress?.(msg.progress);
      else if (msg.type === 'image') {
        end();
        onProgress?.(1);
        resolve(new ImageData(msg.rgba, msg.width, msg.height));
      } else if (msg.type === 'error') {
        end();
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (e) => {
      e.preventDefault();
      end();
      reject(new Error(e.message || 'IFS worker failed'));
    };
    const req: JobRequest = { type: 'job', id: 1, mode: 'export', spec, tone, palette };
    worker.postMessage(req);
  });
}
