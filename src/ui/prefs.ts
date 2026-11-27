/** Saved user preferences. */
import type { BotLevel } from '../ai';
import type { MatchSettings } from '../net/api';
import { DEFAULT_SETTINGS, mergeSettings } from '../net/protocol';
import { isTouchDevice } from '../input/dpad';
import { readStore, writeStore } from './storage';

export interface Prefs {
  name: string;
  settings: MatchSettings;
  bots: number;
  botLevel: BotLevel;
  /** Fill bots in local 2-player. */
  localBots: number;
  dpad: boolean;
}

const KEY = 'coil.prefs.v1';

export function defaultPrefs(): Prefs {
  return { name: '', settings: { ...DEFAULT_SETTINGS }, bots: 2, botLevel: 'normal', localBots: 0, dpad: isTouchDevice() };
}

export function loadPrefs(): Prefs {
  const d = defaultPrefs();
  try {
    const raw = readStore(KEY);
    if (!raw) return d;
    const p = JSON.parse(raw) as Partial<Prefs>;
    return {
      name: typeof p.name === 'string' ? p.name.slice(0, 20) : d.name,
      settings: mergeSettings(DEFAULT_SETTINGS, p.settings),
      bots: typeof p.bots === 'number' ? Math.max(1, Math.min(3, p.bots)) : d.bots,
      botLevel: p.botLevel === 'easy' || p.botLevel === 'hard' || p.botLevel === 'normal' ? p.botLevel : d.botLevel,
      localBots: typeof p.localBots === 'number' ? Math.max(0, Math.min(2, p.localBots)) : d.localBots,
      dpad: typeof p.dpad === 'boolean' ? p.dpad : d.dpad,
    };
  } catch {
    return d;
  }
}

export function savePrefs(p: Prefs): void {
  writeStore(KEY, JSON.stringify(p));
}

export function displayName(p: Prefs): string {
  return p.name.trim() || 'Player';
}
