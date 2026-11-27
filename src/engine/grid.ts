/** Grid geometry: cells, walls, rings and tunnel-aware movement. */
import type { Dir, GameState, MatchConfig, Snake } from './types';
import { ARENA_MIN_INNER } from './tuning';

export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];

export function opposite(d: Dir): Dir {
  return ((d + 2) & 3) as Dir;
}

export function cellXY(state: GameState, cell: number): { x: number; y: number } {
  const w = state.config.width;
  return { x: cell % w, y: Math.floor(cell / w) };
}

export function cellAt(state: GameState, x: number, y: number): number {
  return y * state.config.width + x;
}

/** Ring index of a cell: 0 for the outer border, 1 for the next ring in, and so on. */
export function ringOf(w: number, h: number, x: number, y: number): number {
  return Math.min(x, y, w - 1 - x, h - 1 - y);
}

export function ringOfCell(state: GameState, cell: number): number {
  const w = state.config.width;
  return ringOf(w, state.config.height, cell % w, Math.floor(cell / w));
}

/** Largest number of rings that may close for this board size. */
export function maxInset(config: Pick<MatchConfig, 'width' | 'height'>): number {
  return Math.max(0, Math.floor((Math.min(config.width, config.height) - 2 - ARENA_MIN_INNER) / 2));
}

function isOpenGap(state: GameState, cell: number): boolean {
  for (const t of state.tunnels) if (t.open && (t.a === cell || t.b === cell)) return true;
  return false;
}

/** True for cells outside the board, the outer wall (except open tunnel gaps) and closed rings. */
export function isWall(state: GameState, x: number, y: number): boolean {
  const { width: w, height: h } = state.config;
  if (x < 0 || y < 0 || x >= w || y >= h) return true;
  const r = ringOf(w, h, x, y);
  if (r > state.inset) return false;
  if (r === 0 && isOpenGap(state, y * w + x)) return false;
  return true;
}

export function isWallCell(state: GameState, cell: number): boolean {
  const w = state.config.width;
  return isWall(state, cell % w, Math.floor(cell / w));
}

/**
 * Where a head at `cell` ends up after one move in `dir`. Returns -1 when that leaves the board.
 * Entering an open tunnel gap while moving outward exits from the paired gap (same direction).
 * Wall cells are returned as-is (the caller decides that this is a death).
 */
export function moveCell(state: GameState, cell: number, dir: Dir): number {
  const { width: w, height: h } = state.config;
  const x = (cell % w) + DX[dir]!;
  const y = Math.floor(cell / w) + DY[dir]!;
  if (x < 0 || y < 0 || x >= w || y >= h) return -1;
  const n = y * w + x;
  if (ringOf(w, h, x, y) === 0) {
    const ox = x + DX[dir]!;
    const oy = y + DY[dir]!;
    if (ox < 0 || oy < 0 || ox >= w || oy >= h) {
      for (const t of state.tunnels) {
        if (!t.open) continue;
        if (t.a === n) return t.b;
        if (t.b === n) return t.a;
      }
    }
  }
  return n;
}

export function snakeLength(snake: Snake): number {
  return snake.body.length;
}

/** Dead with no respawn pending: permanently out of the match. */
export function isOut(snake: Snake): boolean {
  return !snake.alive && snake.respawnIn === 0;
}

export function hasEffect(snake: Snake, kind: 'speed' | 'ghost' | 'magnet'): boolean {
  for (const e of snake.effects) if (e.kind === kind && e.ticksLeft > 0) return true;
  return false;
}

/** Passes through snake bodies this tick (ghost power-up or spawn invulnerability). */
export function isPhased(snake: Snake): boolean {
  return snake.invulnerable > 0 || hasEffect(snake, 'ghost');
}
