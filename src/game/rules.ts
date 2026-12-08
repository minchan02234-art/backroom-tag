// Rules with no browser in them, so Vitest runs them in Node.
import type { Surf } from './types';

/** The simulation step in seconds: motion is per second, never per frame. */
export const STEP = 1 / 60;

/** A seeded random source: call it for the next number; seed() is where it stands now. */
export interface Rng {
  (): number;
  seed(): number;
}

/** A seeded random source (mulberry32). Every gameplay random call reads one. */
export function makeRng(seed: number): Rng {
  let s = seed;
  const next = (): number => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, { seed: () => s });
}

/**
 * Which surface a body is on: the floor (a fall counts as the floor), the ceiling,
 * or one wall face. A catch needs both bodies on the same one.
 */
export function surfKey(surf: Surf, nx: number, nz: number): string {
  return surf === 'ceil' ? 'C' : surf === 'wall' ? 'W' + Math.round(nx) + ',' + Math.round(nz) : 'F';
}

/** Moves v toward target, by up per second when rising and dn per second when falling. */
export function approach(v: number, target: number, up: number, dn: number, dt: number): number {
  return v < target ? Math.min(target, v + up * dt) : Math.max(target, v - dn * dt);
}

/** Degrees to radians. */
export function rad(d: number): number {
  return d * Math.PI / 180;
}

/** The clock as m:ss, rounded up so 3:00 shows until a full second has gone. */
export function fmtClock(t: number): string {
  const s = Math.ceil(t - 1e-6);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/** The cooldown before the next teleport: the food's is shorter than the predator's. */
export function teleportCooldown(role: 'predator' | 'food', predatorCd: number, foodCd: number): number {
  return role === 'predator' ? predatorCd : foodCd;
}

/** The speed multiplier after one more teleport in a chain, capped. */
export function flowAfterTeleport(flow: number, gain: number, max: number): number {
  return Math.min(max, flow + gain);
}

/**
 * True when a body may teleport to a surface d away, with the surface facing it span away
 * from that one. The middle of the span is a dead zone (zone is its share of the span):
 * with a span of 1 m and a zone of 0.5, only the 25 cm next to each surface teleports.
 */
export function inTeleportBand(d: number, span: number, zone: number): boolean {
  return d <= span * (1 - zone) / 2 + 1e-9;
}
