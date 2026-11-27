/** Building match configs from UI choices. No DOM. */
import { createGame, defaultConfig } from '../engine';
import type { GameState, MatchConfig, PlayerId } from '../engine/types';
import type { BotLevel } from '../ai';
import type { Lobby, MatchSettings } from '../net/api';
import { DEFAULT_SETTINGS } from '../net/protocol';

export type ArenaSize = 'small' | 'medium' | 'large';
export const ARENA_SIZES: Record<ArenaSize, number> = { small: 28, medium: 40, large: 52 };

export function arenaSizeOf(s: Pick<MatchSettings, 'width'>): ArenaSize {
  let best: ArenaSize = 'medium';
  for (const k of Object.keys(ARENA_SIZES) as ArenaSize[]) if (Math.abs(ARENA_SIZES[k] - s.width) < Math.abs(ARENA_SIZES[best] - s.width)) best = k;
  return best;
}

export const TIME_OPTIONS = [60, 120, 180, 300] as const;
export const RESPAWN_OPTIONS = [0, 1, 3, 5] as const;
export const BOT_LEVELS: BotLevel[] = ['easy', 'normal', 'hard'];

export function newSeed(): number {
  return (Math.random() * 4294967296) >>> 0;
}

export interface OfflineSetup {
  /** Human players in slot order; the first one is player 0. */
  humans: string[];
  bots: number;
  botLevel: BotLevel;
  settings: MatchSettings;
}

export interface MatchPlan {
  config: MatchConfig;
  bots: Partial<Record<PlayerId, BotLevel>>;
}

export function settingsConfig(settings: MatchSettings, players: { id: PlayerId; name: string }[], seed = newSeed()): MatchConfig {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  return defaultConfig(players, {
    width: s.width,
    height: s.height,
    tickRate: s.tickRate,
    timeLimitSec: s.timeLimitSec,
    respawns: s.respawns,
    powerUps: s.powerUps,
    shrinkingArena: s.shrinkingArena,
    tunnels: s.tunnels,
    seed,
  });
}

export function offlinePlan(o: OfflineSetup, seed = newSeed()): MatchPlan {
  const players: { id: PlayerId; name: string }[] = [];
  const bots: Partial<Record<PlayerId, BotLevel>> = {};
  o.humans.slice(0, 4).forEach((name, i) => players.push({ id: i as PlayerId, name }));
  const nBots = Math.max(0, Math.min(4 - players.length, o.bots));
  for (let i = 0; i < nBots; i++) {
    const id = players.length as PlayerId;
    players.push({ id, name: `Bot ${id + 1}` });
    bots[id] = o.botLevel;
  }
  return { config: settingsConfig(o.settings, players, seed), bots };
}

/** Host: config from the lobby's occupied slots. */
export function lobbyPlan(lobby: Lobby, seed = newSeed()): MatchPlan {
  const players: { id: PlayerId; name: string }[] = [];
  const bots: Partial<Record<PlayerId, BotLevel>> = {};
  for (const s of lobby.slots) {
    if (s.kind === 'empty') continue;
    players.push({ id: s.id, name: s.name || `Player ${s.id + 1}` });
    if (s.kind === 'bot') bots[s.id] = s.botLevel ?? 'normal';
  }
  return { config: settingsConfig(lobby.settings, players, seed), bots };
}

export function newMatch(plan: MatchPlan): GameState {
  return createGame(plan.config);
}

/** Host may start: at least two snakes and every guest ready. */
export function canStart(lobby: Lobby): boolean {
  const used = lobby.slots.filter((s) => s.kind !== 'empty');
  return used.length >= 2 && used.every((s) => s.kind !== 'guest' || s.ready);
}

export function formatTime(sec: number): string {
  sec = Math.max(0, Math.ceil(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
