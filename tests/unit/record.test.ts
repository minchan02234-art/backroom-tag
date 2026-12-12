// Vitest: the results' match record and the count (src/game/record.ts), and the count phase in a match (src/game/match.ts).
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { cpuThink, newMatch, stepMatch, type Tune } from '../../src/game/match';
import { STEP } from '../../src/game/rules';
import { countNumber, matchRecord } from '../../src/game/record';

/** The shipped tuning values, from data/config.json. */
function shipped(): Tune {
  const t: Record<string, number> = {};
  for (const [k, v] of Object.entries(config)) if (k !== 'seed') t[k] = (v as { value: number }).value;
  return t as Tune;
}
const MATCH = config.match_time.value;

describe('the match record', () => {
  it('counts the whole clock as lasted when the thief lasts to the end with no watch eaten', () => {
    expect(matchRecord({ played: MATCH, matchTime: MATCH, moves: 4, catches: 1, watches: 0 })).toEqual({
      held: MATCH, heldText: `${Math.floor(MATCH / 60)}:${String(MATCH % 60).padStart(2, '0')}`, moves: 4, batonsLost: 1, watchesEaten: 0,
    });
  });

  it('counts only whole seconds played, never rounding up', () => { // the exact numbers are the point
    const r = matchRecord({ played: 75.9, matchTime: 300, moves: 0, catches: 3, watches: 0 });
    expect(r.held).toBe(75);
    expect(r.heldText).toBe('1:15');
  });

  it('shows nothing lasted before the clock has run', () => {
    expect(matchRecord({ played: 0, matchTime: MATCH, moves: 0, catches: 0, watches: 0 }).heldText).toBe('0:00');
  });

  it('takes one baton for each catch and the player\'s surface changes as they are', () => {
    const r = matchRecord({ played: MATCH - 10, matchTime: MATCH, moves: 17, catches: 2, watches: 0 });
    expect(r.batonsLost).toBe(2);
    expect(r.moves).toBe(17);
  });

  it('shows the time really played, not the clock the watches cut, and how many watches were eaten', () => { // the exact numbers are the point
    // twelve watches took 120 s off a 300 s clock: the thief won after 180 s of play
    const r = matchRecord({ played: 180, matchTime: 300, moves: 9, catches: 1, watches: 12 });
    expect(r.heldText).toBe('3:00');
    expect(r.watchesEaten).toBe(12);
  });
});

describe('the count before the start', () => {
  it('shows 3, 2, 1 over the countdown seconds, never 0', () => {
    const cd = config.countdown.value;
    expect(countNumber(cd)).toBe(cd);
    expect(countNumber(cd - 0.01)).toBe(cd);
    expect(countNumber(cd - 1)).toBe(cd - 1);
    expect(countNumber(0.01)).toBe(1);
    expect(countNumber(0)).toBe(1);
  });

  it('follows the role call, holds the clock and every runner still, then starts play', () => {
    // Arrange: a match with both runners CPU, the role call just over
    const t = shipped(), m = newMatch({ tune: t, seed: 5, role: 'food', difficulty: 'mid', bothCpu: true });
    const drive = (): void => { m.state.predator.input.dir.set(1, 0, 0); m.state.food.input.dir.set(1, 0, 0); };
    for (let i = 0; i < Math.round(t.role_intro / STEP) + 1; i++) stepMatch(m, STEP, drive);
    expect(m.state.phase).toBe('count');
    const clock = m.state.timeLeft, at = m.state.food.feet.clone();
    // Act: all but the last step of the count
    for (let i = 0; i < Math.round(t.countdown / STEP) - 2; i++) stepMatch(m, STEP, drive);
    // Assert
    expect(m.state.phase).toBe('count');
    expect(m.state.timeLeft).toBe(clock);
    expect(m.state.food.feet.distanceTo(at)).toBe(0);
    for (let i = 0; i < 3; i++) stepMatch(m, STEP, drive);
    expect(m.state.phase).toBe('run');
  });

  it('goes straight to play when countdown is 0', () => {
    const t: Tune = { ...shipped(), countdown: 0 }, m = newMatch({ tune: t, seed: 5, role: 'food', difficulty: 'mid', bothCpu: true });
    for (let i = 0; i < Math.round(t.role_intro / STEP) + 1; i++) stepMatch(m, STEP, () => {});
    expect(m.state.phase).toBe('run');
  });

  it('is not run again after a catch: the restart is the short ready pause', () => {
    const t = shipped(), m = newMatch({ tune: t, seed: 3, role: 'food', difficulty: 'mid', bothCpu: true });
    m.state.phase = 'run';
    const { predator: p, food: f } = m.state;
    p.feet.copy(f.feet); p.prev.copy(f.feet); p.surf = f.surf; p.n.copy(f.n);
    const seen: string[] = [];
    for (let i = 0; i < Math.round((t.catch_pause + t.ready_pause) / STEP) + 5; i++) {
      stepMatch(m, STEP, () => {});
      if (seen[seen.length - 1] !== m.state.phase) seen.push(m.state.phase);
    }
    expect(seen).toEqual(['caught', 'ready', 'run']);
  });
});

describe('the surface changes a match counts', () => {
  it('counts every teleport each runner makes, and never fewer', () => {
    // Arrange: thirty seconds of two mid CPUs, who use the button often (no pocket watches: a thief
    // going for one keeps to its way and may not kick at all)
    const t = shipped(), events: { type: string; who?: string }[] = [];
    const m = newMatch({ tune: { ...t, match_time: 30, watch_max: 0 }, seed: 11, role: 'food', difficulty: 'mid', bothCpu: true, events });
    // Act
    for (let i = 0; i < 60 * 40 && m.state.phase !== 'done'; i++) stepMatch(m, STEP, () => {
      cpuThink(m, m.state.predator, m.state.food, STEP); cpuThink(m, m.state.food, m.state.predator, STEP);
    });
    // Assert
    for (const e of [m.state.predator, m.state.food]) {
      const tps = events.filter(v => v.type === 'teleport' && v.who === e.role).length;
      expect(tps).toBeGreaterThan(0);
      expect(e.moves).toBeGreaterThanOrEqual(tps);
    }
  });
});
