/** Guest side: keeps the last two host snapshots and says how far between them to draw. No DOM. */
import type { GameState } from '../engine/types';
import { clamp01 } from './interp';

export class GuestFeed {
  prev: GameState;
  state: GameState;
  private recvAt: number;

  constructor(initial: GameState, now: number) {
    this.prev = initial;
    this.state = initial;
    this.recvAt = now;
  }

  get tickMs(): number {
    return 1000 / this.state.config.tickRate;
  }

  /** A new snapshot arrived. Older or duplicate ticks are ignored (returns false). */
  push(s: GameState, now: number): boolean {
    if (s.tick <= this.state.tick) return false;
    this.prev = this.state;
    this.state = s;
    this.recvAt = now;
    return true;
  }

  /**
   * Draw fraction: 0 right when a snapshot arrives (shows prev), reaching 1 one tick later (shows latest),
   * so movement is smooth as long as snapshots keep coming at the tick rate.
   */
  alpha(now: number): number {
    if (this.state.phase === 'over') return 1;
    return clamp01((now - this.recvAt) / this.tickMs);
  }
}
