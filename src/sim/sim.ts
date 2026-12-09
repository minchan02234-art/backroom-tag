// The win-rate simulation: CPU against CPU, many matches with no screen, by the game's own rules
// (src/game/match.ts). Each CPU knows only what its round map would show a player: the predator
// sees the food always, the food sees the predator only within its fog. No browser in here.
// Design: design/game-brief.md, Features, "CPU끼리 돌리는 승률 시뮬레이션 모드".
import { STEP } from '../game/rules';
import { cpuThink, newMatch, stepMatch, type Diff, type Role, type Tune } from '../game/match';

/** One simulated match, as the tables count it. Times are on the match clock (pauses left out). */
export interface MatchResult {
  seed: number;
  winner: Role;
  /** Seconds the match clock ran: match_time when the food held out. */
  length: number;
  catches: number;
  /** Clock seconds to the first catch; null when there was none. */
  firstCatch: number | null;
}

/** What a batch of matches came to. Rates are 0 to 1; times in seconds. */
export interface Summary {
  runs: number;
  predatorWins: number;
  foodWins: number;
  predatorRate: number;
  foodRate: number;
  avgLength: number;
  minLength: number;
  maxLength: number;
  avgCatches: number;
  /** Average over the matches that had a catch; null when none had one. */
  avgFirstCatch: number | null;
  /** How many matches had a catch (what avgFirstCatch is averaged over). */
  withCatch: number;
}

/**
 * A knob the sweeps turn. Most are a data/config.json value by name; three are made of two:
 * speed_gap sets predator_speed to food_speed + gap; tp_cooldown sets the food's teleport
 * cooldown and the predator's at the ratio the two have now (the predator's twice the food's
 * with the shipped values).
 */
export function withKnob(base: Tune, knob: string, value: number): Tune {
  const t: Record<string, number> = { ...base };
  if (knob === 'speed_gap') t.predator_speed = base.food_speed + value;
  else if (knob === 'tp_cooldown') {
    const ratio = base.food_tp_cooldown > 0 ? base.predator_tp_cooldown / base.food_tp_cooldown : 1;
    t.food_tp_cooldown = value; t.predator_tp_cooldown = value * ratio;
  } else if (knob in base) t[knob] = value;
  else throw new Error(`unknown knob: ${knob} (a data/config.json name, speed_gap or tp_cooldown)`);
  return t as Tune;
}

/** The value a knob has in these tuning values. */
export function knobValue(t: Tune, knob: string): number {
  if (knob === 'speed_gap') return t.predator_speed - t.food_speed;
  if (knob === 'tp_cooldown') return t.food_tp_cooldown;
  return (t as Record<string, number>)[knob];
}

/** The ceiling on steps for one match: its clock, its pauses for every life, and room to spare. */
function stepLimit(t: Tune): number {
  return Math.ceil((t.role_intro + t.countdown + t.match_time + (t.lives + 1) * (t.catch_pause + t.ready_pause) + 10) / STEP);
}

/** Plays one match to its end, CPU against CPU, at the levels given. */
export function runMatch(t: Tune, seed: number, diffs: Record<Role, Diff>): MatchResult {
  const m = newMatch({ tune: t, seed, role: 'predator', difficulty: diffs.predator, diffs, bothCpu: true });
  const s = m.state, p = s.predator, f = s.food;
  const drive = (): void => { cpuThink(m, p, f, STEP); cpuThink(m, f, p, STEP); };
  let firstCatch: number | null = null;
  const limit = stepLimit(t);
  for (let i = 0; i < limit && s.phase !== 'done'; i++) {
    const before = s.catches;
    m.events.length = 0; // nobody reads them here
    stepMatch(m, STEP, drive);
    if (s.catches > before && firstCatch === null) firstCatch = t.match_time - s.timeLeft;
  }
  if (s.phase !== 'done') throw new Error(`match ${seed} did not end in ${limit} steps`);
  return { seed, winner: s.winner as Role, length: t.match_time - s.timeLeft, catches: s.catches, firstCatch };
}

/** Adds up a batch of results. */
export function summarize(rs: MatchResult[]): Summary {
  const n = rs.length, pw = rs.filter(r => r.winner === 'predator').length, lengths = rs.map(r => r.length);
  const firsts = rs.map(r => r.firstCatch).filter((v): v is number => v !== null);
  const avg = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
  return {
    runs: n, predatorWins: pw, foodWins: n - pw,
    predatorRate: n ? pw / n : 0, foodRate: n ? (n - pw) / n : 0,
    avgLength: avg(lengths), minLength: n ? Math.min(...lengths) : 0, maxLength: n ? Math.max(...lengths) : 0,
    avgCatches: avg(rs.map(r => r.catches)),
    avgFirstCatch: firsts.length ? avg(firsts) : null, withCatch: firsts.length,
  };
}

/** The seeds a batch plays: runs of them from first, one apart, so a batch can be played again exactly. */
export function seeds(first: number, runs: number): number[] {
  return Array.from({ length: runs }, (_, i) => first + i);
}

// ---- Tables -----------------------------------------------------------------------------
const pct = (v: number): string => (v * 100).toFixed(1) + '%';
const sec = (v: number | null): string => v === null ? '-' : v.toFixed(1);
/** The columns every table has, in Korean as the game speaks. */
const HEAD = ['판 수', '프레데터 승률', '푸드 승률', '평균 길이(초)', '가장 짧은 판(초)', '가장 긴 판(초)', '평균 잡힌 횟수', '첫 잡힘까지 평균(초)', '잡힘이 있던 판'];
function cells(s: Summary): string[] {
  return [String(s.runs), pct(s.predatorRate), pct(s.foodRate), sec(s.avgLength), sec(s.minLength), sec(s.maxLength), s.avgCatches.toFixed(2), sec(s.avgFirstCatch), String(s.withCatch)];
}
/** One row of a sweep: the knob's value and what the batch came to. */
export interface SweepRow { value: number; summary: Summary }

/** A Markdown table: one row per batch, the knob's value first when there is one. */
export function markdownTable(rows: SweepRow[], knob: string | null): string {
  const head = knob ? [knob, ...HEAD] : HEAD;
  const line = (c: string[]): string => '| ' + c.join(' | ') + ' |';
  return [line(head), line(head.map(() => '---')), ...rows.map(r => line(knob ? [String(r.value), ...cells(r.summary)] : cells(r.summary)))].join('\n');
}

/** The CSV header csvTable's rows go under. */
export const CSV_HEAD = 'knob,value,runs,predator_wins,food_wins,predator_rate,food_rate,avg_length,min_length,max_length,avg_catches,avg_first_catch,with_catch';
/**
 * The same rows as CSV, with plain numbers (rates 0 to 1, seconds), no header: each row names its
 * knob and value (both empty for the shipped values), so the tables of one run share one file.
 */
export function csvRows(rows: SweepRow[], knob: string | null): string[] {
  const num = (v: number | null): string => v === null ? '' : String(Math.round(v * 1000) / 1000);
  return rows.map(r => {
    const s = r.summary;
    const c = [s.runs, s.predatorWins, s.foodWins, s.predatorRate, s.foodRate, s.avgLength, s.minLength, s.maxLength, s.avgCatches, s.avgFirstCatch, s.withCatch].map(num);
    return [knob ?? '', knob ? num(r.value) : '', ...c].join(',');
  });
}
