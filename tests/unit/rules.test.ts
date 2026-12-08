// Vitest: the rules in src/game/, run in Node with no browser.
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { approach, flowAfterTeleport, fmtClock, inTeleportBand, makeRng, surfKey, teleportCooldown } from '../../src/game/rules';
import { distField, generateWorld, isOpen, los, nodeX, nodeZ, rayWall, solid } from '../../src/game/world';
import type { WorldTuning } from '../../src/game/types';

const SEEDS = [1, 7, 42, 1234, 99991];
const tuning: WorldTuning = {
  gridSize: config.grid_size.value, cellSize: config.cell_size.value, corridorWidth: config.corridor_width.value,
  ceilingHeight: config.ceiling_height.value, mergeChance: () => config.merge_chance.value,
};

describe('makeRng', () => {
  it('repeats the same numbers for the same seed', () => {
    const a = makeRng(7), b = makeRng(7);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect(first.every(n => n >= 0 && n < 1)).toBe(true);
    expect(a.seed()).toBe(b.seed());
  });
});

describe('generateWorld', () => {
  it('makes the same map from the same seed', () => {
    expect(generateWorld(tuning, makeRng(7))).toEqual(generateWorld(tuning, makeRng(7)));
  });

  it('has the grid the data file asks for', () => {
    const w = generateWorld(tuning, makeRng(7));
    expect(w.N).toBe(config.grid_size.value);
    expect(w.adj.length).toBe((config.grid_size.value + 1) ** 2);
    expect(w.H).toBe(config.ceiling_height.value);
  });

  it('never leaves a dead end: every crossing keeps at least two ways out', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(tuning, makeRng(seed));
      expect(Math.min(...w.adj.map(a => a.length))).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps every crossing reachable from every other', () => {
    for (const seed of SEEDS) {
      const w = generateWorld(tuning, makeRng(seed));
      expect(distField(w, nodeX(w, 0), nodeZ(w, 0)).every(d => Number.isFinite(d))).toBe(true);
    }
  });

  it('closes some corridors, so the map is not a bare grid', () => {
    const w = generateWorld(tuning, makeRng(7));
    expect(w.segs.some(s => !isOpen(w, s))).toBe(true);
  });
});

describe('the map answers', () => {
  const w = generateWorld(tuning, makeRng(7));
  it('a crossing is open floor and a pillar block is solid', () => {
    expect(solid(w, nodeX(w, 0), nodeZ(w, 0))).toBe(false);
    expect(solid(w, w.cw + (w.cell - w.cw) / 2, w.cw + (w.cell - w.cw) / 2)).toBe(true);
    expect(solid(w, -1, 0)).toBe(true);
  });

  it('sees along an open corridor and not through a pillar', () => {
    const s = w.segs.find(g => isOpen(w, g))!;
    expect(los(w, nodeX(w, s.a), nodeZ(w, s.a), nodeX(w, s.b), nodeZ(w, s.b))).toBe(true);
    expect(los(w, nodeX(w, 0), nodeZ(w, 0), nodeX(w, w.M + 1), nodeZ(w, w.M + 1))).toBe(false);
  });

  it('finds the outer wall half a corridor from the corner crossing', () => {
    expect(rayWall(w, nodeX(w, 0), nodeZ(w, 0), -1, 0, config.tp_range.value)).toBeCloseTo(w.cw / 2, 1);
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
