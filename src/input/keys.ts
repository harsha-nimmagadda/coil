import type { Dir } from '../engine/types';

/** Which half of the keyboard a key belongs to (for local 2-player). */
export type KeyScheme = 'wasd' | 'arrows';

const MAP: Record<string, [KeyScheme, Dir]> = {
  KeyW: ['wasd', 0],
  KeyD: ['wasd', 1],
  KeyS: ['wasd', 2],
  KeyA: ['wasd', 3],
  ArrowUp: ['arrows', 0],
  ArrowRight: ['arrows', 1],
  ArrowDown: ['arrows', 2],
  ArrowLeft: ['arrows', 3],
};

/** Pure: key code -> (scheme, direction), or null. */
export function keyToDir(code: string): [KeyScheme, Dir] | null {
  return MAP[code] ?? null;
}

/** True while the user is typing in a text field (keys then belong to the field, not the game). */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}
