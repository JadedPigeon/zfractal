// The side panel: fractal choice, parameters, iterations, colors, view
// actions and bookmarks. It edits AppState in place and reports what changed.

import GUI, { type Controller } from 'lil-gui';
import type { Bookmark } from '../core/bookmarks';
import type { PrecisionMode } from '../core/precision';
import {
  type AppState,
  COLORINGS,
  COLOR_MAPS,
  LINE_COLORINGS,
  NEWTON_COLORINGS,
  TRAP_SHAPES,
} from '../core/state';
import { CUSTOM, PALETTES } from '../color/palette';
import { PaletteEditor } from '../color/paletteEditor';
import { FORMULAS, formulaInfo } from '../fractals/formulas';
import { MAX_ROOTS, MIN_ROOTS, ROOT_PRESETS } from '../fractals/newton/newtonMath';
import type { FormulaError } from '../formula/parse';
import { FORMULA_PRESETS } from '../formula/presets';
import { FormulaEditor } from './formulaEditor';
import {
  IFS_PRESETS,
  MAX_MAPS,
  MIN_MAPS,
  cloneMaps,
  ifsPreset,
  probabilities,
  tidy,
} from '../fractals/ifs/ifsMath';
import { LSYSTEM_PRESETS, type LSystemError, MAX_DEPTH, lsystemPreset } from '../fractals/lsystem/lsystem';
import { LSystemEditor } from './lsystemEditor';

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
  /** IFS: draw the maps over the picture, with handles to edit them. */
  showMaps: boolean;
  /** IFS: the map being edited, counted from 1. */
  ifsMap: number;
  /** L-system: most lines to draw; deeper drawings stop at the depth that fits. */
  lsMaxLines: number;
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
  | 'customPreset'
  /** IFS maps or their probabilities changed (needs a new chaos game). */
  | 'ifsMaps'
  /** A different IFS map was picked for editing. */
  | 'ifsSelect'
  /** Anything that changes the L-system's lines (text, angle, depth, limit). */
  | 'lsystem'
  /** An L-system preset was loaded. */
  | 'lsystemPreset';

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
  private iterFolder: GUI;
  private aaCtrls: Controller[];
  private precisionCtrl: Controller;
  private insideCtrl: Controller;
  private ifsFolder: GUI;
  private ifsMapCtrl: Controller;
  private ifsWeightCtrl: Controller;
  private ifsAddCtrl: Controller;
  private ifsRemoveCtrl: Controller;
  /** The selected map's weight, as the panel edits it. */
  private ifsWeight = { p: 1 };
  private lsFolder: GUI;
  private lsEditor: LSystemEditor;
  private paletteEditor: PaletteEditor;
  private bookmarkList: HTMLDivElement;
  private onOpen: (b: Bookmark) => void;
  private onDelete: (b: Bookmark) => void;

  constructor(
    private state: AppState,
    private ui: UiOptions,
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

    // ---- IFS
    const ifs = (this.ifsFolder = gui.addFolder('Maps'));
    const ifsChanged = () => {
      this.sync();
      cb.onChange('ifsMaps');
    };
    const ifsPick = { name: PICK };
    ifs
      .add(ifsPick, 'name', [PICK, ...IFS_PRESETS.map((p) => p.name)])
      .name('Load preset')
      .onChange((name: string) => {
        const p = ifsPreset(name);
        if (!p) return;
        state.ifsMaps = cloneMaps(p.maps);
        state.ifsAuto = p.auto;
        ui.ifsMap = 1;
        ifsPick.name = PICK;
        ifsChanged();
      });
    ifs.add(ui, 'showMaps').name('Show maps').onChange(() => cb.onChange('ui'));
    this.ifsMapCtrl = ifs
      .add(ui, 'ifsMap', 1, MAX_MAPS, 1)
      .name('Edit map')
      .onChange(() => {
        this.sync();
        cb.onChange('ifsSelect');
      });
    ifs
      .add(state, 'ifsAuto')
      .name('Probability by area')
      .onChange(ifsChanged);
    this.ifsWeightCtrl = ifs
      .add(this.ifsWeight, 'p', 0, 1, 0.001)
      .name('Weight')
      .onChange((p: number) => {
        const m = state.ifsMaps[ui.ifsMap - 1];
        if (m) m.p = p;
        this.syncIfsWeights();
        cb.onChange('ifsMaps');
      });
    this.ifsAddCtrl = ifs
      .add(
        {
          add: () => {
            if (state.ifsMaps.length >= MAX_MAPS) return;
            // A copy of the selected map, nudged so it can be seen and grabbed.
            const m = state.ifsMaps[ui.ifsMap - 1] ?? state.ifsMaps[0];
            state.ifsMaps.push({ ...m, e: tidy(m.e + 0.15), f: tidy(m.f - 0.15) });
            ui.ifsMap = state.ifsMaps.length;
            ifsChanged();
          },
        },
        'add',
      )
      .name('Add map (copy of this one)');
    this.ifsRemoveCtrl = ifs
      .add(
        {
          remove: () => {
            if (state.ifsMaps.length <= MIN_MAPS) return;
            state.ifsMaps.splice(ui.ifsMap - 1, 1);
            ui.ifsMap = Math.min(ui.ifsMap, state.ifsMaps.length);
            ifsChanged();
          },
        },
        'remove',
      )
      .name('Remove this map');
    ifs.add(state, 'ifsColorSpeed', 0, 1, 0.01).name('Color speed').onChange(() => cb.onChange('ifsMaps'));
    ifs.add(state, 'ifsBrightness', 0.1, 3, 0.01).name('Brightness').onChange(params);
    ifs.add(state, 'ifsGamma', 0.5, 5, 0.01).name('Gamma').onChange(params);

    // ---- L-system
    const ls = (this.lsFolder = gui.addFolder('L-system'));
    const lsChanged = () => cb.onChange('lsystem');
    const lsPick = { name: PICK };
    ls.add(lsPick, 'name', [PICK, ...LSYSTEM_PRESETS.map((p) => p.name)])
      .name('Load preset')
      .onChange((name: string) => {
        const p = lsystemPreset(name);
        if (!p) return;
        state.lsAxiom = p.axiom;
        state.lsRules = p.rules;
        state.lsAngle = p.angle;
        state.lsHeading = p.heading;
        state.lsDepth = p.depth;
        state.lsDraw = p.draw;
        state.lsColoring = p.coloring;
        lsPick.name = PICK;
        this.lsEditor.refresh(true);
        this.sync();
        cb.onChange('lsystemPreset');
      });
    this.lsEditor = new LSystemEditor(
      () => ({ axiom: state.lsAxiom, rules: state.lsRules, draw: state.lsDraw }),
      (t) => {
        state.lsAxiom = t.axiom;
        state.lsRules = t.rules;
        state.lsDraw = t.draw;
        lsChanged();
      },
    );
    ls.$children.appendChild(this.lsEditor.element);
    ls.add(state, 'lsAngle', 0, 180, 0.1).name('Angle (°)').onChange(lsChanged);
    ls.add(state, 'lsHeading', -180, 180, 0.1).name('Start direction (°)').onChange(lsChanged);
    ls.add(state, 'lsDepth', 0, MAX_DEPTH, 1).name('Depth').onChange(lsChanged);
    ls.add(ui, 'lsMaxLines', { '100 thousand': 1e5, '1 million': 1e6, '4 million': 4e6 })
      .name('Line limit')
      .onChange(lsChanged);
    ls.add(state, 'lsWidth', 0.25, 10, 0.05).name('Line width (px)').onChange(params);
    ls.add(state, 'lsColoring', LINE_COLORINGS).name('Colors').onChange(params);

    // ---- Julia
    const julia = (this.juliaFolder = gui.addFolder('Julia'));
    julia.add(state, 'julia').name('Julia set').onChange(() => cb.onChange('julia'));
    this.juliaParams = [
      julia.add(state, 'cRe', -2, 2, 0.0001).name('c (real)').onChange(params),
      julia.add(state, 'cIm', -2, 2, 0.0001).name('c (imag)').onChange(params),
    ];
    julia.add(ui, 'juliaPreview').name('Preview on hover').onChange(() => cb.onChange('ui'));

    // ---- Iterations
    const iter = (this.iterFolder = gui.addFolder('Iterations'));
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

    this.insideCtrl = color.addColor(state, 'insideColor').name('Inside color').onChange(params);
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
    const aaCtrl = view
      .add(ui, 'antialias', { Off: 1, '2×2 (4 samples)': 2, '3×3 (9 samples)': 3, '4×4 (16 samples)': 4 })
      .name('Anti-aliasing')
      .onChange(() => cb.onChange('ui'));
    this.precisionCtrl = view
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
    const exportAACtrl = exp
      .add(ui, 'exportAA', { Off: 1, '2×2': 2, '3×3': 3, '4×4': 4 })
      .name('Anti-aliasing');
    this.aaCtrls = [aaCtrl, exportAACtrl];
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
    this.newtonFolder.show(f.family === 'newton');
    this.newtonColoringCtrl.show(newton);
    this.shadingCtrl.show(byRoot);
    this.showRootsCtrl.show(newton);
    this.addRootCtrl.enable(s.roots.length < MAX_ROOTS);
    this.removeRootCtrl.enable(s.roots.length > MIN_ROOTS);

    // IFS and L-systems: no iterations, anti-aliasing or number precision;
    // colors come from the maps or the lines, so no cycle length either.
    const ifs = f.family === 'ifs';
    const lsystem = f.family === 'lsystem';
    const pictures = ifs || lsystem;
    this.ifsFolder.show(ifs);
    this.lsFolder.show(lsystem);
    this.lsEditor.refresh();
    this.iterFolder.show(!pictures);
    for (const c of this.aaCtrls) c.show(!pictures);
    this.precisionCtrl.show(!pictures);
    this.cycleCtrl.show(!byRoot && !pictures);
    this.insideCtrl.name(pictures ? 'Background' : 'Inside color');
    if (ifs) {
      this.ifsMapCtrl.max(s.ifsMaps.length);
      this.ifsAddCtrl.enable(s.ifsMaps.length < MAX_MAPS);
      this.ifsRemoveCtrl.enable(s.ifsMaps.length > MIN_MAPS);
      this.syncIfsWeights();
    }

    for (const c of this.gui.controllersRecursive()) c.updateDisplay();
    this.paletteEditor.refresh();
  }

  /** IFS: show the selected map's weight and resulting probability. */
  syncIfsWeights(): void {
    const s = this.state;
    const k = Math.min(this.ui.ifsMap, s.ifsMaps.length) - 1;
    const m = s.ifsMaps[k];
    if (!m) return;
    const prob = probabilities(s.ifsMaps, s.ifsAuto)[k];
    this.ifsWeight.p = m.p;
    this.ifsWeightCtrl.enable(!s.ifsAuto);
    this.ifsWeightCtrl.name(`Weight (${(100 * prob).toFixed(prob < 0.1 ? 1 : 0)}% chance)`);
    this.ifsWeightCtrl.updateDisplay();
  }

  /** Show (or clear) a mistake in the typed formula. */
  setFormulaError(err: FormulaError | null): void {
    this.formulaEditor.showError(err);
  }

  /** Show (or clear) a mistake in the L-system's text. */
  setLSystemError(err: LSystemError | null): void {
    this.lsEditor.showError(err);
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
