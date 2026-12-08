import './style.css';
import { attachControls, isTypingTarget } from './core/controls';
import { type AppState, defaultState, homeView } from './core/state';
import { decodeState, encodeState } from './core/urlState';
import { type View, pixelToComplex, unitsPerPixel, zoomLevel } from './core/view';
import { addBookmark, loadBookmarks, makeThumbnail, removeBookmark } from './core/bookmarks';
import {
  CUSTOM,
  createPaletteTexture,
  hexToRgb,
  paletteTextureData,
  presetStops,
  samplePalette,
  updatePaletteTexture,
} from './color/palette';
import {
  type EscapeParams,
  EscapeRenderer,
  autoIterations,
  supportsDouble,
} from './fractals/escape/escapeRenderer';
import { formulaInfo, shortName } from './fractals/formulas';
import { type CompiledFormula, compileFormula } from './formula/glsl';
import { FormulaError } from './formula/parse';
import { type Complex, MAX_ROOTS, MIN_ROOTS } from './fractals/newton/newtonMath';
import { type NewtonParams, NewtonRenderer } from './fractals/newton/newtonRenderer';
import { RootOverlay } from './fractals/newton/rootOverlay';
import { type ChaosSpec, type ToneSettings, mapColor } from './fractals/ifs/chaos';
import { cloneMaps, pickMap, stretch } from './fractals/ifs/ifsMath';
import { IfsView, renderIfsImage } from './fractals/ifs/ifsView';
import { MapOverlay } from './fractals/ifs/mapOverlay';
import { type Drawing, LSystemError, buildDrawing } from './fractals/lsystem/lsystem';
import { LineRenderer } from './fractals/lsystem/lineRenderer';
import { atPrecisionLimit, wantsDouble } from './core/precision';
import { pickDfGuardCached } from './render/df64probe';
import type { Rect } from './render/gl';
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

const escapeRenderer = new EscapeRenderer(gl);
const newtonRenderer = new NewtonRenderer(gl);
const lineRenderer = new LineRenderer(gl);
// Find a df64 guard level that survives this GPU's shader compiler (cached
// after the first visit). Without one, zoom stays in single precision.
try {
  escapeRenderer.dfGuard = pickDfGuardCached(gl);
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
  showRoots: true,
  showMaps: true,
  ifsMap: 1,
  lsMaxLines: 1e6,
};

/** Precision used by the last main render, for the HUD. */
let lastPrecision = { double: false, atLimit: false };

const palette = createPaletteTexture(gl, state.stops);
const refreshPalette = () => updatePaletteTexture(gl, palette, state.stops);

/**
 * The typed formula last compiled without mistakes. While the text has a
 * mistake, the picture keeps using this one.
 */
let customCompiled: CompiledFormula = compileFormula('z^2 + c', '0');

/** Compile the typed formula; show any mistake in the panel. True if it compiled. */
function compileCustom(): boolean {
  try {
    customCompiled = compileFormula(state.customFormula, state.customStart);
    panel.setFormulaError(null);
    return true;
  } catch (err) {
    if (!(err instanceof FormulaError)) throw err;
    panel.setFormulaError(err);
    return false;
  }
}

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
    custom: customCompiled,
    ...overrides,
  };
}

function newtonParams(overrides: Partial<NewtonParams> = {}): NewtonParams {
  return {
    formula: state.formula,
    julia: state.julia,
    c: [state.cRe, state.cIm],
    roots: state.roots,
    relax: [state.relaxRe, state.relaxIm],
    maxIter: state.maxIter,
    aa: 1,
    coloring: state.newtonColoring,
    colorScale: 1 / state.colorCycle,
    colorOffset: state.colorOffset,
    shading: state.shading,
    insideColor: state.insideColor,
    ...overrides,
  };
}

const isIfs = () => formulaInfo(state.formula).family === 'ifs';

/** The chaos game for the current maps and view, at w x h pixels of `upp` units each. */
function ifsSpec(w: number, h: number, upp: number): ChaosSpec {
  return {
    maps: cloneMaps(state.ifsMaps),
    autoWeights: state.ifsAuto,
    colorSpeed: state.ifsColorSpeed,
    cx: state.view.cx,
    cy: state.view.cy,
    upp,
    width: w,
    height: h,
    seed: 1,
  };
}

function ifsTone(): ToneSettings {
  return {
    brightness: state.ifsBrightness,
    gamma: state.ifsGamma,
    offset: state.colorOffset,
    background: hexToRgb(state.insideColor),
  };
}

const isLsystem = () => formulaInfo(state.formula).family === 'lsystem';

/**
 * The L-system's lines, rebuilt only when its text, angles, depth or line
 * limit change. While the text has a mistake, the last good drawing stays.
 */
let lsDrawing: Drawing | null = null;
let lsKey = '';
let lsBad = false;

function lsystemDrawing(): Drawing | null {
  const spec = {
    axiom: state.lsAxiom,
    rules: state.lsRules,
    angle: state.lsAngle,
    heading: state.lsHeading,
    depth: state.lsDepth,
    draw: state.lsDraw,
  };
  const key = JSON.stringify([spec, ui.lsMaxLines]);
  if (key === lsKey) return lsDrawing;
  lsKey = key;
  try {
    lsDrawing = buildDrawing(spec, ui.lsMaxLines);
    lineRenderer.setDrawing(lsDrawing);
    lsBad = false;
    panel.setLSystemError(null);
  } catch (err) {
    if (!(err instanceof LSystemError)) throw err;
    lsBad = true;
    panel.setLSystemError(err);
  }
  return lsDrawing;
}

/** IFS frames come from a worker; each one is shown on the next animation frame. */
let ifsFrameQueued = false;
const ifsView = new IfsView(
  gl,
  () => {
    ifsFrameQueued = true;
    schedule();
  },
  (message) => showError(new Error(message)),
);

/** A picture ready to draw, whichever renderer it needs. */
interface Scene {
  /** Draw at `upp` complex units per pixel into `frame`, only within `viewport`. */
  draw: (upp: number, frame: Rect, viewport?: Rect) => void;
  /** Samples per pixel (anti-aliasing), for cost estimates. */
  spp: number;
  /** Whether it iterates in df64. */
  double: boolean;
}

interface SceneOptions {
  aa: number;
  /** Used to decide on double precision. */
  upp: number;
  center?: Complex;
  julia?: boolean;
  c?: Complex;
  maxIter?: number;
}

/** The current fractal (or a variant of it, e.g. the Julia preview) as a Scene. */
function makeScene(o: SceneOptions): Scene {
  const center = o.center ?? [state.view.cx, state.view.cy];
  const overrides = {
    aa: o.aa,
    ...(o.julia !== undefined && { julia: o.julia }),
    ...(o.c && { c: o.c }),
    ...(o.maxIter && { maxIter: o.maxIter }),
  };
  const spp = o.aa * o.aa;
  if (isLsystem()) {
    lsystemDrawing();
    // Line width is set in screen pixels; other sizes (exports, thumbnails)
    // keep the same proportions to the picture.
    const { cssW, cssH } = sizes();
    const cssUpp = unitsPerPixel(state.view, cssW, cssH);
    const p = {
      halfWidth: 0,
      coloring: state.lsColoring,
      offset: state.colorOffset,
      background: state.insideColor,
    };
    return {
      draw: (upp, frame, vp) =>
        lineRenderer.render({ ...p, halfWidth: (state.lsWidth / 2) * (cssUpp / upp) }, center, upp, frame, palette, vp),
      spp: 1,
      double: false,
    };
  }
  if (formulaInfo(state.formula).family === 'newton') {
    const p = newtonParams(overrides);
    return { draw: (upp, frame, vp) => newtonRenderer.render(p, center, upp, frame, palette, vp), spp, double: false };
  }
  const p = escapeParams({ ...overrides, double: wantsDouble(ui.precision, center[0], center[1], o.upp) });
  return {
    draw: (upp, frame, vp) => escapeRenderer.render(p, center, upp, frame, palette, vp),
    spp,
    double: escapeRenderer.usesDouble(p),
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
  scene: Scene;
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
const recoloring = () =>
  ui.animateColors && escapeRenderer.canRecolor && formulaInfo(state.formula).family === 'escape';

/** Redraw now as a draft, then sharpen once things settle. */
function requestRender() {
  fullQueued = true;
  refinement = null;
  schedule();
  clearTimeout(refineTimer);
  // Animation frames stay drafts; they sharpen once the animation stops.
  // (IFS colors are applied after the chaos game, so it sharpens anyway.)
  if (!ui.animateColors || isIfs()) refineTimer = window.setTimeout(startRefinement, REFINE_DELAY_MS);
}

function startRefinement() {
  if (isIfs()) {
    // Not while a button is held: a pause mid-drag would swap between the
    // sharp picture and drafts. The draft sharpens on its own meanwhile.
    if (mapOverlay.isDragging || canvas.classList.contains('dragging')) {
      refineTimer = window.setTimeout(startRefinement, REFINE_DELAY_MS);
    } else {
      ifsView.settle();
    }
    return;
  }
  // Nothing to gain if the draft was already full resolution without AA.
  // (L-systems are always drawn sharp: their lines are smoothed as drawn.)
  if (isLsystem() || (shownScale === 1 && ui.antialias === 1)) return;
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
        if (recoloring()) {
          escapeRenderer.recolor(state.insideColor, state.colorOffset, palette, canvas.width, canvas.height);
        }
        else renderDraft();
        previewDue = true;
      } else if (refinement) {
        refineStep();
        // The finished picture covers the preview's corner.
        if (!refinement) previewDue = true;
      }
      if (ifsFrameQueued && isIfs()) presentIfs();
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

/** Size the canvas, update auto iterations, and set up the main view's scene. */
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
  const upp = unitsPerPixel(state.view, cssW, cssH) * (cssW / devW);
  const scene = makeScene({ aa, upp });
  lastPrecision = { double: scene.double, atLimit: atPrecisionLimit(scene.double, state.view.cx, state.view.cy, upp) };
  return { scene, upp, w: devW, h: devH };
}

/** The IFS picture in device pixels for the current view (resizing the canvas if needed). */
function ifsPixelView() {
  const { cssW, cssH, devW, devH } = sizes();
  if (canvas.width !== devW || canvas.height !== devH) {
    canvas.width = devW;
    canvas.height = devH;
  }
  const upp = unitsPerPixel(state.view, cssW, cssH) * (cssW / devW);
  return { cx: state.view.cx, cy: state.view.cy, upp, width: devW, height: devH };
}

/** Ask for the IFS picture of the current state and show what's there now. */
function renderIfs() {
  const v = ifsPixelView();
  ifsView.request(ifsSpec(v.width, v.height, v.upp));
  presentIfs();
  shownScale = 1;
  lastPrecision = { double: false, atLimit: false };
  if (hoverPx) hoverC = pixelToComplex(state.view, hoverPx[0], hoverPx[1], canvas.clientWidth, canvas.clientHeight);
  updateRootOverlay();
}

/** Draw the newest IFS frame (it may be a moment behind the view). */
function presentIfs() {
  ifsFrameQueued = false;
  ifsView.present(ifsPixelView(), ifsTone(), palette);
  updateHud();
  updateMapOverlay();
}

function renderDraft() {
  if (isIfs()) {
    renderIfs();
    return;
  }
  ifsView.stop();
  const { scene, upp, w, h } = frameSetup(1);
  let drawn = false;
  if (recoloring()) {
    try {
      const center: Complex = [state.view.cx, state.view.cy];
      const params = escapeParams({ double: scene.double });
      escapeRenderer.renderValues(params, center, upp, w, h);
      escapeRenderer.recolor(state.insideColor, state.colorOffset, palette, w, h);
      shownScale = 1;
      drawn = true;
    } catch (err) {
      // No float render targets after all: fall back to full redraws.
      console.warn('Recoloring unavailable, animating with full redraws:', err);
    }
  }
  if (!drawn) {
    // Lines cost about the same at any resolution, so they're always drawn
    // at full resolution and don't train the draft scaler.
    const lines = isLsystem();
    const scale = lines ? 1 : draftScaler.scale;
    const dw = Math.max(1, Math.round(w / scale));
    const dh = Math.max(1, Math.round(h / scale));
    const ms = timeGpu(gl, () => {
      if (dw === w && dh === h) {
        scene.draw(upp, { x: 0, y: 0, w, h });
      } else {
        // The same picture in fewer, bigger pixels, stretched to fit.
        draftTarget.bind(dw, dh);
        scene.draw(upp * (w / dw), { x: 0, y: 0, w: dw, h: dh });
        draftTarget.present(w, h);
      }
    });
    if (!lines) {
      draftScaler.update(ms);
      cost.update(ms, dw * dh);
    }
    shownScale = w / dw;
  }
  // The view (or the whole plane) may have changed under a still cursor.
  if (hoverPx) hoverC = pixelToComplex(state.view, hoverPx[0], hoverPx[1], canvas.clientWidth, canvas.clientHeight);
  updateHud();
  updateRootOverlay();
  updateMapOverlay();
}

/** Draw the next band of the full-quality picture, sized to REFINE_BAND_MS. */
function refineStep() {
  const r = refinement!;
  const samplesPerRow = r.w * r.scene.spp;
  const rows = Math.min(r.top, cost.rowsFor(REFINE_BAND_MS, samplesPerRow));
  const y = r.top - rows;
  const ms = timeGpu(gl, () => {
    refineTarget.bind(r.w, r.h);
    r.scene.draw(r.upp, { x: 0, y: 0, w: r.w, h: r.h }, { x: 0, y, w: r.w, h: rows });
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
  const home = formulaInfo(state.formula).juliaHome;
  const show = ui.juliaPreview && !state.julia && c !== null && home !== null;
  previewFrame.hidden = !show;
  if (!show) return;

  const { cssW, cssH, dpr } = sizes();
  const sizeCss = previewSizeCss(cssW, cssH);
  const size = Math.round(sizeCss * dpr);
  const margin = Math.round(10 * dpr);
  // Top-left corner (GL counts rows from the bottom), clear of the panel and HUD.
  const rect: Rect = { x: margin, y: canvas.height - size - margin, w: size, h: size };
  previewFrame.style.width = previewFrame.style.height = `${sizeCss}px`;
  previewFrame.classList.toggle('pinned', pinnedC !== null);
  previewLabel.textContent =
    `Julia  c = ${fmt(c[0], 6)} ${sign(c[1])}${fmt(Math.abs(c[1]), 6)}i\n` +
    (pinnedC ? 'pinned · Space unpins · click to open' : 'Space pins · J or click to open');

  const upp = (2 * home.radius) / size;
  makeScene({ aa: 1, upp, center: [home.cx, home.cy], julia: true, c, maxIter: 300 }).draw(upp, rect);
}

// ---------------------------------------------------------------- HUD

const fmt = (n: number, digits: number) => n.toFixed(digits);
const sign = (n: number) => (n < 0 ? '−' : '+');

/** Why the image may be getting blocky, if it is. */
function precisionNote(): string {
  if (!lastPrecision.atLimit) return '';
  if (lastPrecision.double) return '  · at its limit, deeper gets blocky';
  if (!supportsDouble(state.formula)) return `  · limit: ${shortName(state.formula)} has no double mode`;
  if (escapeRenderer.dfGuard === null) return '  · limit: double math unavailable on this GPU';
  if (ui.precision === 'single') return '  · limit: precision forced to single';
  return '';
}

/** "12.3M" style point counts. */
function fmtCount(n: number): string {
  if (!Number.isFinite(n)) return 'astronomically many';
  if (n >= 1e12) return n.toExponential(1);
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)}M`;
  if (n < 1e4) return String(Math.round(n));
  return `${Math.round(n / 1e3)}k`;
}

const IFS_PHASES = {
  none: 'starting…',
  draft: 'quick draft',
  refining: 'sharpening',
  finished: 'finished',
  stopped: 'stopped at the time limit',
};

function ifsHudLines(): string[] {
  const v = state.view;
  const st = ifsView.status();
  const lines = [
    `IFS  ${state.ifsMaps.length} maps`,
    `center  ${v.cx.toFixed(6)}, ${v.cy.toFixed(6)}`,
    `zoom    ${zoomLevel(v, formulaInfo('ifs').home).toExponential(2)}x`,
    `points  ${st.phase === 'none' ? '' : `${fmtCount(st.points)} · `}${IFS_PHASES[st.phase]}`,
  ];
  const wild = state.ifsMaps.findIndex((m) => stretch(m) >= 1);
  if (wild >= 0) lines.push(`note    map ${wild + 1} doesn't shrink everything; the picture may blow up`);
  return lines;
}

function lsystemHudLines(): string[] {
  const v = state.view;
  const d = lsDrawing;
  const lines = [
    d ? `L-system  depth ${d.depth} · ${d.count.toLocaleString('en-US')} lines` : 'L-system',
    `center  ${v.cx.toFixed(6)}, ${v.cy.toFixed(6)}`,
    `zoom    ${zoomLevel(v, formulaInfo('lsystem').home).toExponential(2)}x`,
  ];
  if (d && d.depth < Math.round(state.lsDepth)) {
    const asked = Math.round(state.lsDepth);
    lines.push(
      d.wanted > ui.lsMaxLines
        ? `note    depth ${asked} would be ${fmtCount(d.wanted)} lines, over the line limit`
        : `note    depth ${asked} has too many symbols to work through`,
    );
  }
  if (lsBad) lines.push('note    the text has a mistake; showing the last drawing that worked');
  return lines;
}

function updateHud() {
  hud.classList.remove('error');
  if (isIfs()) {
    hud.textContent = ifsHudLines().join('\n');
    return;
  }
  if (isLsystem()) {
    hud.textContent = lsystemHudLines().join('\n');
    return;
  }
  const v = state.view;
  const custom = state.formula === 'custom';
  const name = custom ? `z ← ${customCompiled.source.trim()}` : formulaInfo(state.formula).label;
  const title = state.julia
    ? `Julia of ${custom ? name : shortName(state.formula)},  c = ${state.cRe} ${sign(state.cIm)} ${Math.abs(state.cIm)}i`
    : custom && customCompiled.start.trim() !== '0'
      ? `${name},  z₀ = ${customCompiled.start.trim()}`
      : name;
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
  ui.ifsMap = Math.min(ui.ifsMap, state.ifsMaps.length);
  refreshPalette();
  compileCustom();
  panel.sync();
  requestRender();
}

window.addEventListener('hashchange', () => applyHash(location.hash));

// ---------------------------------------------------------------- Julia

const hasJulia = () => formulaInfo(state.formula).juliaHome !== null;

function openJulia(c: [number, number]) {
  if (!hasJulia()) return;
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
    } else if (kind === 'customFormula') {
      // Keep the current picture while the text has a mistake.
      if (!compileCustom()) return;
    } else if (kind === 'lsystemPreset') {
      state.view = homeView(state);
    } else if (kind === 'customPreset') {
      state.julia = false;
      parentView = null;
      pinnedC = null;
      compileCustom();
      panel.sync();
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
    const suggested = `${state.julia ? 'Julia' : shortName(state.formula)} ${currentZoom().toExponential(1)}x`;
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
  onAddRoot: () => {
    if (state.roots.length >= MAX_ROOTS) return;
    // New roots appear at the view's center, nudged if one is already there.
    const v = state.view;
    const taken = state.roots.some(([x, y]) => Math.hypot(x - v.cx, y - v.cy) < 0.05 * v.radius);
    state.roots.push([v.cx + (taken ? 0.3 * v.radius : 0), v.cy]);
    panel.sync();
    requestRender();
  },
  onOpenBookmark: (b) => {
    history.replaceState(null, '', `#${b.hash}`);
    applyHash(b.hash);
  },
  onDeleteBookmark: (b) => {
    if (confirm(`Delete bookmark "${b.name}"?`)) panel.setBookmarks(removeBookmark(b.id));
  },
});
panel.setBookmarks(loadBookmarks());
// A typed formula from the link (if it has a mistake, the panel shows it).
compileCustom();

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
  const upp = unitsPerPixel(state.view, w, h);
  if (isIfs()) {
    // Its own chaos game at this size, in a separate worker.
    return renderIfsImage(ifsSpec(w, h, upp), ifsTone(), paletteTextureData(state.stops), onProgress, isCancelled);
  }
  const scene = makeScene({ aa, upp });
  return renderImage(gl, {
    width: w,
    height: h,
    draw: (frame, viewport) => scene.draw(upp, frame, viewport),
    samplesPerPixel: scene.spp,
    cost,
    fullBands: isLsystem(),
    onProgress,
    isCancelled,
  });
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

// ---------------------------------------------------------------- Newton roots

/** A point of the plane -> client (CSS pixel) coordinates. */
function planeToClient([x, y]: Complex): [number, number] {
  const rect = canvas.getBoundingClientRect();
  const upp = unitsPerPixel(state.view, rect.width, rect.height);
  return [rect.left + rect.width / 2 + (x - state.view.cx) / upp, rect.top + rect.height / 2 - (y - state.view.cy) / upp];
}

function clientToPlane(clientX: number, clientY: number): Complex {
  const rect = canvas.getBoundingClientRect();
  return pixelToComplex(state.view, clientX - rect.left, clientY - rect.top, rect.width, rect.height);
}

/**
 * CSS color of position t of the palette (shifted by the color offset),
 * optionally mixed toward white so dark colors still show on a dark picture.
 */
function paletteCss(t: number, lighten = 0): string {
  const [r, g, b] = samplePalette(state.stops, t + state.colorOffset).map((v) => v + (255 - v) * lighten);
  return `rgb(${r}, ${g}, ${b})`;
}

const forwardWheel = (e: WheelEvent) => {
  e.preventDefault();
  canvas.dispatchEvent(new WheelEvent('wheel', e));
};

const rootOverlay = new RootOverlay({
  getRoots: () => state.roots,
  colorOf: (k) => paletteCss(k / state.roots.length),
  toClient: planeToClient,
  toComplex: clientToPlane,
  onMove: (k, z) => {
    state.roots[k] = z;
    updateRootOverlay();
    requestRender();
  },
  onRemove: (k) => {
    if (state.roots.length <= MIN_ROOTS) {
      toast(`Newton needs at least ${MIN_ROOTS} roots`);
      return;
    }
    state.roots.splice(k, 1);
    panel.sync();
    requestRender();
  },
  onWheel: forwardWheel,
});
canvas.after(rootOverlay.element);

function updateRootOverlay() {
  // Only plain Newton: Nova's picture is the c-plane, where roots don't sit.
  rootOverlay.update(state.formula === 'newton' && ui.showRoots);
}

// ---------------------------------------------------------------- IFS maps

const mapOverlay = new MapOverlay({
  getMaps: () => state.ifsMaps,
  getSelected: () => ui.ifsMap - 1,
  colorOf: (k) => paletteCss(mapColor(k, state.ifsMaps.length), 0.4),
  toClient: planeToClient,
  toFrame: clientToPlane,
  onEdit: (k, m) => {
    state.ifsMaps[k] = m;
    panel.syncIfsWeights();
    requestRender();
  },
  onWheel: forwardWheel,
});
canvas.after(mapOverlay.element);

function updateMapOverlay() {
  mapOverlay.update(isIfs() && ui.showMaps);
}

// A click (not a drag) on a map's parallelogram picks it for editing.
let pressedAt: [number, number] | null = null;
canvas.addEventListener('pointerdown', (e) => (pressedAt = [e.clientX, e.clientY]));
canvas.addEventListener('click', (e) => {
  if (!isIfs() || !ui.showMaps || !pressedAt) return;
  if (Math.hypot(e.clientX - pressedAt[0], e.clientY - pressedAt[1]) > 4) return;
  const rect = canvas.getBoundingClientRect();
  const tolerance = 8 * unitsPerPixel(state.view, rect.width, rect.height);
  const k = pickMap(state.ifsMaps, clientToPlane(e.clientX, e.clientY), tolerance);
  if (k >= 0 && k + 1 !== ui.ifsMap) {
    ui.ifsMap = k + 1;
    panel.sync();
    updateMapOverlay();
  }
});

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
  if (e.key === ' ' && !state.julia && hasJulia()) {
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
