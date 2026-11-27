import { afterEach, describe, expect, it } from 'vitest';
import type { GameState } from '../src/engine/types';
import { NetError, createMemoryHub, createVoice } from '../src/net';
import type { ChatLine, HostSession } from '../src/net';
import { PROTOCOL_VERSION, parseToGuest, parseToHost } from '../src/net/protocol';
import { generateCode, normalizeCode } from '../src/net/roomCode';
import { HostCore } from '../src/net/session';
import { createMemoryPair } from '../src/net/transport';
import type { Transport } from '../src/net/transport';

const fakeState = (tick: number, extra: Record<string, unknown> = {}): GameState =>
  ({ tick, phase: 'playing', snakes: [], ...extra }) as unknown as GameState;

const validateState = (x: unknown): GameState | null =>
  typeof x === 'object' && x !== null && Number.isInteger((x as { tick?: unknown }).tick) ? (x as GameState) : null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 1000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await sleep(1);
  }
}
const settle = () => sleep(15);

const open: { close(): void; leave?(): void }[] = [];
afterEach(() => {
  for (const s of open.splice(0)) (s.leave ?? s.close).call(s);
});

async function setup(pingMs = 100_000) {
  const hub = createMemoryHub({ validateState, pingMs });
  const host = await hub.host('Hosty');
  open.push(host);
  const join = async (name: string) => {
    const g = await hub.join(host.code, name);
    open.push({ close: () => g.leave() });
    return g;
  };
  return { hub, host, join };
}

describe('room codes', () => {
  it('generates and normalises codes', () => {
    expect(generateCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(normalizeCode(' abc-234 ')).toBe('ABC234');
    expect(normalizeCode('ABC0O1')).toBeNull();
  });
});

describe('lobby', () => {
  it('starts with the host in slot 0 and 3 empty slots', async () => {
    const { host } = await setup();
    expect(host.lobby.slots.map((s) => s.kind)).toEqual(['host', 'empty', 'empty', 'empty']);
    expect(host.lobby.slots[0].name).toBe('Hosty');
    expect(host.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('joins up to 3 guests, rejects the 4th, and syncs the lobby', async () => {
    const { host, join } = await setup();
    const g1 = await join('Ann');
    const g2 = await join('Bob');
    const g3 = await join('Cy');
    expect([g1.myId, g2.myId, g3.myId]).toEqual([1, 2, 3]);
    await expect(join('Dan')).rejects.toMatchObject({ kind: 'rejected', message: expect.stringMatching(/full/i) });
    await settle();
    for (const g of [g1, g2, g3]) {
      expect(g.lobby.slots.map((s) => s.name)).toEqual(['Hosty', 'Ann', 'Bob', 'Cy']);
      expect(g.lobby.slots.map((s) => s.kind)).toEqual(['host', 'guest', 'guest', 'guest']);
    }
    expect(host.lobby.slots[2].name).toBe('Bob');
  });

  it('fires onLobby on host and guests', async () => {
    const { host, join } = await setup();
    let hostCalls = 0;
    host.onLobby = () => hostCalls++;
    const g = await join('Ann');
    let guestLobby = 0;
    g.onLobby = () => guestLobby++;
    host.setSettings({ timeLimitSec: 60 });
    await until(() => guestLobby > 0);
    expect(hostCalls).toBeGreaterThan(0);
    expect(g.lobby.settings.timeLimitSec).toBe(60);
  });

  it('applies and clamps settings; ignores junk', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    host.setSettings({ width: 20, height: 30, tickRate: 12, powerUps: false });
    host.setSettings({ timeLimitSec: 99999, respawns: -5 });
    host.setSettings({ width: 'x' as unknown as number, tunnels: 3 as unknown as boolean });
    await settle();
    expect(g.lobby.settings).toMatchObject({ width: 20, height: 30, tickRate: 12, powerUps: false, timeLimitSec: 3600, respawns: 0, tunnels: true });
    expect(host.lobby.settings).toEqual(g.lobby.settings);
  });

  it('sets bots and empties slots, and does not let bots replace guests', async () => {
    const { host, join } = await setup();
    const g = await join('Ann'); // slot 1
    host.setSlot(2, 'bot', 'hard');
    host.setSlot(3, 'bot');
    host.setSlot(1, 'bot'); // ignored: a guest sits there
    await settle();
    expect(g.lobby.slots[1].kind).toBe('guest');
    expect(g.lobby.slots[2]).toMatchObject({ kind: 'bot', botLevel: 'hard', ready: true });
    expect(g.lobby.slots[3]).toMatchObject({ kind: 'bot', botLevel: 'normal' });
    // bots fill the room: a new guest is rejected
    await expect(join('Late')).rejects.toBeInstanceOf(NetError);
    host.setSlot(3, 'empty');
    host.setSlot(0 as never, 'bot'); // slot 0 is the host and cannot be changed
    const g2 = await join('Late');
    expect(g2.myId).toBe(3);
    expect(host.lobby.slots[0].kind).toBe('host');
  });

  it('syncs ready flags', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    g.setReady(true);
    await until(() => host.lobby.slots[1].ready);
    await until(() => g.lobby.slots[1].ready);
    g.setReady(false);
    await until(() => !host.lobby.slots[1].ready);
  });

  it('kick removes a guest and tells them why', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    let reason = '';
    g.onClosed = (r) => (reason = r);
    host.kick(1);
    await until(() => reason !== '');
    expect(reason).toMatch(/removed|kick/i);
    expect(host.lobby.slots[1].kind).toBe('empty');
  });

  it('reports RTT per guest via ping/pong', async () => {
    const { host, join } = await setup(10);
    await join('Ann');
    await until(() => host.lobby.slots[1].rtt !== undefined);
    expect(host.lobby.slots[1].rtt).toBeGreaterThanOrEqual(0);
    expect(host.lobby.slots[2].rtt).toBeUndefined();
  });

  it('rejects joins with an unknown code or version mismatch', async () => {
    const { hub, host } = await setup();
    await expect(hub.join('ZZZZZZ', 'x')).rejects.toMatchObject({ kind: 'unknown-code' });
    await expect(hub.join('bad', 'x')).rejects.toMatchObject({ kind: 'unknown-code' });
    const [a, b] = createMemoryPair();
    (host as HostCore).accept(a);
    let reply: unknown;
    b.onMessage = (m) => (reply = m);
    b.send({ t: 'hello', v: PROTOCOL_VERSION + 1, name: 'old' });
    await until(() => reply !== undefined);
    expect(reply).toMatchObject({ t: 'reject' });
  });

  it('gives default and sanitised names', async () => {
    const { join } = await setup();
    const g = await join('   ');
    expect(g.lobby.slots[1].name).toBe('Player 2');
    const g2 = await join('x'.repeat(100) + '\n');
    expect(g2.lobby.slots[2].name.length).toBe(20);
  });
});

describe('chat', () => {
  it('relays guest chat via the host to everyone with names', async () => {
    const { host, join } = await setup();
    const g1 = await join('Ann');
    const g2 = await join('Bob');
    await settle();
    const seen: Record<string, ChatLine[]> = { h: [], g1: [], g2: [] };
    host.onChat = (l) => seen.h.push(l);
    g1.onChat = (l) => seen.g1.push(l);
    g2.onChat = (l) => seen.g2.push(l);
    g1.sendChat('  hello  ');
    await until(() => seen.g2.length > 0 && seen.g1.length > 0 && seen.h.length > 0);
    const want = { from: 1, name: 'Ann', text: 'hello' };
    expect(seen.h).toEqual([want]);
    expect(seen.g1).toEqual([want]);
    expect(seen.g2).toEqual([want]);
    host.sendChat('welcome');
    await until(() => seen.g2.length > 1);
    expect(seen.g2[1]).toEqual({ from: 0, name: 'Hosty', text: 'welcome' });
  });

  it('caps chat length and drops empty chat', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const lines: ChatLine[] = [];
    host.onChat = (l) => lines.push(l);
    g.sendChat('x'.repeat(5000));
    g.sendChat('   ');
    await until(() => lines.length > 0);
    await settle();
    expect(lines).toHaveLength(1);
    expect(lines[0].text.length).toBe(300);
  });

  it('announces joins and leaves as system lines', async () => {
    const { host, join } = await setup();
    const lines: ChatLine[] = [];
    host.onChat = (l) => lines.push(l);
    const g = await join('Ann');
    await until(() => lines.length === 1);
    expect(lines[0]).toMatchObject({ from: null, text: 'Ann joined.' });
    g.leave();
    await until(() => lines.length === 2);
    expect(lines[1].text).toBe('Ann left.');
  });
});

describe('match flow', () => {
  it('broadcasts start, snapshots and return to lobby; relays inputs with seq', async () => {
    const { host, join } = await setup();
    const g1 = await join('Ann');
    const g2 = await join('Bob');
    const starts: number[] = [];
    const snaps: { tick: number; events: unknown[] }[] = [];
    let back = 0;
    g1.onMatchStart = (s) => starts.push(s.tick);
    g2.onMatchStart = (s) => starts.push(s.tick);
    g1.onSnapshot = (s, e) => snaps.push({ tick: s.tick, events: e });
    g1.onReturnToLobby = () => back++;
    g2.onReturnToLobby = () => back++;
    const inputs: [number, number[], number][] = [];
    host.onInput = (id, dirs, seq) => inputs.push([id, dirs, seq]);

    host.startMatch(fakeState(0));
    await until(() => starts.length === 2);

    g1.sendInput([1]);
    g1.sendInput([2, 3]);
    g2.sendInput([0]);
    await until(() => inputs.length === 3);
    expect(inputs).toContainEqual([1, [1], 0]);
    expect(inputs).toContainEqual([1, [2, 3], 1]);
    expect(inputs).toContainEqual([2, [0], 0]);

    host.sendSnapshot(fakeState(1), [{ type: 'start' }]);
    host.sendSnapshot(fakeState(2), []);
    await until(() => snaps.length === 2);
    expect(snaps.map((s) => s.tick)).toEqual([1, 2]);
    expect(snaps[0].events).toEqual([{ type: 'start' }]);

    host.returnToLobby();
    await until(() => back === 2);
    // inputs are ignored outside a match
    g1.sendInput([1]);
    await settle();
    expect(inputs).toHaveLength(3);
  });

  it('drops stale, duplicate-seq and invalid data', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(5), []);
    host.sendSnapshot(fakeState(3), []); // stale
    host.sendSnapshot(fakeState(7), []);
    host.sendSnapshot(fakeState(6), []); // stale
    host.sendSnapshot({ tick: 'x' } as unknown as GameState, []); // fails validateState
    host.sendSnapshot(fakeState(8), [{ type: 'bogus' } as never, { type: 'respawn', id: 9 } as never, { type: 'respawn', id: 1 }]);
    await until(() => ticks.length === 3);
    await settle();
    expect(ticks).toEqual([5, 7, 8]);
  });

  it('filters malformed events and ignores snapshots before a match', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const got: unknown[][] = [];
    g.onSnapshot = (_s, e) => got.push(e);
    host.sendSnapshot(fakeState(1), []); // host not in a match: nothing sent
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(1), [{ type: 'bogus' } as never, { type: 'respawn', id: 9 } as never, { type: 'respawn', id: 1 }]);
    await until(() => got.length === 1);
    expect(got[0]).toEqual([{ type: 'respawn', id: 1 }]);
  });

  it('a new tick sequence is accepted after returning to the lobby', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(50), []);
    host.returnToLobby();
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(1), []);
    await until(() => ticks.length === 2);
    expect(ticks).toEqual([50, 1]);
  });

  it('rejects joins while a match is in progress, accepts after return to lobby', async () => {
    const { host, join } = await setup();
    await join('Ann');
    host.startMatch(fakeState(0));
    await expect(join('Late')).rejects.toMatchObject({ kind: 'rejected', message: expect.stringMatching(/in progress/i) });
    host.returnToLobby();
    const g = await join('Late');
    expect(g.myId).toBe(2);
  });

  it('resets ready flags on return to lobby', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    g.setReady(true);
    await until(() => host.lobby.slots[1].ready);
    host.startMatch(fakeState(0));
    host.returnToLobby();
    await until(() => !g.lobby.slots[1].ready && g.lobby.slots[1].kind === 'guest');
  });

  it('ignores invalid inputs and out-of-order seq', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const inputs: [number, number[], number][] = [];
    host.onInput = (id, d, s) => inputs.push([id, d, s]);
    host.startMatch(fakeState(0));
    g.sendInput([]); // nothing to send
    g.sendInput([7 as never]); // invalid dir
    g.sendInput([1]);
    await until(() => inputs.length === 1);
    expect(inputs[0]).toEqual([1, [1], 0]);
  });
});

describe('disconnects', () => {
  it('guest leaving mid-match fires onGuestLeft and frees the slot', async () => {
    const { host, join } = await setup();
    const g1 = await join('Ann');
    await join('Bob');
    const left: number[] = [];
    host.onGuestLeft = (id) => left.push(id);
    host.startMatch(fakeState(0));
    g1.leave();
    await until(() => left.length === 1);
    expect(left).toEqual([1]);
    expect(host.lobby.slots[1].kind).toBe('empty');
    expect(host.lobby.slots[2].kind).toBe('guest');
  });

  it('guest transport dropping mid-match also fires onGuestLeft', async () => {
    const { host } = await setup();
    const [a, b] = createMemoryPair();
    (host as HostCore).accept(a);
    let welcomed = false;
    b.onMessage = (m) => {
      if ((m as { t?: string }).t === 'welcome') welcomed = true;
    };
    b.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Raw' });
    await until(() => welcomed);
    const left: number[] = [];
    host.onGuestLeft = (id) => left.push(id);
    host.startMatch(fakeState(0));
    b.close();
    await until(() => left.length === 1);
    expect(left).toEqual([1]);
  });

  it('does not fire onGuestLeft in the lobby', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    let left = 0;
    host.onGuestLeft = () => left++;
    g.leave();
    await until(() => host.lobby.slots[1].kind === 'empty');
    expect(left).toBe(0);
  });

  it('host close notifies every guest', async () => {
    const { host, join } = await setup();
    const g1 = await join('Ann');
    const g2 = await join('Bob');
    const reasons: string[] = [];
    g1.onClosed = (r) => reasons.push(r);
    g2.onClosed = (r) => reasons.push(r);
    host.close();
    await until(() => reasons.length === 2);
    expect(reasons[0]).toMatch(/host closed/i);
  });

  it('can rejoin after leaving', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    g.leave();
    await until(() => host.lobby.slots[1].kind === 'empty');
    const g2 = await join('Ann');
    expect(g2.myId).toBe(1);
    await until(() => host.lobby.slots[1].kind === 'guest');
  });

  it('drops a silent guest (dead link) using the ping timer', async () => {
    const { host, join } = await setup(5);
    await join('Ann');
    // pretend the guest has been silent for a long time
    const core = host as unknown as { conns: Map<number, { lastRx: number }> };
    core.conns.get(1)!.lastRx = Date.now() - 60_000;
    await until(() => host.lobby.slots[1].kind === 'empty');
  });
});

describe('malformed messages', () => {
  it('host ignores garbage from a guest and keeps working', async () => {
    const { host } = await setup();
    const [a, b] = createMemoryPair();
    (host as HostCore).accept(a);
    const got: { t?: string }[] = [];
    b.onMessage = (m) => got.push(m as { t?: string });
    // garbage before hello is ignored too
    for (const junk of [null, 5, 'x', [], {}, { t: 3 }, { t: 'chat', text: 'early' }]) b.send(junk);
    b.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Raw' });
    await until(() => got.some((m) => m.t === 'welcome'));
    host.startMatch(fakeState(0));
    const inputs: unknown[] = [];
    const chats: ChatLine[] = [];
    host.onInput = (...a) => inputs.push(a);
    host.onChat = (l) => chats.push(l);
    const junk: unknown[] = [
      null,
      42,
      'hi',
      [1, 2],
      {},
      { t: 'nope' },
      { t: 'input' },
      { t: 'input', dirs: 'x', seq: 0 },
      { t: 'input', dirs: [9], seq: 0 },
      { t: 'input', dirs: [1], seq: -1 },
      { t: 'input', dirs: [1], seq: 1.5 },
      { t: 'input', dirs: new Array(100).fill(1), seq: 1 },
      { t: 'chat', text: 5 },
      { t: 'chat', text: '' },
      { t: 'ready', ready: 'yes' },
      { t: 'lobby', lobby: {} },
      { t: 'start', state: {} },
    ];
    for (const j of junk) b.send(j);
    b.send({ t: 'input', dirs: [2], seq: 0 });
    await until(() => inputs.length === 1);
    await settle();
    expect(inputs).toHaveLength(1);
    expect(chats).toHaveLength(0);
    expect(host.lobby.slots[1].ready).toBe(false);
  });

  it('guest ignores garbage from the host', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const snaps: number[] = [];
    g.onSnapshot = (s) => snaps.push(s.tick);
    let lobbies = 0;
    g.onLobby = () => lobbies++;
    const core = host as unknown as { conns: Map<number, { t: { send(x: unknown): void } }> };
    const t = core.conns.get(1)!.t;
    host.startMatch(fakeState(0));
    for (const j of [null, 1, 'x', {}, { t: 'lobby', lobby: { code: 'A', slots: [], settings: {} } }, { t: 'snap' }, { t: 'snap', state: 5 }, { t: 'chat', line: { from: 9, name: 'x', text: 'y' } }]) t.send(j);
    host.sendSnapshot(fakeState(1), []);
    await until(() => snaps.length === 1);
    expect(lobbies).toBe(0);
    expect(g.lobby.slots).toHaveLength(4);
  });

  it('wire parsers validate structure', () => {
    expect(parseToHost({ t: 'input', dirs: [0, 1], seq: 3 })).toEqual({ t: 'input', dirs: [0, 1], seq: 3 });
    expect(parseToHost({ t: 'chat', text: 'y'.repeat(900) })).toMatchObject({ text: 'y'.repeat(300) });
    expect(parseToGuest({ t: 'closed', reason: 5 })).toMatchObject({ t: 'closed' });
    expect(parseToGuest({ t: 'toLobby' })).toEqual({ t: 'toLobby' });
    expect(parseToGuest('x')).toBeNull();
  });
});

describe('voice', () => {
  it('never throws when voice is unavailable (memory sessions / no mic)', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const v = createVoice(g);
    const notes: string[] = [];
    v.onMessage = (m) => notes.push(m);
    await expect(v.join()).resolves.toBeUndefined();
    expect(v.joined).toBe(false);
    expect(notes.length).toBe(1);
    v.setMuted(true);
    expect(v.muted).toBe(true);
    v.leave();
    v.dispose();
    createVoice(host as HostSession).dispose();
    // the data session is unaffected
    const lines: ChatLine[] = [];
    host.onChat = (l) => lines.push(l);
    g.sendChat('still works');
    await until(() => lines.length === 1);
  });

  it('announces voice ids through the lobby', async () => {
    const { host, join } = await setup();
    const g = await join('Ann');
    const ep = (g as unknown as { voiceEndpoint: { setActive(on: boolean): void } }).voiceEndpoint;
    ep.setActive(true);
    await until(() => host.lobby.slots[1].voiceId !== undefined);
    expect(g.lobby.slots[0].voiceId).toBeUndefined();
    ep.setActive(false);
    await until(() => host.lobby.slots[1].voiceId === undefined);
  });
});

describe('snapshot channel', () => {
  /** Record the `t` of every message sent through a (host-side) transport. */
  const spy = (t: Transport): string[] => {
    const seen: string[] = [];
    const orig = t.send.bind(t);
    t.send = (d) => {
      seen.push((d as { t: string }).t);
      orig(d);
    };
    return seen;
  };
  const hubWith = async (mem: Parameters<typeof createMemoryHub>[1] = {}, warn?: (m: string) => void) => {
    const hub = createMemoryHub({ validateState, pingMs: 100_000, warn }, mem);
    const host = await hub.host('Hosty');
    open.push(host);
    const join = async (name: string) => {
      const g = await hub.join(host.code, name);
      open.push({ close: () => g.leave() });
      await settle();
      return g;
    };
    return { hub, host, join };
  };

  it('sends snapshots over the second channel once it is open; everything else stays on main', async () => {
    const { hub, host, join } = await hubWith();
    const g = await join('Ann');
    const link = hub.links[0];
    expect(link.snap).not.toBeNull();
    const main = spy(link.main[0]);
    const snap = spy(link.snap![0]);
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(1), []);
    host.sendSnapshot(fakeState(2), []);
    host.sendChat('hi');
    await until(() => ticks.length === 2);
    expect(snap).toEqual(['snap', 'snap']);
    expect(main).toContain('start');
    expect(main).toContain('chat');
    expect(main).not.toContain('snap');
  });

  it('falls back to the main channel when no snapshot channel exists', async () => {
    const { hub, host, join } = await hubWith({ noSnapChannel: true });
    const g = await join('Ann');
    expect(hub.links[0].snap).toBeNull();
    const main = spy(hub.links[0].main[0]);
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(1), []);
    await until(() => ticks.length === 1);
    expect(main).toContain('snap');
  });

  it('falls back to main after the snapshot channel closes, without dropping the guest', async () => {
    const { hub, host, join } = await hubWith();
    const g = await join('Ann');
    let closed = false;
    g.onClosed = () => (closed = true);
    const link = hub.links[0];
    const main = spy(link.main[0]);
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    link.snap![1].close();
    await settle();
    host.sendSnapshot(fakeState(1), []);
    await until(() => ticks.length === 1);
    expect(main).toContain('snap');
    expect(closed).toBe(false);
    expect(host.lobby.slots[1].kind).toBe('guest');
  });

  it('rejects snapshot channels with an unknown token, a missing token or a second channel', async () => {
    const { hub, host, join } = await hubWith();
    await join('Ann');
    const token = (hub.links[0].snap![0].meta as { token: string }).token;
    const tryOpen = async (meta: unknown) => {
      const [a, b] = createMemoryPair({ meta });
      let closed = false;
      b.onClose = () => (closed = true);
      (host as HostCore).accept(a);
      await settle();
      return closed;
    };
    expect(await tryOpen({ snap: true, token: 'nope' })).toBe(true);
    expect(await tryOpen({ snap: true })).toBe(true);
    expect(await tryOpen('junk')).toBe(true);
    expect(await tryOpen({ snap: true, token })).toBe(true); // already has one
    expect(hub.links[0].snap![0].send).toBeDefined();
  });

  it('closes the snapshot channel when the guest leaves', async () => {
    const { hub, join } = await hubWith();
    const g = await join('Ann');
    const sa = hub.links[0].snap![0] as unknown as { closed: boolean };
    g.leave();
    await until(() => sa.closed);
  });

  it('drops stale and out-of-order snapshots coming over the unordered channel', async () => {
    const { host, join } = await hubWith({ snapDelay: (n) => (n === 0 ? 40 : 0) });
    const g = await join('Ann');
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(1), []); // arrives last
    host.sendSnapshot(fakeState(2), []);
    host.sendSnapshot(fakeState(3), []);
    await sleep(80);
    expect(ticks).toEqual([2, 3]);
  });

  it('drops snapshots of a previous match that arrive after the next start', async () => {
    const { host, join } = await hubWith({ snapDelay: (n) => (n === 0 ? 50 : 0) });
    const g = await join('Ann');
    const ticks: number[] = [];
    const starts: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    g.onMatchStart = (s) => starts.push(s.tick);
    host.startMatch(fakeState(0));
    host.sendSnapshot(fakeState(50), []); // delayed, belongs to match 1
    await until(() => starts.length === 1);
    host.returnToLobby();
    await settle();
    host.startMatch(fakeState(0));
    await until(() => starts.length === 2);
    host.sendSnapshot(fakeState(1), []);
    await sleep(90);
    expect(ticks).toEqual([1]);
  });

  it('ignores snapshots that arrive before start or after toLobby', async () => {
    const { hub, host, join } = await hubWith();
    const g = await join('Ann');
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    // a snapshot injected on the snapshot channel before any match started
    hub.links[0].snap![0].send({ t: 'snap', state: fakeState(9), events: [], m: 1 });
    await settle();
    host.startMatch(fakeState(0));
    host.returnToLobby();
    await settle();
    hub.links[0].snap![0].send({ t: 'snap', state: fakeState(10), events: [], m: 1 });
    await settle();
    expect(ticks).toEqual([]);
  });

  it('skips oversized snapshots (logging once) without killing the connection', async () => {
    const warns: string[] = [];
    const { hub, host, join } = await hubWith({}, (m) => warns.push(m));
    const g = await join('Ann');
    let closed = false;
    g.onClosed = () => (closed = true);
    const ticks: number[] = [];
    g.onSnapshot = (s) => ticks.push(s.tick);
    host.startMatch(fakeState(0));
    const big = { blob: 'x'.repeat(20_000) };
    host.sendSnapshot(fakeState(1, big), []);
    host.sendSnapshot(fakeState(2, big), []);
    host.sendSnapshot(fakeState(3), []);
    await until(() => ticks.length === 1);
    expect(ticks).toEqual([3]);
    expect(warns).toHaveLength(1);
    expect(closed).toBe(false);
    expect(hub.links[0].snap![0]).toBeDefined();
    g.sendChat('still alive');
    await settle();
    expect(host.lobby.slots[1].kind).toBe('guest');
  });

  it('a non-fatal transport error (message too big) does not close the memory pipe', async () => {
    const [a, b] = createMemoryPair();
    let closed = false;
    let errors = 0;
    a.onClose = () => (closed = true);
    b.onClose = () => (closed = true);
    a.onError = () => errors++;
    a.send({ t: 'x', pad: 'y'.repeat(17_000) });
    await settle();
    expect(errors).toBe(1);
    expect(closed).toBe(false);
  });
});
