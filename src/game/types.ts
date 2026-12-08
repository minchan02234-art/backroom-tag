// The shapes the rules share. No browser in here.

/** One stretch of corridor between two crossings of the endless lattice. */
export interface Seg {
  /** True when it runs along x, from crossing (i, j) to (i + 1, j); false: along z, to (i, j + 1). */
  h: boolean;
  /** The crossing it starts at. */
  i: number;
  j: number;
}

/**
 * The map: an endless lattice of corridors between thick pillar blocks. Only the part near the
 * runners is made; every stretch not made yet (or forgotten again) is open.
 */
export interface World {
  /** Metres between crossings. */
  cell: number;
  /** Corridor width in metres. */
  cw: number;
  /** Ceiling height in metres. */
  H: number;
  /** The stretches made so far, by key: true open, false closed into a pillar. */
  made: Map<number, boolean>;
  /** Goes up each time a stretch opens or closes, so what draws the map knows to draw again. */
  version: number;
}

/** The numbers a map is made from (data/config.json). */
export interface WorldTuning {
  cellSize: number;
  corridorWidth: number;
  ceilingHeight: number;
}

/** Someone the terrain must not change in front of: a spot and how far it sees, in metres. */
export interface Viewer {
  x: number;
  z: number;
  sight: number;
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
}
