/** Match settings editor (home settings dialog and the online lobby). */
import type { MatchSettings } from '../net/api';
import { ARENA_SIZES, arenaSizeOf, RESPAWN_OPTIONS, TIME_OPTIONS, type ArenaSize } from '../game/setup';
import { h } from './dom';
import { segmented, toggle } from './widgets';

export const SPEEDS = [
  { value: 6, text: 'Slow' },
  { value: 8, text: 'Chill' },
  { value: 10, text: 'Normal' },
  { value: 13, text: 'Fast' },
];

export function settingsSummary(s: MatchSettings): string {
  const size = arenaSizeOf(s);
  const parts = [
    `${size[0]!.toUpperCase()}${size.slice(1)} arena`,
    `${Math.round(s.timeLimitSec / 60)} min`,
    `${s.respawns} respawn${s.respawns === 1 ? '' : 's'}`,
  ];
  if (s.powerUps) parts.push('power-ups');
  if (s.shrinkingArena) parts.push('shrinking');
  if (s.tunnels) parts.push('tunnels');
  return parts.join(' · ');
}

export function settingsForm(get: () => MatchSettings, set: (patch: Partial<MatchSettings>) => void, disabled = false): HTMLElement {
  const sizes = Object.keys(ARENA_SIZES) as ArenaSize[];
  const nearest = <T extends number>(opts: readonly T[], v: number): T => opts.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  return h(
    'div',
    { class: 'settings-form' },
    segmented(
      'Arena',
      sizes.map((k) => ({ value: k, text: k[0]!.toUpperCase() + k.slice(1), sub: `${ARENA_SIZES[k]}×${ARENA_SIZES[k]}` })),
      () => arenaSizeOf(get()),
      (v) => set({ width: ARENA_SIZES[v], height: ARENA_SIZES[v] }),
      { disabled },
    ),
    segmented(
      'Time limit',
      TIME_OPTIONS.map((t) => ({ value: t, text: `${t / 60} min` })),
      () => nearest(TIME_OPTIONS, get().timeLimitSec),
      (v) => set({ timeLimitSec: v }),
      { disabled },
    ),
    segmented(
      'Respawns',
      RESPAWN_OPTIONS.map((r) => ({ value: r, text: String(r) })),
      () => nearest(RESPAWN_OPTIONS, get().respawns),
      (v) => set({ respawns: v }),
      { disabled },
    ),
    segmented(
      'Speed',
      SPEEDS,
      () => nearest(SPEEDS.map((x) => x.value), get().tickRate),
      (v) => set({ tickRate: v }),
      { disabled },
    ),
    h(
      'div',
      { class: 'toggles' },
      toggle('Power-ups', () => get().powerUps, (v) => set({ powerUps: v }), { disabled, hint: 'Speed, ghost, magnet, shrink' }),
      toggle('Shrinking arena', () => get().shrinkingArena, (v) => set({ shrinkingArena: v }), { disabled, hint: 'Walls close in during the second half' }),
      toggle('Tunnels', () => get().tunnels, (v) => set({ tunnels: v }), { disabled, hint: 'Paired gaps in the outer wall' }),
    ),
  );
}
