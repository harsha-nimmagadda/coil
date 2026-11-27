import { createGame, defaultConfig, step } from '../src/engine';
import type { Dir, GameEvent, GameState, Inputs, MatchConfig, PlayerId, Snake } from '../src/engine';
import { botTurn, type BotLevel } from '../src/ai';

const NAMES = ['Ann', 'Bob', 'Cy', 'Di'];

/** Config with `n` players; extras off unless overridden (keeps unit tests focused). */
export function cfg(n = 2, overrides: Partial<MatchConfig> = {}): MatchConfig {
  const players = Array.from({ length: n }, (_, i) => ({ id: i as PlayerId, name: NAMES[i]! }));
  return defaultConfig(players, { seed: 1234, powerUps: false, shrinkingArena: false, tunnels: false, ...overrides });
}

/** A game already in the 'playing' phase with no pickups. */
export function playing(n = 2, overrides: Partial<MatchConfig> = {}): GameState {
  const s = createGame(cfg(n, overrides));
  s.phase = 'playing';
  s.countdown = 0;
  s.pickups = [];
  return s;
}

export function c(s: GameState, x: number, y: number): number {
  return y * s.config.width + x;
}

/** Place snake `id` with cells given head first. */
export function place(s: GameState, id: PlayerId, cells: [number, number][], dir: Dir): Snake {
  const sn = s.snakes.find((x) => x.id === id)!;
  sn.body = cells.map(([x, y]) => c(s, x, y));
  sn.dir = dir;
  sn.turnQueue = [];
  sn.alive = true;
  sn.respawnIn = 0;
  sn.invulnerable = 0;
  sn.pendingGrowth = 0;
  sn.hunger = 0;
  sn.effects = [];
  return sn;
}

/** Remove snake `id` from the board permanently (out). */
export function remove(s: GameState, id: PlayerId): void {
  const sn = s.snakes.find((x) => x.id === id)!;
  sn.alive = false;
  sn.body = [];
  sn.livesLeft = 0;
  sn.respawnIn = 0;
}

/** Take snake `id` off the board without ending the match (waiting for a far-off respawn). */
export function park(s: GameState, id: PlayerId): void {
  const sn = s.snakes.find((x) => x.id === id)!;
  sn.alive = false;
  sn.body = [];
  sn.respawnIn = 100_000;
}

/** Horizontal line of cells from (x,y) going left (head first). */
export function lineLeft(x: number, y: number, len: number): [number, number][] {
  return Array.from({ length: len }, (_, i) => [x - i, y] as [number, number]);
}

export function run(s: GameState, ticks: number, inputs: (s: GameState, t: number) => Inputs = () => ({})) {
  const events: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    const r = step(s, inputs(s, t));
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

export function deaths(events: GameEvent[]) {
  return events.filter((e): e is Extract<GameEvent, { type: 'death' }> => e.type === 'death');
}

export interface SimResult {
  state: GameState;
  events: GameEvent[];
  ticks: number;
  botCalls: number;
  botMs: number;
  maxBotMs: number;
}

/** Play a whole match with bots in every slot. */
export function simulate(seed: number, levels: BotLevel[], overrides: Partial<MatchConfig> = {}, maxTicks = 100_000): SimResult {
  let s = createGame(cfg(levels.length, { seed, powerUps: true, shrinkingArena: true, tunnels: true, ...overrides }));
  const events: GameEvent[] = [];
  let ticks = 0;
  let botCalls = 0;
  let botMs = 0;
  let maxBotMs = 0;
  while (s.phase !== 'over' && ticks < maxTicks) {
    const inputs: Inputs = {};
    for (const sn of s.snakes) {
      const t0 = performance.now();
      const d = botTurn(s, sn.id, levels[sn.id]!);
      const dt = performance.now() - t0;
      botCalls++;
      botMs += dt;
      if (dt > maxBotMs) maxBotMs = dt;
      if (d !== null) inputs[sn.id] = [d];
    }
    const r = step(s, inputs);
    s = r.state;
    events.push(...r.events);
    ticks++;
  }
  return { state: s, events, ticks, botCalls, botMs, maxBotMs };
}
