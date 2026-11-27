import type { Dir } from '../engine/types';

const LABELS = ['Up', 'Right', 'Down', 'Left'];
const ARROWS = ['▲', '▶', '▼', '◀'];

/** On-screen d-pad (touch). Fires on pointerdown for the lowest latency. */
export function createDpad(onDir: (d: Dir) => void): HTMLElement {
  const pad = document.createElement('div');
  pad.className = 'dpad';
  pad.setAttribute('aria-label', 'Direction pad');
  for (const d of [0, 3, 1, 2] as Dir[]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `dpad-btn dpad-${LABELS[d]!.toLowerCase()}`;
    b.textContent = ARROWS[d]!;
    b.setAttribute('aria-label', LABELS[d]!);
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.classList.add('down');
      onDir(d);
    });
    const up = () => b.classList.remove('down');
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerleave', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    pad.append(b);
  }
  return pad;
}

export function isTouchDevice(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  } catch {
    return false;
  }
}
