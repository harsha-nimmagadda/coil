/** Public engine API. See types.ts for the contract. */
export type * from './types';
export { defaultConfig, createGame, step, normalizeConfig, ticksFor, ticksUntilShrink, findSpawn } from './rules';
export { parseState } from './parse';
export {
  cellXY,
  cellAt,
  isWall,
  isWallCell,
  moveCell,
  ringOf,
  ringOfCell,
  maxInset,
  snakeLength,
  isOut,
  hasEffect,
  isPhased,
  opposite,
  DX,
  DY,
} from './grid';
export { createRng, type Rng } from './rng';
export * as TUNING from './tuning';
