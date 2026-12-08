// Draggable markers for the Newton polynomial's roots, drawn over the canvas.
// Drag a marker to move its root; double-click it to remove the root.

import type { Complex } from './newtonMath';

export interface RootOverlayHost {
  getRoots(): Complex[];
  /** CSS color for root k's marker. */
  colorOf(k: number): string;
  /** Complex point -> client (CSS pixel) coordinates. */
  toClient(z: Complex): [number, number];
  /** Client coordinates -> complex point. */
  toComplex(clientX: number, clientY: number): Complex;
  onMove(k: number, z: Complex): void;
  onRemove(k: number): void;
  /** Wheel events over a marker, passed on so zooming still works there. */
  onWheel(e: WheelEvent): void;
}

export class RootOverlay {
  readonly element = document.createElement('div');
  private markers: HTMLDivElement[] = [];

  constructor(private host: RootOverlayHost) {
    this.element.className = 'root-overlay';
  }

  /** Reposition (and add or remove) markers to match the roots. */
  update(visible: boolean): void {
    this.element.hidden = !visible;
    if (!visible) return;
    const roots = this.host.getRoots();
    while (this.markers.length < roots.length) this.markers.push(this.makeMarker(this.markers.length));
    while (this.markers.length > roots.length) this.markers.pop()!.remove();
    roots.forEach((z, k) => {
      const m = this.markers[k];
      const [x, y] = this.host.toClient(z);
      m.style.transform = `translate(${x}px, ${y}px)`;
      m.style.background = this.host.colorOf(k);
      // Keep markers that are far off screen from stretching the page.
      m.hidden = Math.abs(x) > 1e5 || Math.abs(y) > 1e5;
    });
  }

  private makeMarker(k: number): HTMLDivElement {
    const m = document.createElement('div');
    m.className = 'root-marker';
    m.title = 'Drag to move this root; double-click to remove it';
    m.textContent = String(k + 1);
    let grab: [number, number] | null = null;
    m.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      m.setPointerCapture(e.pointerId);
      // Keep the root under the same spot of the marker while dragging.
      const [x, y] = this.host.toClient(this.host.getRoots()[k]);
      grab = [e.clientX - x, e.clientY - y];
      m.classList.add('dragging');
    });
    m.addEventListener('pointermove', (e) => {
      if (!grab) return;
      this.host.onMove(k, this.host.toComplex(e.clientX - grab[0], e.clientY - grab[1]));
    });
    const end = () => {
      grab = null;
      m.classList.remove('dragging');
    };
    m.addEventListener('pointerup', end);
    m.addEventListener('pointercancel', end);
    m.addEventListener('dblclick', (e) => {
      e.preventDefault();
      this.host.onRemove(k);
    });
    m.addEventListener('wheel', (e) => this.host.onWheel(e), { passive: false });
    this.element.append(m);
    return m;
  }
}
