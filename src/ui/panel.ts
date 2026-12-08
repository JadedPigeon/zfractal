// The side panel: fractal choice, parameters, iterations, colors, view
// actions and bookmarks. It edits AppState in place and reports what changed.

import GUI, { type Controller } from 'lil-gui';
import type { Bookmark } from '../core/bookmarks';
import type { PrecisionMode } from '../core/precision';
import { type AppState, COLORINGS, COLOR_MAPS, NEWTON_COLORINGS, TRAP_SHAPES } from '../core/state';
import { CUSTOM, PALETTES } from '../color/palette';
import { PaletteEditor } from '../color/paletteEditor';
import { FORMULAS, formulaInfo } from '../fractals/formulas';
import { MAX_ROOTS, MIN_ROOTS, ROOT_PRESETS } from '../fractals/newton/newtonMath';
import type { FormulaError } from '../formula/parse';
import { FORMULA_PRESETS } from '../formula/presets';
import { FormulaEditor } from './formulaEditor';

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
  /** Newton: draw draggable markers on the roots. */
  showRoots: boolean;
}

export type ChangeKind =
  | 'formula'
  | 'julia'
  | 'coloring'
  | 'palette'
  | 'stops'
  | 'params'
  | 'ui'
  | 'animate'
  /** The typed formula's text changed. */
  | 'customFormula'
  /** A formula preset was loaded (text and view). */
  | 'customPreset';

export interface PanelCallbacks {
  onChange: (kind: ChangeKind) => void;
  onResetView: () => void;
  onCopyLink: () => void;
  onSaveBookmark: () => void;
  onOpenBookmark: (b: Bookmark) => void;
  onDeleteBookmark: (b: Bookmark) => void;
  onExport: () => void;
  /** Newton: add a root (at the view's center). */
  onAddRoot: () => void;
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
  private coloringCtrl: Controller;
  private cycleCtrl: Controller;
  private juliaFolder: GUI;
  private formulaFolder: GUI;
  private formulaEditor: FormulaEditor;
  private newtonFolder: GUI;
  private newtonColoringCtrl: Controller;
  private shadingCtrl: Controller;
  private showRootsCtrl: Controller;
  private addRootCtrl: Controller;
  private removeRootCtrl: Controller;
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

    // ---- Typed formula
    const formula = (this.formulaFolder = gui.addFolder('Formula'));
    const PICK_FORMULA = 'Pick one…';
    const formulaPreset = { name: PICK_FORMULA };
    formula
      .add(formulaPreset, 'name', [PICK_FORMULA, ...FORMULA_PRESETS.map((p) => p.name)])
      .name('Load preset')
      .onChange((name: string) => {
        const p = FORMULA_PRESETS.find((x) => x.name === name);
        if (!p) return;
        state.customFormula = p.formula;
        state.customStart = p.start;
        state.view = { ...p.view };
        formulaPreset.name = PICK_FORMULA;
        this.formulaEditor.refresh(true);
        cb.onChange('customPreset');
      });
    this.formulaEditor = new FormulaEditor(
      () => ({ formula: state.customFormula, start: state.customStart }),
      (text, start) => {
        state.customFormula = text;
        state.customStart = start;
        cb.onChange('customFormula');
      },
    );
    formula.$children.appendChild(this.formulaEditor.element);

    // ---- Newton and Nova
    const newton = (this.newtonFolder = gui.addFolder('Polynomial'));
    // An action, not a setting: picking one loads its roots, then the
    // dropdown goes back to the placeholder.
    const PICK = 'Pick one…';
    const preset = { polynomial: PICK };
    newton
      .add(preset, 'polynomial', [PICK, ...Object.keys(ROOT_PRESETS)])
      .name('Load preset')
      .onChange((label: string) => {
        const roots = ROOT_PRESETS[label];
        if (!roots) return;
        state.roots = roots.map(([x, y]) => [x, y]);
        preset.polynomial = PICK;
        this.sync();
        params();
      });
    this.addRootCtrl = newton.add({ add: cb.onAddRoot }, 'add').name('Add root (then drag it)');
    this.removeRootCtrl = newton
      .add(
        {
          remove: () => {
            if (state.roots.length > MIN_ROOTS) state.roots.pop();
            this.sync();
            params();
          },
        },
        'remove',
      )
      .name('Remove last root');
    this.showRootsCtrl = newton
      .add(ui, 'showRoots')
      .name('Show roots')
      .onChange(() => cb.onChange('ui'));
    newton.add(state, 'relaxRe', -1, 3, 0.001).name('Relaxation a (real)').onChange(params);
    newton.add(state, 'relaxIm', -2, 2, 0.001).name('Relaxation a (imag)').onChange(params);
    this.newtonColoringCtrl = newton
      .add(state, 'newtonColoring', NEWTON_COLORINGS)
      .name('Coloring')
      .onChange(() => {
        this.sync();
        params();
      });
    this.shadingCtrl = newton.add(state, 'shading', 0, 2, 0.01).name('Shading').onChange(params);

    // ---- Julia
    const julia = (this.juliaFolder = gui.addFolder('Julia'));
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
    this.coloringCtrl = color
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
    this.cycleCtrl = color.add(state, 'colorCycle', 1, 500, 1).name('Cycle length').onChange(params);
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
    const f = formulaInfo(s.formula);
    const escape = f.family === 'escape';
    const newton = s.formula === 'newton';
    this.powerCtrl.show(s.formula === 'multibrot');
    this.formulaFolder.show(s.formula === 'custom');
    this.formulaEditor.refresh();
    this.juliaFolder.show(f.juliaHome !== null);
    for (const c of this.juliaParams) c.enable(s.julia);
    this.iterCtrl.enable(!s.autoIter);

    // Escape-time coloring controls.
    this.coloringCtrl.show(escape);
    for (const c of this.distanceCtrls) c.show(escape && s.coloring === 'distance');
    for (const c of this.trapCtrls) c.show(escape && s.coloring === 'trap');
    this.trapSizeCtrl.show(escape && s.coloring === 'trap' && s.trapShape === 'circle');
    for (const c of this.stripeCtrls) c.show(escape && s.coloring === 'stripe');
    this.colorMapCtrl.show(escape && s.coloring !== 'trap');

    // Newton and Nova. Nova always colors by iteration count, and its
    // picture is the c-plane, where root markers would be misleading.
    const byRoot = newton && s.newtonColoring === 'roots';
    this.newtonFolder.show(!escape);
    this.newtonColoringCtrl.show(newton);
    this.shadingCtrl.show(byRoot);
    this.showRootsCtrl.show(newton);
    this.addRootCtrl.enable(s.roots.length < MAX_ROOTS);
    this.removeRootCtrl.enable(s.roots.length > MIN_ROOTS);
    this.cycleCtrl.show(!byRoot);

    for (const c of this.gui.controllersRecursive()) c.updateDisplay();
    this.paletteEditor.refresh();
  }

  /** Show (or clear) a mistake in the typed formula. */
  setFormulaError(err: FormulaError | null): void {
    this.formulaEditor.showError(err);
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
