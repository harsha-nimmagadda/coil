/** Game rules: createGame and the pure, deterministic step function. */
import type {
  Dir,
  GameEvent,
  GameState,
  Inputs,
  MatchConfig,
  MatchResult,
  EndReason,
  Pickup,
  PlayerId,
  PowerKind,
  Snake,
  StepResult,
  Tunnel,
} from './types';
import * as T from './tuning';
import { createRng, type Rng } from './rng';
import { DX, DY, hasEffect, isOut, isPhased, isWallCell, maxInset, moveCell, opposite, ringOf, ringOfCell } from './grid';

// ---------------------------------------------------------------------------------------------
// Config

const clampInt = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(v)));

export function defaultConfig(players: { id: PlayerId; name: string }[], overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    width: 40,
    height: 40,
    tickRate: 10,
    timeLimitSec: 180,
    respawns: 3,
    startLength: 4,
    powerUps: true,
    shrinkingArena: true,
    tunnels: true,
    seed: (Math.random() * 4294967296) >>> 0,
    ...overrides,
    players: (overrides.players ?? players).map((p) => ({ id: p.id, name: p.name })),
  };
}

/** Clamp a config into the ranges parseState accepts. */
export function normalizeConfig(c: MatchConfig): MatchConfig {
  const seen = new Set<number>();
  const players = c.players
    .filter((p) => (p.id === 0 || p.id === 1 || p.id === 2 || p.id === 3) && !seen.has(p.id) && seen.add(p.id))
    .slice(0, 4)
    .map((p) => ({ id: p.id, name: String(p.name).slice(0, T.MAX_NAME_LENGTH) }));
  return {
    width: clampInt(c.width, T.MIN_GRID, T.MAX_GRID),
    height: clampInt(c.height, T.MIN_GRID, T.MAX_GRID),
    tickRate: clampInt(c.tickRate, 1, T.MAX_TICK_RATE),
    timeLimitSec: clampInt(c.timeLimitSec, T.MIN_TIME_LIMIT_SEC, T.MAX_TIME_LIMIT_SEC),
    respawns: clampInt(c.respawns, 0, T.MAX_RESPAWNS),
    startLength: clampInt(c.startLength, T.MIN_LENGTH, T.MAX_START_LENGTH),
    powerUps: !!c.powerUps,
    shrinkingArena: !!c.shrinkingArena,
    tunnels: !!c.tunnels,
    players,
    seed: c.seed >>> 0,
  };
}

/** Derived durations in ticks for a config. */
export function ticksFor(c: MatchConfig) {
  const r = c.tickRate;
  return {
    countdown: T.COUNTDOWN_SEC * r,
    total: c.timeLimitSec * r,
    hungerStart: T.toTicks(T.HUNGER_START_SEC, r),
    hungerInterval: T.toTicks(T.HUNGER_INTERVAL_SEC, r),
    respawn: T.toTicks(T.RESPAWN_DELAY_SEC, r),
    invulnerable: T.toTicks(T.INVULNERABLE_SEC, r),
    powerTtl: T.toTicks(T.POWERUP_TTL_SEC, r),
    powerInterval: T.toTicks(T.POWERUP_INTERVAL_SEC, r),
    speed: T.toTicks(T.SPEED_SEC, r),
    ghost: T.toTicks(T.GHOST_SEC, r),
    magnet: T.toTicks(T.MAGNET_SEC, r),
    shrinkStart: Math.floor(c.timeLimitSec * r * T.ARENA_SHRINK_START),
    ringInterval: T.toTicks(T.ARENA_RING_INTERVAL_SEC, r),
  };
}

/**
 * Ticks (steps) until the next arena ring closes, or null if no more rings will close.
 * 1 means the ring closes at the end of the next step.
 */
export function ticksUntilShrink(state: GameState): number | null {
  const c = state.config;
  if (!c.shrinkingArena || state.phase === 'over' || state.inset >= maxInset(c)) return null;
  const t = ticksFor(c);
  const elapsed = state.phase === 'countdown' ? 0 : t.total - state.timeLeft;
  const next = elapsed + 1;
  let at: number;
  if (next <= t.shrinkStart) at = t.shrinkStart;
  else at = t.shrinkStart + Math.ceil((next - t.shrinkStart) / t.ringInterval) * t.ringInterval;
  return at - elapsed + (state.phase === 'countdown' ? state.countdown : 0);
}

// ---------------------------------------------------------------------------------------------
// Creation

export function createGame(config: MatchConfig): GameState {
  const cfg = normalizeConfig(config);
  const rng = createRng(cfg.seed);
  const t = ticksFor(cfg);
  const tunnels: Tunnel[] = [];
  const { width: w, height: h } = cfg;
  if (cfg.tunnels) {
    const ty = Math.floor(h / 3) + rng.int(0, Math.max(0, Math.floor(h / 3) - 1));
    tunnels.push({ a: ty * w, b: ty * w + w - 1, open: true });
    const tx = Math.floor(w / 3) + rng.int(0, Math.max(0, Math.floor(w / 3) - 1));
    tunnels.push({ a: tx, b: (h - 1) * w + tx, open: true });
  }
  const state: GameState = {
    config: cfg,
    tick: 0,
    phase: 'countdown',
    countdown: t.countdown,
    timeLeft: t.total,
    inset: 0,
    snakes: [],
    pickups: [],
    tunnels,
    result: null,
    rng: 0,
  };
  const L = cfg.startLength;
  for (const p of cfg.players) {
    const sn: Snake = {
      id: p.id,
      name: p.name,
      body: [],
      dir: 1,
      turnQueue: [],
      alive: true,
      livesLeft: cfg.respawns,
      respawnIn: 0,
      invulnerable: 0,
      pendingGrowth: 0,
      hunger: 0,
      effects: [],
      kills: 0,
      peakLength: L,
      deaths: 0,
      outAt: -1,
    };
    state.snakes.push(sn);
    const spot = initialSpot(state, p.id, L) ?? findSpawn(state, rng, L);
    if (spot) {
      sn.body = spot.body;
      sn.dir = spot.dir;
    } else {
      // Board too crowded to place anyone sensibly (tiny grids): start dead, respawn will retry.
      sn.alive = false;
      sn.respawnIn = 1;
      sn.livesLeft++;
    }
  }
  spawnFood(state, rng, Infinity);
  state.rng = rng.state;
  return state;
}

/** Fixed rotationally symmetric start layout; null if it does not fit. */
function initialSpot(state: GameState, id: PlayerId, L: number): { body: number[]; dir: Dir } | null {
  const { width: w, height: h } = state.config;
  const qx = Math.floor(w / 4);
  const qy = Math.floor(h / 4);
  const layout: [number, number, Dir][] = [
    [qx, qy, 1],
    [w - 1 - qx, h - 1 - qy, 3],
    [w - 1 - qx, qy, 2],
    [qx, h - 1 - qy, 0],
  ];
  const [hx, hy, dir] = layout[id]!;
  const body: number[] = [];
  const occ = occupancy(state);
  for (let i = 0; i < L; i++) {
    const x = hx - DX[dir]! * i;
    const y = hy - DY[dir]! * i;
    if (ringOf(w, h, x, y) <= state.inset + 1) return null;
    const c = y * w + x;
    if (occ[c]) return null;
    body.push(c);
  }
  return { body, dir };
}

// ---------------------------------------------------------------------------------------------
// Helpers

function cloneState(s: GameState): GameState {
  return {
    config: { ...s.config, players: s.config.players.map((p) => ({ ...p })) },
    tick: s.tick,
    phase: s.phase,
    countdown: s.countdown,
    timeLeft: s.timeLeft,
    inset: s.inset,
    snakes: s.snakes.map((sn) => ({
      ...sn,
      body: sn.body.slice(),
      turnQueue: sn.turnQueue.slice(),
      effects: sn.effects.map((e) => ({ ...e })),
    })),
    pickups: s.pickups.map((p) => ({ ...p })),
    tunnels: s.tunnels.map((t) => ({ ...t })),
    result: s.result ? { ...s.result, ranking: s.result.ranking.slice() } : null,
    rng: s.rng,
  };
}

/** 1 for every cell covered by a living snake body. */
function occupancy(s: GameState): Uint8Array {
  const occ = new Uint8Array(s.config.width * s.config.height);
  for (const sn of s.snakes) if (sn.alive) for (const c of sn.body) occ[c] = 1;
  return occ;
}

function pickupAt(s: GameState, cell: number): number {
  for (let i = 0; i < s.pickups.length; i++) if (s.pickups[i]!.cell === cell) return i;
  return -1;
}

function isGap(s: GameState, cell: number): boolean {
  for (const t of s.tunnels) if (t.a === cell || t.b === cell) return true;
  return false;
}

/** Random free interior cell for a pickup, avoiding the next ring when it is about to close. */
function freeCell(s: GameState, rng: Rng, occ: Uint8Array): number {
  const { width: w, height: h } = s.config;
  const soon = ticksUntilShrink(s);
  const minRing = s.inset + (soon !== null && soon <= 3 * s.config.tickRate ? 2 : 1);
  for (let i = 0; i < 40; i++) {
    const x = rng.int(1, w - 2);
    const y = rng.int(1, h - 2);
    if (ringOf(w, h, x, y) < minRing) continue;
    const c = y * w + x;
    if (occ[c] || pickupAt(s, c) >= 0) continue;
    return c;
  }
  return -1;
}

function foodTarget(s: GameState): number {
  const inGame = s.snakes.filter((sn) => !isOut(sn)).length;
  return T.FOOD_BASE + T.FOOD_PER_SNAKE * Math.max(1, inGame);
}

function spawnFood(s: GameState, rng: Rng, maxNew: number): void {
  const target = foodTarget(s);
  let food = 0;
  for (const p of s.pickups) if (p.kind === 'food' || p.kind === 'bigfood') food++;
  if (food >= target) return;
  const occ = occupancy(s);
  for (let n = 0; food < target && n < maxNew && s.pickups.length < T.MAX_PICKUPS; n++) {
    const c = freeCell(s, rng, occ);
    if (c < 0) break;
    s.pickups.push({ cell: c, kind: rng.next() < T.BIGFOOD_CHANCE ? 'bigfood' : 'food' });
    food++;
  }
}

function randomPower(rng: Rng): PowerKind {
  const entries = Object.entries(T.POWERUP_WEIGHTS) as [PowerKind, number][];
  let total = 0;
  for (const [, wgt] of entries) total += wgt;
  let r = rng.next() * total;
  for (const [k, wgt] of entries) {
    r -= wgt;
    if (r < 0) return k;
  }
  return entries[0]![0];
}

/**
 * Safe spawn search: straight body of length L on free interior cells, with clear cells ahead and
 * as far as possible from other heads. Deterministic given the rng.
 */
export function findSpawn(s: GameState, rng: Rng, L: number): { body: number[]; dir: Dir } | null {
  const { width: w, height: h } = s.config;
  const occ = occupancy(s);
  for (const p of s.pickups) occ[p.cell] = 1; // don't spawn on top of pickups
  const soon = ticksUntilShrink(s);
  const minRing = s.inset + (soon !== null && soon <= 5 * s.config.tickRate ? 2 : 1);
  const heads: number[] = [];
  for (const sn of s.snakes) if (sn.alive && sn.body.length) heads.push(sn.body[0]!);
  let best: { body: number[]; dir: Dir } | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < T.SPAWN_TRIES; i++) {
    const hx = rng.int(1, w - 2);
    const hy = rng.int(1, h - 2);
    const dir = rng.int(0, 3) as Dir;
    const body: number[] = [];
    let ok = true;
    for (let k = 0; k < L && ok; k++) {
      const x = hx - DX[dir]! * k;
      const y = hy - DY[dir]! * k;
      if (x < 0 || y < 0 || x >= w || y >= h || ringOf(w, h, x, y) < minRing || occ[y * w + x]) ok = false;
      else body.push(y * w + x);
    }
    if (!ok) continue;
    let ahead = 0;
    for (let k = 1; k <= T.SPAWN_SCAN_AHEAD; k++) {
      const x = hx + DX[dir]! * k;
      const y = hy + DY[dir]! * k;
      if (x < 0 || y < 0 || x >= w || y >= h || ringOf(w, h, x, y) < minRing || occ[y * w + x]) break;
      ahead++;
    }
    // Prefer long clear runs; on a crowded/shrunk board accept what fits (fallback keeps >= 3).
    if (ahead < Math.min(T.SPAWN_CLEAR_AHEAD, 3 + Math.max(0, Math.floor((Math.min(w, h) - 2 * (minRing + 1)) / 2)))) continue;
    let minD = 30;
    for (const hc of heads) {
      const d = Math.abs((hc % w) - hx) + Math.abs(Math.floor(hc / w) - hy);
      if (d < minD) minD = d;
    }
    const score = (minD >= T.SPAWN_HEAD_DISTANCE ? 100 : 0) + minD + 2 * ahead;
    if (score > bestScore) {
      bestScore = score;
      best = { body, dir };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Step

interface Ctx {
  s: GameState;
  rng: Rng;
  events: GameEvent[];
  t: ReturnType<typeof ticksFor>;
  ate: Set<PlayerId>;
  /** Snakes that died this tick (their respawn countdown starts next tick). */
  died: Set<PlayerId>;
}

function applyInputs(s: GameState, inputs: Inputs): void {
  if (!inputs || typeof inputs !== 'object') return;
  for (const sn of s.snakes) {
    if (!sn.alive) continue;
    const list = (inputs as Record<number, unknown>)[sn.id];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length && i < 8; i++) {
      const d = list[i];
      if (d !== 0 && d !== 1 && d !== 2 && d !== 3) continue;
      const last = sn.turnQueue.length ? sn.turnQueue[sn.turnQueue.length - 1]! : sn.dir;
      if (d === last || d === opposite(last)) continue;
      if (sn.turnQueue.length < 2) sn.turnQueue.push(d);
    }
  }
}

export function step(prev: GameState, inputs: Inputs): StepResult {
  const events: GameEvent[] = [];
  const s = cloneState(prev);
  if (s.phase === 'over') return { state: s, events };
  const rng = createRng(s.rng);
  const ctx: Ctx = { s, rng, events, t: ticksFor(s.config), ate: new Set(), died: new Set() };
  const rate = s.config.tickRate;
  s.tick++;
  applyInputs(s, inputs);

  if (s.phase === 'countdown') {
    const before = Math.ceil(s.countdown / rate);
    if (s.countdown === ctx.t.countdown) events.push({ type: 'countdown', n: before });
    s.countdown = Math.max(0, s.countdown - 1);
    if (s.countdown === 0) {
      s.phase = 'playing';
      events.push({ type: 'start' });
    } else {
      const n = Math.ceil(s.countdown / rate);
      if (n !== before) events.push({ type: 'countdown', n });
    }
    s.rng = rng.state;
    return { state: s, events };
  }

  // Movement: speed snakes get an extra sub-step first.
  const fast = s.snakes.filter((sn) => sn.alive && hasEffect(sn, 'speed'));
  if (fast.length) moveSubstep(ctx, fast);
  moveSubstep(
    ctx,
    s.snakes.filter((sn) => sn.alive),
  );
  magnetPull(ctx);
  hunger(ctx);
  for (const sn of s.snakes) {
    if (!sn.alive) continue;
    if (sn.invulnerable > 0) sn.invulnerable--;
    for (const e of sn.effects) e.ticksLeft--;
    sn.effects = sn.effects.filter((e) => e.ticksLeft > 0);
  }
  s.timeLeft = Math.max(0, s.timeLeft - 1);
  arenaShrink(ctx);
  respawns(ctx);
  updatePickups(ctx);
  for (const sn of s.snakes) if (sn.body.length > sn.peakLength) sn.peakLength = sn.body.length;
  checkEnd(ctx);
  s.rng = rng.state;
  return { state: s, events };
}

interface Plan {
  sn: Snake;
  oldBody: number[];
  head: number;
  newBody: number[];
  growthLeft: number;
  pickup: number; // index into pickups or -1
  cause: Extract<GameEvent, { type: 'death' }>['cause'] | null;
  killer?: PlayerId;
  tunnel?: { from: number; to: number };
}

function moveSubstep(ctx: Ctx, movers: Snake[]): void {
  const { s } = ctx;
  const { width: w, height: h } = s.config;
  const plans: Plan[] = [];
  const planOf = new Map<PlayerId, Plan>();
  for (const sn of movers) {
    if (sn.turnQueue.length) sn.dir = sn.turnQueue.shift()!;
    const old = sn.body[0]!;
    const head = moveCell(s, old, sn.dir);
    const plan: Plan = { sn, oldBody: sn.body, head, newBody: sn.body, growthLeft: sn.pendingGrowth, pickup: -1, cause: null };
    if (head < 0 || isWallCell(s, head)) {
      plan.cause = head >= 0 && ringOfCell(s, head) > 0 ? 'arena' : 'wall';
    } else {
      const nx = (old % w) + DX[sn.dir]!;
      const ny = Math.floor(old / w) + DY[sn.dir]!;
      if (ny * w + nx !== head || nx < 0 || nx >= w || ny < 0 || ny >= h) plan.tunnel = { from: ny * w + nx, to: head };
      plan.pickup = pickupAt(s, head);
    }
    let growth = sn.pendingGrowth;
    if (plan.pickup >= 0) {
      const k = s.pickups[plan.pickup]!.kind;
      if (k === 'food') growth += T.FOOD_GROWTH;
      else if (k === 'bigfood') growth += T.BIGFOOD_GROWTH;
    }
    const nb = [head >= 0 ? head : old, ...sn.body];
    if (growth > 0) growth--;
    else nb.pop();
    plan.newBody = nb;
    plan.growthLeft = growth;
    plans.push(plan);
    planOf.set(sn.id, plan);
  }

  // Collisions against everyone's positions after this sub-step (simultaneous movement).
  for (const p of plans) {
    if (p.cause) continue;
    const me = p.sn;
    const phased = isPhased(me);
    if (!phased && p.newBody.indexOf(p.head, 1) >= 0) {
      p.cause = 'self';
      continue;
    }
    if (phased) continue;
    for (const other of s.snakes) {
      if (other === me || !other.alive || other.invulnerable > 0) continue;
      const op = planOf.get(other.id);
      const body = op ? op.newBody : other.body;
      if (body[0] === p.head) {
        p.cause = op ? 'head-on' : 'snake';
        p.killer = other.id;
        break;
      }
      if (body.indexOf(p.head, 1) >= 0) {
        // Two heads swapping cells pass "through" each other: treat as head-on.
        const swap = op && op.head === me.body[0] && p.head === other.body[0];
        p.cause = swap ? 'head-on' : 'snake';
        p.killer = other.id;
        break;
      }
    }
  }

  // Apply survivors.
  const eaten = new Set<number>();
  const shrinkers: Snake[] = [];
  for (const p of plans) {
    if (p.cause) continue;
    const sn = p.sn;
    sn.body = p.newBody;
    sn.pendingGrowth = p.growthLeft;
    if (p.tunnel) ctx.events.push({ type: 'tunnel', id: sn.id, from: p.tunnel.from, to: p.tunnel.to });
    if (p.pickup >= 0 && !eaten.has(p.pickup)) {
      eaten.add(p.pickup);
      const pk = s.pickups[p.pickup]!;
      if (pk.kind === 'food' || pk.kind === 'bigfood') {
        ctx.ate.add(sn.id);
        sn.hunger = 0;
        ctx.events.push({ type: 'eat', id: sn.id, cell: pk.cell, kind: pk.kind });
      } else {
        ctx.events.push({ type: 'power', id: sn.id, kind: pk.kind });
        if (pk.kind === 'shrink') shrinkers.push(sn);
        else {
          const dur = ctx.t[pk.kind];
          const e = sn.effects.find((x) => x.kind === pk.kind);
          if (e) e.ticksLeft = dur;
          else sn.effects.push({ kind: pk.kind, ticksLeft: dur });
        }
      }
    }
  }
  if (eaten.size) s.pickups = s.pickups.filter((_, i) => !eaten.has(i));
  for (const src of shrinkers) {
    for (const sn of s.snakes) {
      if (sn === src || !sn.alive || planOf.get(sn.id)?.cause) continue;
      const len = sn.body.length;
      const keep = Math.max(Math.min(len, T.SHRINK_MIN_KEEP), Math.ceil(len * (1 - T.SHRINK_FRACTION)));
      sn.body.length = keep;
      sn.pendingGrowth = 0;
    }
  }

  // Deaths (after survivors moved so dropped food avoids their new bodies).
  for (const p of plans) {
    if (!p.cause) continue;
    const killerPlan = p.killer !== undefined ? planOf.get(p.killer) : undefined;
    const killerSurvived = p.killer !== undefined && (!killerPlan || !killerPlan.cause);
    if (p.killer !== undefined && killerSurvived && (p.cause === 'snake' || p.cause === 'head-on')) {
      s.snakes.find((x) => x.id === p.killer)!.kills++;
    }
    kill(ctx, p.sn, p.cause, p.head >= 0 ? p.head : p.oldBody[0]!, p.killer, p.oldBody);
  }
}

function kill(
  ctx: Ctx,
  sn: Snake,
  cause: Extract<GameEvent, { type: 'death' }>['cause'],
  cell: number,
  killer: PlayerId | undefined,
  dropBody: number[],
): void {
  const { s } = ctx;
  ctx.events.push(killer !== undefined ? { type: 'death', id: sn.id, cell, cause, killer } : { type: 'death', id: sn.id, cell, cause });
  sn.alive = false;
  sn.body = [];
  ctx.died.add(sn.id);
  const occ = occupancy(s);
  for (let i = 0; i < dropBody.length && s.pickups.length < T.MAX_PICKUPS; i += T.DEATH_DROP_EVERY) {
    const c = dropBody[i]!;
    if (occ[c] || isWallCell(s, c) || isGap(s, c) || pickupAt(s, c) >= 0) continue;
    s.pickups.push({ cell: c, kind: 'food' });
  }
  sn.turnQueue = [];
  sn.effects = [];
  sn.pendingGrowth = 0;
  sn.hunger = 0;
  sn.invulnerable = 0;
  sn.deaths++;
  if (sn.livesLeft > 0) sn.respawnIn = ctx.t.respawn;
  else {
    sn.respawnIn = 0;
    sn.outAt = s.tick;
    ctx.events.push({ type: 'out', id: sn.id });
  }
}

function magnetPull(ctx: Ctx): void {
  const { s } = ctx;
  const magnets = s.snakes.filter((sn) => sn.alive && hasEffect(sn, 'magnet'));
  if (!magnets.length) return;
  const { width: w } = s.config;
  const occ = occupancy(s);
  const moved = new Set<Pickup>();
  const eaten = new Set<Pickup>();
  for (const sn of magnets) {
    if (!sn.alive) continue;
    const head = sn.body[0]!;
    const hx = head % w;
    const hy = Math.floor(head / w);
    for (const p of s.pickups) {
      if ((p.kind !== 'food' && p.kind !== 'bigfood') || moved.has(p) || eaten.has(p)) continue;
      const px = p.cell % w;
      const py = Math.floor(p.cell / w);
      const dx = hx - px;
      const dy = hy - py;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > T.MAGNET_RADIUS || (dx === 0 && dy === 0)) continue;
      const target = Math.abs(dx) >= Math.abs(dy) ? py * w + px + Math.sign(dx) : (py + Math.sign(dy)) * w + px;
      if (target === head) {
        eaten.add(p);
        sn.pendingGrowth += p.kind === 'bigfood' ? T.BIGFOOD_GROWTH : T.FOOD_GROWTH;
        sn.hunger = 0;
        ctx.ate.add(sn.id);
        ctx.events.push({ type: 'eat', id: sn.id, cell: target, kind: p.kind });
        continue;
      }
      if (occ[target] || isWallCell(s, target) || isGap(s, target) || pickupAt(s, target) >= 0) continue;
      p.cell = target;
      moved.add(p);
    }
  }
  if (eaten.size) s.pickups = s.pickups.filter((p) => !eaten.has(p));
}

function hunger(ctx: Ctx): void {
  const { s, t } = ctx;
  for (const sn of s.snakes) {
    if (!sn.alive) continue;
    if (ctx.ate.has(sn.id)) {
      sn.hunger = 0;
      continue;
    }
    sn.hunger++;
    if (sn.hunger >= t.hungerStart && (sn.hunger - t.hungerStart) % t.hungerInterval === 0) {
      if (sn.pendingGrowth > 0) sn.pendingGrowth--;
      else sn.body.pop();
      if (sn.body.length < T.MIN_LENGTH) kill(ctx, sn, 'starved', sn.body[0] ?? 0, undefined, sn.body.slice());
    }
  }
}

function arenaShrink(ctx: Ctx): void {
  const { s, t } = ctx;
  if (!s.config.shrinkingArena || s.inset >= maxInset(s.config)) return;
  const elapsed = t.total - s.timeLeft;
  if (elapsed < t.shrinkStart || (elapsed - t.shrinkStart) % t.ringInterval !== 0) return;
  s.inset++;
  ctx.events.push({ type: 'shrink-arena', inset: s.inset });
  for (const tn of s.tunnels) tn.open = false;
  s.pickups = s.pickups.filter((p) => !isWallCell(s, p.cell));
  for (const sn of s.snakes) {
    if (!sn.alive) continue;
    const cut = sn.body.findIndex((c) => isWallCell(s, c));
    if (cut < 0) continue;
    if (cut < T.MIN_LENGTH) {
      const keep = sn.body.filter((c) => !isWallCell(s, c));
      kill(ctx, sn, 'arena', sn.body[0]!, undefined, keep);
    } else {
      sn.body.length = cut;
      sn.pendingGrowth = 0;
    }
  }
}

function respawns(ctx: Ctx): void {
  const { s, rng, t } = ctx;
  for (const sn of s.snakes) {
    if (sn.alive || sn.respawnIn <= 0 || ctx.died.has(sn.id)) continue;
    sn.respawnIn--;
    if (sn.respawnIn > 0) continue;
    const spot = findSpawn(s, rng, s.config.startLength);
    if (!spot) {
      sn.respawnIn = 1;
      continue;
    }
    sn.livesLeft = Math.max(0, sn.livesLeft - 1);
    sn.alive = true;
    sn.body = spot.body;
    sn.dir = spot.dir;
    sn.turnQueue = [];
    sn.invulnerable = t.invulnerable;
    sn.hunger = 0;
    sn.pendingGrowth = 0;
    ctx.events.push({ type: 'respawn', id: sn.id });
  }
}

function updatePickups(ctx: Ctx): void {
  const { s, rng, t } = ctx;
  let powers = 0;
  for (const p of s.pickups) {
    if (p.ttl !== undefined) {
      p.ttl--;
      if (p.ttl > 0) powers++;
    }
  }
  s.pickups = s.pickups.filter((p) => p.ttl === undefined || p.ttl > 0);
  spawnFood(s, rng, T.FOOD_SPAWN_PER_TICK);
  if (s.config.powerUps && powers < T.POWERUP_MAX && s.pickups.length < T.MAX_PICKUPS && rng.next() < 1 / t.powerInterval) {
    const c = freeCell(s, rng, occupancy(s));
    if (c >= 0) s.pickups.push({ cell: c, kind: randomPower(rng), ttl: t.powerTtl });
  }
}

// ---------------------------------------------------------------------------------------------
// End of match

function rank(s: GameState, reason: EndReason): MatchResult {
  const order = new Map(s.config.players.map((p, i) => [p.id, i] as const));
  type Key = number[];
  const key = (sn: Snake): Key => {
    const tail = [sn.kills, -order.get(sn.id)!];
    if (reason === 'all-out') return [sn.peakLength, ...tail];
    if (reason === 'last-alive') return [isOut(sn) ? 0 : 1, sn.outAt, sn.peakLength, ...tail];
    // time
    return [sn.alive ? 1 : 0, sn.alive ? sn.body.length : 0, isOut(sn) ? 0 : 1, sn.outAt, sn.peakLength, ...tail];
  };
  const keys = new Map(s.snakes.map((sn) => [sn.id, key(sn)] as const));
  const ranking = s.snakes
    .map((sn) => sn.id)
    .sort((a, b) => {
      const ka = keys.get(a)!;
      const kb = keys.get(b)!;
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i]! - ka[i]!;
      return 0;
    });
  return { winner: ranking.length ? ranking[0]! : null, reason, ranking };
}

function checkEnd(ctx: Ctx): void {
  const { s } = ctx;
  const inGame = s.snakes.filter((sn) => !isOut(sn)).length;
  let result: MatchResult | null = null;
  if (inGame === 0) result = rank(s, 'all-out');
  else if (s.snakes.length >= 2 && inGame === 1) result = rank(s, 'last-alive');
  else if (s.timeLeft <= 0) result = rank(s, 'time');
  if (!result) return;
  s.phase = 'over';
  s.result = result;
  ctx.events.push({ type: 'over', result });
}

