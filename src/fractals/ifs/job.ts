// One chaos-game job and when it reports back. The worker (ifs.worker.ts)
// runs jobs in short slices so a newer job can replace an old one quickly;
// this file decides when a job shows a picture and when it stops, and has
// no worker or DOM code so it can be tested directly.
//
//  - draft:  a quick, low-resolution picture while things move: the first
//            frame after about DRAFT_MS of work; then, if nothing replaces
//            it (the pointer holds still), it keeps sharpening like a full
//            job, at its own resolution.
//  - full:   the settled picture. The first frame comes once it's at least
//            as good as a draft, then a new frame each time the work done
//            doubles (each whole, never half drawn), until frames stop
//            changing (CONVERGED) or the time limit.
//  - export: like full but stricter and longer, at the export size; reports
//            progress and ends with the finished RGBA image (CPU tone map).

import { Accumulator, type ChaosSpec, ChangeMeter, type ToneSettings, toneMap, whitePoint } from './chaos';

export type JobMode = 'draft' | 'full' | 'export';

export interface JobRequest {
  type: 'job';
  id: number;
  mode: JobMode;
  spec: ChaosSpec;
  /** Export only: how to turn the result into colors. */
  tone?: ToneSettings;
  /** Export only: palette texture data (RGBA8). */
  palette?: Uint8Array;
  /** Take exactly this many steps, then finish (for tests). */
  points?: number;
}

export interface StopRequest {
  type: 'stop';
}

export type WorkerRequest = JobRequest | StopRequest;

interface Stats {
  id: number;
  /** Steps taken so far. */
  points: number;
  /** Time spent on them, in ms (for speed estimates). */
  work: number;
  /** Mean change since the previous frame (Infinity for the first). */
  change: number;
  /** Finished because the picture stopped changing. */
  converged: boolean;
  /** No more messages will follow for this job. */
  done: boolean;
}

/** A whole picture's worth of hit counts and colors (see Accumulator). */
export interface FrameMessage extends Stats {
  type: 'frame';
  mode: JobMode;
  acc: Float32Array<ArrayBuffer>;
  width: number;
  height: number;
  white: number;
  spec: ChaosSpec;
}

export interface ProgressMessage extends Stats {
  type: 'progress';
  /** Rough share done, 0..1. */
  progress: number;
}

export interface ImageMessage extends Stats {
  type: 'image';
  rgba: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

export interface ErrorMessage {
  type: 'error';
  id: number;
  message: string;
}

export type WorkerMessage = FrameMessage | ProgressMessage | ImageMessage | ErrorMessage;

export interface Limits {
  /** Work (ms) before the first frame. */
  firstMs: number;
  /** Work (ms) after which the job stops regardless. */
  maxMs: number;
  /** Mean change per frame below which it counts as finished. */
  converged: number;
}

/** Work before a draft's first frame. */
export const DRAFT_MS = 20;

export const LIMITS: Record<JobMode, Limits> = {
  draft: { firstMs: DRAFT_MS, maxMs: 3_000, converged: 0.006 },
  full: { firstMs: 120, maxMs: 12_000, converged: 0.006 },
  export: { firstMs: 250, maxMs: 90_000, converged: 0.004 },
};

/** Steps between clock checks (about a millisecond). */
const CHUNK = 1 << 16;
/**
 * At most this many chunks per slice, so the worker still looks for a newer
 * job often if the browser's clock is coarse (privacy settings can round
 * it to 16 or 100 ms).
 */
const MAX_CHUNKS = 12;

export class Job {
  readonly chaos: Accumulator;
  done = false;
  /** Work so far, in ms (time spent stepping, not reporting). */
  work = 0;
  private meter: ChangeMeter;
  private nextFrame: number;
  private firstChange = Infinity;
  private lastChange = Infinity;
  /** Highest progress reported, so the bar never goes backwards. */
  private reported = 0;
  private limits: Limits;

  constructor(
    readonly req: JobRequest,
    private now: () => number = () => performance.now(),
    limits?: Limits,
  ) {
    this.chaos = new Accumulator(req.spec);
    this.limits = limits ?? LIMITS[req.mode];
    this.nextFrame = this.limits.firstMs;
    this.meter = new ChangeMeter(req.spec.width * req.spec.height);
  }

  /** Work for about `ms` milliseconds; returns the messages to send. */
  slice(ms: number): WorkerMessage[] {
    const out: WorkerMessage[] = [];
    const t0 = this.now();
    const fixed = this.req.points;
    for (let chunks = 0; !this.done && chunks < MAX_CHUNKS && this.now() - t0 < ms; chunks++) {
      const n = fixed !== undefined ? Math.min(CHUNK, fixed - this.chaos.points) : CHUNK;
      const s = this.now();
      this.chaos.run(n);
      this.work += this.now() - s;
      if (fixed !== undefined ? this.chaos.points >= fixed : this.work >= this.nextFrame) out.push(this.report());
    }
    if (!this.done && this.req.mode === 'export') out.push(this.progress());
    return out;
  }

  private report(): WorkerMessage {
    const { req, chaos, limits } = this;
    const white = whitePoint(chaos.acc);
    const change = this.meter.update(chaos.acc, white);
    if (Number.isFinite(change) && !Number.isFinite(this.firstChange)) this.firstChange = change;
    this.lastChange = change;
    const converged = change < limits.converged;
    this.done = req.points !== undefined || converged || this.work >= limits.maxMs;
    this.nextFrame = Math.min(2 * this.nextFrame, limits.maxMs);
    const stats: Stats = { id: req.id, points: chaos.points, work: this.work, change, converged, done: this.done };

    const { width, height } = req.spec;
    if (req.mode === 'export') {
      if (!this.done) return this.progress();
      const rgba = toneMap(chaos.acc, width, height, white, req.tone!, req.palette!);
      return { type: 'image', ...stats, rgba, width, height };
    }
    // A copy: the job keeps adding to its own buffer.
    return { type: 'frame', ...stats, mode: req.mode, acc: chaos.acc.slice(), width, height, white, spec: req.spec };
  }

  /**
   * Rough share done: by time, or by how far the change has dropped toward
   * the goal. The change wobbles from frame to frame, so this only ever
   * goes up.
   */
  private progress(): ProgressMessage {
    const { limits } = this;
    let p = this.work / limits.maxMs;
    if (Number.isFinite(this.firstChange) && this.firstChange > limits.converged) {
      const byChange = Math.log(this.firstChange / this.lastChange) / Math.log(this.firstChange / limits.converged);
      p = Math.max(p, byChange);
    }
    if (this.req.points) p = this.chaos.points / this.req.points;
    this.reported = Math.max(this.reported, Math.min(0.99, p));
    return {
      type: 'progress',
      id: this.req.id,
      points: this.chaos.points,
      work: this.work,
      change: this.lastChange,
      converged: false,
      done: false,
      progress: this.reported,
    };
  }
}
