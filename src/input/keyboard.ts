import type { Dir } from '../engine/types';
import { isTyping, keyToDir, type KeyScheme } from './keys';

export interface KeyboardHandlers {
  dir(scheme: KeyScheme, d: Dir): void;
  /** Space / Escape / P. */
  pause?(): void;
  /** Enter (open chat). */
  enter?(): void;
}

/** Global keyboard listener for the game screen. Returns a detach function. */
export function attachKeyboard(h: KeyboardHandlers): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTyping(e.target)) return;
    if (document.querySelector('.modal-backdrop')) return; // a dialog owns the keyboard
    const m = keyToDir(e.code);
    if (m) {
      e.preventDefault();
      if (!e.repeat) h.dir(m[0], m[1]);
      return;
    }
    if (e.code === 'Space' || e.code === 'Escape' || e.code === 'KeyP') {
      if (h.pause) {
        e.preventDefault();
        if (!e.repeat) h.pause();
      }
      return;
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (h.enter) {
        e.preventDefault();
        h.enter();
      }
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
