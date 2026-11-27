import { describe, expect, it } from 'vitest';
import { createGame, isWallCell, parseState, step, ticksFor } from '../src/engine';
import { botTurn, type BotLevel } from '../src/ai';
import { c, cfg, deaths, lineLeft, park, place, playing, simulate } from './helpers';

const LEVELS: BotLevel[] = ['easy', 'normal', 'hard'];

describe('botTurn basics', () => {
  it('returns null outside play or for dead snakes', () => {
    const s = createGame(cfg(2));
    expect(botTurn(s, 0, 'hard')).toBeNull(); // countdown
    const p = playing(2);
    park(p, 1);
    expect(botTurn(p, 1, 'hard')).toBeNull();
  });

  it('never returns a reversal', () => {
    const s = playing(2);
    place(s, 0, lineLeft(10, 10, 4), 1);
    s.pickups = [{ cell: c(s, 3, 10), kind: 'bigfood' }]; // food behind
    for (const lv of LEVELS) expect(botTurn(s, 0, lv)).not.toBe(3);
  });

  it('turns away from a wall', () => {
    const s = playing(2);
    place(s, 0, [[38, 10], [37, 10], [36, 10], [35, 10]], 1);
    for (const lv of ['normal', 'hard'] as const) expect([0, 2]).toContain(botTurn(s, 0, lv));
  });

  it('heads for reachable food', () => {
    const s = playing(2);
    place(s, 0, lineLeft(20, 20, 4), 1);
    s.pickups = [{ cell: c(s, 20, 12), kind: 'food' }];
    for (const lv of ['normal', 'hard'] as const) expect(botTurn(s, 0, lv)).toBe(0);
    s.pickups = [{ cell: c(s, 20, 30), kind: 'food' }];
    for (const lv of ['normal', 'hard'] as const) expect(botTurn(s, 0, lv)).toBe(2);
  });

  it('avoids a dead end even with food inside', () => {
    // Snake 0 runs up x=20 from (20,20). Snake 1 walls off a 12-cell pocket to the left (x 17..19, y 18..21)
    // and blocks straight ahead; the right side is open. Big food sits in the pocket.
    const s = playing(2);
    place(s, 0, Array.from({ length: 15 }, (_, i) => [20, 20 + i] as [number, number]), 0);
    place(
      s,
      1,
      [
        [20, 19],
        [20, 18],
        [20, 17],
        [19, 17],
        [18, 17],
        [17, 17],
        [16, 17],
        [16, 18],
        [16, 19],
        [16, 20],
        [16, 21],
        [16, 22],
        [17, 22],
        [18, 22],
        [19, 22],
      ],
      0,
    );
    s.pickups = [{ cell: c(s, 18, 19), kind: 'bigfood' }];
    for (const lv of ['normal', 'hard'] as const) expect(botTurn(s, 0, lv)).toBe(1);
  });

  it('avoids likely head-on collisions', () => {
    const s = playing(2);
    place(s, 0, lineLeft(20, 20, 4), 1);
    place(s, 1, [[22, 20], [23, 20], [24, 20], [25, 20]], 3);
    for (const lv of ['normal', 'hard'] as const) expect([0, 2]).toContain(botTurn(s, 0, lv));
  });

  it('gets out of a ring that is about to close', () => {
    const s = playing(2, { shrinkingArena: true });
    const t = ticksFor(s.config);
    s.timeLeft = t.total - (t.shrinkStart - 3); // ring 1 closes in 3 ticks
    place(s, 0, [[1, 20], [1, 21], [1, 22], [1, 23]], 0); // running up along ring 1
    for (const lv of ['normal', 'hard'] as const) expect(botTurn(s, 0, lv)).toBe(1);
  });

  it('accounts for the double move under speed', () => {
    const s = playing(2);
    place(s, 0, [[37, 10], [36, 10], [35, 10], [34, 10]], 1).effects = [{ kind: 'speed', ticksLeft: 20 }];
    for (const lv of ['normal', 'hard'] as const) expect([0, 2]).toContain(botTurn(s, 0, lv));
  });

  it('is deterministic', () => {
    const s = playing(4);
    for (const lv of LEVELS) for (const sn of s.snakes) expect(botTurn(s, sn.id, lv)).toBe(botTurn(s, sn.id, lv));
  });
});

describe('bot matches', () => {
  it('4 bots play full matches on several seeds without errors, and matches end', () => {
    const lineups: BotLevel[][] = [
      ['hard', 'hard', 'hard', 'hard'],
      ['normal', 'normal', 'normal', 'normal'],
      ['easy', 'easy', 'easy', 'easy'],
      ['hard', 'normal', 'easy', 'normal'],
    ];
    let seed = 100;
    for (const levels of lineups) {
      for (let k = 0; k < 2; k++) {
        const r = simulate(seed++, levels);
        expect(r.state.phase).toBe('over');
        expect(r.ticks).toBeLessThanOrEqual(30 + 1800);
        expect(r.state.result!.ranking).toHaveLength(4);
        expect(parseState(JSON.parse(JSON.stringify(r.state)))).toEqual(r.state);
        expect(r.events.filter((e) => e.type === 'over')).toHaveLength(1);
        expect(deaths(r.events).length).toBeGreaterThan(0);
      }
    }
  });

  it('every intermediate state is valid and consistent', () => {
    let s = createGame(cfg(4, { seed: 55, powerUps: true, tunnels: true, shrinkingArena: true, timeLimitSec: 60 }));
    let n = 0;
    while (s.phase !== 'over') {
      const inputs: Record<number, (0 | 1 | 2 | 3)[]> = {};
      for (const sn of s.snakes) {
        const d = botTurn(s, sn.id, 'normal');
        if (d !== null) inputs[sn.id] = [d];
      }
      s = step(s, inputs).state;
      if (n++ % 20 === 0) expect(parseState(JSON.parse(JSON.stringify(s)))).not.toBeNull();
      const occupied = new Set<number>();
      for (const sn of s.snakes) {
        if (!sn.alive) continue;
        expect(sn.body.length).toBeGreaterThanOrEqual(2);
        for (const cell of sn.body) occupied.add(cell);
        // Bodies are contiguous except for tunnel jumps (one end of the jump is a gap cell).
        for (let i = 1; i < sn.body.length; i++) {
          const a = sn.body[i - 1]!;
          const b = sn.body[i]!;
          const w = s.config.width;
          const adj = Math.abs((a % w) - (b % w)) + Math.abs(Math.floor(a / w) - Math.floor(b / w)) === 1;
          expect(adj || s.tunnels.some((t) => t.a === a || t.b === a || t.a === b || t.b === b)).toBe(true);
        }
      }
      const cells = s.pickups.map((p) => p.cell);
      expect(new Set(cells).size).toBe(cells.length); // no stacked pickups
      for (const cell of cells) {
        expect(occupied.has(cell)).toBe(false);
        expect(isWallCell(s, cell)).toBe(false);
      }
    }
  });

  it('hard bots beat easy bots', () => {
    let hardWins = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const r = simulate(seed + 300, ['hard', 'easy', 'hard', 'easy']);
      if (r.state.result!.winner === 0 || r.state.result!.winner === 2) hardWins++;
    }
    expect(hardWins).toBeGreaterThanOrEqual(3);
  });

  it('is fast: well under 2 ms per call on 40x40', () => {
    const r = simulate(9, ['hard', 'hard', 'normal', 'easy']);
    const avg = r.botMs / r.botCalls;
    expect(avg).toBeLessThan(0.5);
    // Crowded mid-game board, hard level.
    const s = simulate(10, ['hard', 'hard', 'hard', 'hard'], {}, 900).state;
    const t0 = performance.now();
    let calls = 0;
    for (let i = 0; i < 200; i++) for (const sn of s.snakes) (botTurn(s, sn.id, 'hard'), calls++);
    expect((performance.now() - t0) / calls).toBeLessThan(1);
  });
});
