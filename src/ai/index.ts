/**
 * Bot decisions. Pure function of the game state (no Math.random: "mistakes" use a hash of tick/id/rng so
 * matches with bots replay identically).
 *
 * Model: a time-aware flood fill. Every cell gets a window [freeFrom, freeUntil) of move counts during which a
 * head could stand on it: body cells free up as their snakes move on (tail first), closing arena rings stop
 * being usable when they close, walls are never usable. A BFS from each candidate next cell then measures the
 * reachable space and the best reachable pickup. Candidates that keep enough space are "safe"; among those
 * the bot prefers food/power-ups, avoids cells another head could enter (head-on), and on hard tries to
 * shrink opponents' space.
 */
import type { Dir, GameState, PlayerId, Snake } from '../engine/types';
import { hasEffect, isPhased, maxInset, moveCell, ringOf } from '../engine/grid';
import { ticksFor, ticksUntilShrink } from '../engine/rules';
import { HUNGER_START_SEC } from '../engine/tuning';

export type BotLevel = 'easy' | 'normal' | 'hard';

const INF = 0x3fffffff;
/** Extra moves assumed before our own body cells free up in the conservative fill. */
const OWN_GROWTH_MARGIN = 3;

interface Geo {
  key: string;
  n: number;
  /** Neighbour cell for (cell * 4 + dir), -1 off board. Tunnel gaps teleport. */
  nb: Int32Array;
  ring: Int16Array;
  gap: Uint8Array;
}

let geo: Geo | null = null;
let freeFrom = new Int32Array(0);
/** Conservative variant: opponents' bodies never vacate (they might grow). */
let freeFromCons = new Int32Array(0);
let freeUntil = new Int32Array(0);
let seen = new Uint32Array(0);
let queue = new Int32Array(0);
let dist = new Int32Array(0);
let pickVal = new Float32Array(0);
let oppBuf = new Int32Array(0);
let stamp = 1;

function geometry(state: GameState): Geo {
  const { width: w, height: h } = state.config;
  const key = `${w}x${h}:${state.tunnels.map((t) => `${t.a},${t.b},${t.open ? 1 : 0}`).join(';')}`;
  if (geo && geo.key === key) return geo;
  const n = w * h;
  const nb = new Int32Array(n * 4);
  const ring = new Int16Array(n);
  const gap = new Uint8Array(n);
  for (const t of state.tunnels) if (t.open) gap[t.a] = gap[t.b] = 1;
  for (let c = 0; c < n; c++) {
    ring[c] = ringOf(w, h, c % w, Math.floor(c / w));
    for (let d = 0; d < 4; d++) nb[c * 4 + d] = moveCell(state, c, d as Dir);
  }
  if (freeFrom.length < n) {
    freeFrom = new Int32Array(n);
    freeFromCons = new Int32Array(n);
    freeUntil = new Int32Array(n);
    seen = new Uint32Array(n);
    queue = new Int32Array(n);
    dist = new Int32Array(n);
    pickVal = new Float32Array(n);
    oppBuf = new Int32Array(n);
  }
  geo = { key, n, nb, ring, gap };
  return geo;
}

/** Deterministic pseudo-random in [0,1) from the tick, bot id and engine rng. */
function hash01(state: GameState, id: number, salt: number): number {
  let x = (state.tick * 0x9e3779b1) ^ (id * 0x85ebca77) ^ state.rng ^ (salt * 0xc2b2ae3d);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function nextStamp(): number {
  stamp++;
  if (stamp >= 0xffffffff) {
    seen.fill(0);
    stamp = 1;
  }
  return stamp;
}

interface Fill {
  area: number;
  food: number; // best value / distance of a reachable pickup
}

/** Time-aware BFS from `start` (reached at move `d0`). `cap` stops early once that many cells are found. */
function fill(
  g: Geo,
  start: number,
  cap: number,
  oppDist: Int32Array | null,
  contestFactor: number,
  from: Int32Array = freeFrom,
  d0 = 1,
): Fill {
  const st = nextStamp();
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  seen[start] = st;
  dist[start] = d0;
  let area = 0;
  let food = 0;
  while (head < tail) {
    const u = queue[head++]!;
    const du = dist[u]!;
    area++;
    const pv = pickVal[u]!;
    if (pv > 0) {
      let v = pv / du;
      if (oppDist && oppDist[u]! < du) v *= contestFactor;
      if (v > food) food = v;
    }
    if (area >= cap) break;
    const nd = du + 1;
    const base = u * 4;
    for (let k = 0; k < 4; k++) {
      const v = g.nb[base + k]!;
      if (v < 0 || seen[v] === st) continue;
      if (from[v]! > nd || nd >= freeUntil[v]!) continue;
      seen[v] = st;
      dist[v] = nd;
      queue[tail++] = v;
    }
  }
  return { area, food };
}

function passableAt(c: number, d: number): boolean {
  return c >= 0 && freeFrom[c]! <= d && d < freeUntil[c]!;
}

/**
 * Pick a direction for bot `id`: the new direction to turn to, or null to keep going straight.
 * Cheap enough to call every tick for every bot (well under 1 ms on 40x40).
 */
export function botTurn(state: GameState, id: PlayerId, level: BotLevel): Dir | null {
  if (state.phase !== 'playing') return null;
  const me = state.snakes.find((s) => s.id === id);
  if (!me || !me.alive || me.body.length === 0) return null;
  if (me.turnQueue.length) return null; // a decision is already pending
  const g = geometry(state);
  const { width: w } = state.config;
  const n = g.n;
  const myLen = me.body.length;

  // Easy bots react late sometimes.
  if (level === 'easy' && hash01(state, id, 1) < 0.07) return null;

  // --- Cell windows ----------------------------------------------------------------------------
  freeFrom.fill(0, 0, n);
  freeUntil.fill(INF, 0, n);
  const inset = state.inset;
  const soon = ticksUntilShrink(state);
  const interval = ticksFor(state.config).ringInterval;
  const maxIn = maxInset(state.config);
  const speedMul = hasEffect(me, 'speed') ? 2 : 1;
  for (let c = 0; c < n; c++) {
    const r = g.ring[c]!;
    if (r <= inset && !(r === 0 && g.gap[c])) freeUntil[c] = 0;
    else if (soon !== null) {
      // Ring (inset + j) closes after soon + (j - 1) * interval ticks. Open tunnel gaps close with ring 1.
      const j = r === 0 ? 1 : r - inset;
      if (j >= 1 && inset + j <= maxIn) freeUntil[c] = (soon + (j - 1) * interval) * speedMul;
    }
  }
  const myPhase = isPhased(me) ? Math.max(me.invulnerable, ...me.effects.filter((e) => e.kind === 'ghost').map((e) => e.ticksLeft)) : 0;
  for (const s of state.snakes) {
    if (!s.alive) continue;
    const L = s.body.length;
    const mul = s === me ? 1 : speedMul;
    for (let i = 0; i < L; i++) {
      const c = s.body[i]!;
      const vac = (L - i + s.pendingGrowth) * mul;
      if (myPhase * speedMul >= vac) continue;
      if (vac > freeFrom[c]!) freeFrom[c] = vac;
    }
  }
  freeFromCons.set(freeFrom.subarray(0, n));
  for (const s of state.snakes) {
    if (!s.alive) continue;
    for (let i = 0; i < s.body.length; i++) {
      const c = s.body[i]!;
      if (freeFrom[c]! <= 0) continue;
      // Opponents may grow at any time; we may eat on the way, so our own tail frees a little later too.
      freeFromCons[c] = s === me ? freeFrom[c]! + OWN_GROWTH_MARGIN : INF;
    }
  }

  // --- Pickups ---------------------------------------------------------------------------------
  const hungerStart = HUNGER_START_SEC * state.config.tickRate;
  const urgency = 1 + Math.min(3, (me.hunger / hungerStart) * 2);
  const touched: number[] = [];
  for (const p of state.pickups) {
    let v: number;
    switch (p.kind) {
      case 'food':
        v = 1;
        break;
      case 'bigfood':
        v = 2.5;
        break;
      case 'shrink':
        v = level === 'easy' ? 0.5 : 2;
        break;
      case 'speed':
        v = level === 'hard' ? 0.6 : 0.8;
        break;
      default:
        v = 1.2;
    }
    if (p.kind === 'food' || p.kind === 'bigfood') v *= urgency;
    pickVal[p.cell] = Math.max(pickVal[p.cell]!, v);
    touched.push(p.cell);
  }

  // Opponents: head-on danger cells and Manhattan distance to pickups (contested food).
  const others = state.snakes.filter((s) => s !== me && s.alive && s.body.length > 0);
  const danger = new Set<number>();
  if (!isPhased(me)) {
    for (const o of others) {
      if (o.invulnerable > 0) continue;
      for (let d = 0; d < 4; d++) {
        if (d === ((o.dir + 2) & 3)) continue;
        const c = g.nb[o.body[0]! * 4 + d]!;
        if (c >= 0) danger.add(c);
      }
    }
  }
  let oppDist: Int32Array | null = null;
  if (level !== 'easy' && others.length && touched.length) {
    oppDist = oppBuf;
    for (const c of touched) {
      let best = INF;
      const cx = c % w;
      const cy = Math.floor(c / w);
      for (const o of others) {
        const h = o.body[0]!;
        const dd = Math.abs((h % w) - cx) + Math.abs(Math.floor(h / w) - cy);
        if (dd < best) best = dd;
      }
      oppDist[c] = best;
    }
  }

  // --- Score candidates ------------------------------------------------------------------------
  const head = me.body[0]!;
  const dir = me.dir;
  const cands: Dir[] = [dir, ((dir + 1) & 3) as Dir, ((dir + 3) & 3) as Dir];
  const need = level === 'easy' ? Math.min(myLen, 4) : level === 'normal' ? myLen + 2 : myLen + 4;
  const fullCap = Math.max(need * 3, 120);
  let bestDir: Dir = dir;
  let bestScore = -Infinity;
  for (const d of cands) {
    const c1 = g.nb[head * 4 + d]!;
    // A speed snake makes two moves this tick in the chosen direction.
    const c = speedMul === 2 && passableAt(c1, 1) ? g.nb[c1 * 4 + d]! : c1;
    let score: number;
    if (!passableAt(c1, 1) || !passableAt(c, speedMul)) {
      score = -1e9;
    } else {
      const f = fill(g, c, level === 'easy' ? 400 : n, oppDist, 0.35, freeFrom, speedMul);
      if (c !== c1 && pickVal[c1]! > f.food) f.food = pickVal[c1]!;
      const cons = level === 'easy' ? f : fill(g, c, fullCap, null, 1, freeFromCons, speedMul);
      const safe = f.area >= need;
      const consSafe = cons.area >= need;
      score = consSafe ? 2e6 : safe ? 1e6 + cons.area * 1000 : f.area * 1000;
      score += f.food * 1000;
      score += Math.min(cons.area, fullCap) * 3;
      // Don't linger in a ring that is about to close.
      if (level !== 'easy' && freeUntil[c]! < INF && freeUntil[c]! - speedMul < 15 * speedMul) score -= 5000;
      if (danger.has(c1) || danger.has(c)) score -= level === 'easy' ? 2e4 : 8e5;
      if (level === 'hard' && safe) score += cutOffBonus(g, state, c, others);
      if (level === 'easy') score += (hash01(state, id, 10 + d) - 0.5) * 60;
    }
    if (d === dir) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestDir = d;
    }
  }

  for (const c of touched) pickVal[c] = 0;
  return bestDir === dir ? null : bestDir;
}

/** Hard bots: reward moves that leave a nearby opponent little room. */
function cutOffBonus(g: Geo, state: GameState, c: number, others: Snake[]): number {
  const w = state.config.width;
  const cx = c % w;
  const cy = Math.floor(c / w);
  const saved = freeFrom[c]!;
  freeFrom[c] = INF; // our new head blocks this cell
  let bonus = 0;
  for (const o of others) {
    if (o.invulnerable > 0 || isPhased(o)) continue;
    const h = o.body[0]!;
    if (Math.abs((h % w) - cx) + Math.abs(Math.floor(h / w) - cy) > 6) continue;
    const cap = o.body.length + 20;
    let bestArea = 0;
    for (let d = 0; d < 4; d++) {
      if (d === ((o.dir + 2) & 3)) continue;
      const oc = g.nb[h * 4 + d]!;
      if (!passableAt(oc, 1)) continue;
      const a = fill(g, oc, cap, null, 1).area;
      if (a > bestArea) bestArea = a;
      if (bestArea >= cap) break;
    }
    if (bestArea < o.body.length + 2) bonus += 3e5;
    else bonus += (cap - bestArea) * 40;
  }
  freeFrom[c] = saved;
  return bonus;
}
