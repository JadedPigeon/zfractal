// Mouse, wheel, touch and keyboard input for a pan/zoom canvas.
// Emits new View values through `onChange`; it never renders by itself.

import { type View, panByPixels, zoomAt } from './view';

export interface ControlsOptions {
  getView: () => View;
  onChange: (v: View) => void;
  onReset: () => void;
  /** Called with CSS-pixel coordinates when the pointer moves over the canvas. */
  onHover?: (px: number, py: number) => void;
}

const WHEEL_SENSITIVITY = 0.0018;

/**
 * True when a key press should go to a form field instead of the app:
 * typing into text boxes. Dropdowns and checkboxes don't count, so shortcuts
 * still work right after using them.
 */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (t instanceof HTMLTextAreaElement) return true;
  if (t instanceof HTMLInputElement) return t.type !== 'checkbox' && t.type !== 'button';
  return t instanceof HTMLElement && t.isContentEditable;
}

export function attachControls(canvas: HTMLCanvasElement, opts: ControlsOptions): () => void {
  const pointers = new Map<number, { x: number; y: number }>();

  const size = () => [canvas.clientWidth, canvas.clientHeight] as const;
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    // deltaMode 1 = lines (Firefox with a mouse wheel), 2 = pages.
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    const factor = Math.exp(-e.deltaY * unit * WHEEL_SENSITIVITY);
    const p = local(e);
    const [w, h] = size();
    opts.onChange(zoomAt(opts.getView(), p.x, p.y, w, h, factor));
  };

  const midpointAndDist = () => {
    const [a, b] = [...pointers.values()];
    return {
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // Take keyboard focus away from panel controls so shortcuts work.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    canvas.classList.add('dragging');
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    opts.onHover?.(p.x, p.y);
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const [w, h] = size();

    if (pointers.size === 1) {
      pointers.set(e.pointerId, p);
      opts.onChange(panByPixels(opts.getView(), p.x - prev.x, p.y - prev.y, w, h));
    } else if (pointers.size === 2) {
      const before = midpointAndDist();
      pointers.set(e.pointerId, p);
      const after = midpointAndDist();
      let v = panByPixels(
        opts.getView(),
        after.mid.x - before.mid.x,
        after.mid.y - before.mid.y,
        w,
        h,
      );
      if (before.dist > 0 && after.dist > 0) {
        v = zoomAt(v, after.mid.x, after.mid.y, w, h, after.dist / before.dist);
      }
      opts.onChange(v);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) canvas.classList.remove('dragging');
  };

  const onDblClick = (e: MouseEvent) => {
    const p = local(e);
    const [w, h] = size();
    opts.onChange(zoomAt(opts.getView(), p.x, p.y, w, h, e.shiftKey ? 0.5 : 2));
  };

  const onKey = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    if (e.key === 'r' || e.key === 'R') opts.onReset();
  };

  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('dblclick', onDblClick);
  window.addEventListener('keydown', onKey);

  return () => {
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('dblclick', onDblClick);
    window.removeEventListener('keydown', onKey);
  };
}
