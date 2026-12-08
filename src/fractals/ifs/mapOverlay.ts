// The IFS maps drawn over the picture, for editing. Each map shows as the
// image of the reference square (dashed): a parallelogram, with an "F"
// inside so turns and mirror images are visible. The selected map gets
// handles:
//   - three round corners: drag to stretch or skew (the others stay put);
//   - the diamond corner: drag to turn and resize about the center;
//   - the center square: drag to move.

import {
  FRAME_CORNERS,
  type IfsMap,
  type Point,
  apply,
  moveCenter,
  moveCorner,
  outline,
  turnCorner,
} from './ifsMath';

export interface MapOverlayHost {
  getMaps(): IfsMap[];
  getSelected(): number;
  /** CSS color for map k. */
  colorOf(k: number): string;
  /** Frame point -> client (CSS pixel) coordinates. */
  toClient(p: Point): [number, number];
  /** Client coordinates -> frame point. */
  toFrame(clientX: number, clientY: number): Point;
  /** Map k was edited (called on every move while dragging). */
  onEdit(k: number, m: IfsMap): void;
  /** Wheel events over a handle, passed on so zooming still works there. */
  onWheel(e: WheelEvent): void;
}

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof SVGElementTagNameMap>(tag: K, cls: string) => {
  const e = document.createElementNS(SVG, tag);
  e.setAttribute('class', cls);
  return e;
};

/** The letter F in reference-square coordinates (three strokes). */
const F_GLYPH: Point[][] = [
  [
    [-0.45, -0.7],
    [-0.45, 0.7],
    [0.45, 0.7],
  ],
  [
    [-0.45, 0.05],
    [0.25, 0.05],
  ],
];

type HandleKind = 0 | 1 | 2 | 'turn' | 'move';

/** Where a handle sits: a corner (see FRAME_CORNERS), the fourth corner, or the center. */
function handlePoint(m: IfsMap, kind: HandleKind): Point {
  if (kind === 'move') return [m.e, m.f];
  return apply(m, FRAME_CORNERS[kind === 'turn' ? 3 : kind]);
}

const HANDLES: { kind: HandleKind; title: string }[] = [
  { kind: 0, title: 'Drag to stretch or skew this map' },
  { kind: 1, title: 'Drag to stretch or skew this map' },
  { kind: 2, title: 'Drag to stretch or skew this map' },
  { kind: 'turn', title: 'Drag to turn and resize this map' },
  { kind: 'move', title: 'Drag to move this map' },
];

export class MapOverlay {
  readonly element = el('svg', 'map-overlay');
  private frame = el('polygon', 'map-frame');
  private shapes = el('g', 'map-shapes');
  private outlines: SVGPolygonElement[] = [];
  private glyphs: SVGPathElement[] = [];
  private handles: SVGElement[];
  private dragging = false;

  constructor(private host: MapOverlayHost) {
    this.element.append(this.frame, this.shapes);
    this.handles = HANDLES.map((h) => this.makeHandle(h.kind, h.title));
  }

  /** Redraw to match the maps and the view. */
  update(visible: boolean): void {
    this.element.style.display = visible ? '' : 'none';
    if (!visible) return;
    const { host } = this;
    const maps = host.getMaps();
    const sel = host.getSelected();
    const pts = (ps: Point[]) => ps.map((p) => host.toClient(p).map((v) => v.toFixed(1)).join(',')).join(' ');

    this.frame.setAttribute('points', pts([[-1, -1], [1, -1], [1, 1], [-1, 1]]));

    while (this.outlines.length < maps.length) {
      const g = el('g', 'map');
      const o = el('polygon', 'map-outline');
      const f = el('path', 'map-glyph');
      g.append(o, f);
      this.shapes.append(g);
      this.outlines.push(o);
      this.glyphs.push(f);
    }
    while (this.outlines.length > maps.length) {
      this.outlines.pop()!.parentElement!.remove();
      this.glyphs.pop();
    }
    maps.forEach((m, k) => {
      const color = host.colorOf(k);
      const o = this.outlines[k];
      o.setAttribute('points', pts(outline(m)));
      o.style.stroke = color;
      const glyph = F_GLYPH.map((stroke) => 'M' + pts(stroke.map((p) => apply(m, p))).replaceAll(' ', 'L')).join('');
      this.glyphs[k].setAttribute('d', glyph);
      this.glyphs[k].style.stroke = color;
      o.parentElement!.classList.toggle('selected', k === sel);
    });
    // The selected map on top.
    const selected = this.outlines[sel]?.parentElement;
    if (selected && selected !== this.shapes.lastElementChild) this.shapes.append(selected);

    const m = maps[sel];
    this.handles.forEach((h, i) => {
      h.style.display = m ? '' : 'none';
      if (!m) return;
      const [x, y] = host.toClient(handlePoint(m, HANDLES[i].kind));
      h.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      h.style.fill = host.colorOf(sel);
    });
    // The handles stay where they are in the document (after the shapes, so
    // on top): moving an element drops its pointer capture mid-drag.
  }

  /**
   * A handle: its visible mark plus a bigger invisible circle that catches
   * the pointer, so it's easy to grab.
   */
  private makeHandle(kind: HandleKind, title: string): SVGElement {
    const h = el('g', `map-handle${kind === 'turn' ? ' turn' : kind === 'move' ? ' move' : ''}`);
    let mark: SVGElement;
    if (kind === 'turn') {
      mark = el('polygon', 'mark');
      mark.setAttribute('points', '0,-8 8,0 0,8 -8,0');
    } else if (kind === 'move') {
      mark = el('rect', 'mark');
      Object.entries({ x: -6, y: -6, width: 12, height: 12 }).forEach(([k, v]) => mark.setAttribute(k, String(v)));
    } else {
      mark = el('circle', 'mark');
      mark.setAttribute('r', '6');
    }
    const hit = el('circle', 'hit');
    hit.setAttribute('r', '14');
    const t = el('title', '');
    t.textContent = title;
    h.append(hit, mark, t);

    let grab: [number, number] | null = null;
    let k = 0;
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      h.setPointerCapture(e.pointerId);
      k = this.host.getSelected();
      const m = this.host.getMaps()[k];
      if (!m) return;
      // Keep the same spot of the handle under the pointer.
      const [x, y] = this.host.toClient(handlePoint(m, kind));
      grab = [e.clientX - x, e.clientY - y];
      this.dragging = true;
      h.classList.add('dragging');
    });
    h.addEventListener('pointermove', (e) => {
      if (!grab) return;
      const m = this.host.getMaps()[k];
      if (!m) return;
      const to = this.host.toFrame(e.clientX - grab[0], e.clientY - grab[1]);
      const edited =
        kind === 'move' ? moveCenter(m, to) : kind === 'turn' ? turnCorner(m, to) : moveCorner(m, kind, to);
      this.host.onEdit(k, edited);
    });
    const end = () => {
      grab = null;
      this.dragging = false;
      h.classList.remove('dragging');
    };
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
    h.addEventListener('lostpointercapture', end);
    h.addEventListener('wheel', (e) => this.host.onWheel(e as WheelEvent), { passive: false });
    this.element.append(h);
    return h;
  }

  /** True while a handle is being dragged. */
  get isDragging(): boolean {
    return this.dragging;
  }
}
