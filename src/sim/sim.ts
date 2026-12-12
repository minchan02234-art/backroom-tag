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
  /** Seconds the match clock really ran: what was played, whatever the watches cut. */
  length: number;
  catches: number;
  /** Clock seconds to the first catch; null when there was none. */
  firstCatch: number | null;
  /** The pocket watches (src/game/watch.ts WatchStats): made, eaten, lost to distance, eaten after a change of surface, catches on the way to one. */
  made: number;
  eaten: number;
  lost: number;
  crossed: number;
  caughtGoing: number;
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
    if (s.catches > before && firstCatch === null) firstCatch = s.played;
  }
  if (s.phase !== 'done') throw new Error(`match ${seed} did not end in ${limit} steps`);
  return { seed, winner: s.winner as Role, length: s.played, catches: s.catches, firstCatch, ...m.watch.stats };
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

// ---- The pocket watches' table ------------------------------------------------------------
/** What a sweep of the watch values aims at (data/sim_settings.json "watch_goal"). */
export interface WatchGoal {
  /** Watches eaten a match: the average wanted, and the range every match should fall in. */
  eaten_avg: number;
  eaten_min: number;
  eaten_max: number;
  /** Seconds a match should really last on average. */
  length_avg: number;
  /** Seconds a match counts as short within (3:30 is 210). */
  within: number;
}

/** What a batch came to for the pocket watches. Rates are 0 to 1; times in seconds. */
export interface WatchSummary {
  runs: number;
  avgEaten: number; minEaten: number; maxEaten: number;
  avgLength: number; maxLength: number;
  /** The share of matches that ended within goal.within seconds. */
  withinRate: number;
  predatorRate: number; foodRate: number;
  /** Of the watches that appeared: the share eaten, and the share that went for distance. */
  eatenShare: number; lostShare: number;
  /** Catches on the way to a watch, over the whole batch. */
  caughtGoing: number;
  /** Of the watches eaten: the share on another surface than the thief's when they appeared. */
  crossedShare: number;
  /** The share of matches with eaten_min to eaten_max watches eaten. */
  inRangeRate: number;
  /** Matches the thief won, and how long they really ran: the average, the shortest and the longest; null with none. */
  foodWins: number;
  foodAvgLength: number | null; foodMinLength: number | null; foodMaxLength: number | null;
  /** The longest match the police? won; null with none. */
  predatorMaxLength: number | null;
  /** Matches the police? won after goal.within seconds or more of play: the late catches the values should not allow. */
  lateCatches: number;
  /** How far from the goal, 0 the goal itself: see watchSummary. */
  miss: number;
}

/**
 * Adds up a batch for the pocket watches. miss is the distance from the goal: the average
 * eaten off eaten_avg and the average length off length_avg, each as a share of its goal, plus
 * the share of matches outside eaten_min to eaten_max.
 */
export function watchSummary(rs: MatchResult[], goal: WatchGoal): WatchSummary {
  const n = rs.length, sum = (f: (r: MatchResult) => number): number => rs.reduce((a, r) => a + f(r), 0);
  const made = sum(r => r.made), eaten = sum(r => r.eaten), avgEaten = n ? eaten / n : 0, avgLength = n ? sum(r => r.length) / n : 0;
  const pw = rs.filter(r => r.winner === 'predator').length;
  const inRange = rs.filter(r => r.eaten >= goal.eaten_min && r.eaten <= goal.eaten_max).length;
  const inRangeRate = n ? inRange / n : 0;
  const fl = rs.filter(r => r.winner === 'food').map(r => r.length), pl = rs.filter(r => r.winner === 'predator').map(r => r.length);
  return {
    runs: n, avgEaten, minEaten: n ? Math.min(...rs.map(r => r.eaten)) : 0, maxEaten: n ? Math.max(...rs.map(r => r.eaten)) : 0,
    avgLength, maxLength: n ? Math.max(...rs.map(r => r.length)) : 0,
    withinRate: n ? rs.filter(r => r.length <= goal.within).length / n : 0,
    predatorRate: n ? pw / n : 0, foodRate: n ? (n - pw) / n : 0,
    eatenShare: made ? eaten / made : 0, lostShare: made ? sum(r => r.lost) / made : 0,
    caughtGoing: sum(r => r.caughtGoing), crossedShare: eaten ? sum(r => r.crossed) / eaten : 0,
    inRangeRate,
    foodWins: fl.length, foodAvgLength: fl.length ? fl.reduce((a, b) => a + b, 0) / fl.length : null,
    foodMinLength: fl.length ? Math.min(...fl) : null, foodMaxLength: fl.length ? Math.max(...fl) : null,
    predatorMaxLength: pl.length ? Math.max(...pl) : null, lateCatches: pl.filter(v => v >= goal.within).length,
    miss: Math.abs(avgEaten - goal.eaten_avg) / goal.eaten_avg + Math.abs(avgLength - goal.length_avg) / goal.length_avg + (1 - inRangeRate),
  };
}

const mmss = (v: number | null): string => { if (v === null) return '-'; const s = Math.round(v); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
/** The watch table's columns, after the ones that name the row. */
const WATCH_HEAD = ['판 수', '먹은 시계 평균', '최소', '최대', '경기 시간 평균', '가장 긴 경기', '3:30 안에 끝난 판', '경찰? 승률', '도둑 승률', '생긴 시계 중 먹은 비율', '멀어져 사라진 비율', '먹으러 가다 잡힌 횟수', '면을 옮겨 먹은 비율', '10~18개인 판', '목표와의 거리', '도둑이 이긴 판', '도둑 승리 판 평균 시간', '도둑 승리 판 최단', '도둑 승리 판 최장', '경찰? 승리 판 최장', '3:30 이후 경찰? 승리'];
/** One row of the watch table: what names it (a level, the values turned) and what its batch came to. */
export interface WatchRow { labels: string[]; summary: WatchSummary }

/** A Markdown table of watch rows; names are the headers of each row's labels. */
export function watchTable(rows: WatchRow[], names: string[]): string {
  const line = (c: string[]): string => '| ' + c.join(' | ') + ' |', head = [...names, ...WATCH_HEAD];
  const cellsOf = (s: WatchSummary): string[] => [String(s.runs), s.avgEaten.toFixed(1), String(s.minEaten), String(s.maxEaten), mmss(s.avgLength), mmss(s.maxLength),
    pct(s.withinRate), pct(s.predatorRate), pct(s.foodRate), pct(s.eatenShare), pct(s.lostShare), String(s.caughtGoing), pct(s.crossedShare), pct(s.inRangeRate), s.miss.toFixed(2),
    String(s.foodWins), mmss(s.foodAvgLength), mmss(s.foodMinLength), mmss(s.foodMaxLength), mmss(s.predatorMaxLength), String(s.lateCatches)];
  return [line(head), line(head.map(() => '---')), ...rows.map(r => line([...r.labels, ...cellsOf(r.summary)]))].join('\n');
}

/** The header watchCsv's rows go under, after the columns that name the row. */
export const WATCH_CSV_HEAD = 'runs,avg_eaten,min_eaten,max_eaten,avg_length,max_length,within_rate,predator_rate,food_rate,eaten_share,lost_share,caught_going,crossed_share,in_range_rate,miss,food_wins,food_avg_length,food_min_length,food_max_length,predator_max_length,late_catches';
/** The same rows as CSV, with plain numbers (rates 0 to 1, seconds). */
export function watchCsv(rows: WatchRow[]): string[] {
  const num = (v: number | null): string => v === null ? '' : String(Math.round(v * 1000) / 1000);
  return rows.map(r => {
    const s = r.summary;
    return [...r.labels, ...[s.runs, s.avgEaten, s.minEaten, s.maxEaten, s.avgLength, s.maxLength, s.withinRate, s.predatorRate, s.foodRate, s.eatenShare, s.lostShare, s.caughtGoing, s.crossedShare, s.inRangeRate, s.miss, s.foodWins, s.foodAvgLength, s.foodMinLength, s.foodMaxLength, s.predatorMaxLength, s.lateCatches].map(num)].join(',');
  });
}
