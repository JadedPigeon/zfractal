// The side panel: fractal choice, parameters, iterations, colors, view
// actions and bookmarks. It edits AppState in place and reports what changed.

import GUI, { type Controller } from 'lil-gui';
import type { Bookmark } from '../core/bookmarks';
import type { AppState } from '../core/state';
import { PALETTES } from '../color/palette';
import { FORMULAS } from '../fractals/escape/formulas';

/** Panel-only settings that aren't part of the shareable state. */
export interface UiOptions {
  juliaPreview: boolean;
  /** Anti-aliasing samples per pixel side, used once the view stops moving. */
  antialias: number;
}

export type ChangeKind = 'formula' | 'julia' | 'params' | 'palette' | 'ui';

export interface PanelCallbacks {
  onChange: (kind: ChangeKind) => void;
  onResetView: () => void;
  onCopyLink: () => void;
  onSaveBookmark: () => void;
  onOpenBookmark: (b: Bookmark) => void;
  onDeleteBookmark: (b: Bookmark) => void;
}

export class Panel {
  readonly gui: GUI;
  private powerCtrl: Controller;
  private iterCtrl: Controller;
  private juliaParams: Controller[];
  private bookmarkList: HTMLDivElement;
  private onOpen: (b: Bookmark) => void;
  private onDelete: (b: Bookmark) => void;

  constructor(state: AppState, ui: UiOptions, cb: PanelCallbacks) {
    const gui = (this.gui = new GUI({ title: 'zfractal' }));

    // Dropdowns and checkboxes keep keyboard focus after a change, which
    // would swallow shortcuts like J and Space (and arrow keys would change
    // the dropdown). Hand focus back to the page instead.
    gui.domElement.addEventListener('change', (e) => {
      const t = e.target;
      if (t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type === 'checkbox')) t.blur();
    });

    const formulaOptions = Object.fromEntries(FORMULAS.map((f) => [f.label, f.key]));
    gui.add(state, 'formula', formulaOptions).name('Fractal').onChange(() => cb.onChange('formula'));
    this.powerCtrl = gui
      .add(state, 'power', 2, 8, 0.01)
      .name('Power n')
      .onChange(() => cb.onChange('params'));

    const julia = gui.addFolder('Julia');
    julia.add(state, 'julia').name('Julia set').onChange(() => cb.onChange('julia'));
    this.juliaParams = [
      julia.add(state, 'cRe', -2, 2, 0.0001).name('c (real)'),
      julia.add(state, 'cIm', -2, 2, 0.0001).name('c (imag)'),
    ];
    for (const c of this.juliaParams) c.onChange(() => cb.onChange('params'));
    julia.add(ui, 'juliaPreview').name('Preview on hover').onChange(() => cb.onChange('ui'));

    const iter = gui.addFolder('Iterations');
    iter.add(state, 'autoIter').name('Auto').onChange(() => {
      this.sync(state);
      cb.onChange('params');
    });
    this.iterCtrl = iter
      .add(state, 'maxIter', 10, 20000, 1)
      .name('Max')
      .onChange(() => cb.onChange('params'));

    const color = gui.addFolder('Color');
    color
      .add(state, 'palette', PALETTES.map((p) => p.name))
      .name('Palette')
      .onChange(() => cb.onChange('palette'));
    color.add(state, 'colorCycle', 2, 500, 1).name('Cycle length').onChange(() => cb.onChange('params'));
    color.add(state, 'colorOffset', 0, 1, 0.001).name('Offset').onChange(() => cb.onChange('params'));

    const view = gui.addFolder('View');
    view
      .add(ui, 'antialias', { Off: 1, '2×2 (4 samples)': 2, '3×3 (9 samples)': 3, '4×4 (16 samples)': 4 })
      .name('Anti-aliasing')
      .onChange(() => cb.onChange('ui'));
    view.add({ reset: cb.onResetView }, 'reset').name('Reset view (R)');
    view.add({ copy: cb.onCopyLink }, 'copy').name('Copy link');

    const marks = gui.addFolder('Bookmarks');
    marks.add({ save: cb.onSaveBookmark }, 'save').name('Save current view…');
    this.bookmarkList = document.createElement('div');
    this.bookmarkList.className = 'bookmark-list';
    marks.$children.appendChild(this.bookmarkList);
    this.onOpen = cb.onOpenBookmark;
    this.onDelete = cb.onDeleteBookmark;

    this.sync(state);
  }

  /** Re-read every field from state and update which controls apply. */
  sync(state: AppState): void {
    this.powerCtrl.show(state.formula === 'multibrot');
    for (const c of this.juliaParams) c.enable(state.julia);
    this.iterCtrl.enable(!state.autoIter);
    for (const c of this.gui.controllersRecursive()) c.updateDisplay();
  }

  /** Cheap update for the iteration count, which changes on every zoom. */
  syncIterations(): void {
    this.iterCtrl.updateDisplay();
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
