/**
 * Every colour and size the renderer uses. Phase-2 art swaps this object (or replaces the draw helpers that read it)
 * without touching game code. CSS mirrors the main colours in style.css (:root variables).
 */
import type { PowerKind } from '../engine/types';

export interface SnakeColors {
  body: string;
  dark: string;
  light: string;
}

export interface Theme {
  bg: string;
  floor: string;
  floorAlt: string;
  grid: string;
  wall: string;
  wallEdge: string;
  wallHatch: string;
  /** Next arena ring about to close. */
  warn: string;
  /** One colour per tunnel pair (both mouths of a pair share it). */
  tunnels: string[];
  snakes: SnakeColors[];
  eyeWhite: string;
  pupil: string;
  food: string;
  foodGlow: string;
  bigfood: string;
  power: Record<PowerKind, string>;
  powerBg: string;
  tagBg: string;
  tagText: string;
  font: string;
  /** Body stroke width as a fraction of a cell. */
  bodyWidth: number;
  outlineWidth: number;
  headRadius: number;
}

export const DEFAULT_THEME: Theme = {
  bg: '#0a0d16',
  floor: '#111626',
  floorAlt: '#131a2c',
  grid: 'rgba(255,255,255,0.035)',
  wall: '#262d48',
  wallEdge: '#4a5584',
  wallHatch: 'rgba(255,255,255,0.05)',
  warn: '#ff4d6a',
  tunnels: ['#22d3ee', '#e879f9', '#a3e635', '#fb923c'],
  snakes: [
    { body: '#4ade80', dark: '#166534', light: '#bbf7d0' },
    { body: '#38bdf8', dark: '#075985', light: '#bae6fd' },
    { body: '#f472b6', dark: '#9d174d', light: '#fbcfe8' },
    { body: '#fbbf24', dark: '#92400e', light: '#fde68a' },
  ],
  eyeWhite: '#ffffff',
  pupil: '#0b1020',
  food: '#fff1c1',
  foodGlow: 'rgba(255,241,193,0.25)',
  bigfood: '#ff7a45',
  power: { speed: '#ffe14d', ghost: '#c4b5fd', magnet: '#ff6b6b', shrink: '#2dd4bf' },
  powerBg: '#1b2238',
  tagBg: 'rgba(8,10,20,0.72)',
  tagText: '#e7ecff',
  font: '600 {px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  bodyWidth: 0.62,
  outlineWidth: 0.8,
  headRadius: 0.44,
};

export function snakeColors(theme: Theme, id: number): SnakeColors {
  return theme.snakes[id % theme.snakes.length]!;
}

export function font(theme: Theme, px: number): string {
  return theme.font.replace('{px}', String(Math.round(px)));
}
