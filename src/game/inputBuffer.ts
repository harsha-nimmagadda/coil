import type { Dir } from '../engine/types';

/** Max presses kept between ticks (the engine itself keeps at most 2 queued turns). */
export const INPUT_BUFFER_MAX = 4;

/**
 * Turn presses for one player between two ticks, in press order. Repeats of the last buffered press are
 * dropped (key auto-repeat, double swipes); the engine filters reversals and no-op turns.
 */
export class InputBuffer {
  private dirs: Dir[] = [];

  push(d: Dir): void {
    if (this.dirs.length && this.dirs[this.dirs.length - 1] === d) return;
    if (this.dirs.length >= INPUT_BUFFER_MAX) this.dirs.shift();
    this.dirs.push(d);
  }

  pushAll(ds: readonly Dir[]): void {
    for (const d of ds) this.push(d);
  }

  /** Take everything buffered (empties the buffer). */
  drain(): Dir[] {
    const out = this.dirs;
    this.dirs = [];
    return out;
  }

  get size(): number {
    return this.dirs.length;
  }

  clear(): void {
    this.dirs = [];
  }
}
