/**
 * Authoritative match runner for offline games and the online host. No DOM: the controller feeds it
 * elapsed time and inputs, it steps the engine at the config tick rate (fixed-timestep accumulator),
 * asks bots for turns and broadcasts snapshots when hosting.
 */
import { step } from '../engine';
import type { Dir, GameEvent, GameState, Inputs, PlayerId } from '../engine/types';
import { botTurn, type BotLevel } from '../ai';
import type { HostSession } from '../net/api';
import { InputBuffer } from './inputBuffer';

/** Never simulate more than this much time in one advance() (tab was asleep, debugger...). */
export const MAX_CATCHUP_MS = 1000;

export type BotFn = (state: GameState, id: PlayerId, level: BotLevel) => Dir | null;

export interface SimOptions {
  bots?: Partial<Record<PlayerId, BotLevel>>;
  /** When hosting: every tick is broadcast. */
  host?: Pick<HostSession, 'sendSnapshot'> | null;
  botFn?: BotFn;
}

export class LocalSim {
  state: GameState;
  /** State before the last step (for interpolation). */
  prev: GameState;
  paused = false;
  private acc = 0;
  private buffers = new Map<PlayerId, InputBuffer>();
  private bots = new Map<PlayerId, BotLevel>();
  private host: SimOptions['host'];
  private botFn: BotFn;

  constructor(state: GameState, opts: SimOptions = {}) {
    this.state = state;
    this.prev = state;
    this.host = opts.host ?? null;
    this.botFn = opts.botFn ?? botTurn;
    for (const [id, lvl] of Object.entries(opts.bots ?? {})) if (lvl) this.bots.set(Number(id) as PlayerId, lvl);
  }

  get tickMs(): number {
    return 1000 / this.state.config.tickRate;
  }

  get over(): boolean {
    return this.state.phase === 'over';
  }

  /** Interpolation fraction between prev and state. */
  get alpha(): number {
    return this.over ? 1 : Math.min(1, this.acc / this.tickMs);
  }

  isBot(id: PlayerId): boolean {
    return this.bots.has(id);
  }

  /** Make `id` a bot (e.g. a guest who disconnected) or a human again (null). */
  setBot(id: PlayerId, level: BotLevel | null): void {
    if (level) this.bots.set(id, level);
    else this.bots.delete(id);
  }

  private buf(id: PlayerId): InputBuffer {
    let b = this.buffers.get(id);
    if (!b) this.buffers.set(id, (b = new InputBuffer()));
    return b;
  }

  press(id: PlayerId, d: Dir): void {
    this.buf(id).push(d);
  }

  pushDirs(id: PlayerId, dirs: readonly Dir[]): void {
    this.buf(id).pushAll(dirs);
  }

  /** Inputs for the next step: buffered presses plus bot decisions. */
  gatherInputs(): Inputs {
    const inputs: Inputs = {};
    for (const [id, b] of this.buffers) {
      if (this.bots.has(id)) {
        b.clear();
        continue;
      }
      const d = b.drain();
      if (d.length) inputs[id] = d;
    }
    for (const [id, lvl] of this.bots) {
      const sn = this.state.snakes.find((s) => s.id === id);
      if (!sn || !sn.alive) continue;
      const d = this.botFn(this.state, id, lvl);
      if (d !== null) inputs[id] = [d];
    }
    return inputs;
  }

  /** One engine step (also broadcasts when hosting). */
  stepOnce(): GameEvent[] {
    if (this.over) return [];
    const r = step(this.state, this.gatherInputs());
    this.prev = this.state;
    this.state = r.state;
    this.host?.sendSnapshot(r.state, r.events);
    return r.events;
  }

  /** Feed elapsed wall time; runs as many steps as are due. Returns all events from those steps. */
  advance(ms: number): GameEvent[] {
    if (this.paused || this.over) return [];
    this.acc += Math.min(Math.max(0, ms), MAX_CATCHUP_MS);
    const events: GameEvent[] = [];
    const tm = this.tickMs;
    while (this.acc >= tm && !this.over) {
      this.acc -= tm;
      for (const e of this.stepOnce()) events.push(e);
    }
    if (this.over) this.acc = 0;
    return events;
  }

  /** Replace the state (rematch). */
  reset(state: GameState): void {
    this.state = state;
    this.prev = state;
    this.acc = 0;
    this.paused = false;
    for (const b of this.buffers.values()) b.clear();
  }
}
