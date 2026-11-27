import type { Dir } from '../engine/types';

/** Pure: direction of a drag (dx, dy) once it is longer than `threshold`, else null. */
export function swipeDir(dx: number, dy: number, threshold: number): Dir | null {
  if (Math.hypot(dx, dy) < threshold) return null;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}

/**
 * Swipe steering on an element. A turn fires as soon as the finger has moved far enough (no need to lift),
 * then the origin resets so a continued drag can turn again.
 */
export function attachSwipe(el: HTMLElement, onDir: (d: Dir) => void, thresholdPx = 22): () => void {
  let id: number | null = null;
  let x0 = 0;
  let y0 = 0;
  let last: Dir | null = null;
  const down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    id = e.pointerId;
    x0 = e.clientX;
    y0 = e.clientY;
    last = null;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    const d = swipeDir(e.clientX - x0, e.clientY - y0, thresholdPx);
    if (d === null) return;
    x0 = e.clientX;
    y0 = e.clientY;
    if (d !== last) onDir(d);
    last = d;
    e.preventDefault();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId === id) id = null;
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move, { passive: false });
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
  };
}
