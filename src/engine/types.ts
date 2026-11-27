/**
 * ENGINE CONTRACT. Shared by engine, net, game, render and UI code.
 * The engine agent owns this file and may ADD fields, but must not rename or remove anything below
 * without updating every user. Everything in GameState must be plain JSON (it is sent over the wire
 * every tick), so keep it compact: bodies are flat cell-index arrays, not {x,y} objects.
 */

/** 0 = up, 1 = right, 2 = down, 3 = left. */
export type Dir = 0 | 1 | 2 | 3;

/** Player slot 0..3. Also the snake id and colour index. */
export type PlayerId = 0 | 1 | 2 | 3;

export type PowerKind = 'speed' | 'ghost' | 'magnet' | 'shrink';
export type PickupKind = 'food' | 'bigfood' | PowerKind;

export interface MatchConfig {
  width: number; // cells, default 40
  height: number; // cells, default 40
  tickRate: number; // ticks per second, default 10
  timeLimitSec: number; // default 180
  respawns: number; // lives after the first, default 3
  startLength: number; // default 4
  powerUps: boolean; // default true
  shrinkingArena: boolean; // default true
  tunnels: boolean; // default true
  players: { id: PlayerId; name: string }[]; // 1..4 entries, ids unique
  seed: number; // uint32
}

export interface Effect {
  kind: Exclude<PowerKind, 'shrink'>;
  ticksLeft: number;
}

export interface Snake {
  id: PlayerId;
  name: string;
  /**
   * Cell indices (y * width + x), head first. Empty while dead/respawning.
   * Consecutive cells are grid neighbours except across a tunnel: a head entering gap `a` lands directly on
   * gap `b`, so the jump is between the cell next to `a` and `b` itself (one end of every jump is a gap cell).
   */
  body: number[];
  dir: Dir;
  /** Buffered turns not yet applied (max 2). */
  turnQueue: Dir[];
  alive: boolean;
  /** Respawns remaining. When dead with livesLeft 0 the player is out. */
  livesLeft: number;
  /** Ticks until respawn while dead (0 when alive or out). */
  respawnIn: number;
  /** Ticks of spawn invulnerability remaining. */
  invulnerable: number;
  /** Cells still to grow. */
  pendingGrowth: number;
  /** Ticks since last meal (drives hunger shrinking). */
  hunger: number;
  effects: Effect[];
  kills: number;
  peakLength: number;
  deaths: number;
  /** Tick at which the player went out for good (-1 while still in the match). Used for ranking. */
  outAt: number;
}

export interface Pickup {
  cell: number;
  kind: PickupKind;
  /** Ticks until an uncollected power-up disappears (power-ups only; absent for food). */
  ttl?: number;
}

/** A tunnel pair: entering gap `a` moving outward exits from gap `b` (and vice versa). */
export interface Tunnel {
  a: number; // wall cell index of the gap
  b: number;
  open: boolean; // closed once the shrinking arena reaches its ring
}

export type Phase = 'countdown' | 'playing' | 'over';

export type EndReason = 'time' | 'last-alive' | 'all-out';

export interface MatchResult {
  winner: PlayerId | null;
  reason: EndReason;
  /** Final standings, best first. */
  ranking: PlayerId[];
}

export interface GameState {
  config: MatchConfig;
  tick: number;
  phase: Phase;
  /** Ticks left in the countdown (phase 'countdown'). */
  countdown: number;
  /** Ticks left until time-up (phase 'playing'). */
  timeLeft: number;
  /**
   * How many rings of the arena have closed (0 = full arena). Cell (x,y) is wall if
   * min(x, y, width-1-x, height-1-y) <= inset, i.e. the outer border is always wall (except open tunnel gaps)
   * and each closed ring adds one more. See isWall().
   */
  inset: number;
  snakes: Snake[];
  pickups: Pickup[];
  tunnels: Tunnel[];
  result: MatchResult | null;
  /** RNG state (uint32). */
  rng: number;
}

/** Per-tick inputs: new turn requests by player. Order within the array is press order. */
export type Inputs = Partial<Record<PlayerId, Dir[]>>;

/** Things that happened during a step, for sound, particles and UI toasts. Not needed to reconstruct state. */
export type GameEvent =
  | { type: 'eat'; id: PlayerId; cell: number; kind: PickupKind }
  | { type: 'power'; id: PlayerId; kind: PowerKind }
  | { type: 'death'; id: PlayerId; cell: number; cause: 'wall' | 'snake' | 'self' | 'head-on' | 'starved' | 'arena'; killer?: PlayerId }
  | { type: 'respawn'; id: PlayerId }
  | { type: 'out'; id: PlayerId }
  | { type: 'tunnel'; id: PlayerId; from: number; to: number }
  | { type: 'shrink-arena'; inset: number }
  | { type: 'countdown'; n: number }
  | { type: 'start' }
  | { type: 'over'; result: MatchResult };

export interface StepResult {
  state: GameState;
  events: GameEvent[];
}

/*
 * Functions the engine must export from src/engine/index.ts:
 *
 *   defaultConfig(players, overrides?): MatchConfig
 *   createGame(config: MatchConfig): GameState            // phase 'countdown'
 *   step(state: GameState, inputs: Inputs): StepResult    // pure, does not mutate `state`
 *   parseState(x: unknown): GameState | null              // validate untrusted wire data
 *   cellXY(state, cell): { x, y };  cellAt(state, x, y): number
 *   isWall(state, x, y): boolean                          // includes closed rings, excludes open tunnel gaps
 *   snakeLength(snake): number
 *
 * Extras also exported from src/engine/index.ts: isOut(snake), isWallCell(state, cell), moveCell(state, cell, dir),
 * ticksUntilShrink(state) (ticks until the next ring closes, or null), maxInset(config), hasEffect, isPhased,
 * ringOf/ringOfCell, ticksFor(config), normalizeConfig, TUNING (all constants from tuning.ts).
 *
 * And from src/ai/index.ts:
 *   botTurn(state: GameState, id: PlayerId, level: 'easy' | 'normal' | 'hard'): Dir | null
 */
