/**
 * Guest side: a jitter buffer over host snapshots. No DOM.
 *
 * Snapshots arrive unevenly (Wi-Fi/mobile jitter, bursts, the odd late packet). Drawing each one the moment it
 * arrives makes snakes stop-and-go. Instead we play back on a smooth clock slightly behind the host:
 *   - `base` estimates when tick 0 "would" have arrived on the fastest path (min of arrival - tick*tickMs over a window),
 *   - `delay` is how far behind that we play: one tick plus the recent ~90th-percentile lateness plus a margin, so nearly
 *     every snapshot is already here when its turn comes,
 *   - `play` (fractional tick) advances with real time, gently warped toward the target so changes in base/delay
 *     never cause jumps, and it never goes backwards.
 * Each frame `update(now)` picks the two buffered snapshots around `play` and the fraction between them, and returns
 * the events of every snapshot it moved past, so sounds and particles line up with what is drawn.
 */
import type { GameEvent, GameState } from '../engine/types';
import { clamp01 } from './interp';

interface Entry {
  s: GameState;
  events: GameEvent[];
  fired: boolean;
}

export interface FeedEvents {
  events: GameEvent[];
  before: GameState;
  after: GameState;
}

/** Lateness samples kept for the base/jitter estimate. */
const WINDOW_MS = 4000;
/**
 * Delay = one tick (to slide toward a snapshot it must already be here) + measured jitter + this margin, in ticks.
 */
const MARGIN_TICKS = 0.15;
/** Playback delay bounds, in ticks. */
const MIN_DELAY_TICKS = 1.1;
const MAX_DELAY_TICKS = 4;
/** Max time-warp while catching up / slowing down (fraction of real speed). */
const MAX_WARP = 0.12;
/** Further than this from the target (ticks) we snap instead of warping. */
const SNAP_TICKS = 6;

export class GuestFeed {
  /** The pair being drawn and the fraction between them (set by update()). */
  prev: GameState;
  state: GameState;
  alpha = 1;
  /** Newest snapshot received. */
  latest: GameState;

  private buf: Entry[];
  private samples: { at: number; late: number }[] = [];
  private base: number;
  private delayMs: number;
  private play: number;
  private lastNow: number;
  private readonly tickMs: number;

  constructor(initial: GameState, now: number) {
    this.prev = this.state = this.latest = initial;
    this.buf = [{ s: initial, events: [], fired: true }];
    this.tickMs = 1000 / initial.config.tickRate;
    this.base = now - initial.tick * this.tickMs;
    this.samples.push({ at: now, late: this.base });
    this.delayMs = MIN_DELAY_TICKS * this.tickMs * 1.5;
    this.play = initial.tick;
    this.lastNow = now;
  }

  /** Current playback delay in ms (for a debug overlay). */
  get delay(): number {
    return this.delayMs;
  }

  /** A snapshot arrived (possibly out of order). Returns false for duplicates and ones already played past. */
  push(s: GameState, now: number, events: GameEvent[] = []): boolean {
    if (s.tick <= this.buf[0]!.s.tick || this.buf.some((e) => e.s.tick === s.tick)) return false;
    let i = this.buf.length;
    while (i > 0 && this.buf[i - 1]!.s.tick > s.tick) i--;
    this.buf.splice(i, 0, { s, events, fired: false });
    if (s.tick > this.latest.tick) this.latest = s;

    // Timing model.
    const late = now - s.tick * this.tickMs;
    this.samples.push({ at: now, late });
    while (this.samples.length > 2 && this.samples[0]!.at < now - WINDOW_MS) this.samples.shift();
    let min = Infinity;
    for (const x of this.samples) if (x.late < min) min = x.late;
    this.base = min;
    const jit = this.samples.map((x) => x.late - min).sort((a, b) => a - b);
    const p90 = jit[Math.min(jit.length - 1, Math.floor(jit.length * 0.9))]!;
    const target = Math.min(MAX_DELAY_TICKS * this.tickMs, Math.max(MIN_DELAY_TICKS * this.tickMs, p90 + (1 + MARGIN_TICKS) * this.tickMs));
    // Grow fast (avoid stalls), shrink slowly (avoid oscillation).
    this.delayMs += (target - this.delayMs) * (target > this.delayMs ? 0.5 : 0.03);
    return true;
  }

  /** Advance the playback clock to `now`; returns events of snapshots that became current. */
  update(now: number): FeedEvents[] {
    const dt = Math.max(0, Math.min(250, now - this.lastNow));
    this.lastNow = now;
    const newest = this.buf[this.buf.length - 1]!.s.tick;
    if (this.latest.phase === 'over') {
      // Match finished: play straight through to the end without waiting.
      this.play = Math.min(newest, this.play + dt / this.tickMs * 2);
    } else {
      const target = (now - this.base - this.delayMs) / this.tickMs;
      const err = target - this.play;
      if (Math.abs(err) > SNAP_TICKS) this.play = Math.max(this.play, target);
      else this.play += (dt / this.tickMs) * (1 + Math.max(-MAX_WARP, Math.min(MAX_WARP, err * 0.25)));
    }
    // Never run ahead of what we have (hold on the newest snapshot instead of extrapolating).
    if (this.play > newest) this.play = newest;

    // Bracket: a = last entry with tick <= play, b = the next one.
    let ai = 0;
    while (ai + 1 < this.buf.length && this.buf[ai + 1]!.s.tick <= this.play) ai++;
    const out: FeedEvents[] = [];
    for (let i = 1; i <= ai; i++) {
      const e = this.buf[i]!;
      if (!e.fired) {
        e.fired = true;
        if (e.events.length) out.push({ events: e.events, before: this.buf[i - 1]!.s, after: e.s });
      }
    }
    // Drop entries we've moved past (keep the one before `a` as interpolation start).
    if (ai > 1) {
      this.buf.splice(0, ai - 1);
      ai = 1;
    }
    const a = this.buf[ai]!;
    const b = this.buf[ai + 1];
    if (b) {
      this.prev = a.s;
      this.state = b.s;
      this.alpha = clamp01((this.play - a.s.tick) / (b.s.tick - a.s.tick));
    } else {
      this.prev = ai > 0 ? this.buf[ai - 1]!.s : a.s;
      this.state = a.s;
      this.alpha = 1;
    }
    return out;
  }
}
