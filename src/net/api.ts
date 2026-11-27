/**
 * NET CONTRACT. Implemented by src/net/*, used by src/game and src/ui.
 * Star topology: the host holds one PeerJS data connection per guest (max 3 guests).
 * The game state itself is opaque here: the net layer sends GameState snapshots and validates them
 * with the engine's parseState().
 */
import type { Dir, GameEvent, GameState, MatchConfig, PlayerId } from '../engine/types';

export type SlotKind = 'host' | 'guest' | 'bot' | 'empty';

export interface LobbySlot {
  id: PlayerId;
  kind: SlotKind;
  name: string;
  botLevel?: 'easy' | 'normal' | 'hard';
  ready: boolean;
  /** Round-trip time in ms for guests (undefined for others). */
  rtt?: number;
  /** PeerJS id of this human's voice endpoint; present only while they are in the voice chat. */
  voiceId?: string;
}

/** Host-editable match settings (a subset of MatchConfig; players/seed are filled in at start). */
export type MatchSettings = Pick<
  MatchConfig,
  'width' | 'height' | 'tickRate' | 'timeLimitSec' | 'respawns' | 'powerUps' | 'shrinkingArena' | 'tunnels'
>;

export interface Lobby {
  code: string;
  slots: LobbySlot[]; // always length 4
  settings: MatchSettings;
}

export interface ChatLine {
  from: PlayerId | null; // null = system message
  name: string;
  text: string;
}

export interface HostSession {
  readonly code: string;
  readonly lobby: Lobby;
  /** Fired whenever slots/settings change (join, leave, ready, bot added...). */
  onLobby: ((lobby: Lobby) => void) | null;
  /** A guest pressed a direction. `seq` increases per guest. */
  onInput: ((id: PlayerId, dirs: Dir[], seq: number) => void) | null;
  onChat: ((line: ChatLine) => void) | null;
  /** A guest's connection dropped mid-match (their snake keeps going straight / is taken over by a bot, host decides). */
  onGuestLeft: ((id: PlayerId) => void) | null;

  setSettings(s: Partial<MatchSettings>): void;
  setSlot(id: PlayerId, kind: 'bot' | 'empty', botLevel?: LobbySlot['botLevel']): void;
  kick(id: PlayerId): void;
  /** Tell guests the match is starting with this initial state. */
  startMatch(state: GameState): void;
  /** Broadcast one tick (call every tick). */
  sendSnapshot(state: GameState, events: GameEvent[]): void;
  /** Back to lobby (after results). */
  returnToLobby(): void;
  sendChat(text: string): void;
  close(): void;
}

export interface GuestSession {
  readonly code: string;
  readonly myId: PlayerId;
  readonly lobby: Lobby;
  onLobby: ((lobby: Lobby) => void) | null;
  onMatchStart: ((state: GameState) => void) | null;
  onSnapshot: ((state: GameState, events: GameEvent[]) => void) | null;
  onReturnToLobby: (() => void) | null;
  onChat: ((line: ChatLine) => void) | null;
  /** Host left or connection lost. */
  onClosed: ((reason: string) => void) | null;

  sendInput(dirs: Dir[]): void;
  setReady(ready: boolean): void;
  sendChat(text: string): void;
  leave(): void;
}

/*
 * src/net/index.ts must export:
 *   hostGame(name: string): Promise<HostSession>
 *   joinGame(code: string, name: string): Promise<GuestSession>
 *   createMemoryHub(): { host(name): Promise<HostSession>; join(code, name): Promise<GuestSession> }  // in-memory, for tests
 *   Voice: createVoice(session: HostSession | GuestSession) => { join(): Promise<void>; leave(): void; setMuted(m: boolean): void; onPeers: ... }
 *     (full mesh of PeerJS media calls among everyone in the room; host shares peer ids via the lobby).
 *   NetError, describeNetError (as in TriLine).
 */
