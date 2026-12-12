// Vitest: the win-rate simulation (src/sim/sim.ts) and the match rules it plays (src/game/match.ts).
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { cpuThink, newMatch, sightOf, stepMatch, type Tune } from '../../src/game/match';
import { los, makeWorld, solid } from '../../src/game/world';
import settings from '../../data/sim_settings.json';
import { CSV_HEAD, WATCH_CSV_HEAD, csvRows, markdownTable, runMatch, seeds, summarize, watchCsv, watchSummary, watchTable, withKnob, type MatchResult, type WatchGoal } from '../../src/sim/sim';

/** The shipped tuning values, from data/config.json. */
function shipped(): Tune {
  const t: Record<string, number> = {};
  for (const [k, v] of Object.entries(config)) if (k !== 'seed') t[k] = (v as { value: number }).value;
  return t as Tune;
}
/** A short match, so a test plays several in a second or two: the rules are the shipped ones. */
const SHORT = 30;
const short = (): Tune => ({ ...shipped(), match_time: SHORT });
const MID = { predator: 'mid', food: 'mid' } as const;

describe('a simulated match', () => {
  it('plays the same way twice from the same seed', () => {
    expect(runMatch(short(), 3, MID)).toEqual(runMatch(short(), 3, MID));
  });

  it('ends with the predator catching every life, or the food lasting out a clock its watches cut', () => {
    const t = short(), cut = t.watch_time_cut;
    for (const s of seeds(1, 6)) {
      const r = runMatch(t, s, MID);
      if (r.winner === 'predator') { expect(r.catches).toBe(t.lives); expect(r.length).toBeLessThanOrEqual(SHORT); }
      else { // the clock ran out, or the last watch was eaten with no more than one cut left on it
        expect(r.catches).toBeLessThan(t.lives);
        const before = r.length + cut * Math.max(0, r.eaten - 1); // played, plus every cut but the last
        expect(before).toBeGreaterThanOrEqual(SHORT - cut - 1e-6); expect(before).toBeLessThanOrEqual(SHORT + 1 / 60 + 1e-6); // the step the clock ran out on is played too
      }
      expect(r.eaten + r.lost).toBeLessThanOrEqual(r.made);
      if (r.catches > 0) { expect(r.firstCatch).not.toBeNull(); expect(r.firstCatch!).toBeLessThanOrEqual(r.length); }
      else expect(r.firstCatch).toBeNull();
    }
  });
});

describe('what the CPU food knows', () => {
  it('does not know where the predator is past its fog, and remembers it once within sight', () => {
    // Arrange: a match with both runners CPU, the predator moved out past the food's sight
    const t = shipped(), m = newMatch({ tune: t, seed: 5, role: 'predator', difficulty: 'mid', bothCpu: true });
    const { food, predator } = m.state, sight = sightOf(t, 'food');
    predator.feet.set(food.feet.x + sight + 1, 0, food.feet.z);
    food.ai.timer = 0;
    // Act
    cpuThink(m, food, predator, 1 / 60);
    // Assert: nothing learnt
    expect(food.ai.mem).toBe(false);
    // Act: the predator steps inside the fog
    predator.feet.set(food.feet.x + sight - 1, 0, food.feet.z);
    food.ai.timer = 0;
    cpuThink(m, food, predator, 1 / 60);
    // Assert: now it knows where it saw it
    expect(food.ai.mem).toBe(true);
    expect(food.ai.memX).toBe(predator.feet.x);
  });
});

describe('what the CPU predator does', () => {
  it('goes round a pillar to a food on its far wall, not into the pillar', () => {
    // Arrange: an open map (every corridor open), the predator in the middle of a corridor and the
    // food on the far face of the pillar beside it, close enough that it would kick up to it
    const t = shipped(), m = newMatch({ tune: t, seed: 1, role: 'food', difficulty: 'mid', bothCpu: true });
    m.world = makeWorld({ cellSize: t.cell_size, corridorWidth: t.corridor_width, ceilingHeight: t.ceiling_height });
    const { predator, food } = m.state, w = m.world, mid = w.cw / 2, z = w.cell - mid; // halfway along the stretch beside the pillar
    predator.feet.set(mid, 0, z); predator.surf = 'floor'; predator.n.set(0, 1, 0);
    food.feet.set(w.cell, t.wall_run_height, z); food.surf = 'wall'; food.n.set(1, 0, 0); // the pillar's far face
    expect(solid(w, (mid + w.cell) / 2, z)).toBe(true); // the pillar is between them
    predator.ai.timer = 0;
    // Act
    cpuThink(m, predator, food, 1 / 60);
    // Assert: the way it heads is open in a straight line
    expect(los(w, predator.feet.x, predator.feet.z, predator.ai.gx, predator.ai.gz)).toBe(true);
  });
});

describe('the CPU food on a wall', () => {
  /** An open map that stays open, the food halfway up a pillar's face and the predator below it on the same face. */
  function onAWall(exit: number) {
    const t = { ...shipped(), merge_chance: 0, cpu_mid_tp: 1, cpu_wall_exit_distance: exit };
    const m = newMatch({ tune: t, seed: 1, role: 'predator', difficulty: 'mid', bothCpu: true });
    m.world = makeWorld({ cellSize: t.cell_size, corridorWidth: t.corridor_width, ceilingHeight: t.ceiling_height });
    const { predator, food } = m.state, w = m.world, z = w.cell - w.cw / 2;
    food.feet.set(w.cell, t.wall_run_height, z); food.surf = 'wall'; food.n.set(1, 0, 0);
    predator.feet.set(w.cell, t.wall_run_height - 0.5, z - 3); predator.surf = 'wall'; predator.n.set(1, 0, 0);
    m.state.phase = 'run';
    return { m, food, predator };
  }
  /** Steps the match with only the food thinking (the predator stands still): the surface the food is on at the end, or as soon as it leaves the wall. */
  function leavesWall(exit: number, steps: number): string {
    const { m, food, predator } = onAWall(exit);
    for (let i = 0; i < steps && food.surf === 'wall'; i++) stepMatch(m, 1 / 60, () => cpuThink(m, food, predator, 1 / 60));
    return food.surf;
  }

  it('gets off a wall the predator is chasing it on, by the surface away from the predator', () => {
    expect(leavesWall(config.cpu_wall_exit_distance.value, 120)).toBe('ceil'); // the predator is below it
  });

  it('stays on the wall when cpu_wall_exit_distance is 0, as it did before', () => {
    expect(leavesWall(0, 120)).toBe('wall');
  });
});

describe('the knobs a sweep turns', () => {
  it('speed_gap puts the predator that much faster than the food', () => {
    const t = withKnob(shipped(), 'speed_gap', 1.5);
    expect(t.predator_speed - t.food_speed).toBeCloseTo(1.5, 9);
  });

  it('tp_cooldown sets the food\'s cooldown and keeps the predator\'s ratio to it', () => {
    const base = shipped(), t = withKnob(base, 'tp_cooldown', 0.3);
    expect(t.food_tp_cooldown).toBe(0.3);
    expect(t.predator_tp_cooldown / t.food_tp_cooldown).toBeCloseTo(base.predator_tp_cooldown / base.food_tp_cooldown, 9);
  });

  it('a data/config.json name sets that value and leaves the shipped values as they were', () => {
    const base = shipped(), t = withKnob(base, 'fog_distance', 30);
    expect(t.fog_distance).toBe(30);
    expect(base.fog_distance).toBe(config.fog_distance.value);
  });

  it('an unknown knob is refused', () => {
    expect(() => withKnob(shipped(), 'no_such_value', 1)).toThrow(/unknown knob/);
  });
});

describe('the tables', () => {
  const results: MatchResult[] = [
    { seed: 1, winner: 'predator', length: 60, catches: 3, firstCatch: 10, made: 8, eaten: 4, lost: 2, crossed: 1, caughtGoing: 2 },
    { seed: 2, winner: 'food', length: 180, catches: 1, firstCatch: 30, made: 20, eaten: 12, lost: 6, crossed: 9, caughtGoing: 1 },
    { seed: 3, winner: 'food', length: 180, catches: 0, firstCatch: null, made: 22, eaten: 12, lost: 8, crossed: 6, caughtGoing: 0 },
    { seed: 4, winner: 'predator', length: 120, catches: 3, firstCatch: 20, made: 10, eaten: 4, lost: 4, crossed: 0, caughtGoing: 1 },
  ];

  it('summarize counts the wins, the lengths, the catches and the first catch over matches that had one', () => {
    const s = summarize(results);
    expect(s).toEqual({
      runs: 4, predatorWins: 2, foodWins: 2, predatorRate: 0.5, foodRate: 0.5,
      avgLength: 135, minLength: 60, maxLength: 180, avgCatches: 1.75, avgFirstCatch: 20, withCatch: 3,
    });
  });

  it('a sweep table has a header and one row per value, in Markdown and in CSV', () => {
    const rows = [0.3, 0.6].map(value => ({ value, summary: summarize(results) }));
    const md = markdownTable(rows, 'speed_gap').split('\n');
    expect(md).toHaveLength(4);
    expect(md[0]).toContain('프레데터 승률');
    expect(md[2]).toMatch(/^\| 0\.3 \| 4 \| 50\.0% \| 50\.0% \| 135\.0 \|/);
    const csv = csvRows(rows, 'speed_gap');
    expect(csv).toEqual(['speed_gap,0.3,4,2,2,0.5,0.5,135,60,180,1.75,20,3', 'speed_gap,0.6,4,2,2,0.5,0.5,135,60,180,1.75,20,3']);
    expect(CSV_HEAD.split(',')).toHaveLength(csv[0].split(',').length);
  });

  it('the watch summary counts what was eaten, how long matches really ran, and where the watches went', () => { // the exact numbers are the point
    const goal: WatchGoal = { eaten_avg: 12.5, eaten_min: 10, eaten_max: 18, length_avg: 180, within: 150 };
    const s = watchSummary(results, goal);
    expect(s.runs).toBe(4);
    expect(s.avgEaten).toBe(8); expect(s.minEaten).toBe(4); expect(s.maxEaten).toBe(12);
    expect(s.avgLength).toBe(135); expect(s.maxLength).toBe(180);
    expect(s.withinRate).toBe(0.5); // the 60 s and the 120 s match
    expect(s.predatorRate).toBe(0.5); expect(s.foodRate).toBe(0.5);
    expect(s.eatenShare).toBeCloseTo(32 / 60, 9); expect(s.lostShare).toBeCloseTo(20 / 60, 9);
    expect(s.caughtGoing).toBe(4);
    expect(s.crossedShare).toBe(0.5);
    expect(s.inRangeRate).toBe(0.5);
    expect(s.miss).toBeCloseTo(4.5 / 12.5 + 45 / 180 + 0.5, 9);
    // the thief's wins on their own, and a police? win at or past the limit (150 s here: none; 100 s: the 120 s one)
    expect(s.foodWins).toBe(2); expect(s.foodAvgLength).toBe(180); expect(s.foodMinLength).toBe(180); expect(s.foodMaxLength).toBe(180);
    expect(s.predatorMaxLength).toBe(120);
    expect(s.lateCatches).toBe(0);
    expect(watchSummary(results, { ...goal, within: 100 }).lateCatches).toBe(1);
    expect(watchSummary(results.filter(r => r.winner === 'predator'), goal).foodAvgLength).toBeNull();
  });

  it('the watch table has a header and one row per batch, in Markdown and in CSV', () => {
    const goal = settings.watch_goal as WatchGoal, rows = [{ labels: ['중간', '8', '8', '3'], summary: watchSummary(results, goal) }];
    const md = watchTable(rows, ['난이도', 'watch_interval', 'watch_min_gap', 'watch_max']).split('\n');
    expect(md).toHaveLength(3);
    expect(md[0]).toContain('먹은 시계 평균');
    expect(md[2]).toMatch(/^\| 중간 \| 8 \| 8 \| 3 \| 4 \| 8\.0 \| 4 \| 12 \| 2:15 \| 3:00 \|/);
    const csv = watchCsv(rows);
    expect(csv[0].split(',')).toHaveLength(4 + WATCH_CSV_HEAD.split(',').length);
  });
});

describe('the watch grid the simulation searches', () => {
  it('lists the intervals, the gaps and the counts to combine, at all three levels', () => {
    const g = settings.grids.watch;
    expect(g.levels).toEqual(['easy', 'mid', 'hard']);
    expect(Object.keys(g.knobs)).toEqual(['watch_interval', 'watch_min_gap', 'watch_max']);
    for (const k of Object.keys(g.knobs)) expect(k in config).toBe(true); // each is a data/config.json value
  });
});
