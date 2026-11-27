/**
 * Smooth snake geometry between two snapshots. Pure (no DOM), unit-tested.
 * Coordinates are in cell units with cell centres at +0.5 (so cell (3,4) is the point (3.5, 4.5)).
 */

export interface Pt {
  x: number;
  y: number;
}

export interface SnakeShape {
  /** Polylines head first. More than one when the body passes through a tunnel. */
  runs: Pt[][];
  head: Pt;
}

/** Largest per-tick move count we try to interpolate (speed = 2 per tick, plus a dropped snapshot or two). */
const MAX_SHIFT = 6;

/**
 * How many cells the snake moved from `prev` to `cur`: the k with cur[k..] == prev[0..] (the shared part).
 * 0 when it did not move or the bodies are unrelated (respawn).
 */
export function moveShift(prev: readonly number[], cur: readonly number[]): number {
  if (!prev.length || !cur.length) return 0;
  for (let k = 0; k <= MAX_SHIFT && k < cur.length; k++) {
    const m = Math.min(prev.length, cur.length - k);
    if (m <= 0) break;
    let ok = true;
    for (let i = 0; i < m; i++) {
      if (cur[k + i] !== prev[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return k;
  }
  return 0;
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);

interface Geo {
  w: number;
  h: number;
}

function centre(cell: number, g: Geo): Pt {
  return { x: (cell % g.w) + 0.5, y: Math.floor(cell / g.w) + 0.5 };
}

function adjacent(a: number, b: number, g: Geo): boolean {
  const ax = a % g.w;
  const ay = Math.floor(a / g.w);
  const bx = b % g.w;
  const by = Math.floor(b / g.w);
  return Math.abs(ax - bx) + Math.abs(ay - by) === 1;
}

/** Inward unit normal of a border cell, or null if not on the border. */
function inwardNormal(cell: number, g: Geo): Pt | null {
  const x = cell % g.w;
  const y = Math.floor(cell / g.w);
  if (x === 0) return { x: 1, y: 0 };
  if (x === g.w - 1) return { x: -1, y: 0 };
  if (y === 0) return { x: 0, y: 1 };
  if (y === g.h - 1) return { x: 0, y: -1 };
  return null;
}

/**
 * Pieces of segment i (P[i] -> P[i+1], f in [0,1]). An ordinary segment is one straight piece. A tunnel jump
 * (P[i] = exit gap on the border, P[i+1] = the cell before the entry gap) is two pieces: from the exit gap out to
 * the board edge, then from the edge beyond the entry gap back to P[i+1]. Anything else is a hard break.
 */
interface Piece {
  f0: number;
  f1: number;
  a: Pt;
  b: Pt;
}

function segmentPieces(p: readonly number[], i: number, g: Geo): Piece[] {
  const a = centre(p[i]!, g);
  const b = centre(p[i + 1]!, g);
  if (adjacent(p[i]!, p[i + 1]!, g)) return [{ f0: 0, f1: 1, a, b }];
  const n = inwardNormal(p[i]!, g);
  if (!n) return [];
  const out = { x: a.x - n.x * 0.5, y: a.y - n.y * 0.5 };
  const into = { x: b.x + n.x * 1.5, y: b.y + n.y * 1.5 };
  return [
    { f0: 0, f1: 0.25, a, b: out },
    { f0: 0.25, f1: 1, a: into, b },
  ];
}

function pieceAt(pc: Piece, f: number): Pt {
  const t = pc.f1 === pc.f0 ? 0 : (f - pc.f0) / (pc.f1 - pc.f0);
  return { x: lerp(pc.a.x, pc.b.x, t), y: lerp(pc.a.y, pc.b.y, t) };
}

/** Polylines covering arc positions [s0, s1] along path `p` (arc 0 = p[0], arc 1 = p[1], ...). */
export function samplePath(p: readonly number[], s0: number, s1: number, g: Geo): Pt[][] {
  const runs: Pt[][] = [];
  if (!p.length) return runs;
  const last = p.length - 1;
  s0 = Math.max(0, Math.min(s0, last));
  s1 = Math.max(s0, Math.min(s1, last));
  if (last === 0 || s1 === s0) {
    const i = Math.min(Math.floor(s0), last - 1);
    if (last === 0) return [[centre(p[0]!, g)]];
    const pcs = segmentPieces(p, i, g);
    const f = s0 - i;
    const pc = pcs.find((q) => f >= q.f0 && f <= q.f1);
    return [[pc ? pieceAt(pc, f) : centre(p[i]!, g)]];
  }
  let run: Pt[] = [];
  const end = Math.min(Math.ceil(s1), last);
  for (let i = Math.floor(s0); i < end; i++) {
    const fa = Math.max(s0 - i, 0);
    const fb = Math.min(s1 - i, 1);
    if (fb < fa) continue;
    const pcs = segmentPieces(p, i, g);
    if (!pcs.length) {
      if (run.length) runs.push(run);
      run = [];
      continue;
    }
    pcs.forEach((pc, k) => {
      if (k > 0) {
        if (run.length) runs.push(run);
        run = [];
      }
      const lo = Math.max(fa, pc.f0);
      const hi = Math.min(fb, pc.f1);
      if (hi < lo) return;
      const pa = pieceAt(pc, lo);
      const prevPt = run[run.length - 1];
      if (!prevPt || Math.abs(prevPt.x - pa.x) > 1e-9 || Math.abs(prevPt.y - pa.y) > 1e-9) run.push(pa);
      if (hi > lo) run.push(pieceAt(pc, hi));
    });
  }
  if (run.length) runs.push(run);
  return runs.filter((r) => r.length > 0);
}

/**
 * Shape of a snake at fraction `t` (0..1) of the way from `prev` (previous tick's body) to `cur`.
 * The head slides forward along the new cells; the tail slides along the cells it just vacated.
 */
export function snakeShape(prev: readonly number[] | null, cur: readonly number[], t: number, w: number, h: number): SnakeShape | null {
  if (!cur.length) return null;
  const g = { w, h };
  t = clamp01(t);
  const k = prev ? moveShift(prev, cur) : 0;
  let path: readonly number[] = cur;
  let tailExtra = 0;
  if (k > 0 && prev) {
    const shared = Math.min(prev.length, cur.length - k);
    // Cells of prev beyond what cur still covers = what the tail vacated (cap: tail never outruns the head by much).
    const vacated = prev.slice(shared, shared + k + 1);
    tailExtra = vacated.length;
    if (tailExtra) path = cur.concat(vacated);
  }
  const s0 = k * (1 - t);
  const s1 = cur.length - 1 + tailExtra * (1 - t);
  const runs = samplePath(path, s0, s1, g);
  const head = runs[0]?.[0] ?? centre(cur[0]!, g);
  return { runs, head };
}
