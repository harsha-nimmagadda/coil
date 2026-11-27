/**
 * All gameplay tuning numbers in one place. Durations are in seconds and converted to ticks with
 * `toTicks(sec, tickRate)`, so the game feels the same at any tick rate.
 * Tuned for 10 ticks/s on a 40x40 grid with 2-4 snakes.
 */

/** Grid size limits accepted by createGame/parseState. */
export const MIN_GRID = 12;
export const MAX_GRID = 80;
export const MAX_TICK_RATE = 60;
export const MAX_TIME_LIMIT_SEC = 3600;
export const MIN_TIME_LIMIT_SEC = 10;
export const MAX_RESPAWNS = 20;
export const MAX_START_LENGTH = 20;
export const MAX_NAME_LENGTH = 24;

export const COUNTDOWN_SEC = 3;

/** Below this many cells a snake dies (starved). */
export const MIN_LENGTH = 2;

// Food
export const FOOD_GROWTH = 1;
export const BIGFOOD_GROWTH = 3;
/** Chance a newly spawned food item is big food. */
export const BIGFOOD_CHANCE = 0.12;
/** Target number of food items on the board: base + perSnake * players still in the match. */
export const FOOD_BASE = 3;
export const FOOD_PER_SNAKE = 2;
/** At most this many food items appear per tick while below target. */
export const FOOD_SPAWN_PER_TICK = 2;
/** A dead snake drops one food every N body cells. */
export const DEATH_DROP_EVERY = 2;
/** Hard cap on pickups present at once (keeps snapshots small). */
export const MAX_PICKUPS = 150;

// Hunger
/** Seconds without eating before the tail starts shrinking. */
export const HUNGER_START_SEC = 8;
/** Then one tail cell is lost every this many seconds. */
export const HUNGER_INTERVAL_SEC = 0.6;

// Respawn
export const RESPAWN_DELAY_SEC = 2;
export const INVULNERABLE_SEC = 1.5;
/** Random candidate positions tried by the safe spawn search. */
export const SPAWN_TRIES = 80;
/** Free straight cells required in front of a spawned head. */
export const SPAWN_CLEAR_AHEAD = 10;
/** How far ahead the spawn search looks (more clear cells score higher). */
export const SPAWN_SCAN_AHEAD = 16;
/** Preferred minimum Manhattan distance from other heads. */
export const SPAWN_HEAD_DISTANCE = 6;

// Power-ups
/** Average seconds between power-up spawns (while below the cap). */
export const POWERUP_INTERVAL_SEC = 7;
export const POWERUP_MAX = 2;
/** Seconds an uncollected power-up stays on the board. */
export const POWERUP_TTL_SEC = 12;
/** Relative spawn weights. */
export const POWERUP_WEIGHTS = { speed: 3, ghost: 3, magnet: 3, shrink: 2 } as const;
export const SPEED_SEC = 5;
export const GHOST_SEC = 6;
export const MAGNET_SEC = 8;
/** Chebyshev radius around the head within which food is pulled one cell per tick. */
export const MAGNET_RADIUS = 6;
/** `shrink` cuts every other living snake by this fraction... */
export const SHRINK_FRACTION = 0.3;
/** ...but never below this length (snakes already shorter are untouched). */
export const SHRINK_MIN_KEEP = 3;

// Shrinking arena
/** Fraction of the time limit after which rings start closing. */
export const ARENA_SHRINK_START = 0.5;
/** Seconds between ring closings. */
export const ARENA_RING_INTERVAL_SEC = 6;
/** The playable interior never gets smaller than this many cells per side. */
export const ARENA_MIN_INNER = 14;

export function toTicks(sec: number, tickRate: number): number {
  return Math.max(1, Math.round(sec * tickRate));
}
