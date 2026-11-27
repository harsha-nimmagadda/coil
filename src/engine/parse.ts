/** Strict structural validation of untrusted wire data (GameState snapshots from the host). */
import type { Dir, Effect, GameState, MatchConfig, MatchResult, Phase, Pickup, PickupKind, PlayerId, Snake, Tunnel } from './types';
import * as T from './tuning';
import { maxInset } from './grid';

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isBool = (v: unknown): v is boolean => v === true || v === false;
const isDir = (v: unknown): v is Dir => v === 0 || v === 1 || v === 2 || v === 3;
const isId = (v: unknown): v is PlayerId => v === 0 || v === 1 || v === 2 || v === 3;
const isName = (v: unknown): v is string => typeof v === 'string' && v.length <= T.MAX_NAME_LENGTH;

const PHASES: readonly Phase[] = ['countdown', 'playing', 'over'];
const PICKUPS: readonly PickupKind[] = ['food', 'bigfood', 'speed', 'ghost', 'magnet', 'shrink'];
const EFFECTS: readonly Effect['kind'][] = ['speed', 'ghost', 'magnet'];
const REASONS: readonly MatchResult['reason'][] = ['time', 'last-alive', 'all-out'];
const BIG = 10_000_000;

function parseConfig(x: unknown): MatchConfig | null {
  if (!isObj(x)) return null;
  const c = x;
  if (!isInt(c.width, T.MIN_GRID, T.MAX_GRID) || !isInt(c.height, T.MIN_GRID, T.MAX_GRID)) return null;
  if (!isInt(c.tickRate, 1, T.MAX_TICK_RATE) || !isInt(c.timeLimitSec, T.MIN_TIME_LIMIT_SEC, T.MAX_TIME_LIMIT_SEC)) return null;
  if (!isInt(c.respawns, 0, T.MAX_RESPAWNS) || !isInt(c.startLength, T.MIN_LENGTH, T.MAX_START_LENGTH)) return null;
  if (!isBool(c.powerUps) || !isBool(c.shrinkingArena) || !isBool(c.tunnels)) return null;
  if (!isInt(c.seed, 0, 0xffffffff)) return null;
  if (!Array.isArray(c.players) || c.players.length < 1 || c.players.length > 4) return null;
  const players: MatchConfig['players'] = [];
  const seen = new Set<number>();
  for (const p of c.players) {
    if (!isObj(p) || !isId(p.id) || !isName(p.name) || seen.has(p.id)) return null;
    seen.add(p.id);
    players.push({ id: p.id, name: p.name });
  }
  return {
    width: c.width,
    height: c.height,
    tickRate: c.tickRate,
    timeLimitSec: c.timeLimitSec,
    respawns: c.respawns,
    startLength: c.startLength,
    powerUps: c.powerUps,
    shrinkingArena: c.shrinkingArena,
    tunnels: c.tunnels,
    players,
    seed: c.seed,
  };
}

function parseSnake(x: unknown, cfg: MatchConfig, expect: { id: PlayerId; name: string }): Snake | null {
  if (!isObj(x)) return null;
  const n = cfg.width * cfg.height;
  if (x.id !== expect.id || x.name !== expect.name) return null;
  if (!Array.isArray(x.body) || x.body.length > n || !x.body.every((c) => isInt(c, 0, n - 1))) return null;
  if (!isDir(x.dir)) return null;
  if (!Array.isArray(x.turnQueue) || x.turnQueue.length > 2 || !x.turnQueue.every(isDir)) return null;
  if (!isBool(x.alive)) return null;
  if (x.alive !== x.body.length > 0) return null;
  if (!isInt(x.livesLeft, 0, T.MAX_RESPAWNS + 1)) return null;
  if (!isInt(x.respawnIn, 0, 100_000) || !isInt(x.invulnerable, 0, 100_000)) return null;
  if (!isInt(x.pendingGrowth, 0, n) || !isInt(x.hunger, 0, BIG)) return null;
  if (!Array.isArray(x.effects) || x.effects.length > EFFECTS.length) return null;
  const effects: Effect[] = [];
  for (const e of x.effects) {
    if (!isObj(e) || !EFFECTS.includes(e.kind as Effect['kind']) || !isInt(e.ticksLeft, 0, 100_000)) return null;
    effects.push({ kind: e.kind as Effect['kind'], ticksLeft: e.ticksLeft });
  }
  if (!isInt(x.kills, 0, 100_000) || !isInt(x.peakLength, 0, n) || !isInt(x.deaths, 0, 100_000)) return null;
  if (!isInt(x.outAt, -1, BIG)) return null;
  return {
    id: expect.id,
    name: expect.name,
    body: x.body.slice() as number[],
    dir: x.dir,
    turnQueue: x.turnQueue.slice() as Dir[],
    alive: x.alive,
    livesLeft: x.livesLeft,
    respawnIn: x.respawnIn,
    invulnerable: x.invulnerable,
    pendingGrowth: x.pendingGrowth,
    hunger: x.hunger,
    effects,
    kills: x.kills,
    peakLength: x.peakLength,
    deaths: x.deaths,
    outAt: x.outAt,
  };
}

/** Validate and copy an untrusted GameState. Returns null for anything malformed or out of range. */
export function parseState(x: unknown): GameState | null {
  if (!isObj(x)) return null;
  const config = parseConfig(x.config);
  if (!config) return null;
  const n = config.width * config.height;
  if (!isInt(x.tick, 0, BIG)) return null;
  if (typeof x.phase !== 'string' || !PHASES.includes(x.phase as Phase)) return null;
  const phase = x.phase as Phase;
  if (!isInt(x.countdown, 0, T.COUNTDOWN_SEC * config.tickRate)) return null;
  if (!isInt(x.timeLeft, 0, config.timeLimitSec * config.tickRate)) return null;
  if (!isInt(x.inset, 0, maxInset(config))) return null;
  if (!isInt(x.rng, 0, 0xffffffff)) return null;

  if (!Array.isArray(x.snakes) || x.snakes.length !== config.players.length) return null;
  const snakes: Snake[] = [];
  for (let i = 0; i < x.snakes.length; i++) {
    const sn = parseSnake(x.snakes[i], config, config.players[i]!);
    if (!sn) return null;
    snakes.push(sn);
  }

  if (!Array.isArray(x.pickups) || x.pickups.length > T.MAX_PICKUPS) return null;
  const pickups: Pickup[] = [];
  for (const p of x.pickups) {
    if (!isObj(p) || !isInt(p.cell, 0, n - 1) || !PICKUPS.includes(p.kind as PickupKind)) return null;
    const pk: Pickup = { cell: p.cell, kind: p.kind as PickupKind };
    if (p.ttl !== undefined) {
      if (!isInt(p.ttl, 0, 100_000)) return null;
      pk.ttl = p.ttl;
    }
    pickups.push(pk);
  }

  if (!Array.isArray(x.tunnels) || x.tunnels.length > 4) return null;
  const tunnels: Tunnel[] = [];
  for (const t of x.tunnels) {
    if (!isObj(t) || !isInt(t.a, 0, n - 1) || !isInt(t.b, 0, n - 1) || !isBool(t.open)) return null;
    tunnels.push({ a: t.a, b: t.b, open: t.open });
  }

  let result: MatchResult | null = null;
  if (x.result !== null) {
    const r = x.result;
    if (!isObj(r)) return null;
    if (!(r.winner === null || isId(r.winner))) return null;
    if (typeof r.reason !== 'string' || !REASONS.includes(r.reason as MatchResult['reason'])) return null;
    if (!Array.isArray(r.ranking) || r.ranking.length > 4 || !r.ranking.every(isId)) return null;
    if (new Set(r.ranking).size !== r.ranking.length) return null;
    result = { winner: r.winner as PlayerId | null, reason: r.reason as MatchResult['reason'], ranking: r.ranking.slice() as PlayerId[] };
  }
  if ((phase === 'over') !== (result !== null)) return null;

  return {
    config,
    tick: x.tick,
    phase,
    countdown: x.countdown,
    timeLeft: x.timeLeft,
    inset: x.inset,
    snakes,
    pickups,
    tunnels,
    result,
    rng: x.rng,
  };
}
