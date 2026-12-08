import './style.css';
import { attachControls, isTypingTarget } from './core/controls';
import { type AppState, defaultState, homeView } from './core/state';
import { decodeState, encodeState } from './core/urlState';
import { type View, pixelToComplex, unitsPerPixel, zoomLevel } from './core/view';
import { addBookmark, loadBookmarks, makeThumbnail, removeBookmark } from './core/bookmarks';
import { CUSTOM, createPaletteTexture, presetStops, updatePaletteTexture } from './color/palette';
import {
  type EscapeParams,
  EscapeRenderer,
  type Rect,
  autoIterations,
} from './fractals/escape/escapeRenderer';
import { JULIA_HOME, formulaInfo } from './fractals/escape/formulas';
import { atPrecisionLimit, wantsDouble } from './core/precision';
import { pickDfGuardCached } from './render/df64probe';
import { CostModel, DraftScaler, OffscreenTarget, downloadPng, renderImage, timeGpu } from './render/progressive';
import { Panel, type UiOptions } from './ui/panel';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const hud = document.querySelector<HTMLDivElement>('#hud')!;
const previewFrame = document.querySelector<HTMLDivElement>('#julia-preview')!;
const previewLabel = previewFrame.querySelector<HTMLDivElement>('.label')!;
const toastEl = document.querySelector<HTMLDivElement>('#toast')!;
const progressEl = document.querySelector<HTMLDivElement>('#progress')!;
const progressText = progressEl.querySelector<HTMLDivElement>('.text')!;
const progressBar = progressEl.querySelector<HTMLDivElement>('.bar > div')!;
const progressCancel = progressEl.querySelector<HTMLButtonElement>('button')!;

const maybeGl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
if (!maybeGl) {
  hud.textContent = 'WebGL2 is not available in this browser.';
  throw new Error('WebGL2 unavailable');
}
const gl: WebGL2RenderingContext = maybeGl;

const renderer = new EscapeRenderer(gl);
// Find a df64 guard level that survives this GPU's shader compiler (cached
// after the first visit). Without one, zoom stays in single precision.
try {
  renderer.dfGuard = pickDfGuardCached(gl);
} catch (err) {
  console.warn('df64 probe failed; deep zoom disabled:', err);
}

const state: AppState = decodeState(location.hash, defaultState());
const ui: UiOptions = {
  juliaPreview: true,
  antialias: 2,
  animateColors: false,
  animateSpeed: 0.1,
  animateFps: 30,
  precision: 'auto',
  exportSize: 'screen',
  exportAA: 3,
};

/** Precision used by the last main render, for the HUD. */
let lastPrecision = { double: false, atLimit: false };

const palette = createPaletteTexture(gl, state.stops);
const refreshPalette = () => updatePaletteTexture(gl, palette, state.stops);

/** Shader parameters for the current state, with optional overrides. */
function escapeParams(overrides: Partial<EscapeParams> = {}): EscapeParams {
  return {
    formula: state.formula,
    julia: state.julia,
    c: [state.cRe, state.cIm],
    power: state.power,
    maxIter: state.maxIter,
    aa: 1,
    coloring: state.coloring,
    colorMap: state.colorMap,
    colorScale: 1 / state.colorCycle,
    colorOffset: state.colorOffset,
    insideColor: state.insideColor,
    edgeWidth: state.edgeWidth,
    trapShape: state.trapShape,
    trap: [state.trapX, state.trapY],
    trapSize: state.trapSize,
    stripeDensity: state.stripeDensity,
    double: false,
    ...overrides,
  };
}

/** View to return to when leaving a Julia set. */
let parentView: View | null = null;
/** Complex point under the cursor, in the current plane. */
let hoverC: [number, number] | null = null;
let hoverPx: [number, number] | null = null;
let pinnedC: [number, number] | null = null;

// ---------------------------------------------------------------- rendering

// While things change, the main view is drawn as a quick draft: one sample
// per pixel, at reduced resolution if full resolution is too slow (deep
// zooms). Once things settle it sharpens to full quality offscreen, in
// horizontal bands, one per animation frame, so the page stays responsive and
// no single GPU job runs long enough for Windows to reset the driver. The
// finished picture then replaces the draft in one go.

let fullQueued = false;
let recolorQueued = false;
let previewQueued = false;
let refineTimer = 0;
/** Wait this long after the last change before sharpening. */
const REFINE_DELAY_MS = 150;
/** GPU time to aim for per sharpening band. */
const REFINE_BAND_MS = 40;

const draftScaler = new DraftScaler(25);
const draftTarget = new OffscreenTarget(gl);
/** The sharp picture builds up here, out of sight, then replaces the draft. */
const refineTarget = new OffscreenTarget(gl);
/** GPU cost per sample, learned from recent renders. */
const cost = new CostModel();
/** Resolution divisor of the draft on screen (1 = full resolution). */
let shownScale = 1;

/** A full-quality redraw in progress, band by band from the top. */
interface Refinement {
  params: EscapeParams;
  center: [number, number];
  upp: number;
  w: number;
  h: number;
  /** Rows still to draw, counted from the bottom (GL's origin). */
  top: number;
}
let refinement: Refinement | null = null;

/**
 * While colors animate (and the GPU allows it), the fractal is computed once
 * into a buffer of raw values and each frame only recolors that buffer.
 */
const recoloring = () => ui.animateColors && renderer.canRecolor;

/** Redraw now as a draft, then sharpen once things settle. */
function requestRender() {
  fullQueued = true;
  refinement = null;
  schedule();
  clearTimeout(refineTimer);
  // Animation frames stay drafts; they sharpen once the animation stops.
  if (!ui.animateColors) refineTimer = window.setTimeout(startRefinement, REFINE_DELAY_MS);
}

function startRefinement() {
  // Nothing to gain if the draft was already full resolution without AA.
  if (shownScale === 1 && ui.antialias === 1) return;
  const f = frameSetup(ui.antialias);
  refinement = { ...f, top: f.h };
  schedule();
}

function requestPreview() {
  previewQueued = true;
  schedule();
}

/** Redraw with a new palette offset only (used by color animation). */
function requestRecolor() {
  recolorQueued = true;
  schedule();
}

let frameRequested = false;
function schedule() {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(() => {
    frameRequested = false;
    try {
      let previewDue = previewQueued;
      previewQueued = false;
      if (fullQueued) {
        fullQueued = recolorQueued = false;
        renderDraft();
        previewDue = true;
        scheduleUrlUpdate();
      } else if (recolorQueued) {
        recolorQueued = false;
        if (recoloring()) renderer.recolor(state.insideColor, state.colorOffset, palette, canvas.width, canvas.height);
        else renderDraft();
        previewDue = true;
      } else if (refinement) {
        refineStep();
        // The finished picture covers the preview's corner.
        if (!refinement) previewDue = true;
      }
      if (previewDue) renderPreview();
      if (refinement) schedule();
    } catch (err) {
      refinement = null;
      showError(err);
    }
  });
}

function sizes() {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  return { cssW, cssH, dpr, devW: Math.max(1, Math.round(cssW * dpr)), devH: Math.max(1, Math.round(cssH * dpr)) };
}

function currentZoom() {
  return zoomLevel(state.view);
}

/** Size the canvas, update auto iterations, and work out the main view's shader inputs. */
function frameSetup(aa: number) {
  const { cssW, cssH, devW, devH } = sizes();
  if (canvas.width !== devW || canvas.height !== devH) {
    canvas.width = devW;
    canvas.height = devH;
  }
  if (state.autoIter) {
    state.maxIter = autoIterations(currentZoom());
    panel.syncIterations();
  }
  const center: [number, number] = [state.view.cx, state.view.cy];
  const upp = unitsPerPixel(state.view, cssW, cssH) * (cssW / devW);
  const params = escapeParams({ aa, double: wantsDouble(ui.precision, center[0], center[1], upp) });
  const double = renderer.usesDouble(params);
  lastPrecision = { double, atLimit: atPrecisionLimit(double, center[0], center[1], upp) };
  return { params, center, upp, w: devW, h: devH };
}

function renderDraft() {
  const { params, center, upp, w, h } = frameSetup(1);
  let drawn = false;
  if (recoloring()) {
    try {
      renderer.renderValues(params, center, upp, w, h);
      renderer.recolor(state.insideColor, state.colorOffset, palette, w, h);
      shownScale = 1;
      drawn = true;
    } catch (err) {
      // No float render targets after all: fall back to full redraws.
      console.warn('Recoloring unavailable, animating with full redraws:', err);
    }
  }
  if (!drawn) {
    const dw = Math.max(1, Math.round(w / draftScaler.scale));
    const dh = Math.max(1, Math.round(h / draftScaler.scale));
    const ms = timeGpu(gl, () => {
      if (dw === w && dh === h) {
        renderer.render(params, center, upp, { x: 0, y: 0, w, h }, palette);
      } else {
        // The same picture in fewer, bigger pixels, stretched to fit.
        draftTarget.bind(dw, dh);
        renderer.render(params, center, upp * (w / dw), { x: 0, y: 0, w: dw, h: dh }, palette);
        draftTarget.present(w, h);
      }
    });
    draftScaler.update(ms);
    cost.update(ms, dw * dh);
    shownScale = w / dw;
  }
  // The view (or the whole plane) may have changed under a still cursor.
  if (hoverPx) hoverC = pixelToComplex(state.view, hoverPx[0], hoverPx[1], canvas.clientWidth, canvas.clientHeight);
  updateHud();
}

/** Draw the next band of the full-quality picture, sized to REFINE_BAND_MS. */
function refineStep() {
  const r = refinement!;
  const samplesPerRow = r.w * r.params.aa * r.params.aa;
  const rows = Math.min(r.top, cost.rowsFor(REFINE_BAND_MS, samplesPerRow));
  const y = r.top - rows;
  const ms = timeGpu(gl, () => {
    refineTarget.bind(r.w, r.h);
    renderer.render(r.params, r.center, r.upp, { x: 0, y: 0, w: r.w, h: r.h }, palette, { x: 0, y, w: r.w, h: rows });
  });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  cost.update(ms, rows * samplesPerRow);
  r.top = y;
  if (r.top <= 0) {
    // Done: swap the whole sharp picture in at once.
    refineTarget.present(r.w, r.h);
    refinement = null;
    shownScale = 1;
  }
  updateHud();
}

function previewSizeCss(cssW: number, cssH: number) {
  return Math.round(Math.min(240, 0.3 * Math.min(cssW, cssH)));
}

function previewC(): [number, number] | null {
  return pinnedC ?? hoverC;
}

function renderPreview() {
  const c = previewC();
  const show = ui.juliaPreview && !state.julia && c !== null;
  previewFrame.hidden = !show;
  if (!show) return;

  const { cssW, cssH, dpr } = sizes();
  const sizeCss = previewSizeCss(cssW, cssH);
  const size = Math.round(sizeCss * dpr);
  const margin = Math.round(10 * dpr);
  const rect: Rect = { x: canvas.width - size - margin, y: margin, w: size, h: size };
  previewFrame.style.width = previewFrame.style.height = `${sizeCss}px`;
  previewFrame.classList.toggle('pinned', pinnedC !== null);
  previewLabel.textContent =
    `Julia  c = ${fmt(c[0], 6)} ${sign(c[1])}${fmt(Math.abs(c[1]), 6)}i\n` +
    (pinnedC ? 'pinned · Space unpins · click to open' : 'Space pins · J or click to open');

  renderer.render(
    escapeParams({ julia: true, c, maxIter: 300 }),
    [JULIA_HOME.cx, JULIA_HOME.cy],
    (2 * JULIA_HOME.radius) / size,
    rect,
    palette,
  );
}

// ---------------------------------------------------------------- HUD

const fmt = (n: number, digits: number) => n.toFixed(digits);
const sign = (n: number) => (n < 0 ? '−' : '+');

/** Why the image may be getting blocky, if it is. */
function precisionNote(): string {
  if (!lastPrecision.atLimit) return '';
  if (lastPrecision.double) return '  · at its limit, deeper gets blocky';
  if (formulaInfo(state.formula).key === 'multibrot') return '  · limit: Multibrot has no double mode';
  if (renderer.dfGuard === null) return '  · limit: double math unavailable on this GPU';
  if (ui.precision === 'single') return '  · limit: precision forced to single';
  return '';
}

function updateHud() {
  hud.classList.remove('error');
  const v = state.view;
  const title = state.julia
    ? `Julia (${formulaInfo(state.formula).label.split('  ')[0]})  c = ${state.cRe} ${sign(state.cIm)} ${Math.abs(state.cIm)}i`
    : formulaInfo(state.formula).label;
  const lines = [
    title,
    `center  ${v.cx.toPrecision(16)}`,
    `        ${sign(v.cy)}${Math.abs(v.cy).toPrecision(16)}i`,
    `zoom    ${currentZoom().toExponential(2)}x   iterations ${state.maxIter}`,
    `math    ${lastPrecision.double ? 'double (df64)' : 'single (float32)'}${precisionNote()}`,
  ];
  if (hoverPx) {
    const [x, y] = pixelToComplex(v, hoverPx[0], hoverPx[1], canvas.clientWidth, canvas.clientHeight);
    lines.push(`cursor  ${x.toPrecision(10)} ${sign(y)}${Math.abs(y).toPrecision(10)}i`);
  }
  if (refinement) {
    lines.push(`render  sharpening ${Math.floor(100 * (1 - refinement.top / refinement.h))}%`);
  } else if (shownScale > 1.05) {
    lines.push(`render  draft at 1/${shownScale.toFixed(1)} resolution`);
  }
  hud.textContent = lines.join('\n');
}

function showError(err: unknown) {
  hud.classList.add('error');
  hud.textContent = `Render error:\n${err instanceof Error ? err.message : String(err)}`;
  console.error(err);
}

let toastTimer = 0;
function toast(msg: string, ms = 1800) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), ms);
}

// ---------------------------------------------------------------- URL state

let urlTimer = 0;
function scheduleUrlUpdate() {
  clearTimeout(urlTimer);
  urlTimer = window.setTimeout(() => {
    history.replaceState(null, '', `#${encodeState(state)}`);
  }, 250);
}

function applyHash(hash: string) {
  // The panel is bound to this object, so update it in place.
  Object.assign(state, decodeState(hash, defaultState()));
  parentView = null;
  pinnedC = null;
  refreshPalette();
  panel.sync();
  requestRender();
}

window.addEventListener('hashchange', () => applyHash(location.hash));

// ---------------------------------------------------------------- Julia

function openJulia(c: [number, number]) {
  parentView = { ...state.view };
  state.julia = true;
  [state.cRe, state.cIm] = c;
  state.view = homeView(state);
  pinnedC = null;
  panel.sync();
  requestRender();
}

function leaveJulia() {
  state.julia = false;
  state.view = parentView ?? homeView(state);
  parentView = null;
  panel.sync();
  requestRender();
}

previewFrame.addEventListener('click', () => {
  const c = previewC();
  if (c) openJulia(c);
});

// ---------------------------------------------------------------- panel

const panel = new Panel(state, ui, {
  onChange: (kind) => {
    if (kind === 'formula') {
      // A new fractal starts on its own main picture, not a Julia set.
      state.julia = false;
      state.view = homeView(state);
      parentView = null;
      pinnedC = null;
      panel.sync();
    } else if (kind === 'julia') {
      if (state.julia) {
        parentView = { ...state.view };
        state.view = homeView(state);
      } else {
        state.view = parentView ?? homeView(state);
        parentView = null;
      }
      panel.sync();
    } else if (kind === 'palette') {
      // Picking a preset loads its stops; picking "Custom" keeps the current ones.
      const stops = state.palette === CUSTOM ? null : presetStops(state.palette);
      if (stops) state.stops = stops;
      refreshPalette();
      panel.sync();
    } else if (kind === 'stops') {
      refreshPalette();
    } else if (kind === 'animate') {
      if (ui.animateColors) startColorAnimation();
    }
    requestRender();
  },
  onResetView: () => {
    state.view = homeView(state);
    requestRender();
  },
  onCopyLink: async () => {
    history.replaceState(null, '', `#${encodeState(state)}`);
    try {
      await navigator.clipboard.writeText(location.href);
      toast('Link copied');
    } catch {
      toast('Could not copy; the link is in the address bar');
    }
  },
  onSaveBookmark: async () => {
    const suggested = `${state.julia ? 'Julia' : formulaInfo(state.formula).label.split('  ')[0]} ${currentZoom().toExponential(1)}x`;
    const name = prompt('Bookmark name', suggested);
    if (name === null) return;
    const hash = encodeState(state);
    const w = 160;
    const h = Math.max(1, Math.round((w * canvas.height) / canvas.width));
    try {
      const image = await renderStill(w, h, ui.antialias);
      panel.setBookmarks(addBookmark(name || suggested, hash, image ? makeThumbnail(image) : ''));
      toast('Bookmark saved');
    } catch (err) {
      showError(err);
    }
  },
  onExport: exportPng,
  onOpenBookmark: (b) => {
    history.replaceState(null, '', `#${b.hash}`);
    applyHash(b.hash);
  },
  onDeleteBookmark: (b) => {
    if (confirm(`Delete bookmark "${b.name}"?`)) panel.setBookmarks(removeBookmark(b.id));
  },
});
panel.setBookmarks(loadBookmarks());

// ---------------------------------------------------------------- export

/**
 * Render the current view as a w x h image, band by band (see renderImage).
 * Returns null if cancelled.
 */
function renderStill(
  w: number,
  h: number,
  aa: number,
  onProgress?: (done: number) => void,
  isCancelled?: () => boolean,
): Promise<ImageData | null> {
  const center: [number, number] = [state.view.cx, state.view.cy];
  const upp = unitsPerPixel(state.view, w, h);
  const params = escapeParams({ aa, double: wantsDouble(ui.precision, center[0], center[1], upp) });
  return renderImage(gl, renderer, { width: w, height: h, params, center, upp, palette, cost, onProgress, isCancelled });
}

function exportSize(): [number, number] {
  if (ui.exportSize === 'screen') return [canvas.width, canvas.height];
  const [w, h] = ui.exportSize.split('x').map(Number);
  return [w, h];
}

function exportFilename(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `zfractal-${state.formula}${state.julia ? '-julia' : ''}-${stamp}.png`;
}

let exporting = false;

async function exportPng() {
  if (exporting) return;
  const [w, h] = exportSize();
  const maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  if (w > maxSize || h > maxSize) {
    toast(`This GPU can't render images wider than ${maxSize} pixels`, 4000);
    return;
  }
  exporting = true;
  let cancelled = false;
  progressCancel.onclick = () => (cancelled = true);
  const show = (text: string, done: number) => {
    progressText.textContent = text;
    progressBar.style.width = `${(100 * done).toFixed(1)}%`;
  };
  show(`Rendering ${w}×${h}…`, 0);
  progressEl.hidden = false;
  try {
    const t0 = performance.now();
    const image = await renderStill(
      w,
      h,
      ui.exportAA,
      (done) => show(`Rendering ${w}×${h}… ${Math.floor(100 * done)}%`, done),
      () => cancelled,
    );
    if (!image) {
      toast('Export cancelled');
      return;
    }
    show('Saving PNG…', 1);
    await downloadPng(image, exportFilename());
    toast(`Exported ${w}×${h} in ${((performance.now() - t0) / 1000).toFixed(1)} s`, 3000);
  } catch (err) {
    console.error(err);
    toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, 6000);
  } finally {
    exporting = false;
    progressEl.hidden = true;
  }
}

// ---------------------------------------------------------------- color animation

/**
 * Shift the palette, at most ui.animateFps times a second. Frames only
 * recolor stored values when the GPU supports it (see recoloring()); the
 * sharp, anti-aliased redraw happens once the animation is switched off.
 */
function startColorAnimation() {
  let last = performance.now();
  const tick = (now: number) => {
    if (!ui.animateColors) return;
    requestAnimationFrame(tick);
    // Small allowance so a 60 Hz display can hit 30 fps exactly.
    if (now - last < 1000 / ui.animateFps - 2) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    state.colorOffset = (((state.colorOffset + ui.animateSpeed * dt) % 1) + 1) % 1;
    panel.syncOffset();
    requestRecolor();
  };
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- input

attachControls(canvas, {
  getView: () => state.view,
  onChange: (v) => {
    state.view = v;
    requestRender();
  },
  onReset: () => {
    state.view = homeView(state);
    requestRender();
  },
  onHover: (px, py) => {
    hoverPx = [px, py];
    hoverC = pixelToComplex(state.view, px, py, canvas.clientWidth, canvas.clientHeight);
    updateHud();
    if (!pinnedC) requestPreview();
  },
});

window.addEventListener('keydown', (e) => {
  if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && !state.julia) {
    e.preventDefault();
    pinnedC = pinnedC ? null : hoverC;
    requestPreview();
  } else if (e.key === 'j' || e.key === 'J') {
    e.preventDefault();
    if (state.julia) leaveJulia();
    else {
      const c = previewC();
      if (c) openJulia(c);
    }
  }
});

new ResizeObserver(requestRender).observe(canvas);
requestRender();
