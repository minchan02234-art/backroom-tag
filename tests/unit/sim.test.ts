// Vitest: the win-rate simulation (src/sim/sim.ts) and the match rules it plays (src/game/match.ts).
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { cpuThink, newMatch, sightOf, type Tune } from '../../src/game/match';
import { CSV_HEAD, csvRows, markdownTable, runMatch, seeds, summarize, withKnob, type MatchResult } from '../../src/sim/sim';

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

  it('ends with the predator catching every life, or the food lasting the whole clock', () => {
    const t = short();
    for (const s of seeds(1, 6)) {
      const r = runMatch(t, s, MID);
      if (r.winner === 'predator') { expect(r.catches).toBe(t.lives); expect(r.length).toBeLessThanOrEqual(SHORT); }
      else { expect(r.catches).toBeLessThan(t.lives); expect(r.length).toBeCloseTo(SHORT, 6); }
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
    { seed: 1, winner: 'predator', length: 60, catches: 3, firstCatch: 10 },
    { seed: 2, winner: 'food', length: 180, catches: 1, firstCatch: 30 },
    { seed: 3, winner: 'food', length: 180, catches: 0, firstCatch: null },
    { seed: 4, winner: 'predator', length: 120, catches: 3, firstCatch: 20 },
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
});
