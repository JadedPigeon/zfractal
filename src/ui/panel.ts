// The side panel: fractal choice, parameters, iterations, colors, view
// actions and bookmarks. It edits AppState in place and reports what changed.

import GUI, { type Controller } from 'lil-gui';
import type { Bookmark } from '../core/bookmarks';
import type { PrecisionMode } from '../core/precision';
import { type AppState, COLORINGS, COLOR_MAPS, TRAP_SHAPES } from '../core/state';
import { CUSTOM, PALETTES } from '../color/palette';
import { PaletteEditor } from '../color/paletteEditor';
import { FORMULAS } from '../fractals/escape/formulas';

/** Panel-only settings that aren't part of the shareable state. */
export interface UiOptions {
  juliaPreview: boolean;
  /** Anti-aliasing samples per pixel side, used once the view stops moving. */
  antialias: number;
  animateColors: boolean;
  /** Palette cycles per second while animating (negative runs backwards). */
  animateSpeed: number;
  /** Frame-rate cap for color animation. */
  animateFps: number;
  /** Number precision for iterating: auto switches to double when zoomed in. */
  precision: PrecisionMode;
  /** PNG export size: 'screen' or 'WIDTHxHEIGHT'. */
  exportSize: string;
  /** Anti-aliasing for PNG export (samples per pixel side). */
  exportAA: number;
}

export type ChangeKind = 'formula' | 'julia' | 'coloring' | 'palette' | 'stops' | 'params' | 'ui' | 'animate';

export interface PanelCallbacks {
  onChange: (kind: ChangeKind) => void;
  onResetView: () => void;
  onCopyLink: () => void;
  onSaveBookmark: () => void;
  onOpenBookmark: (b: Bookmark) => void;
  onDeleteBookmark: (b: Bookmark) => void;
  onExport: () => void;
}

export class Panel {
  readonly gui: GUI;
  private powerCtrl: Controller;
  private iterCtrl: Controller;
  private offsetCtrl: Controller;
  private juliaParams: Controller[];
  private distanceCtrls: Controller[];
  private trapCtrls: Controller[];
  private trapSizeCtrl: Controller;
  private stripeCtrls: Controller[];
  private colorMapCtrl: Controller;
  private paletteEditor: PaletteEditor;
  private bookmarkList: HTMLDivElement;
  private onOpen: (b: Bookmark) => void;
  private onDelete: (b: Bookmark) => void;

  constructor(
    private state: AppState,
    ui: UiOptions,
    cb: PanelCallbacks,
  ) {
    const gui = (this.gui = new GUI({ title: 'zfractal' }));
    const params = () => cb.onChange('params');

    // Dropdowns and checkboxes keep keyboard focus after a change, which
    // would swallow shortcuts like J and Space (and arrow keys would change
    // the dropdown). Hand focus back to the page instead.
    gui.domElement.addEventListener('change', (e) => {
      const t = e.target;
      if (t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type === 'checkbox')) t.blur();
    });

    const formulaOptions = Object.fromEntries(FORMULAS.map((f) => [f.label, f.key]));
    gui.add(state, 'formula', formulaOptions).name('Fractal').onChange(() => cb.onChange('formula'));
    this.powerCtrl = gui.add(state, 'power', 2, 8, 0.01).name('Power n').onChange(params);

    // ---- Julia
    const julia = gui.addFolder('Julia');
    julia.add(state, 'julia').name('Julia set').onChange(() => cb.onChange('julia'));
    this.juliaParams = [
      julia.add(state, 'cRe', -2, 2, 0.0001).name('c (real)').onChange(params),
      julia.add(state, 'cIm', -2, 2, 0.0001).name('c (imag)').onChange(params),
    ];
    julia.add(ui, 'juliaPreview').name('Preview on hover').onChange(() => cb.onChange('ui'));

    // ---- Iterations
    const iter = gui.addFolder('Iterations');
    iter.add(state, 'autoIter').name('Auto').onChange(() => {
      this.sync();
      params();
    });
    this.iterCtrl = iter.add(state, 'maxIter', 10, 20000, 1).name('Max').onChange(params);

    // ---- Color
    const color = gui.addFolder('Color');
    color
      .add(state, 'coloring', COLORINGS)
      .name('Coloring')
      .onChange(() => {
        this.sync();
        cb.onChange('coloring');
      });
    const paletteCtrl = color
      .add(state, 'palette', [...PALETTES.map((p) => p.name), CUSTOM])
      .name('Palette')
      .onChange(() => cb.onChange('palette'));
    this.paletteEditor = new PaletteEditor(
      () => this.state.stops,
      () => {
        if (this.state.palette !== CUSTOM) {
          this.state.palette = CUSTOM;
          paletteCtrl.updateDisplay();
        }
        cb.onChange('stops');
      },
    );
    paletteCtrl.domElement.after(this.paletteEditor.element);

    color.addColor(state, 'insideColor').name('Inside color').onChange(params);
    color.add(state, 'colorCycle', 1, 500, 1).name('Cycle length').onChange(params);
    this.offsetCtrl = color.add(state, 'colorOffset', 0, 1, 0.001).name('Offset').onChange(params);
    this.colorMapCtrl = color.add(state, 'colorMap', COLOR_MAPS).name('Stretch').onChange(params);

    this.distanceCtrls = [color.add(state, 'edgeWidth', 0.1, 20, 0.1).name('Edge width (px)').onChange(params)];

    this.trapCtrls = [
      color.add(state, 'trapShape', TRAP_SHAPES).name('Trap shape').onChange(() => {
        this.sync();
        params();
      }),
      color.add(state, 'trapX', -2, 2, 0.001).name('Trap x').onChange(params),
      color.add(state, 'trapY', -2, 2, 0.001).name('Trap y').onChange(params),
    ];
    this.trapSizeCtrl = color.add(state, 'trapSize', 0, 2, 0.001).name('Circle radius').onChange(params);

    this.stripeCtrls = [color.add(state, 'stripeDensity', 1, 20, 0.1).name('Stripe density').onChange(params)];

    color.add(ui, 'animateColors').name('Animate colors').onChange(() => cb.onChange('animate'));
    color.add(ui, 'animateSpeed', -1, 1, 0.01).name('Speed (cycles/s)');
    color.add(ui, 'animateFps', 5, 60, 1).name('Max frame rate');

    // ---- View
    const view = gui.addFolder('View');
    view
      .add(ui, 'antialias', { Off: 1, '2×2 (4 samples)': 2, '3×3 (9 samples)': 3, '4×4 (16 samples)': 4 })
      .name('Anti-aliasing')
      .onChange(() => cb.onChange('ui'));
    view
      .add(ui, 'precision', { Auto: 'auto', 'Single (fast)': 'single', 'Double (deep zoom)': 'double' })
      .name('Precision')
      .onChange(() => cb.onChange('ui'));
    view.add({ reset: cb.onResetView }, 'reset').name('Reset view (R)');
    view.add({ copy: cb.onCopyLink }, 'copy').name('Copy link');

    // ---- Export
    const exp = gui.addFolder('Export');
    exp
      .add(ui, 'exportSize', {
        'Screen size': 'screen',
        '1920×1080 (HD)': '1920x1080',
        '2560×1440': '2560x1440',
        '3840×2160 (4K)': '3840x2160',
        '7680×4320 (8K)': '7680x4320',
      })
      .name('Size');
    exp
      .add(ui, 'exportAA', { Off: 1, '2×2': 2, '3×3': 3, '4×4': 4 })
      .name('Anti-aliasing');
    exp.add({ export: cb.onExport }, 'export').name('Export PNG');
    exp.close();

    // ---- Bookmarks
    const marks = gui.addFolder('Bookmarks');
    marks.add({ save: cb.onSaveBookmark }, 'save').name('Save current view…');
    this.bookmarkList = document.createElement('div');
    this.bookmarkList.className = 'bookmark-list';
    marks.$children.appendChild(this.bookmarkList);
    this.onOpen = cb.onOpenBookmark;
    this.onDelete = cb.onDeleteBookmark;

    this.sync();
  }

  /** Re-read every field from state and update which controls apply. */
  sync(): void {
    const s = this.state;
    this.powerCtrl.show(s.formula === 'multibrot');
    for (const c of this.juliaParams) c.enable(s.julia);
    this.iterCtrl.enable(!s.autoIter);
    for (const c of this.distanceCtrls) c.show(s.coloring === 'distance');
    for (const c of this.trapCtrls) c.show(s.coloring === 'trap');
    this.trapSizeCtrl.show(s.coloring === 'trap' && s.trapShape === 'circle');
    for (const c of this.stripeCtrls) c.show(s.coloring === 'stripe');
    this.colorMapCtrl.show(s.coloring !== 'trap');
    for (const c of this.gui.controllersRecursive()) c.updateDisplay();
    this.paletteEditor.refresh();
  }

  /** Cheap update for the iteration count, which changes on every zoom. */
  syncIterations(): void {
    this.iterCtrl.updateDisplay();
  }

  /** Cheap update for the palette offset while colors animate. */
  syncOffset(): void {
    this.offsetCtrl.updateDisplay();
  }

  setBookmarks(list: Bookmark[]): void {
    this.bookmarkList.replaceChildren(
      ...list.map((b) => {
        const row = document.createElement('div');
        row.className = 'bookmark';
        row.title = 'Open this view';
        const img = document.createElement('img');
        img.src = b.thumb;
        img.alt = '';
        const name = document.createElement('span');
        name.textContent = b.name;
        const del = document.createElement('button');
        del.textContent = '×';
        del.title = 'Delete bookmark';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onDelete(b);
        });
        row.addEventListener('click', () => this.onOpen(b));
        row.append(img, name, del);
        return row;
      }),
    );
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'bookmark-empty';
      empty.textContent = 'No bookmarks yet.';
      this.bookmarkList.append(empty);
    }
  }
}
