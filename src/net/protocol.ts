import type { Dir, GameEvent, PlayerId } from '../engine/types';
import type { ChatLine, Lobby, LobbySlot, MatchSettings, SlotKind } from './api';

export const PROTOCOL_VERSION = 1;
export const MAX_CHAT_LENGTH = 300;
export const MAX_NAME_LENGTH = 20;
export const MAX_INPUT_DIRS = 8;
const MAX_EVENTS = 64;

export const DEFAULT_SETTINGS: MatchSettings = {
  width: 40,
  height: 40,
  tickRate: 10,
  timeLimitSec: 180,
  respawns: 3,
  powerUps: true,
  shrinkingArena: true,
  tunnels: true,
};

/** Guest -> host. */
export type ToHost =
  | { t: 'hello'; v: number; name: string; pid?: string }
  | { t: 'ready'; ready: boolean }
  | { t: 'input'; dirs: Dir[]; seq: number }
  | { t: 'chat'; text: string }
  | { t: 'voice'; on: boolean }
  | { t: 'bye' }
  | { t: 'ping'; ts: number }
  | { t: 'pong'; ts: number };

/** Host -> guest. `state` fields are raw (validated by the session with the engine's parser). */
export type ToGuest =
  | { t: 'welcome'; v: number; id: PlayerId; lobby: Lobby; snapToken?: string }
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; lobby: Lobby }
  | { t: 'start'; state: unknown; m?: number }
  | { t: 'snap'; state: unknown; events: GameEvent[]; m?: number }
  | { t: 'toLobby' }
  | { t: 'chat'; line: ChatLine }
  | { t: 'closed'; reason: string }
  | { t: 'ping'; ts: number }
  | { t: 'pong'; ts: number };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
const isPid = (x: unknown): x is PlayerId => isInt(x, 0, 3);

export function sanitizeName(x: unknown, fallback: string): string {
  if (typeof x !== 'string') return fallback;
  const s = x.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME_LENGTH).trim();
  return s || fallback;
}

export function sanitizeChat(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  const s = x.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, MAX_CHAT_LENGTH);
  return s || null;
}

/** Clamp host-edited settings to sane ranges; ignores fields of the wrong type. */
export function mergeSettings(base: MatchSettings, patch: unknown): MatchSettings {
  const out = { ...base };
  if (!isObj(patch)) return out;
  const num = (k: 'width' | 'height' | 'tickRate' | 'timeLimitSec' | 'respawns', min: number, max: number) => {
    const v = patch[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(max, Math.max(min, Math.round(v)));
  };
  num('width', 12, 80);
  num('height', 12, 80);
  num('tickRate', 2, 30);
  num('timeLimitSec', 10, 3600);
  num('respawns', 0, 20);
  for (const k of ['powerUps', 'shrinkingArena', 'tunnels'] as const) if (typeof patch[k] === 'boolean') out[k] = patch[k];
  return out;
}

const KINDS: SlotKind[] = ['host', 'guest', 'bot', 'empty'];
const LEVELS = ['easy', 'normal', 'hard'];

export function parseLobby(x: unknown): Lobby | null {
  if (!isObj(x) || typeof x.code !== 'string' || x.code.length > 16) return null;
  if (!Array.isArray(x.slots) || x.slots.length !== 4 || !isObj(x.settings)) return null;
  const slots: LobbySlot[] = [];
  for (let i = 0; i < 4; i++) {
    const s = x.slots[i];
    if (!isObj(s) || s.id !== i || !KINDS.includes(s.kind as SlotKind) || typeof s.name !== 'string' || typeof s.ready !== 'boolean') return null;
    const slot: LobbySlot = { id: i as PlayerId, kind: s.kind as SlotKind, name: s.name.slice(0, MAX_NAME_LENGTH), ready: s.ready };
    if (typeof s.botLevel === 'string' && LEVELS.includes(s.botLevel)) slot.botLevel = s.botLevel as LobbySlot['botLevel'];
    if (typeof s.rtt === 'number' && Number.isFinite(s.rtt)) slot.rtt = Math.max(0, Math.min(60_000, Math.round(s.rtt)));
    if (typeof s.voiceId === 'string' && s.voiceId.length <= 100) slot.voiceId = s.voiceId;
    slots.push(slot);
  }
  const st = x.settings;
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const k of Object.keys(defaults)) if (typeof st[k] !== typeof defaults[k]) return null;
  return { code: x.code, slots, settings: mergeSettings(DEFAULT_SETTINGS, st) };
}

const EVENT_TYPES = new Set(['eat', 'power', 'death', 'respawn', 'out', 'tunnel', 'shrink-arena', 'countdown', 'start', 'over']);

function eventOk(e: unknown): boolean {
  if (!isObj(e) || typeof e.type !== 'string' || !EVENT_TYPES.has(e.type)) return false;
  if ('id' in e && !isPid(e.id)) return false;
  if (e.killer !== undefined && !isPid(e.killer)) return false;
  for (const k of ['cell', 'from', 'to', 'n', 'inset']) if (k in e && !isInt(e[k], 0, 1_000_000)) return false;
  return true;
}

/** Structural, cheap validation of events; unknown/malformed ones are dropped. */
export function parseEvents(x: unknown): GameEvent[] {
  if (!Array.isArray(x)) return [];
  return x.slice(0, MAX_EVENTS).filter(eventOk) as GameEvent[];
}

export function parseDirs(x: unknown): Dir[] | null {
  if (!Array.isArray(x) || x.length > MAX_INPUT_DIRS) return null;
  for (const d of x) if (!isInt(d, 0, 3)) return null;
  return x as Dir[];
}

export function parseToHost(raw: unknown): ToHost | null {
  if (!isObj(raw) || typeof raw.t !== 'string') return null;
  switch (raw.t) {
    case 'hello':
      if (!Number.isInteger(raw.v)) return null;
      return {
        t: 'hello',
        v: raw.v as number,
        name: sanitizeName(raw.name, ''),
        pid: typeof raw.pid === 'string' && raw.pid.length > 0 && raw.pid.length <= 100 ? raw.pid : undefined,
      };
    case 'ready':
      return typeof raw.ready === 'boolean' ? { t: 'ready', ready: raw.ready } : null;
    case 'input': {
      const dirs = parseDirs(raw.dirs);
      if (!dirs || !isInt(raw.seq, 0, 2_000_000_000)) return null;
      return { t: 'input', dirs, seq: raw.seq };
    }
    case 'chat': {
      const text = sanitizeChat(raw.text);
      return text ? { t: 'chat', text } : null;
    }
    case 'voice':
      return typeof raw.on === 'boolean' ? { t: 'voice', on: raw.on } : null;
    case 'bye':
      return { t: 'bye' };
    case 'ping':
    case 'pong':
      return typeof raw.ts === 'number' ? { t: raw.t, ts: raw.ts } : null;
    default:
      return null;
  }
}

const parseMatchNo = (x: unknown): number | undefined => (isInt(x, 0, 1_000_000_000) ? x : undefined);

/** Metadata the guest puts on its second (snapshot) PeerJS connection. */
export interface SnapChannelMeta {
  snap: true;
  token: string;
}
export function parseSnapMeta(x: unknown): SnapChannelMeta | null {
  if (!isObj(x) || x.snap !== true || typeof x.token !== 'string' || x.token.length === 0 || x.token.length > 128) return null;
  return { snap: true, token: x.token };
}

export function parseToGuest(raw: unknown): ToGuest | null {
  if (!isObj(raw) || typeof raw.t !== 'string') return null;
  switch (raw.t) {
    case 'welcome': {
      const lobby = parseLobby(raw.lobby);
      if (!lobby || !isPid(raw.id) || !Number.isInteger(raw.v)) return null;
      const snapToken = typeof raw.snapToken === 'string' && raw.snapToken.length > 0 && raw.snapToken.length <= 128 ? raw.snapToken : undefined;
      return { t: 'welcome', v: raw.v as number, id: raw.id, lobby, snapToken };
    }
    case 'reject':
      return { t: 'reject', reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 200) : 'The host did not let you in.' };
    case 'lobby': {
      const lobby = parseLobby(raw.lobby);
      return lobby ? { t: 'lobby', lobby } : null;
    }
    case 'start':
      return isObj(raw.state) ? { t: 'start', state: raw.state, m: parseMatchNo(raw.m) } : null;
    case 'snap':
      return isObj(raw.state) ? { t: 'snap', state: raw.state, events: parseEvents(raw.events), m: parseMatchNo(raw.m) } : null;
    case 'toLobby':
      return { t: 'toLobby' };
    case 'chat': {
      const l = raw.line;
      if (!isObj(l) || typeof l.name !== 'string' || (l.from !== null && !isPid(l.from))) return null;
      const text = sanitizeChat(l.text);
      if (!text) return null;
      return { t: 'chat', line: { from: l.from as PlayerId | null, name: l.name.slice(0, MAX_NAME_LENGTH), text } };
    }
    case 'closed':
      return { t: 'closed', reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 200) : 'The host closed the game.' };
    case 'ping':
    case 'pong':
      return typeof raw.ts === 'number' ? { t: raw.t, ts: raw.ts } : null;
    default:
      return null;
  }
}
