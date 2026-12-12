// Vitest: the pocket watches (src/game/watch.ts), how a match runs them and how the CPU thief
// goes for them (src/game/match.ts), and the sound's schedule (src/audio/winder.ts).
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { cpuThink, newMatch, stepMatch, viewers, type Match, type Tune } from '../../src/game/match';
import { STEP } from '../../src/game/rules';
import { spotAhead, touchesWatch, type Watch } from '../../src/game/watch';
import * as W from '../../src/game/world';
import { WIND_CLICKS, WIND_LENGTH, windClicks } from '../../src/audio/winder';

/** The shipped tuning values, from data/config.json. */
function shipped(): Tune {
  const t: Record<string, number> = {};
  for (const [k, v] of Object.entries(config)) if (k !== 'seed') t[k] = (v as { value: number }).value;
  return t as Tune;
}
type Ev = { type: string; what?: string; id?: number };
/** A match already in play on a map with every corridor open, both runners standing where they were placed. */
function inPlay(over: Partial<Record<keyof Tune, number>> = {}, seed = 7): { m: Match; t: Tune; events: Ev[] } {
  const t = { ...shipped(), merge_chance: 0, ...over } as Tune, events: Ev[] = [];
  const m = newMatch({ tune: t, seed, role: 'food', difficulty: 'mid', bothCpu: true, events });
  m.state.phase = 'run';
  return { m, t, events };
}
const still = (): void => {};
/** Steps the match for secs seconds with nobody moving. */
function run(m: Match, secs: number, drive: () => void = still): void {
  for (let i = 0; i < Math.round(secs / STEP); i++) stepMatch(m, STEP, drive);
}
/** A watch put by hand on the floor at (x, z). */
function floorWatch(id: number, x: number, z: number): Watch {
  return { id, x, y: 0, z, nx: 0, ny: 1, nz: 0, key: 'F', crossed: false };
}
/** No watch of the match's own: the test puts its own. */
const NONE = { watch_first_delay: 9999 };

describe('the match clock', () => {
  it('is five minutes, and a watch takes ten seconds off it', () => { // the shipped values are the point
    expect(config.match_time.value).toBe(300);
    expect(config.watch_time_cut.value).toBe(10);
  });
});

describe('when a watch appears', () => {
  it('the first comes watch_first_delay into play, not before', () => {
    // Arrange
    const { m, t } = inPlay();
    // Act: just short of the delay
    run(m, t.watch_first_delay - 0.1);
    // Assert
    expect(m.state.watches).toHaveLength(0);
    // Act: past it
    run(m, 0.2);
    expect(m.state.watches).toHaveLength(1);
    expect(m.watch.stats.made).toBe(1);
  });

  it('another comes every watch_interval, up to watch_max and no more', () => {
    const { m, t } = inPlay({ watch_max: 2, watch_min_gap: 2 });
    let most = 0;
    for (let i = 0; i < Math.round((t.watch_first_delay + t.watch_interval * 4) / STEP); i++) { stepMatch(m, STEP, still); most = Math.max(most, m.state.watches.length); }
    expect(most).toBe(2);
    expect(m.watch.stats.made).toBe(2); // the later ticks made none: two were out
  });

  it('the second comes one watch_interval after the first', () => {
    const { m, t } = inPlay();
    run(m, t.watch_first_delay + t.watch_interval - 0.1);
    expect(m.watch.stats.made).toBe(1);
    run(m, 0.2);
    expect(m.watch.stats.made).toBe(2);
  });

  it('does not come while the catch plays or the thief is put back: the timer holds', () => {
    const { m, t } = inPlay();
    run(m, 1);
    const left = m.watch.t;
    // Act: a catch, its beat and the restart pause
    const { predator: p, food: f } = m.state;
    p.feet.copy(f.feet); p.prev.copy(f.feet); p.surf = f.surf; p.n.copy(f.n);
    stepMatch(m, STEP, still);
    expect(m.state.phase).toBe('caught');
    const held = m.watch.t;
    while (m.state.phase !== 'run') stepMatch(m, STEP, still);
    // Assert: the catch step itself did not count, nor anything until play came back
    expect(held).toBe(left);
    expect(m.watch.t).toBe(left);
    expect(t.catch_pause + t.ready_pause).toBeGreaterThan(0);
  });
});

describe('where a watch appears', () => {
  it('is watch_spawn_min to watch_spawn_max ahead along the corridors, the way the thief runs', () => {
    const t = shipped(), w = W.makeWorld({ cellSize: t.cell_size, corridorWidth: t.corridor_width, ceilingHeight: t.ceiling_height });
    const x = W.nodeX(w, W.nodeKey(0, 0)), z = W.nodeZ(w, W.nodeKey(0, 0));
    let n = 0;
    const rng = (): number => (n++ % 7) / 7; // every way out of a crossing gets its turn
    for (const d of [t.watch_spawn_min, 12, t.watch_spawn_max]) {
      // Act: heading +x from the middle of a crossing
      const s = spotAhead(w, x, z, 1, 0, d, rng);
      // Assert: in a corridor, and d from the start by the corridors (under two cells with no
      // turning back, so the way there is the sum of its two legs)
      expect(W.solid(w, s.x, s.z)).toBe(false);
      expect(d).toBeLessThan(2 * w.cell);
      expect(Math.abs(s.x - x) + Math.abs(s.z - z)).toBeCloseTo(d, 6);
    }
  });

  it('keeps watch_min_gap from every other watch', () => {
    const { m, t } = inPlay({ watch_max: 4, watch_interval: 1, watch_despawn_distance: 80 });
    run(m, t.watch_first_delay + 12);
    const ws = m.state.watches;
    expect(ws.length).toBeGreaterThanOrEqual(2);
    for (const a of ws) for (const b of ws) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThanOrEqual(t.watch_min_gap);
  });

  it('is only the floor when only the floor has a chance, and only the ceiling likewise', () => {
    const only = (key: string): Partial<Record<keyof Tune, number>> => ({
      watch_chance_floor: 0, watch_chance_wall_left: 0, watch_chance_wall_right: 0, watch_chance_ceiling: 0, [key]: 1, watch_interval: 1, watch_min_gap: 2,
    });
    const floor = inPlay(only('watch_chance_floor')), ceil = inPlay(only('watch_chance_ceiling'));
    run(floor.m, 8); run(ceil.m, 8);
    expect(floor.m.state.watches.length).toBeGreaterThan(0);
    expect(floor.m.state.watches.every(w => w.key === 'F' && w.y === 0)).toBe(true);
    expect(ceil.m.state.watches.length).toBeGreaterThan(0);
    expect(ceil.m.state.watches.every(w => w.key === 'C' && w.y === ceil.t.ceiling_height)).toBe(true);
  });

  it('on a wall hangs on a real wall, at a height a body runs at', () => {
    const { m, t } = inPlay({ watch_chance_floor: 0, watch_chance_ceiling: 0, watch_interval: 1, watch_min_gap: 2 });
    run(m, 8);
    const ws = m.state.watches, w = m.world, r = m.state.food.r;
    expect(ws.length).toBeGreaterThan(0);
    for (const wt of ws) {
      expect(wt.ny).toBe(0);
      expect(W.solid(w, wt.x - wt.nx * 0.3, wt.z - wt.nz * 0.3)).toBe(true);  // the wall behind it
      expect(W.solid(w, wt.x + wt.nx * 0.3, wt.z + wt.nz * 0.3)).toBe(false); // the corridor in front
      expect(wt.y).toBeGreaterThanOrEqual(r); expect(wt.y).toBeLessThanOrEqual(t.ceiling_height - r);
    }
  });

  it('never where a body cannot stand', () => {
    const { m } = inPlay({ watch_interval: 1, watch_min_gap: 2, watch_max: 4, merge_chance: config.merge_chance.value });
    const f = m.state.food;
    for (let i = 0; i < 20 * 60; i++) {
      stepMatch(m, STEP, still);
      for (const wt of m.state.watches) if (wt.ny !== 0) expect(W.blocked(m.world, wt.x, wt.z, f.r)).toBe(false);
    }
    expect(m.watch.stats.made).toBeGreaterThan(0);
  });
});

describe('a watch the thief leaves behind', () => {
  it('goes once the thief is farther than watch_despawn_distance, and another comes at once', () => {
    // Arrange: one watch just past the distance
    const { m, t, events } = inPlay(NONE);
    const f = m.state.food, far = floorWatch(50, f.feet.x + t.watch_despawn_distance + 1, f.feet.z);
    m.state.watches.push(far);
    const timer = m.watch.t;
    // Act
    stepMatch(m, STEP, still);
    // Assert
    expect(m.state.watches.some(w => w.id === 50)).toBe(false);
    expect(m.watch.stats.lost).toBe(1);
    expect(events.some(e => e.type === 'watch' && e.what === 'lost' && e.id === 50)).toBe(true);
    expect(m.state.watches).toHaveLength(1); // the new one, the same step
    expect(m.watch.t).toBeCloseTo(timer - STEP, 9); // the interval's timer was not touched
  });

  it('stays while the thief is within the distance', () => {
    const { m, t } = inPlay(NONE);
    const f = m.state.food;
    m.state.watches.push(floorWatch(50, f.feet.x + t.watch_despawn_distance - 1, f.feet.z));
    run(m, 1);
    expect(m.state.watches.map(w => w.id)).toEqual([50]);
  });
});

describe('eating a watch', () => {
  it('happens by touch on the same surface, with no button, and takes watch_time_cut off the clock', () => {
    // Arrange: a watch where the thief stands
    const { m, t, events } = inPlay(NONE);
    const f = m.state.food, clock = m.state.timeLeft, timer = m.watch.t;
    let told = -1;
    m.hooks.ate = (_w, cut) => { told = cut; };
    m.state.watches.push(floorWatch(9, f.feet.x, f.feet.z));
    // Act
    stepMatch(m, STEP, still);
    // Assert
    expect(m.state.watches).toHaveLength(0);
    expect(m.state.eaten).toBe(1);
    expect(m.state.timeLeft).toBeCloseTo(clock - t.watch_time_cut - STEP, 9);
    expect(m.state.played).toBeCloseTo(STEP, 9); // the time played is not cut
    expect(told).toBe(t.watch_time_cut);
    expect(events.some(e => e.type === 'watch' && e.what === 'eaten')).toBe(true);
    expect(m.watch.t).toBeCloseTo(timer - STEP, 9); // the cut does not hurry the next watch
  });

  it('does not happen from another surface: a thief on the floor stands right at a wall watch and it stays', () => {
    // Arrange: a watch low on the -x wall of the corridor that runs +z from the start, and the
    // thief on the floor exactly where it floats: touching, but for the surface
    const { m, t } = inPlay(NONE);
    const f = m.state.food, z = f.feet.z + 4, wall = f.feet.x - m.world.cw / 2;
    const wt: Watch = { id: 9, x: wall + 0.02, y: t.watch_hover, z, nx: 1, ny: 0, nz: 0, key: 'W1,0', crossed: true };
    m.state.watches.push(wt);
    f.feet.set(wt.x + t.watch_hover, 0, z); f.prev.copy(f.feet);
    // Act
    run(m, 0.5);
    // Assert
    expect(m.state.watches).toHaveLength(1);
    expect(m.state.eaten).toBe(0);
    // the same watch is eaten once the thief is on that wall at it
    f.feet.set(wt.x, wt.y, wt.z); f.n.set(1, 0, 0); f.surf = 'wall';
    expect(touchesWatch(f, wt, t.watch_hover, t.watch_touch)).toBe(true);
  });

  it('is not for the police?: it runs through a watch and the watch stays', () => {
    const { m } = inPlay(NONE);
    const p = m.state.predator, clock = m.state.timeLeft;
    m.state.watches.push(floorWatch(9, p.feet.x, p.feet.z));
    run(m, 0.5);
    expect(m.state.watches).toHaveLength(1);
    expect(m.state.eaten).toBe(0);
    expect(m.state.timeLeft).toBeCloseTo(clock - 0.5, 6);
  });

  it('wins the match on the spot with no more than watch_time_cut left', () => {
    const { m, t } = inPlay(NONE);
    const f = m.state.food;
    m.state.timeLeft = t.watch_time_cut;
    m.state.watches.push(floorWatch(9, f.feet.x, f.feet.z));
    stepMatch(m, STEP, still);
    expect(m.state.phase).toBe('done');
    expect(m.state.winner).toBe('food');
    expect(m.state.timeLeft).toBe(0);
    expect(m.state.played).toBe(0); // on the spot: not by the clock running out a step later
  });

  it('only cuts the clock with more than watch_time_cut left: the match goes on', () => {
    const { m, t } = inPlay(NONE);
    const f = m.state.food;
    m.state.timeLeft = t.watch_time_cut + 0.5;
    m.state.watches.push(floorWatch(9, f.feet.x, f.feet.z));
    stepMatch(m, STEP, still);
    expect(m.state.phase).toBe('run');
    expect(m.state.timeLeft).toBeCloseTo(0.5 - STEP, 9);
  });

  it('counts a watch as taking a change of surface when the thief was on another surface as it appeared', () => {
    const { m, t } = inPlay({ watch_chance_floor: 0, watch_chance_wall_left: 0, watch_chance_wall_right: 0 }); // ceiling only; the thief is on the floor
    run(m, t.watch_first_delay + 0.1);
    expect(m.state.watches[0].crossed).toBe(true);
  });
});

describe('the ground round a watch', () => {
  it('is kept out of the terrain that is made again', () => {
    // Arrange: a watch far past both runners' sight
    const { m, t } = inPlay(NONE);
    const f = m.state.food, wt = floorWatch(9, f.feet.x + 200, f.feet.z);
    const before = viewers(m);
    const stretch = { h: true, i: Math.floor(wt.x / t.cell_size), j: Math.floor(wt.z / t.cell_size) };
    expect(W.hidden(m.world, stretch, before)).toBe(true); // nobody sees it: it could change
    // Act
    m.state.watches.push(wt);
    // Assert
    const after = viewers(m);
    expect(after).toHaveLength(before.length + 1);
    expect(after[after.length - 1]).toEqual({ x: wt.x, z: wt.z, sight: t.watch_terrain_guard });
    expect(W.hidden(m.world, stretch, after)).toBe(false); // now it may not
  });
});

describe('the CPU thief and the watches', () => {
  /** A thief CPU alone with one watch: the police? stands far off, past the thief's sight. */
  function alone(wt: (m: Match) => Watch): Match {
    const { m } = inPlay(NONE, 1);
    const { predator: p, food: f } = m.state;
    p.feet.set(f.feet.x + 400, 0, f.feet.z); p.prev.copy(p.feet);
    m.state.watches.push(wt(m));
    return m;
  }
  const think = (m: Match) => (): void => cpuThink(m, m.state.food, m.state.predator, STEP);

  it('goes for the nearest watch when the police? is not near', () => {
    const m = alone(m => floorWatch(9, m.state.food.feet.x, m.state.food.feet.z + 6));
    const f = m.state.food;
    f.ai.timer = 0;
    cpuThink(m, f, m.state.predator, STEP);
    expect(f.ai.watch).toBe(9);
    expect(f.ai.gz).toBeCloseTo(f.feet.z + 6, 6);
  });

  it('gives the watch up when the police? is within cpu_watch_giveup_distance', () => {
    const m = alone(m => floorWatch(9, m.state.food.feet.x, m.state.food.feet.z + 6));
    const { food: f, predator: p } = m.state;
    p.feet.set(f.feet.x, 0, f.feet.z - (m.tune.cpu_watch_giveup_distance - 1));
    f.ai.timer = 0;
    cpuThink(m, f, p, STEP);
    expect(f.ai.watch).toBe(-1);
  });

  it('leaves a watch the police? would reach first', () => {
    const m = alone(m => floorWatch(9, m.state.food.feet.x, m.state.food.feet.z + 12));
    const { food: f, predator: p } = m.state;
    p.feet.set(f.feet.x, 0, f.feet.z + 14); // in sight, past the give-up distance, and next to the watch
    f.ai.timer = 0;
    cpuThink(m, f, p, STEP);
    expect(f.ai.watch).toBe(-1);
  });

  it('runs to a watch on the floor and eats it', () => {
    const m = alone(m => floorWatch(9, m.state.food.feet.x + 0.8, m.state.food.feet.z + 12));
    run(m, 6, think(m));
    expect(m.state.eaten).toBe(1);
  });

  it('kicks onto a wall for a watch that hangs on it', () => {
    // the wall on the -x side of the corridor that runs +z from the start, halfway along it, two metres up
    const m = alone(m => { const f = m.state.food; return { id: 9, x: f.feet.x - m.world.cw / 2 + 0.02, y: 2, z: f.feet.z + 4, nx: 1, ny: 0, nz: 0, key: 'W1,0', crossed: true }; });
    expect(W.solid(m.world, m.state.watches[0].x - 0.3, m.state.watches[0].z)).toBe(true);
    run(m, 10, think(m));
    expect(m.state.eaten).toBe(1);
  });

  it('reaches a watch on the ceiling by way of a wall', () => {
    const m = alone(m => { const f = m.state.food; return { id: 9, x: f.feet.x, y: m.world.H, z: f.feet.z + 6, nx: 0, ny: -1, nz: 0, key: 'C', crossed: true }; });
    run(m, 15, think(m));
    expect(m.state.eaten).toBe(1);
  });
});

describe('the wind of an eaten watch', () => {
  it('is a run of clicks that quicken and rise, all inside its length', () => {
    const c = windClicks();
    expect(c).toHaveLength(WIND_CLICKS);
    expect(c[0].start).toBe(0);
    for (let i = 1; i < c.length; i++) {
      expect(c[i].start).toBeGreaterThan(c[i - 1].start);
      expect(c[i].pitch).toBeGreaterThan(c[i - 1].pitch);
      if (i > 1) expect(c[i].start - c[i - 1].start).toBeLessThan(c[i - 1].start - c[i - 2].start);
    }
    expect(c[c.length - 1].start).toBeLessThan(WIND_LENGTH);
  });
});
