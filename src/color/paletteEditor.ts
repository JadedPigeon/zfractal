// Gradient editor: a preview bar with draggable stop markers.
//   click the bar        add a stop there (with the color already at that spot)
//   drag a marker        move the stop
//   double-click marker  delete it (at least two stops stay)
// It edits the stops array returned by getStops() in place, then calls onEdit.

import { type Stop, hexToRgb, rgbToHex, samplePalette } from './palette';

export class PaletteEditor {
  readonly element: HTMLDivElement;
  private bar: HTMLCanvasElement;
  private track: HTMLDivElement;
  private colorInput: HTMLInputElement;
  private deleteBtn: HTMLButtonElement;
  private selected: Stop | null = null;

  constructor(
    private getStops: () => Stop[],
    private onEdit: () => void,
  ) {
    const el = (this.element = document.createElement('div'));
    el.className = 'pal-editor';

    this.bar = document.createElement('canvas');
    this.bar.className = 'pal-bar';
    this.bar.title = 'Click to add a color stop';
    this.bar.addEventListener('click', (e) => this.addAt(this.posFromEvent(e)));

    this.track = document.createElement('div');
    this.track.className = 'pal-track';

    const row = document.createElement('div');
    row.className = 'pal-row';
    this.colorInput = document.createElement('input');
    this.colorInput.type = 'color';
    this.colorInput.title = 'Color of the selected stop';
    this.colorInput.addEventListener('input', () => {
      if (!this.selected) return;
      this.selected.color = hexToRgb(this.colorInput.value);
      this.changed();
    });
    this.deleteBtn = button('Delete', 'Delete the selected stop', () => {
      if (this.selected) this.remove(this.selected);
    });
    row.append(
      this.colorInput,
      this.deleteBtn,
      button('Reverse', 'Run the gradient the other way', () => this.reverse()),
      button('Even', 'Space the stops evenly', () => this.distribute()),
    );

    el.append(this.bar, this.track, row);
    // Redraw once the panel has its real width.
    new ResizeObserver(() => this.refresh()).observe(this.bar);
  }

  /** Redraw from the current stops (call after they're replaced from outside). */
  refresh(): void {
    const stops = this.getStops();
    if (!this.selected || !stops.includes(this.selected)) this.selected = stops[0] ?? null;
    this.drawBar();
    this.drawMarkers();
    this.colorInput.value = this.selected ? rgbToHex(this.selected.color) : '#000000';
    this.deleteBtn.disabled = stops.length <= 2;
  }

  private changed(): void {
    this.refresh();
    this.onEdit();
  }

  private drawBar(): void {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round((this.bar.clientWidth || 240) * dpr));
    const h = Math.max(1, Math.round((this.bar.clientHeight || 22) * dpr));
    if (this.bar.width !== w || this.bar.height !== h) {
      this.bar.width = w;
      this.bar.height = h;
    }
    const ctx = this.bar.getContext('2d')!;
    const img = ctx.createImageData(w, 1);
    const stops = this.getStops();
    for (let x = 0; x < w; x++) {
      const [r, g, b] = samplePalette(stops, x / w);
      img.data.set([r, g, b, 255], x * 4);
    }
    for (let y = 0; y < h; y++) ctx.putImageData(img, 0, y);
  }

  private drawMarkers(): void {
    this.track.replaceChildren(
      ...this.getStops().map((stop) => {
        const m = document.createElement('div');
        m.className = 'pal-marker' + (stop === this.selected ? ' selected' : '');
        m.style.left = `${stop.pos * 100}%`;
        m.style.background = rgbToHex(stop.color);
        m.title = 'Drag to move · double-click to delete';
        m.addEventListener('pointerdown', (e) => this.startDrag(e, stop, m));
        m.addEventListener('dblclick', () => this.remove(stop));
        return m;
      }),
    );
  }

  private select(stop: Stop): void {
    this.selected = stop;
    const stops = this.getStops();
    [...this.track.children].forEach((m, i) => m.classList.toggle('selected', stops[i] === stop));
    this.colorInput.value = rgbToHex(stop.color);
  }

  private startDrag(e: PointerEvent, stop: Stop, marker: HTMLDivElement): void {
    e.preventDefault();
    this.select(stop);
    marker.setPointerCapture(e.pointerId);
    // Move only this marker while dragging; markers are rebuilt on release.
    const move = (ev: PointerEvent) => {
      stop.pos = this.posFromEvent(ev);
      marker.style.left = `${stop.pos * 100}%`;
      this.drawBar();
      this.onEdit();
    };
    const up = () => {
      marker.removeEventListener('pointermove', move);
      marker.removeEventListener('pointerup', up);
      marker.removeEventListener('pointercancel', up);
    };
    marker.addEventListener('pointermove', move);
    marker.addEventListener('pointerup', up);
    marker.addEventListener('pointercancel', up);
  }

  private posFromEvent(e: MouseEvent): number {
    const r = this.bar.getBoundingClientRect();
    return Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width));
  }

  private addAt(pos: number): void {
    const stops = this.getStops();
    const stop: Stop = { pos, color: samplePalette(stops, pos).map(Math.round) as Stop['color'] };
    stops.push(stop);
    this.selected = stop;
    this.changed();
  }

  private remove(stop: Stop): void {
    const stops = this.getStops();
    if (stops.length <= 2) return;
    stops.splice(stops.indexOf(stop), 1);
    this.selected = null;
    this.changed();
  }

  private reverse(): void {
    for (const s of this.getStops()) s.pos = (1 - s.pos) % 1;
    this.changed();
  }

  private distribute(): void {
    const stops = this.getStops().sort((a, b) => a.pos - b.pos);
    stops.forEach((s, i) => (s.pos = i / stops.length));
    this.changed();
  }
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}
