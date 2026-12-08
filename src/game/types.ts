// The shapes the rules share. No browser in here.

/** One stretch of corridor between two crossings. */
export interface Seg {
  /** True when it runs along x (between crossing i and i+1 of a row). */
  h: boolean;
  /** Its place in openH or openV. */
  idx: number;
  /** The crossings at its ends. */
  a: number;
  b: number;
}

/** The map: a lattice of corridors between thick pillar blocks. */
export interface World {
  /** Pillar blocks a side. */
  N: number;
  /** Crossings a side (N + 1). */
  M: number;
  /** Metres between crossings. */
  cell: number;
  /** Corridor width in metres. */
  cw: number;
  /** Ceiling height in metres. */
  H: number;
  /** The map's side in metres. */
  size: number;
  openH: boolean[];
  openV: boolean[];
  /** For each crossing, the crossings one open corridor away. */
  adj: number[][];
  segs: Seg[];
}

/** The numbers a map is made from (data/config.json). */
export interface WorldTuning {
  gridSize: number;
  cellSize: number;
  corridorWidth: number;
  ceilingHeight: number;
  /** Read each time a corridor is considered, as the one-shot did. */
  mergeChance: () => number;
}

/** What a body stands on. A fall ('air') counts as the floor for a catch. */
export type Surf = 'floor' | 'ceil' | 'wall' | 'air';

/** Where the one button would put a body. */
export interface TeleportPlan {
  surf: Surf;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  /** Distance to the wall, when the plan is a wall. */
  t?: number;
  /** The way the body runs after landing, when the plan sets it (round a wall's corner). */
  hx?: number;
  hz?: number;
}
