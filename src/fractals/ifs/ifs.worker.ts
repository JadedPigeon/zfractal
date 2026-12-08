// Web Worker that runs chaos-game jobs (see job.ts) off the main thread.
// It works in slices of about SLICE_MS and checks for messages in between,
// so a new job (the view moved) replaces the old one almost at once. Big
// buffers are transferred, not copied.

import { Job, type WorkerMessage, type WorkerRequest } from './job';

const SLICE_MS = 10;

let job: Job | null = null;
let running = false;

// Yield to the message queue between slices. A MessageChannel ping isn't
// throttled the way nested setTimeout calls are.
const tick = new MessageChannel();
tick.port1.onmessage = loop;

function post(msg: WorkerMessage) {
  const transfer =
    msg.type === 'frame' ? [msg.acc.buffer] : msg.type === 'image' ? [msg.rgba.buffer] : [];
  self.postMessage(msg, { transfer });
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type === 'stop') {
    job = null;
    return;
  }
  try {
    job = new Job(req);
  } catch (err) {
    job = null;
    post({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (!running) {
    running = true;
    tick.port2.postMessage(0);
  }
};

function loop() {
  const j = job;
  if (!j) {
    running = false;
    return;
  }
  try {
    for (const msg of j.slice(SLICE_MS)) post(msg);
    if (j.done && job === j) job = null;
  } catch (err) {
    if (job === j) job = null;
    post({ type: 'error', id: j.req.id, message: err instanceof Error ? err.message : String(err) });
  }
  if (job) tick.port2.postMessage(0);
  else running = false;
}
