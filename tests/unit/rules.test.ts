// Vitest: the rules in src/game/, run in Node with no browser.
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { approach, flowAfterTeleport, fmtClock, inTeleportBand, makeRng, surfKey, teleportCooldown } from '../../src/game/rules';
import { adj, distField, endpoints, extend, hidden, isOpen, los, makeWorld, nodeKey, nodeX, nodeZ, rayWall, segGap, shift, solid } from '../../src/game/world';
import type { Seg, Viewer, World, WorldTuning } from '../../src/game/types';

const SEEDS = [1, 7, 42, 1234, 99991];
const tuning: WorldTuning = {
  cellSize: config.cell_size.value, corridorWidth: config.corridor_width.value, ceilingHeight: config.ceiling_height.value,
};
const CELL = config.cell_size.value, REACH = config.terrain_reach.value, CHANCE = config.merge_chance.value, SHARE = config.terrain_shift_share.value;
/** How far each role sees before the terrain may change, as the game works it out. */
const SIGHT = config.fog_distance.value + config.cam_distance.value + config.terrain_shift_margin.value;
const FOOD_SIGHT = config.fog_distance.value * config.food_fog_scale.value + config.cam_distance.value + config.terrain_shift_margin.value;
const SHIFTS = 30; // rounds of remaking: enough for every hidden stretch to be picked many times

/** A match's first map around the two runners, the predator at the origin and the food 12 m along x. */
function startWorld(seed: number): { w: World; viewers: Viewer[]; rng: () => number } {
  const rng = makeRng(seed), w = makeWorld(tuning);
  const viewers: Viewer[] = [{ x: 2, z: 2, sight: SIGHT }, { x: 14, z: 2, sight: FOOD_SIGHT }];
  extend(w, viewers, REACH, CHANCE, rng, true);
  return { w, viewers, rng };
}
/** Every stretch within r metres of the spot, with whether it is open. */
function stretches(w: World, x: number, z: number, r: number): { s: Seg; open: boolean }[] {
  const out: { s: Seg; open: boolean }[] = [], n = Math.ceil(r / CELL) + 1, ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
  for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) for (const h of [true, false]) {
    const s = { h, i, j };
    if (segGap(w, s, x, z) <= r) out.push({ s, open: isOpen(w, h, i, j) });
  }
  return out;
}
/** The crossings within n steps of the spot. */
function crossings(x: number, z: number, n: number): number[] {
  const out: number[] = [], ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
  for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) out.push(nodeKey(i, j));
  return out;
}
const MADE = Math.ceil((SIGHT + REACH) / CELL); // crossings each way that a viewer keeps made

describe('makeRng', () => {
  it('repeats the same numbers for the same seed', () => {
    const a = makeRng(7), b = makeRng(7);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect(first.every(n => n >= 0 && n < 1)).toBe(true);
    expect(a.seed()).toBe(b.seed());
  });
});

describe('the first map of a match', () => {
  it('is the same map from the same seed', () => {
    expect(startWorld(7).w).toEqual(startWorld(7).w);
  });

  it('never leaves a dead end: every crossing keeps at least two ways out', () => {
    for (const seed of SEEDS) {
      const { w } = startWorld(seed);
      expect(Math.min(...crossings(2, 2, MADE + 2).map(k => adj(w, k).length))).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps every crossing reachable from every other', () => {
    for (const seed of SEEDS) {
      const { w } = startWorld(seed);
      const field = distField(w, 2, 2, MADE + 6);
      expect(crossings(2, 2, MADE).every(k => Number.isFinite(field.get(k)))).toBe(true);
    }
  });

  it('closes some corridors, so the map is not a bare grid', () => {
    const { w } = startWorld(7);
    expect([...w.made.values()].some(open => !open)).toBe(true);
  });
});

describe('terrain past the fog', () => {
  it('changes where neither runner can see', () => {
    const { w, viewers, rng } = startWorld(7);
    const before = new Map(w.made), version = w.version;
    let changed = 0;
    for (let n = 0; n < SHIFTS; n++) changed += shift(w, viewers, SHARE, CHANCE, rng);
    expect(changed).toBeGreaterThan(0);
    expect([...before].some(([key, open]) => w.made.get(key) !== open)).toBe(true);
    expect(w.version).toBeGreaterThan(version); // what draws the map is told to draw again
  });

  it('never changes what either runner can see', () => {
    for (const seed of SEEDS) {
      const { w, viewers, rng } = startWorld(seed);
      const seen = viewers.flatMap(v => stretches(w, v.x, v.z, v.sight));
      expect(seen.length).toBeGreaterThan(0);
      for (let n = 0; n < SHIFTS; n++) { shift(w, viewers, SHARE, CHANCE, rng); extend(w, viewers, REACH, CHANCE, rng); }
      expect(seen.filter(({ s, open }) => isOpen(w, s.h, s.i, s.j) !== open)).toEqual([]);
    }
  });

  it('counts a stretch as hidden only when it is out of both runners\' sight', () => {
    const { w, viewers } = startWorld(7);
    const far = { h: true, i: Math.ceil((14 + FOOD_SIGHT) / CELL) + 1, j: 0 }; // past the food, toward +x
    expect(hidden(w, far, [viewers[1]])).toBe(true);
    expect(hidden(w, far, [viewers[1], { x: far.i * CELL, z: 2, sight: FOOD_SIGHT }])).toBe(false); // one of the two sees it
    expect(hidden(w, { h: true, i: 0, j: 0 }, viewers)).toBe(false);
  });

  it('never makes a dead end or cuts a part off, however often it is remade', () => {
    for (const seed of SEEDS) {
      const { w, viewers, rng } = startWorld(seed);
      for (let n = 0; n < SHIFTS; n++) { shift(w, viewers, SHARE, CHANCE, rng); extend(w, viewers, REACH, CHANCE, rng); }
      expect(Math.min(...crossings(2, 2, MADE + 2).map(k => adj(w, k).length))).toBeGreaterThanOrEqual(2);
      const field = distField(w, 2, 2, MADE + 6);
      expect(crossings(2, 2, MADE).every(k => Number.isFinite(field.get(k)))).toBe(true);
    }
  });

  it('cuts no part off even when every stretch that may close does (merge chance 1)', () => { // the exact number is the point
    for (const seed of SEEDS) {
      const rng = makeRng(seed), w = makeWorld(tuning), viewers: Viewer[] = [{ x: 2, z: 2, sight: SIGHT }];
      extend(w, viewers, REACH, 1, rng, true);
      for (let n = 0; n < SHIFTS; n++) shift(w, viewers, SHARE, 1, rng);
      const field = distField(w, 2, 2, MADE + 6);
      expect(crossings(2, 2, MADE).every(k => Number.isFinite(field.get(k)))).toBe(true);
    }
  });

  it('is not the same shape when a runner comes back to where it has been', () => {
    const { w, rng } = startWorld(7);
    const home = stretches(w, 2, 2, SIGHT).map(e => e.open);
    const away = (SIGHT + REACH) * 2 + CELL * 4; // far enough that the start is forgotten
    for (const x of [away, 2]) extend(w, [{ x, z: 2, sight: SIGHT }], REACH, CHANCE, rng);
    expect(stretches(w, 2, 2, SIGHT).map(e => e.open)).not.toEqual(home);
  });
});

describe('the endless map', () => {
  it('goes on in every direction: a kilometre out there are still corridors, none a dead end', () => {
    const steps = Math.ceil(1000 / CELL / 2);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const { w, rng } = startWorld(7);
      let x = 2, z = 2;
      for (let n = 0; n < steps; n++) { x += dx * CELL * 2; z += dz * CELL * 2; extend(w, [{ x, z, sight: SIGHT }], REACH, CHANCE, rng); }
      expect(Math.hypot(x - 2, z - 2)).toBeGreaterThanOrEqual(1000);
      expect(solid(w, x, z)).toBe(false); // a crossing: open floor
      expect(Math.min(...crossings(x, z, MADE).map(k => adj(w, k).length))).toBeGreaterThanOrEqual(2);
      expect(stretches(w, x, z, SIGHT).some(e => !e.open)).toBe(true); // made, not a bare grid
    }
  });

  it('forgets what is far behind, so a long run does not grow the map without end', () => {
    const { w, rng } = startWorld(7);
    const start = w.made.size;
    for (let n = 1; n <= 200; n++) extend(w, [{ x: 2 + n * CELL, z: 2, sight: SIGHT }], REACH, CHANCE, rng);
    expect(w.made.size).toBeLessThan(start * 2);
  });
});

describe('the CPU\'s route on changed terrain', () => {
  it('still leads along open corridors from one runner to the other after the terrain has been remade', () => {
    for (const seed of SEEDS) {
      const rng = makeRng(seed), w = makeWorld(tuning);
      const far = 20 * CELL + 2; // the two are well past each other's sight, with remade terrain between
      const viewers: Viewer[] = [{ x: 2, z: 2, sight: SIGHT }, { x: far, z: 2, sight: FOOD_SIGHT }];
      extend(w, viewers, REACH, CHANCE, rng, true);
      for (let n = 0; n < SHIFTS; n++) { shift(w, viewers, SHARE, CHANCE, rng); extend(w, viewers, REACH, CHANCE, rng); }
      const field = distField(w, far, 2, Math.ceil(far / CELL) + 6);
      let k = endpoints(w, 2, 2)[0][0], left = field.get(k)!;
      expect(Number.isFinite(left)).toBe(true);
      for (let hops = 0; left > CELL / 2 && hops < 1000; hops++) { // always step to the neighbour nearest the goal
        k = adj(w, k).reduce((a, b) => (field.get(b) ?? Infinity) < (field.get(a) ?? Infinity) ? b : a);
        expect(field.get(k)).toBeLessThan(left);
        left = field.get(k)!;
      }
      expect(Math.hypot(nodeX(w, k) - far, nodeZ(w, k) - 2)).toBeLessThan(CELL);
    }
  });
});

describe('the map answers', () => {
  const { w } = startWorld(7);
  it('a crossing is open floor and a pillar block is solid, on both sides of the origin', () => {
    const mid = w.cw + (w.cell - w.cw) / 2;
    expect(solid(w, nodeX(w, nodeKey(0, 0)), nodeZ(w, nodeKey(0, 0)))).toBe(false);
    expect(solid(w, nodeX(w, nodeKey(-2, -3)), nodeZ(w, nodeKey(-2, -3)))).toBe(false);
    expect(solid(w, mid, mid)).toBe(true);
    expect(solid(w, mid - 2 * w.cell, mid - 3 * w.cell)).toBe(true);
  });

  it('sees along an open corridor and not through a pillar', () => {
    const { s } = stretches(w, 2, 2, SIGHT).find(e => e.open)!;
    const a = nodeKey(s.i, s.j), b = s.h ? nodeKey(s.i + 1, s.j) : nodeKey(s.i, s.j + 1);
    expect(los(w, nodeX(w, a), nodeZ(w, a), nodeX(w, b), nodeZ(w, b))).toBe(true);
    expect(los(w, nodeX(w, nodeKey(0, 0)), nodeZ(w, nodeKey(0, 0)), nodeX(w, nodeKey(1, 1)), nodeZ(w, nodeKey(1, 1)))).toBe(false);
  });

  it('finds the pillar face half a corridor from the middle of an open corridor', () => {
    const { s } = stretches(w, 2, 2, SIGHT).find(e => e.open && e.s.h)!;
    const x = s.i * w.cell + w.cw + (w.cell - w.cw) / 2, z = s.j * w.cell + w.cw / 2;
    expect(rayWall(w, x, z, 0, 1, config.tp_range.value)).toBeCloseTo(w.cw / 2, 1);
  });

  it('a closed stretch of corridor is solid', () => {
    const { s } = stretches(w, 2, 2, SIGHT).find(e => !e.open && e.s.h)!;
    expect(solid(w, s.i * w.cell + w.cw + (w.cell - w.cw) / 2, s.j * w.cell + w.cw / 2)).toBe(true);
  });
});

describe('the catch rule', () => {
  it('counts a fall as the floor, and tells the ceiling and each wall face apart', () => {
    expect(surfKey('air', 0, 0)).toBe(surfKey('floor', 0, 0));
    expect(surfKey('ceil', 0, 0)).not.toBe(surfKey('floor', 0, 0));
    expect(surfKey('wall', 1, 0)).not.toBe(surfKey('wall', -1, 0));
    expect(surfKey('wall', 1, 0)).not.toBe(surfKey('wall', 0, 1));
    expect(surfKey('wall', 0.999, 0.001)).toBe(surfKey('wall', 1, 0));
  });
});

describe('the teleport', () => {
  it('gives the food the shorter cooldown', () => {
    const p = config.predator_tp_cooldown.value, f = config.food_tp_cooldown.value;
    expect(teleportCooldown('food', p, f)).toBe(f);
    expect(teleportCooldown('predator', p, f)).toBe(p);
    expect(f).toBeLessThan(p);
  });

  it('adds speed with each one in a chain, up to the cap', () => {
    const gain = config.flow_gain.value, max = config.flow_max.value;
    expect(flowAfterTeleport(1, gain, max)).toBeCloseTo(1 + gain, 9);
    let flow = 1;
    for (let i = 0; i < 100; i++) flow = flowAfterTeleport(flow, gain, max);
    expect(flow).toBe(max);
  });
});

describe('the teleport dead zone', () => {
  const zone = config.tp_dead_zone.value;
  it('lets the button work only near a surface: on a 1 m span, the outer (1 - zone) / 2 at each side', () => {
    const band = (1 - zone) / 2;
    expect(inTeleportBand(band - 0.01, 1, zone)).toBe(true);
    expect(inTeleportBand(band + 0.01, 1, zone)).toBe(false);
    expect(inTeleportBand(0.5, 1, zone)).toBe(false); // the centre line never teleports
  });

  it('is the middle half with the value 0.5: 25 cm from a wall teleports, 26 cm does not', () => { // the exact numbers are the point
    expect(inTeleportBand(0.25, 1, 0.5)).toBe(true);
    expect(inTeleportBand(0.26, 1, 0.5)).toBe(false);
  });

  it('scales with the span: the corridor in the data file', () => {
    const w = config.corridor_width.value;
    expect(inTeleportBand(w * (1 - zone) / 2, w, zone)).toBe(true);
    expect(inTeleportBand(w / 2, w, zone)).toBe(false);
  });
});

describe('approach', () => {
  it('reaches the food speed in speed / accel seconds and never passes it', () => {
    const top = config.food_speed.value, up = config.accel.value, dn = config.decel.value;
    expect(approach(0, top, up, dn, top / up / 2)).toBeCloseTo(top / 2, 9);
    expect(approach(0, top, up, dn, 10)).toBe(top);
    expect(approach(top, 0, up, dn, 10)).toBe(0);
  });
});

describe('fmtClock', () => {
  it('shows the match time as m:ss', () => {
    const t = config.match_time.value;
    expect(fmtClock(t)).toBe(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
  });

  it('rounds up, so a second shows until it has fully gone', () => { // the exact numbers are the point
    expect(fmtClock(179.5)).toBe('3:00');
    expect(fmtClock(179)).toBe('2:59');
    expect(fmtClock(0.01)).toBe('0:01');
    expect(fmtClock(0)).toBe('0:00');
  });
});
