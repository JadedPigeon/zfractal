import './style.css';
import { attachControls } from './core/controls';
import { DEFAULT_VIEW, type View, pixelToComplex, zoomLevel } from './core/view';
import { PALETTES, createPaletteTexture } from './color/palette';
import { EscapeRenderer, autoIterations } from './fractals/escape/escapeRenderer';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const hud = document.querySelector<HTMLDivElement>('#hud')!;

const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
if (!gl) {
  hud.textContent = 'WebGL2 is not available in this browser.';
  throw new Error('WebGL2 unavailable');
}

const renderer = new EscapeRenderer(gl);
const palette = createPaletteTexture(gl, PALETTES[0].stops);

let view: View = { ...DEFAULT_VIEW };
let hover: [number, number] | null = null;
let frameQueued = false;

function requestRender() {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    render();
  });
}

function render() {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  const devW = Math.max(1, Math.round(cssW * dpr));
  const devH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== devW || canvas.height !== devH) {
    canvas.width = devW;
    canvas.height = devH;
  }

  const zoom = zoomLevel(view);
  const maxIter = autoIterations(zoom);
  renderer.render(
    view,
    { maxIter, colorScale: 1 / 48, colorOffset: 0 },
    palette,
    cssW,
    cssH,
    devW,
    devH,
  );
  updateHud(zoom, maxIter);
}

function updateHud(zoom: number, maxIter: number) {
  const lines = [
    `center  ${view.cx.toPrecision(16)}`,
    `        ${view.cy >= 0 ? '+' : ''}${view.cy.toPrecision(16)}i`,
    `zoom    ${zoom.toExponential(2)}x   iterations ${maxIter}`,
  ];
  if (hover) {
    const [x, y] = pixelToComplex(view, hover[0], hover[1], canvas.clientWidth, canvas.clientHeight);
    lines.push(`cursor  ${x.toPrecision(10)} ${y >= 0 ? '+' : ''}${y.toPrecision(10)}i`);
  }
  hud.textContent = lines.join('\n');
}

attachControls(canvas, {
  getView: () => view,
  onChange: (v) => {
    view = v;
    requestRender();
  },
  onReset: () => {
    view = { ...DEFAULT_VIEW };
    requestRender();
  },
  onHover: (px, py) => {
    hover = [px, py];
    updateHud(zoomLevel(view), autoIterations(zoomLevel(view)));
  },
});

new ResizeObserver(requestRender).observe(canvas);
requestRender();
