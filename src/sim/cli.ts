// npm run sim -- [options]: the win-rate simulation from the command line. Node only.
//
//   --runs <n>            matches per batch (data/sim_settings.json "runs", 200)
//   --seed <n>            the first seed; a batch plays seeds n, n+1, ... ("first_seed")
//   --diff <level>        the CPU level of both sides: easy, mid or hard ("difficulty")
//   --predator-diff, --food-diff <level>   one side's level
//   --vary <knob>         a sweep over the values data/sim_settings.json lists for it
//   --vary <knob>=a,b,c   a sweep over these values; --vary all runs every listed sweep
//   --set <name>=<value>  a data/config.json value changed for the whole run (repeatable)
//   --jobs <n>            matches played at once (the machine's cores)
//   --out <folder>        where the tables are saved (production/sim)
//
// A knob is a data/config.json name, or speed_gap, or tp_cooldown (src/sim/sim.ts, withKnob).
// The tables print here and are saved as Markdown and CSV in the out folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import config from '../../data/config.json';
import settings from '../../data/sim_settings.json';
import type { Diff, Role, Tune } from '../game/match';
import { CSV_HEAD, csvRows, knobValue, markdownTable, runMatch, seeds, summarize, withKnob, type MatchResult, type SweepRow } from './sim';

interface Job { tune: Tune; seeds: number[]; diffs: Record<Role, Diff> }

/** The shipped tuning values, from data/config.json. */
function baseTune(): Record<string, number> {
  const t: Record<string, number> = {};
  for (const [k, v] of Object.entries(config)) if (k !== 'seed') t[k] = (v as { value: number }).value;
  return t;
}

function parse(argv: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a}`);
    const [k, inline] = a.slice(2).split(/=(.*)/s, 2);
    const v = inline !== undefined ? inline : argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    out.set(k, [...(out.get(k) ?? []), v]);
  }
  return out;
}
const isDiff = (v: string): v is Diff => v === 'easy' || v === 'mid' || v === 'hard';
function diffArg(v: string | undefined, fallback: Diff): Diff {
  if (v === undefined) return fallback;
  if (!isDiff(v)) throw new Error(`a CPU level is easy, mid or hard, not ${v}`);
  return v;
}
function numArg(v: string | undefined, fallback: number, name: string): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} needs a number, not ${v}`);
  return n;
}

/** Plays the seeds on jobs workers at once; the results come back in seed order. */
async function play(tune: Tune, list: number[], diffs: Record<Role, Diff>, jobs: number): Promise<MatchResult[]> {
  const parts = Array.from({ length: Math.min(jobs, list.length) }, (_, i) => list.filter((_, n) => n % jobs === i));
  const done = await Promise.all(parts.map(part => new Promise<MatchResult[]>((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { tune, seeds: part, diffs } satisfies Job });
    w.once('message', ok); w.once('error', fail);
  })));
  return done.flat().sort((a, b) => a.seed - b.seed);
}

async function main(): Promise<void> {
  const args = parse(process.argv.slice(2));
  const one = (k: string): string | undefined => args.get(k)?.at(-1);
  const runs = numArg(one('runs'), settings.runs, 'runs');
  const first = numArg(one('seed'), settings.first_seed, 'seed');
  if (runs < 1 || !Number.isInteger(runs)) throw new Error('--runs is a whole number of 1 or more');
  if (first < 1 || !Number.isInteger(first)) throw new Error('--seed is a whole number of 1 or more');
  const both = diffArg(one('diff'), diffArg(settings.difficulty, 'mid'));
  const diffs: Record<Role, Diff> = { predator: diffArg(one('predator-diff'), both), food: diffArg(one('food-diff'), both) };
  const jobs = Math.max(1, numArg(one('jobs'), availableParallelism(), 'jobs'));
  const outDir = one('out') || 'production/sim';

  let base = baseTune() as Tune;
  const changed: string[] = [];
  for (const s of args.get('set') ?? []) {
    const [k, v] = s.split('=');
    base = withKnob(base, k, numArg(v, NaN, 'set'));
    changed.push(`${k}=${v}`);
  }

  const presets = settings.sweeps as Record<string, number[]>;
  const sweeps: [string, number[]][] = [];
  for (const v of args.get('vary') ?? []) {
    if (v === 'all') { sweeps.push(...Object.entries(presets)); continue; }
    const [knob, list] = v.split('=');
    const values = list ? list.split(',').map(x => numArg(x, NaN, 'vary')) : presets[knob];
    if (!values) throw new Error(`no values listed for ${knob} in data/sim_settings.json: give them, --vary ${knob}=a,b,c`);
    withKnob(base, knob, values[0]); // an unknown knob stops here
    sweeps.push([knob, values]);
  }

  const list = seeds(first, runs);
  const names: Record<Diff, string> = { easy: '쉬움', mid: '중간', hard: '어려움' };
  const head = [
    `# 승률 시뮬레이션 (CPU 대 CPU)`, '',
    `- 날짜: ${new Date().toISOString()}`,
    `- 배치마다 ${runs}판, 시드 ${first}–${first + runs - 1}`,
    `- CPU 수준: 프레데터 ${names[diffs.predator]}, 푸드 ${names[diffs.food]}`,
    `- 바꾼 값: ${changed.length ? changed.join(', ') : '없음 (data/config.json 그대로)'}`,
    `- 길이와 시간은 경기 시계 기준(잡힌 뒤 멈춤과 역할 발표는 빼고)`,
  ];
  const md: string[] = [...head], csv: string[] = [CSV_HEAD];
  const t0 = Date.now();
  const batch = async (tune: Tune, label: string): Promise<SweepRow['summary']> => {
    process.stderr.write(`${label}: ${runs}판 ... `);
    const t = Date.now(), s = summarize(await play(tune, list, diffs, jobs));
    process.stderr.write(`${((Date.now() - t) / 1000).toFixed(1)}초\n`);
    return s;
  };

  const rows: SweepRow[] = [{ value: NaN, summary: await batch(base, '지금 값') }];
  md.push('', '## 지금 값', '', markdownTable(rows, null));
  csv.push(...csvRows(rows, null));
  for (const [knob, values] of sweeps) {
    const sweep: SweepRow[] = [];
    for (const v of values) sweep.push({ value: v, summary: await batch(withKnob(base, knob, v), `${knob}=${v}`) });
    md.push('', `## ${knob} (지금 ${Math.round(knobValue(base, knob) * 1000) / 1000})`, '', markdownTable(sweep, knob));
    csv.push(...csvRows(sweep, knob));
  }

  const text = md.join('\n') + '\n';
  console.log('\n' + text);
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const mdPath = join(outDir, `sim-${stamp}.md`), csvPath = join(outDir, `sim-${stamp}.csv`);
  writeFileSync(mdPath, text);
  writeFileSync(csvPath, csv.join('\n') + '\n');
  console.error(`저장: ${mdPath}, ${csvPath} (전체 ${((Date.now() - t0) / 1000).toFixed(1)}초)`);
}

if (!isMainThread) { // a worker: play its share and send the results back
  const job = workerData as Job;
  parentPort!.postMessage(job.seeds.map(s => runMatch(job.tune, s, job.diffs)));
} else {
  main().catch(e => { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); });
}
