import { afterEach, describe, expect, it } from 'vitest';
import { createGame, parseState } from '../src/engine';
import type { Dir, GameState, PlayerId } from '../src/engine/types';
import { createMemoryHub } from '../src/net';
import type { GuestSession, HostSession } from '../src/net';
import { InputBuffer, INPUT_BUFFER_MAX } from '../src/game/inputBuffer';
import { moveShift, samplePath, snakeShape } from '../src/game/interp';
import { LocalSim } from '../src/game/sim';
import { GuestFeed } from '../src/game/guestFeed';
import { arenaSizeOf, canStart, formatTime, lobbyPlan, newMatch, offlinePlan } from '../src/game/setup';
import { DEFAULT_SETTINGS } from '../src/net/protocol';
import { cfg } from './helpers';

const W = 20;
const cell = (x: number, y: number) => y * W + x;

describe('InputBuffer', () => {
  it('keeps press order, drops repeats of the last press, caps length', () => {
    const b = new InputBuffer();
    b.push(1);
    b.push(1);
    b.push(2);
    expect(b.drain()).toEqual([1, 2]);
    expect(b.drain()).toEqual([]);
    for (const d of [0, 1, 2, 3, 0, 1] as Dir[]) b.push(d);
    expect(b.size).toBe(INPUT_BUFFER_MAX);
    expect(b.drain()).toEqual([2, 3, 0, 1]);
  });
});

describe('interpolation', () => {
  it('finds how far the snake moved', () => {
    const prev = [cell(5, 5), cell(4, 5), cell(3, 5)];
    expect(moveShift(prev, prev)).toBe(0);
    expect(moveShift(prev, [cell(6, 5), cell(5, 5), cell(4, 5)])).toBe(1);
    expect(moveShift(prev, [cell(7, 5), cell(6, 5), cell(5, 5)])).toBe(2);
    expect(moveShift(prev, [cell(6, 5), cell(5, 5), cell(4, 5), cell(3, 5)])).toBe(1); // grew
    expect(moveShift(prev, [cell(10, 10), cell(10, 11)])).toBe(0); // respawned
  });

  it('slides head and tail between ticks', () => {
    const prev = [cell(5, 5), cell(4, 5), cell(3, 5)];
    const cur = [cell(6, 5), cell(5, 5), cell(4, 5)];
    const s0 = snakeShape(prev, cur, 0, W, W)!;
    expect(s0.head).toEqual({ x: 5.5, y: 5.5 });
    expect(s0.runs[0][s0.runs[0].length - 1]).toEqual({ x: 3.5, y: 5.5 });
    const s5 = snakeShape(prev, cur, 0.5, W, W)!;
    expect(s5.head).toEqual({ x: 6, y: 5.5 });
    expect(s5.runs[0][s5.runs[0].length - 1]).toEqual({ x: 4, y: 5.5 });
    const s1 = snakeShape(prev, cur, 1, W, W)!;
    expect(s1.head).toEqual({ x: 6.5, y: 5.5 });
    expect(s1.runs).toHaveLength(1);
    expect(s1.runs[0]).toEqual([
      { x: 6.5, y: 5.5 },
      { x: 5.5, y: 5.5 },
      { x: 4.5, y: 5.5 },
    ]);
  });

  it('keeps the tail still while growing and handles speed (2 cells per tick)', () => {
    const prev = [cell(5, 5), cell(4, 5), cell(3, 5)];
    const grown = [cell(6, 5), cell(5, 5), cell(4, 5), cell(3, 5)];
    const g = snakeShape(prev, grown, 0.5, W, W)!;
    expect(g.runs[0][g.runs[0].length - 1]).toEqual({ x: 3.5, y: 5.5 });
    const fast = [cell(7, 5), cell(6, 5), cell(5, 5)];
    const f = snakeShape(prev, fast, 0.5, W, W)!;
    expect(f.head).toEqual({ x: 6.5, y: 5.5 });
  });

  it('never draws a line across the board through a tunnel', () => {
    // Moving left through the gap at x=0 row 5, out of the gap at x=W-1.
    const body = [cell(W - 1, 5), cell(1, 5), cell(2, 5)];
    const runs = samplePath(body, 0, 2, { w: W, h: W });
    expect(runs).toHaveLength(2);
    for (const r of runs) for (let i = 1; i < r.length; i++) expect(Math.abs(r[i].x - r[i - 1].x)).toBeLessThanOrEqual(1.5);
    // Run 1 goes from the exit gap to the right board edge; run 2 from the left edge to the body.
    expect(runs[0][0]).toEqual({ x: W - 0.5, y: 5.5 });
    expect(runs[0][runs[0].length - 1]).toEqual({ x: W, y: 5.5 });
    expect(runs[1][0]).toEqual({ x: 0, y: 5.5 });
    // Interpolated head mid-jump stays near an edge, not in the middle of the board.
    const prev = [cell(1, 5), cell(2, 5), cell(3, 5)];
    const mid = snakeShape(prev, body, 0.5, W, W)!;
    expect(mid.head.x < 1 || mid.head.x > W - 1).toBe(true);
  });
});

describe('LocalSim', () => {
  it('steps at the tick rate with an accumulator and reports alpha', () => {
    const sim = new LocalSim(createGame(cfg(2)));
    expect(sim.tickMs).toBe(100);
    sim.advance(50);
    expect(sim.state.tick).toBe(0);
    expect(sim.alpha).toBeCloseTo(0.5);
    sim.advance(260);
    expect(sim.state.tick).toBe(3);
    expect(sim.alpha).toBeCloseTo(0.1);
    sim.paused = true;
    sim.advance(1000);
    expect(sim.state.tick).toBe(3);
  });

  it('applies buffered presses on the next step', () => {
    const s = createGame(cfg(2));
    const sim = new LocalSim(s);
    const me = s.snakes[0];
    const turn = (me.dir === 0 || me.dir === 2 ? 1 : 0) as Dir;
    sim.press(0, turn);
    sim.stepOnce();
    expect(sim.state.snakes[0].turnQueue).toEqual([turn]);
  });

  it('plays a full bot match to the end', () => {
    const plan = offlinePlan({ humans: [], bots: 4, botLevel: 'normal', settings: { ...DEFAULT_SETTINGS, timeLimitSec: 20 } }, 99);
    const sim = new LocalSim(newMatch(plan), { bots: plan.bots });
    let ticks = 0;
    while (!sim.over && ticks < 5000) {
      sim.stepOnce();
      ticks++;
    }
    expect(sim.over).toBe(true);
    expect(sim.state.result?.ranking).toHaveLength(4);
  });
});

describe('GuestFeed', () => {
  const at = (a: GameState, tick: number) => ({ ...a, tick }) as GameState;

  it('plays back smoothly behind the host and ignores stale/duplicate snapshots', () => {
    const a = createGame(cfg(2));
    const tickMs = 1000 / a.config.tickRate;
    const f = new GuestFeed(a, 0);
    // Steady arrivals, one per tick.
    for (let t = 1; t <= 20; t++) f.push(at(a, t), t * tickMs);
    expect(f.push(at(a, 20), 2000)).toBe(false);
    f.update(20 * tickMs);
    expect(f.latest.tick).toBe(20);
    // Playback sits a fraction of a tick to a few ticks behind the newest.
    expect(f.state.tick).toBeLessThanOrEqual(20);
    expect(f.state.tick).toBeGreaterThanOrEqual(16);
    expect(f.prev.tick).toBe(f.state.tick - 1);
  });

  it('keeps moving through jittery bursts instead of stop-and-go', () => {
    const a = createGame(cfg(2));
    const tickMs = 1000 / a.config.tickRate;
    const f = new GuestFeed(a, 0);
    // Arrivals bunched in pairs: tick 2k-1 and 2k both arrive at time 2k*tickMs + 40ms.
    let t = 1;
    let last = -1;
    let stalls = 0;
    for (let now = 0; now < 6000; now += 16) {
      while (t * tickMs + (t % 2 ? tickMs : 0) + 40 <= now) f.push(at(a, t), now), t++;
      f.update(now);
      const pos = f.prev.tick + f.alpha * (f.state.tick - f.prev.tick);
      if (now > 1500) {
        expect(pos).toBeGreaterThanOrEqual(last - 1e-9); // never backwards
        if (pos - last < 1e-6) stalls++;
      }
      last = pos;
    }
    expect(stalls).toBeLessThan(5);
  });

  it('fires each snapshot\'s events once, when playback reaches it, with the right before/after', () => {
    const a = createGame(cfg(2));
    const tickMs = 1000 / a.config.tickRate;
    const f = new GuestFeed(a, 0);
    const fired: number[] = [];
    for (let t = 1; t <= 10; t++) f.push(at(a, t), t * tickMs, [{ type: 'countdown', n: t }]);
    // Out-of-order late arrival of an old tick is rejected only if already played past.
    for (let now = 0; now < 3000; now += 16) for (const fe of f.update(now)) {
      expect(fe.after.tick).toBe(fe.before.tick + 1);
      for (const e of fe.events) if (e.type === 'countdown') fired.push(e.n);
    }
    expect(fired).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe('setup helpers', () => {
  it('builds offline and lobby plans', () => {
    const p = offlinePlan({ humans: ['Me', 'You'], bots: 3, botLevel: 'hard', settings: DEFAULT_SETTINGS });
    expect(p.config.players.map((x) => x.id)).toEqual([0, 1, 2, 3]);
    expect(p.bots).toEqual({ 2: 'hard', 3: 'hard' });
    expect(arenaSizeOf({ width: 28 })).toBe('small');
    expect(formatTime(65)).toBe('1:05');
  });

  it('gates the host Start button on readiness', () => {
    const lobby = {
      code: 'X',
      settings: DEFAULT_SETTINGS,
      slots: [
        { id: 0 as PlayerId, kind: 'host' as const, name: 'H', ready: true },
        { id: 1 as PlayerId, kind: 'guest' as const, name: 'G', ready: false },
        { id: 2 as PlayerId, kind: 'bot' as const, name: 'B', ready: true, botLevel: 'easy' as const },
        { id: 3 as PlayerId, kind: 'empty' as const, name: '', ready: false },
      ],
    };
    expect(canStart(lobby)).toBe(false);
    lobby.slots[1].ready = true;
    expect(canStart(lobby)).toBe(true);
    expect(lobbyPlan(lobby).bots).toEqual({ 2: 'easy' });
  });
});

// ---------------------------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(1);
  }
}

const open: (() => void)[] = [];
afterEach(() => {
  for (const f of open.splice(0)) f();
});

describe('online match over the memory hub', () => {
  it('host + 2 guests play a few hundred ticks in sync', async () => {
    const hub = createMemoryHub({ validateState: parseState, pingMs: 100_000 });
    const host: HostSession = await hub.host('Host');
    open.push(() => host.close());
    const g1: GuestSession = await hub.join(host.code, 'Ann');
    const g2: GuestSession = await hub.join(host.code, 'Bob');
    open.push(() => g1.leave(), () => g2.leave());
    host.setSlot(3, 'bot', 'easy');
    g1.setReady(true);
    g2.setReady(true);
    await until(() => canStart(host.lobby));

    const plan = lobbyPlan(host.lobby, 7);
    plan.config.timeLimitSec = 30;
    const sim = new LocalSim(newMatch(plan), { bots: plan.bots, host });
    host.onInput = (id, dirs) => sim.pushDirs(id, dirs);

    const feeds = new Map<GuestSession, GuestFeed>();
    let snaps = 0;
    for (const g of [g1, g2]) {
      g.onMatchStart = (s) => feeds.set(g, new GuestFeed(s, Date.now()));
      g.onSnapshot = (s, ev) => {
        snaps++;
        feeds.get(g)!.push(s, Date.now(), ev);
      };
    }
    host.startMatch(sim.state);
    await until(() => feeds.size === 2);
    expect(feeds.get(g1)!.state.config.players).toHaveLength(4);

    // Guests steer with a little random walk; the host steps 300 ticks.
    let n = 0;
    for (let t = 0; t < 300 && !sim.over; t++) {
      if (t % 7 === 0) {
        g1.sendInput([((n++ % 4) as Dir)]);
        g2.sendInput([(((n + 2) % 4) as Dir)]);
      }
      await sleep(0);
      sim.stepOnce();
    }
    await until(() => feeds.get(g1)!.latest.tick === sim.state.tick && feeds.get(g2)!.latest.tick === sim.state.tick);
    expect(snaps).toBeGreaterThan(400);
    expect(JSON.stringify(feeds.get(g1)!.latest)).toBe(JSON.stringify(sim.state));
    expect(JSON.stringify(feeds.get(g2)!.latest)).toBe(JSON.stringify(sim.state));
    expect(sim.state.tick).toBeGreaterThan(100);

    // A guest leaves: its snake becomes a bot and the match goes on.
    host.onGuestLeft = (id) => sim.setBot(id, 'normal');
    g2.leave();
    await until(() => host.lobby.slots[2].kind === 'empty');
    expect(sim.isBot(2)).toBe(true);
    for (let t = 0; t < 50; t++) sim.stepOnce();
  });
});
