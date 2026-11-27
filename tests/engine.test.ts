import { describe, expect, it } from 'vitest';
import {
  createGame,
  isWall,
  parseState,
  step,
  ticksFor,
  ticksUntilShrink,
  maxInset,
  snakeLength,
  cellXY,
  cellAt,
  type GameState,
  type Inputs,
} from '../src/engine';
import { botTurn } from '../src/ai';
import { c, cfg, deaths, lineLeft, park, place, playing, run } from './helpers';

const snake = (s: GameState, id: number) => s.snakes.find((x) => x.id === id)!;
const headXY = (s: GameState, id: number) => cellXY(s, snake(s, id).body[0]!);

describe('creation and countdown', () => {
  it('creates a countdown game with placed snakes and food', () => {
    const s = createGame(cfg(4, { tunnels: true }));
    expect(s.phase).toBe('countdown');
    expect(s.countdown).toBe(30);
    expect(s.timeLeft).toBe(1800);
    expect(s.snakes).toHaveLength(4);
    const cells = new Set<number>();
    for (const sn of s.snakes) {
      expect(sn.alive).toBe(true);
      expect(snakeLength(sn)).toBe(4);
      for (const cl of sn.body) {
        expect(cells.has(cl)).toBe(false);
        cells.add(cl);
        expect(isWall(s, cellXY(s, cl).x, cellXY(s, cl).y)).toBe(false);
      }
    }
    expect(s.pickups.filter((p) => p.kind === 'food' || p.kind === 'bigfood').length).toBe(3 + 2 * 4);
    expect(s.tunnels).toHaveLength(2);
    for (const t of s.tunnels) {
      const a = cellXY(s, t.a);
      expect(isWall(s, a.x, a.y)).toBe(false); // open gap
    }
    expect(isWall(s, 0, 0)).toBe(true);
    expect(isWall(s, -1, 5)).toBe(true);
    expect(cellAt(s, 3, 2)).toBe(83);
  });

  it('counts down 3-2-1 then starts', () => {
    const r = run(createGame(cfg(2)), 30);
    expect(r.state.phase).toBe('playing');
    const counts = r.events.filter((e) => e.type === 'countdown').map((e) => (e as { n: number }).n);
    expect(counts).toEqual([3, 2, 1]);
    expect(r.events.filter((e) => e.type === 'start')).toHaveLength(1);
    // Snakes do not move during the countdown.
    expect(r.state.snakes[0]!.body).toEqual(createGame(cfg(2)).snakes[0]!.body);
  });
});

describe('movement and turning', () => {
  it('moves one cell per tick keeping length', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 4), 1);
    const r = step(s, {});
    expect(headXY(r.state, 0)).toEqual({ x: 11, y: 10 });
    expect(snakeLength(snake(r.state, 0))).toBe(4);
    expect(snake(r.state, 0).body[3]).toBe(c(s, 8, 10));
  });

  it('buffers up to two turns and ignores reversals and same-direction presses', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 4), 1);
    let r = step(s, { 0: [3, 1, 0, 3, 2] }); // left (reverse) & right (same) ignored; up, left queued; down dropped
    expect(headXY(r.state, 0)).toEqual({ x: 10, y: 9 });
    expect(snake(r.state, 0).turnQueue).toEqual([3]);
    r = step(r.state, {});
    expect(headXY(r.state, 0)).toEqual({ x: 9, y: 9 });
    // Reversal relative to the last queued turn is ignored too.
    r = step(r.state, { 0: [1] });
    expect(headXY(r.state, 0)).toEqual({ x: 8, y: 9 });
  });

  it('ignores garbage inputs', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 4), 1);
    const r = step(s, { 0: [7 as never, -1 as never, 'x' as never] } as Inputs);
    expect(headXY(r.state, 0)).toEqual({ x: 11, y: 10 });
  });
});

describe('deaths', () => {
  it('wall', () => {
    const s = playing();
    place(s, 0, [[1, 5], [2, 5], [3, 5]], 3);
    const r = step(s, {});
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'wall' }]);
    const sn = snake(r.state, 0);
    expect(sn.alive).toBe(false);
    expect(sn.body).toEqual([]);
    expect(sn.respawnIn).toBe(20);
    expect(sn.deaths).toBe(1);
  });

  it('self', () => {
    const s = playing();
    place(s, 0, [[5, 5], [5, 6], [6, 6], [6, 5], [6, 4]], 0);
    const r = step(s, { 0: [1] });
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'self' }]);
  });

  it('tail chasing: moving into your own tail that vacates is safe, unless you are growing', () => {
    const s = playing();
    place(s, 0, [[5, 5], [5, 6], [6, 6], [6, 5]], 0);
    let r = run(s, 8, (_, t) => ({ 0: [([1, 2, 3, 0] as const)[t % 4]!] }));
    expect(deaths(r.events)).toHaveLength(0);
    expect(snake(r.state, 0).alive).toBe(true);
    const g = playing();
    place(g, 0, [[5, 5], [5, 6], [6, 6], [6, 5]], 0).pendingGrowth = 1;
    r = run(g, 1, () => ({ 0: [1] }));
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'self' }]);
  });

  it('other snake body: dies, killer credited, body drops food', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 6), 1);
    place(s, 1, [[12, 11], [11, 11], [11, 10], [11, 9], [11, 8]], 1);
    const r = step(s, {});
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'snake', killer: 1 }]);
    expect(snake(r.state, 1).kills).toBe(1);
    const food = r.state.pickups.filter((p) => p.kind === 'food').map((p) => p.cell);
    expect(food).toContain(c(s, 10, 10));
    expect(food).toContain(c(s, 8, 10));
  });

  it('head-on: both die, nobody gets the kill', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 4), 1);
    place(s, 1, [[12, 10], [13, 10], [14, 10], [15, 10]], 3);
    const r = step(s, {});
    const d = deaths(r.events);
    expect(d.map((e) => e.cause)).toEqual(['head-on', 'head-on']);
    expect(r.state.snakes.every((x) => !x.alive && x.kills === 0)).toBe(true);
  });

  it('head-on: heads swapping cells also counts', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 4), 1);
    place(s, 1, [[11, 10], [12, 10], [13, 10]], 3);
    const r = step(s, {});
    expect(deaths(r.events).map((e) => e.cause)).toEqual(['head-on', 'head-on']);
  });

  it("moving into another snake's vacating tail is safe unless it just ate", () => {
    const s = playing();
    place(s, 0, [[5, 5], [5, 6], [5, 7]], 1); // heads right into (6,5)
    place(s, 1, [[7, 4], [7, 5], [6, 5]], 0); // tail at (6,5), moving up
    let r = step(s, {});
    expect(deaths(r.events)).toHaveLength(0);
    s.pickups = [{ cell: c(s, 7, 3), kind: 'food' }];
    r = step(s, {});
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'snake', killer: 1 }]);
  });
});

describe('eating and hunger', () => {
  it('food grows by one and resets hunger; big food grows by three', () => {
    const s = playing();
    const sn = place(s, 0, lineLeft(10, 10, 4), 1);
    sn.hunger = 50;
    s.pickups = [
      { cell: c(s, 11, 10), kind: 'food' },
      { cell: c(s, 13, 10), kind: 'bigfood' },
    ];
    let r = step(s, {});
    expect(r.events).toContainEqual({ type: 'eat', id: 0, cell: c(s, 11, 10), kind: 'food' });
    expect(snakeLength(snake(r.state, 0))).toBe(5);
    expect(snake(r.state, 0).hunger).toBe(0);
    r = run(r.state, 5);
    expect(snakeLength(r.state.snakes[0]!)).toBe(8);
    expect(r.state.snakes[0]!.peakLength).toBe(8);
  });

  it('hunger shrinks the tail and eventually starves', () => {
    const s = playing();
    const t = ticksFor(s.config);
    expect(t.hungerStart).toBe(80);
    expect(t.hungerInterval).toBe(6);
    const sn = place(s, 0, lineLeft(10, 10, 4), 1);
    sn.hunger = t.hungerStart - 1;
    let r = step(s, {});
    expect(snakeLength(snake(r.state, 0))).toBe(3);
    r = run(r.state, t.hungerInterval - 1);
    expect(snakeLength(snake(r.state, 0))).toBe(3);
    r = run(r.state, 1);
    expect(snakeLength(snake(r.state, 0))).toBe(2);
    r = run(r.state, t.hungerInterval);
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'starved' }]);
  });
});

describe('respawn and lives', () => {
  it('respawns after the delay at a safe spot with invulnerability', () => {
    const s = playing();
    place(s, 0, [[1, 5], [2, 5], [3, 5]], 3);
    let r = step(s, {});
    expect(snake(r.state, 0).livesLeft).toBe(3);
    r = run(r.state, 19);
    expect(snake(r.state, 0).alive).toBe(false);
    r = run(r.state, 1);
    expect(r.events).toContainEqual({ type: 'respawn', id: 0 });
    const sn = snake(r.state, 0);
    expect(sn.alive).toBe(true);
    expect(sn.livesLeft).toBe(2);
    expect(snakeLength(sn)).toBe(4);
    expect(sn.invulnerable).toBe(15);
    const other = new Set(snake(r.state, 1).body);
    expect(sn.body.some((x) => other.has(x))).toBe(false);
  });

  it('invulnerable snakes pass through bodies (and are passed through)', () => {
    const s = playing();
    place(s, 0, lineLeft(10, 10, 4), 1).invulnerable = 5;
    place(s, 1, [[11, 9], [11, 10], [11, 11], [11, 12]], 0);
    let r = step(s, {});
    expect(deaths(r.events)).toHaveLength(0);
    const s2 = playing();
    place(s2, 0, lineLeft(10, 10, 4), 1);
    place(s2, 1, [[12, 9], [11, 9], [11, 10], [11, 11], [11, 12]], 1).invulnerable = 5;
    r = step(s2, {});
    expect(deaths(r.events)).toHaveLength(0);
  });

  it('with no lives left the player is out and the last one standing wins', () => {
    const s = playing(2);
    snake(s, 0).livesLeft = 0;
    place(s, 0, [[1, 5], [2, 5], [3, 5]], 3);
    const r = step(s, {});
    expect(r.events).toContainEqual({ type: 'out', id: 0 });
    expect(r.state.phase).toBe('over');
    expect(r.state.result).toEqual({ winner: 1, reason: 'last-alive', ranking: [1, 0] });
    expect(r.events[r.events.length - 1]).toMatchObject({ type: 'over' });
    // Over is terminal.
    const again = step(r.state, {});
    expect(again.state).toEqual(r.state);
    expect(again.events).toEqual([]);
  });

  it('dead-but-respawning players keep the match going', () => {
    const s = playing(2);
    place(s, 0, [[1, 5], [2, 5], [3, 5]], 3);
    const r = step(s, {});
    expect(r.state.phase).toBe('playing');
  });
});

describe('tunnels', () => {
  it('entering a gap exits from the paired gap; closed gaps are walls', () => {
    const s = playing(2, { tunnels: true });
    const t = s.tunnels.find((x) => cellXY(s, x.a).x === 0)!;
    const y = cellXY(s, t.a).y;
    place(s, 0, [[1, y], [2, y], [3, y], [4, y]], 3);
    let r = step(s, {});
    expect(r.events).toContainEqual({ type: 'tunnel', id: 0, from: t.a, to: t.b });
    expect(snake(r.state, 0).body[0]).toBe(t.b);
    r = step(r.state, {});
    expect(headXY(r.state, 0)).toEqual({ x: 38, y });
    expect(deaths(r.events)).toHaveLength(0);

    // Top/bottom pair works the same way.
    const v = s.tunnels.find((x) => cellXY(s, x.a).y === 0)!;
    const x = cellXY(s, v.a).x;
    const s2 = playing(2, { tunnels: true });
    place(s2, 1, [[x, 38], [x, 37], [x, 36]], 2);
    r = step(s2, {});
    expect(headXY(r.state, 1)).toEqual({ x, y: 0 });
    r = step(r.state, {});
    expect(headXY(r.state, 1)).toEqual({ x, y: 1 });

    const closed = playing(2, { tunnels: true });
    for (const tn of closed.tunnels) tn.open = false;
    place(closed, 0, [[1, y], [2, y], [3, y], [4, y]], 3);
    r = step(closed, {});
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'wall' }]);
  });
});

describe('power-ups', () => {
  function withPower(kind: 'speed' | 'ghost' | 'magnet' | 'shrink') {
    const s = playing(2, { powerUps: true });
    place(s, 0, lineLeft(10, 10, 4), 1);
    s.pickups = [{ cell: c(s, 11, 10), kind, ttl: 100 }];
    return s;
  }

  it('speed moves twice per tick for a while', () => {
    const s = withPower('speed');
    let r = step(s, {});
    expect(r.events).toContainEqual({ type: 'power', id: 0, kind: 'speed' });
    expect(snake(r.state, 0).effects[0]).toMatchObject({ kind: 'speed' });
    r = step(r.state, {});
    expect(headXY(r.state, 0)).toEqual({ x: 13, y: 10 });
    snake(r.state, 0).effects[0]!.ticksLeft = 1;
    r = step(r.state, {});
    expect(headXY(r.state, 0)).toEqual({ x: 15, y: 10 });
    expect(snake(r.state, 0).effects).toEqual([]);
    r = step(r.state, {});
    expect(headXY(r.state, 0)).toEqual({ x: 16, y: 10 });
  });

  it('ghost passes through other snakes but not walls', () => {
    const s = withPower('ghost');
    place(s, 1, [[12, 9], [12, 10], [12, 11], [12, 12]], 0);
    let r = step(s, {}); // pick up at (11,10)
    r = step(r.state, {}); // through B's body at (12,10)
    expect(deaths(r.events).filter((e) => e.id === 0)).toHaveLength(0);
    // Others still die on the ghost.
    const s2 = playing();
    place(s2, 0, [[11, 9], [11, 10], [11, 11], [11, 12]], 0).effects = [{ kind: 'ghost', ticksLeft: 30 }];
    place(s2, 1, lineLeft(10, 10, 4), 1);
    r = step(s2, {});
    expect(deaths(r.events)).toMatchObject([{ id: 1, cause: 'snake', killer: 0 }]);
    // Walls still kill.
    const s3 = playing();
    place(s3, 0, [[1, 5], [2, 5], [3, 5]], 3).effects = [{ kind: 'ghost', ticksLeft: 30 }];
    r = step(s3, {});
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'wall' }]);
  });

  it('magnet pulls nearby food toward the head', () => {
    const s = withPower('magnet');
    let r = step(s, {});
    const st = r.state;
    st.pickups = [
      { cell: c(st, 11, 15), kind: 'food' },
      { cell: c(st, 30, 30), kind: 'food' },
    ];
    r = step(st, {});
    // head at (12,10); food at (11,15) moves one cell up (|dy| > |dx|).
    expect(r.state.pickups.map((p) => p.cell)).toContain(c(st, 11, 14));
    expect(r.state.pickups.map((p) => p.cell)).toContain(c(st, 30, 30));
  });

  it('shrink cuts every other living snake by ~30%', () => {
    const s = withPower('shrink');
    place(s, 1, [[30, 20], ...lineLeft(30, 21, 19)], 0);
    expect(snakeLength(snake(s, 1))).toBe(20);
    const r = step(s, {});
    expect(r.events).toContainEqual({ type: 'power', id: 0, kind: 'shrink' });
    expect(snakeLength(snake(r.state, 1))).toBe(14);
    expect(snakeLength(snake(r.state, 0))).toBe(4);
    expect(snake(r.state, 0).effects).toEqual([]);
  });

  it('uncollected power-ups expire', () => {
    const s = playing(2, { powerUps: true });
    s.pickups = [{ cell: c(s, 30, 30), kind: 'ghost', ttl: 2 }];
    const r = run(s, 2);
    expect(r.state.pickups.find((p) => p.cell === c(s, 30, 30) && p.kind === 'ghost')).toBeUndefined();
  });

  it('power-ups spawn over time when enabled, never when disabled', () => {
    const on = playing(2, { powerUps: true });
    on.snakes.forEach((x) => park(on, x.id));
    const r = run(on, 400);
    expect(r.state.phase).toBe('playing');
    expect(r.state.pickups.some((p) => p.ttl !== undefined)).toBe(true);
    const offStart = playing(2);
    offStart.snakes.forEach((x) => park(offStart, x.id));
    const off = run(offStart, 400).state;
    expect(off.pickups.some((p) => p.ttl !== undefined)).toBe(false);
  });
});

describe('shrinking arena', () => {
  it('closes rings on schedule, closes tunnels, removes pickups and kills/truncates snakes in the ring', () => {
    const s = playing(2, { shrinkingArena: true, tunnels: true });
    const t = ticksFor(s.config);
    s.timeLeft = t.total - (t.shrinkStart - 1); // next step reaches the start
    expect(ticksUntilShrink(s)).toBe(1);
    place(s, 0, [[2, 10], [2, 11], [2, 12]], 3); // head moves into ring 1 => dies (arena)
    place(s, 1, [[10, 2], [10, 1], [11, 1], [12, 1], [13, 1]], 2); // tail in ring 1 => truncated
    s.pickups = [{ cell: c(s, 1, 20), kind: 'food' }];
    const r = step(s, {});
    expect(r.state.inset).toBe(1);
    expect(r.events).toContainEqual({ type: 'shrink-arena', inset: 1 });
    expect(r.state.tunnels.every((x) => !x.open)).toBe(true);
    expect(isWall(r.state, 1, 20)).toBe(true);
    expect(r.state.pickups.some((p) => p.cell === c(s, 1, 20))).toBe(false);
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'arena' }]);
    expect(snake(r.state, 1).body).toEqual([c(s, 10, 3), c(s, 10, 2)]);
    expect(ticksUntilShrink(r.state)).toBe(t.ringInterval);
  });

  it('moving into a closed ring is an arena death', () => {
    const s = playing(2, { shrinkingArena: true });
    s.inset = 1;
    place(s, 0, [[2, 10], [3, 10], [4, 10]], 3);
    const r = step(s, {});
    expect(deaths(r.events)).toMatchObject([{ id: 0, cause: 'arena' }]);
  });

  it('stops at the minimum size and ticksUntilShrink predicts every closing', () => {
    let s = playing(1, { shrinkingArena: true, timeLimitSec: 300 });
    let predicted = ticksUntilShrink(s);
    let closings = 0;
    for (let i = 0; i < 3000 && s.phase === 'playing'; i++) {
      place(s, 0, [[20, 20], [20, 21], [20, 22]], 0);
      const r = step(s, {});
      const shr = r.events.filter((e) => e.type === 'shrink-arena');
      if (predicted !== null) {
        expect(shr.length > 0).toBe(predicted === 1);
      }
      closings += shr.length;
      s = r.state;
      predicted = ticksUntilShrink(s);
    }
    expect(closings).toBe(maxInset(s.config));
    expect(s.inset).toBe(12);
    expect(40 - 2 - 2 * s.inset).toBe(14);
  });

  it('is off when disabled', () => {
    const s = playing(2);
    s.timeLeft = 10;
    expect(ticksUntilShrink(s)).toBeNull();
    expect(run(s, 5).state.inset).toBe(0);
  });
});

describe('match end', () => {
  it('time up: longest living snake wins, ties broken by kills then join order', () => {
    const s = playing(3);
    s.timeLeft = 1;
    place(s, 0, lineLeft(10, 10, 4), 1);
    place(s, 1, lineLeft(10, 20, 6), 1);
    place(s, 2, lineLeft(10, 30, 6), 1).kills = 2;
    let r = step(s, {});
    expect(r.state.result).toEqual({ winner: 2, reason: 'time', ranking: [2, 1, 0] });
    snake(s, 2).kills = 0;
    r = step(s, {});
    expect(r.state.result!.ranking).toEqual([1, 2, 0]);
  });

  it('everyone out: longest peak length wins', () => {
    const s = playing(2);
    s.snakes.forEach((x) => (x.livesLeft = 0));
    place(s, 0, lineLeft(10, 10, 4), 1).peakLength = 30;
    place(s, 1, [[12, 10], [13, 10], [14, 10], [15, 10]], 3).peakLength = 10;
    const r = step(s, {});
    expect(r.state.result).toEqual({ winner: 0, reason: 'all-out', ranking: [0, 1] });
  });

  it('single player matches only end by time or going out', () => {
    const s = playing(1);
    place(s, 0, lineLeft(10, 10, 4), 1);
    expect(run(s, 5).state.phase).toBe('playing');
  });
});

describe('determinism and purity', () => {
  function botMatch(seed: number, ticks: number) {
    let s = createGame(cfg(4, { seed, powerUps: true, shrinkingArena: true, tunnels: true, timeLimitSec: 60 }));
    const log: Inputs[] = [];
    for (let i = 0; i < ticks && s.phase !== 'over'; i++) {
      const inputs: Inputs = {};
      for (const sn of s.snakes) {
        const d = botTurn(s, sn.id, 'normal');
        if (d !== null) inputs[sn.id] = [d];
      }
      log.push(inputs);
      s = step(s, inputs).state;
    }
    return { s, log };
  }

  it('same seed and inputs give the same state', () => {
    const a = botMatch(7, 700);
    let s = createGame(cfg(4, { seed: 7, powerUps: true, shrinkingArena: true, tunnels: true, timeLimitSec: 60 }));
    for (const inputs of a.log) s = step(s, inputs).state;
    expect(JSON.stringify(s)).toBe(JSON.stringify(a.s));
    expect(JSON.stringify(botMatch(7, 700).s)).toBe(JSON.stringify(a.s));
    expect(JSON.stringify(botMatch(8, 700).s)).not.toBe(JSON.stringify(a.s));
  });

  it('step does not mutate its input', () => {
    let s = createGame(cfg(4, { seed: 3, powerUps: true, shrinkingArena: true, tunnels: true, timeLimitSec: 30 }));
    for (let i = 0; i < 400 && s.phase !== 'over'; i++) {
      const before = JSON.stringify(s);
      const inputs: Inputs = { 0: [((i >> 3) & 3) as 0], 1: [1, 2] };
      const r = step(s, inputs);
      expect(JSON.stringify(s)).toBe(before);
      expect(r.state).not.toBe(s);
      s = r.state;
    }
  });

  it('state is plain JSON', () => {
    const s = run(createGame(cfg(4, { powerUps: true, tunnels: true })), 100).state;
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe('parseState', () => {
  const sample = () => {
    const s = run(createGame(cfg(4, { seed: 9, powerUps: true, tunnels: true, shrinkingArena: true })), 300, (st) => {
      const inputs: Inputs = {};
      for (const sn of st.snakes) {
        const d = botTurn(st, sn.id, 'normal');
        if (d !== null) inputs[sn.id] = [d];
      }
      return inputs;
    }).state;
    return JSON.parse(JSON.stringify(s)) as GameState;
  };

  it('round-trips valid states (countdown, playing, over)', () => {
    const c0 = createGame(cfg(2));
    expect(parseState(JSON.parse(JSON.stringify(c0)))).toEqual(c0);
    const s = sample();
    expect(parseState(s)).toEqual(s);
    const over = playing(2);
    over.timeLeft = 1;
    const o = step(over, {}).state;
    expect(o.phase).toBe('over');
    expect(parseState(JSON.parse(JSON.stringify(o)))).toEqual(o);
  });

  it('returns a copy', () => {
    const s = sample();
    const p = parseState(s)!;
    p.snakes[0]!.body.push(1);
    expect(s.snakes[0]!.body.length).not.toBe(p.snakes[0]!.body.length);
  });

  it('rejects garbage', () => {
    const bad: ((s: any) => unknown)[] = [
      () => null,
      () => 42,
      () => 'state',
      () => [],
      (s) => ({ ...s, config: null }),
      (s) => ({ ...s, tick: -1 }),
      (s) => ({ ...s, tick: 1.5 }),
      (s) => ({ ...s, tick: '5' }),
      (s) => ({ ...s, phase: 'paused' }),
      (s) => ({ ...s, rng: 2 ** 32 }),
      (s) => ({ ...s, inset: 99 }),
      (s) => ({ ...s, timeLeft: 1e9 }),
      (s) => ({ ...s, countdown: NaN }),
      (s) => ({ ...s, config: { ...s.config, width: 1000 } }),
      (s) => ({ ...s, config: { ...s.config, tickRate: 0 } }),
      (s) => ({ ...s, config: { ...s.config, players: [] } }),
      (s) => ({ ...s, config: { ...s.config, players: [...s.config.players, { id: 0, name: 'dup' }] } }),
      (s) => ({ ...s, config: { ...s.config, powerUps: 1 } }),
      (s) => ({ ...s, snakes: s.snakes.slice(1) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, body: [1600] })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, body: [-1] })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, dir: 4 })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, turnQueue: [0, 1, 2] })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, alive: 'yes' })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, id: 3 })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, effects: [{ kind: 'shrink', ticksLeft: 3 }] })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, kills: Infinity })) }),
      (s) => ({ ...s, snakes: s.snakes.map((x: any, i: number) => (i ? x : { ...x, outAt: undefined })) }),
      (s) => ({ ...s, pickups: [{ cell: 0, kind: 'bomb' }] }),
      (s) => ({ ...s, pickups: [{ cell: 99999, kind: 'food' }] }),
      (s) => ({ ...s, pickups: [{ cell: 5, kind: 'speed', ttl: -3 }] }),
      (s) => ({ ...s, pickups: Array.from({ length: 1000 }, () => ({ cell: 5, kind: 'food' })) }),
      (s) => ({ ...s, tunnels: [{ a: 0, b: 1 }] }),
      (s) => ({ ...s, result: { winner: 0, reason: 'time', ranking: [0] } }), // result while playing
      (s) => ({ ...s, phase: 'over' }), // over without result
    ];
    const s = sample();
    expect(parseState(s)).not.toBeNull();
    for (const [i, f] of bad.entries()) {
      expect(parseState(f(JSON.parse(JSON.stringify(s)))), `case ${i}`).toBeNull();
    }
  });
});
