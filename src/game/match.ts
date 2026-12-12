// One match with no screen in it: the two runners, the button, the CPU, the catch and the clock.
// The game (src/main.ts) draws it and reads the player's hands into it; the simulator
// (src/sim/) runs it with a CPU on both sides. Both step the same rules, so a simulated match is
// a real one with nobody watching. three.js is used for its vector maths only.
// Design: design/game-brief.md, Features.
import { Vector3 as V3 } from 'three';
import type { TuneKey } from '../config';
import { STEP, approach, flowAfterTeleport, inTeleportBand, makeRng, rad, surfKey, teleportCooldown, type Rng } from './rules';
import * as W from './world';
import type { Surf, TeleportPlan, Viewer, World } from './types';
import { newWatchState, stepWatches, type Watch, type WatchState } from './watch';

/** The two roles. */
export type Role = 'predator' | 'food';
/** The CPU's three levels. */
export type Diff = 'easy' | 'mid' | 'hard';
/** Every tuning value by name (data/config.json): the game passes its live values, the simulator a copy. */
export type Tune = Readonly<Record<TuneKey, number>>;

/** What the CPU is thinking: where it is heading and what it means to do with the button. */
export interface AI {
  timer: number; gx: number; gz: number; has: boolean; tp: boolean; down: boolean; climb: boolean;
  /** The CPU food's memory: where it last saw the predator (mem false: never yet). */
  mem: boolean; memX: number; memZ: number;
  /** On the same wall as the food: run at it, along the wall and up or down it, to the height gy. */
  same: boolean; gy: number;
  /** The surface the button should reach, when the CPU has chosen one. */
  want: string | null;
  hint: V3; lastK: number; choice: number; stuck: number; override: number;
  /** The CPU thief's watch: the id of the one it is going for (-1: none), how long it has been, and the ones it gave up on. */
  watch: number; watchT: number; skip: number[];
  /** When (State.t) it last had a watch to go for; -Infinity: never. */
  wentT: number;
}
/**
 * Where a match stands. intro: the role call; count: the 3, 2, 1 before the start; run: in play;
 * caught: the catch beat; ready: the pause after a new life is placed; done: over. The clock runs
 * only in run: intro -> count -> run, run -> caught -> ready -> run (or done after the last life),
 * run -> done when the clock runs out.
 */
export type Phase = 'intro' | 'count' | 'ready' | 'run' | 'caught' | 'done';
/** One body in the match. What draws it the game adds, out of what a check reads. */
export interface Runner {
  role: Role; isCpu: boolean; scale: number; h: number; r: number;
  feet: V3; prev: V3; n: V3; surf: Surf; heading: V3; face: V3;
  speed: number; vy: number; cd: number; lock: number; flow: number; phase: number; ghostT: number;
  /** How many times this match it has gone onto another surface (a teleport, or round a corner onto another wall). */
  moves: number;
  /** want: the surface (surfKey) the button should reach, when there is a choice. */
  input: { dir: V3; hint: V3; tp: boolean; want: string | null };
  ai: AI;
}
/** The match as a check reads it (window.game.state). The order of the keys is the order a run logs. */
export interface State<R extends Runner = Runner> {
  t: number; gap: number; on: Surf; phase: Phase; phaseT: number;
  timeLeft: number; lives: number; role: Role; difficulty: Diff; catches: number; winner: '' | Role; gained: string; seed: number;
  /** Seconds the match clock has really run (a watch cuts timeLeft, never this). */
  played: number;
  /** Pocket watches the thief has eaten. */
  eaten: number;
  /** The pocket watches out now (src/game/watch.ts). */
  watches: Watch[];
  predator: R; food: R; player: R; cpu: R;
}
/** What the game does beside the rules: drawing and the view. The simulator passes none. */
export interface Hooks<R extends Runner = Runner> {
  /** A runner was made: the game gives it what draws it. */
  made?(e: Runner): void;
  /** Just before a teleport moves the body. */
  teleporting?(e: R): void;
  /** Just after a teleport. */
  teleported?(e: R): void;
  /** A wall run went round a corner onto the face (tox, toz), running along (hx, hz) before. */
  turned?(e: R, tox: number, toz: number, hx: number, hz: number): void;
  /** At the end of each runner's step. */
  stepped?(e: R): void;
  /** Both runners were put at their starting spots (at the start, and after each catch). */
  placed?(m: Match<R>): void;
  /** The thief ate a pocket watch; cut seconds came off the clock (0: it was the winning one). */
  ate?(w: Watch, cut: number): void;
}
/** A match: its rules' inputs and everything that changes as it runs. */
export interface Match<R extends Runner = Runner> {
  tune: Tune; rng: Rng; world: World; state: State<R>; events: unknown[]; hooks: Hooks<R>;
  /** The CPU level each role plays at (the game: both the chosen one). */
  diffs: Record<Role, Diff>;
  /** Seconds until hidden terrain is made again. */
  shiftT: number;
  /** The pocket watches' own clock and counts. */
  watch: WatchState;
}
/** How a match is started. */
export interface MatchOptions<R extends Runner = Runner> {
  tune: Tune;
  seed: number;
  /** The player's role; null: drawn at random, as the game does. */
  role: Role | null;
  difficulty: Diff;
  /** The CPU level per role, when they differ from difficulty. */
  diffs?: Partial<Record<Role, Diff>>;
  /** Both runners CPU (the simulator). */
  bothCpu?: boolean;
  /** The list events go to (the game keeps one for every match). */
  events?: unknown[];
  hooks?: Hooks<R>;
}

/** The crossing a match starts round. */
export const HOME = W.nodeKey(0, 0);
/** Crossings the CPU's search looks past the two runners, so a way round a closed corridor is found. */
const PATH_PAD = 6;
const HINTS = [new V3(0, 0, 0), new V3(1, 0, 0), new V3(-1, 0, 0), new V3(0, 0, 1), new V3(0, 0, -1)];
const AXES: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** A CPU value for the role's level: cpu_<difficulty>_<what> in data/config.json. */
function cpuTune(m: Match, e: Runner, what: 'react' | 'speed' | 'tp' | 'mistake'): number {
  return m.tune[`cpu_${m.diffs[e.role]}_${what}`];
}
/** How far a role sees, in m: the fog, the round map and what the CPU knows all use it. */
export function sightOf(t: Tune, role: Role): number { return t.fog_distance * (role === 'food' ? t.food_fog_scale : 1); }
/** Horizontal distance between two runners, in m: the one sight is measured against. */
export function apart(a: Runner, b: Runner): number { return Math.hypot(a.feet.x - b.feet.x, a.feet.z - b.feet.z); }

// ---- The map: made ahead of the runners, and remade where neither can see ----------------
/**
 * Who the terrain must not change in front of: the two runners (their sight; the view sits
 * cam_distance behind the body, so that is added) and every pocket watch (watch_terrain_guard round it).
 */
export function viewers(m: Match): Viewer[] {
  const t = m.tune;
  const v: Viewer[] = [m.state.predator, m.state.food].map(e => ({ x: e.feet.x, z: e.feet.z, sight: sightOf(t, e.role) + t.cam_distance + t.terrain_shift_margin }));
  // the ground round a pocket watch stays as it is, so the way to it and the wall it hangs on never go
  for (const w of m.state.watches) v.push({ x: w.x, z: w.z, sight: t.watch_terrain_guard });
  return v;
}
function buildWorld(t: Tune, rng: Rng): World {
  const world = W.makeWorld({ cellSize: t.cell_size, corridorWidth: t.corridor_width, ceilingHeight: t.ceiling_height });
  // nobody has seen anything yet: everything the two could see from their starting spots is made now
  const sight = t.fog_distance + t.restart_distance + t.cam_distance + t.terrain_shift_margin;
  W.extend(world, [{ x: W.nodeX(world, HOME), z: W.nodeZ(world, HOME), sight }], t.terrain_reach, t.merge_chance, rng, true);
  return world;
}
/** Each step of the chase: the map is made ahead of the runners, and now and then what neither can see is made again. */
function updateTerrain(m: Match, dt: number): void {
  const t = m.tune, v = viewers(m);
  W.extend(m.world, v, t.terrain_reach, t.merge_chance, m.rng);
  m.shiftT -= dt;
  if (m.shiftT > 0) return;
  m.shiftT += Math.max(STEP, t.terrain_shift_interval);
  const changed = W.shift(m.world, v, t.terrain_shift_share, t.merge_chance, m.rng);
  if (changed) m.events.push({ t: m.state.t, type: 'terrain', changed });
}

// ---- Runners ----------------------------------------------------------------------------
function makeRunner(t: Tune, role: Role, isCpu: boolean): Runner {
  const s = role === 'predator' ? t.predator_scale : 1;
  return {
    role, isCpu, scale: s, h: t.body_height * s, r: t.body_radius * s,
    feet: new V3(), prev: new V3(), n: new V3(0, 1, 0), surf: 'floor', heading: new V3(0, 0, 1),
    face: new V3(0, 0, 1), // face: the way the body runs on a wall (it can point up or down)
    speed: 0, vy: 0, cd: 0, lock: 0, flow: 1, phase: 0, ghostT: 0, moves: 0,
    input: { dir: new V3(), hint: new V3(), tp: false, want: null },
    ai: { timer: 0, gx: 0, gz: 0, has: false, mem: false, memX: 0, memZ: 0, tp: false, down: false, climb: false, same: false, gy: 0, want: null, hint: new V3(), lastK: -1, choice: -1, stuck: 0, override: 0, watch: -1, watchT: 0, skip: [], wentT: -Infinity },
  };
}
const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3();
const _p1 = new V3(), _q1 = new V3(), _p2 = new V3(), _q2 = new V3(), _n = new V3(), _f = new V3();
function bodySegment(e: Runner, a: V3, b: V3): void { // the capsule's axis, feet to head along the surface normal
  a.copy(e.feet).addScaledVector(e.n, e.r); b.copy(e.feet).addScaledVector(e.n, e.h - e.r);
}
function segDist(p1: V3, q1: V3, p2: V3, q2: V3): number { // closest distance between two segments
  const d1 = _a.subVectors(q1, p1), d2 = _b.subVectors(q2, p2), r = _c.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s: number, t: number;
  if (a <= 1e-9 && e <= 1e-9) return r.length();
  if (a <= 1e-9) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = d1.dot(r);
    if (e <= 1e-9) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return _d.copy(p1).addScaledVector(d1, s).sub(_e.copy(p2).addScaledVector(d2, t)).length();
}
/** The gap between the two bodies' capsules, in m: 0 or less is touching. */
export function bodyGap(a: Runner, b: Runner): number { bodySegment(a, _p1, _q1); bodySegment(b, _p2, _q2); return segDist(_p1, _q1, _p2, _q2) - a.r - b.r; }
function planGap(e: Runner, plan: TeleportPlan, other: Runner): number { // the gap to the other body if e stood where the plan lands
  _n.set(plan.nx, plan.ny, plan.nz); _f.set(plan.x, plan.y, plan.z);
  _p1.copy(_f).addScaledVector(_n, e.r); _q1.copy(_f).addScaledVector(_n, e.h - e.r);
  bodySegment(other, _p2, _q2);
  return segDist(_p1, _q1, _p2, _q2) - e.r - other.r;
}
/** True when both bodies are on the same surface (the floor, the ceiling or one wall face): a catch needs it. */
export function sameSurface(a: Runner, b: Runner): boolean { return surfKey(a.surf, a.n.x, a.n.z) === surfKey(b.surf, b.n.x, b.n.z); }
function centerX(e: Runner): number { return e.surf === 'wall' ? e.feet.x + e.n.x * e.h / 2 : e.feet.x; }
function centerZ(e: Runner): number { return e.surf === 'wall' ? e.feet.z + e.n.z * e.h / 2 : e.feet.z; }

function moveXZ(w: World, e: Runner, dx: number, dz: number): void {
  const r = e.r + 0.05; let x = e.feet.x + dx, z = e.feet.z;
  if (W.blocked(w, x, z, r)) x = e.feet.x;
  z += dz; if (W.blocked(w, x, z, r)) z = e.feet.z;
  e.feet.x = x; e.feet.z = z;
}
// Where the one button can take you: to a surface next to the one you are on, and only when you
// are close to it. Floor or ceiling: a wall. Wall: the ceiling above or the floor below. Never
// straight across (floor to ceiling, wall to facing wall), never from one wall to the next (a
// run does that by itself at a corner), and never from the middle between two facing surfaces
// (tp_dead_zone).
type Option = TeleportPlan & { t: number };
function teleportOptions(m: Match, e: Runner): Option[] {
  const w = m.world, R = m.tune.tp_range, H = w.H, f = e.feet, zone = m.tune.tp_dead_zone, out: Option[] = [];
  if (e.surf === 'wall') {
    const ox = e.n.x, oz = e.n.z, x = f.x + ox * (e.r + 0.3), z = f.z + oz * (e.r + 0.3);
    if (inTeleportBand(H - f.y, H, zone)) out.push({ surf: 'ceil', x, y: H, z, nx: 0, ny: -1, nz: 0, t: H - f.y });
    if (inTeleportBand(f.y, H, zone)) out.push({ surf: 'floor', x, y: 0, z, nx: 0, ny: 1, nz: 0, t: f.y });
    return out;
  }
  const wy = e.surf === 'ceil' ? H - e.r - 0.5 : Math.min(m.tune.wall_run_height, H - e.r - 0.1);
  for (const [ax, az] of AXES) {
    const t = W.rayWall(w, f.x, f.z, ax, az, R);
    if (t < 0) continue;
    const far = t * (1 + zone) / (1 - zone) + 1; // a facing wall farther off than this cannot put you in the middle
    const back = W.rayWall(w, f.x, f.z, -ax, -az, far); // the wall facing that one
    if (!inTeleportBand(t, t + (back < 0 ? far : back), zone)) continue;
    out.push({ surf: 'wall', x: f.x + ax * (t - 0.02), y: wy, z: f.z + az * (t - 0.02), nx: -ax, ny: 0, nz: -az, t });
  }
  return out;
}
// The one the button picks: the surface asked for (want), else the one on the side you are
// pushing toward (hint), else the nearest.
function planTeleport(m: Match, e: Runner, hint: V3, want: string | null = null): TeleportPlan | null {
  let near: Option | null = null, side: Option | null = null;
  for (const o of teleportOptions(m, e)) {
    if (want && surfKey(o.surf, o.nx, o.nz) === want) return o;
    if (!near || o.t < near.t) near = o;
    const toward = o.surf === 'wall' ? -(hint.x * o.nx + hint.z * o.nz) : hint.y * -o.ny; // the hint points at the surface
    if (toward > 0.5 && (!side || o.t < side.t)) side = o;
  }
  return side || near;
}
function doTeleport<R extends Runner>(m: Match<R>, e: R, plan: TeleportPlan): void {
  const t = m.tune;
  if (t.afterimage_time > 0) { m.hooks.teleporting?.(e); e.ghostT = t.afterimage_time; }
  e.feet.set(plan.x, plan.y, plan.z); e.n.set(plan.nx, plan.ny, plan.nz); e.surf = plan.surf; e.vy = 0;
  if (plan.surf === 'wall') {
    const tx = -plan.nz, tz = plan.nx;
    let s = e.input.dir.x * tx + e.input.dir.z * tz; // run the way you are pushing; with no push, the way you were going
    if (Math.abs(s) < 0.3) s = e.heading.x * tx + e.heading.z * tz;
    const sg = s < 0 ? -1 : 1; e.heading.set(tx * sg, 0, tz * sg);
    e.face.copy(e.heading);
  }
  e.prev.copy(e.feet);
  if (e.isCpu) e.ai.timer = 0; // on a new surface: think again at once
  e.cd = teleportCooldown(e.role, t.predator_tp_cooldown, t.food_tp_cooldown); // counted from touching the new surface
  e.lock = t.tp_lock_time;
  e.flow = flowAfterTeleport(e.flow, t.flow_gain, t.flow_max);
  m.hooks.teleported?.(e);
  m.events.push({ t: m.state.t, type: 'teleport', who: e.role, to: plan.surf });
}
function updateRunner<R extends Runner>(m: Match<R>, e: R, dt: number): void {
  const t = m.tune, w = m.world, P = e.role === 'predator';
  const solid = (x: number, z: number): boolean => W.solid(w, x, z);
  e.prev.copy(e.feet);
  e.cd = Math.max(0, e.cd - dt); e.lock = Math.max(0, e.lock - dt);
  e.flow = Math.max(1, e.flow - t.flow_decay * dt);
  if (e.input.tp && e.cd <= 0) { const plan = planTeleport(m, e, e.input.hint, e.input.want); if (plan) doTeleport(m, e, plan); }
  e.input.tp = false; e.input.want = null;
  const cpuMul = e.isCpu ? cpuTune(m, e, 'speed') : 1;
  const base = (P ? t.predator_speed : t.food_speed) * e.flow * cpuMul;
  const d = e.input.dir, len = Math.min(1, Math.hypot(d.x, d.z));
  if (e.surf === 'wall') {
    // free running on the wall: along it, and up or down it. Pushing into the wall is up.
    const tx = -e.n.z, tz = e.n.x, ox = e.n.x, oz = e.n.z;
    let s = d.x * tx + d.z * tz, u = -(d.x * ox + d.z * oz);
    if (e.isCpu) { if (e.ai.same) { u = Math.max(-1, Math.min(1, (e.ai.gy - e.feet.y) * 4)); if (Math.abs(s) < 0.3) s = 0; } else if (e.ai.climb) { if (P || Math.abs(s) <= 0.3) s = 0; u = 1; } else if (!e.ai.down && Math.abs(s) > 0.3) u = 0; else if (!P && Math.abs(s) > 0.3) u = -1; else { s = 0; u = -1; } } // the CPU runs along, or up or down (the food fleeing up or down a wall keeps running along it as it goes)
    const mag = Math.hypot(s, u);
    let target = 0;
    if (mag > 0.2) {
      s /= mag; u /= mag;
      const back = e.face.x * tx * s + e.face.y * u + e.face.z * tz * s < -0.2;
      if (!(e.lock > 0 && back)) { // right after a kick you cannot swing round
        if (back) e.speed = 0;
        e.face.set(tx * s, u, tz * s); target = base * Math.min(1, mag);
        if (Math.abs(s) > 0.3) { const sg = s < 0 ? -1 : 1; e.heading.set(tx * sg, 0, tz * sg); }
      }
    }
    e.speed = approach(e.speed, target, t.accel, t.decel, dt);
    const mv = e.speed * dt, top = w.H - e.r - 0.05, bot = e.r + 0.05;
    const ny = e.feet.y + e.face.y * mv;
    // The top and the bottom of a wall stop you: only the button takes you to the ceiling or the
    // floor. The one exception is wall to wall: a run carries on round a pillar's corner, and onto
    // a wall that meets this one, by itself.
    e.feet.y = Math.max(bot, Math.min(top, ny));
    const hs = e.face.x * tx + e.face.z * tz, sg = hs < 0 ? -1 : 1, hx = tx * sg, hz = tz * sg, step = Math.abs(hs) * mv;
    const nx = e.feet.x + hx * step, nz = e.feet.z + hz * step;
    const turned = (tox: number, toz: number): void => { // the held keys keep meaning the same way round the corner
      e.prev.copy(e.feet); m.hooks.turned?.(e, tox, toz, hx, hz);
    };
    if (step > 0 && solid(nx + hx * e.r + ox * 0.25, nz + hz * e.r + oz * 0.25)) {
      // a wall meets this one: carry on along it
      let k = 0; while (k < 2 && !solid(e.feet.x + ox * 0.25 + hx * k, e.feet.z + oz * 0.25 + hz * k)) k += 0.02;
      const off = e.r + 0.15;
      e.feet.x += hx * (k - 0.03) + ox * off; e.feet.z += hz * (k - 0.03) + oz * off;
      e.n.set(-hx, 0, -hz); e.heading.set(ox, 0, oz); e.face.set(ox * Math.abs(hs), e.face.y, oz * Math.abs(hs));
      turned(ox, oz);
    } else if (step > 0) {
      if (solid(nx - ox * 0.2, nz - oz * 0.2)) { e.feet.x = nx; e.feet.z = nz; }
      else { // the wall ends at a pillar's corner: round it, onto the next face
        let k = 0; while (k < 2 && solid(e.feet.x - ox * 0.2 + hx * k, e.feet.z - oz * 0.2 + hz * k)) k += 0.02;
        const off = e.r + 0.25, cx = e.feet.x + hx * (k + 0.03) - ox * off, cz = e.feet.z + hz * (k + 0.03) - oz * off;
        if (!solid(cx, cz) && solid(cx - hx * 0.2, cz - hz * 0.2)) {
          e.feet.x = cx; e.feet.z = cz;
          e.n.set(hx, 0, hz); e.heading.set(-ox, 0, -oz); e.face.set(-ox * Math.abs(hs), e.face.y, -oz * Math.abs(hs));
          turned(-ox, -oz);
        }
      }
    }
  } else {
    let target = 0;
    if (len > 0.1) {
      const ang = Math.atan2(e.heading.x * d.z - e.heading.z * d.x, e.heading.x * d.x + e.heading.z * d.z); // heading -> wish
      const rate = rad(P ? t.predator_turn_rate : t.food_turn_rate) * (e.lock > 0 ? t.tp_lock_turn : 1);
      const turn = Math.max(-rate * dt, Math.min(rate * dt, ang));
      const c = Math.cos(turn), s = Math.sin(turn), hx = e.heading.x, hz = e.heading.z;
      e.heading.set(hx * c - hz * s, 0, hz * c + hx * s).normalize(); // turns by +turn in the atan2 sense above
      const mis = Math.min(1, Math.abs(ang) / (Math.PI / 2));
      target = base * len * (1 - (P ? t.predator_corner_slow : t.food_corner_slow) * mis);
    }
    e.speed = approach(e.speed, target, t.accel, t.decel, dt);
    moveXZ(w, e, e.heading.x * e.speed * dt, e.heading.z * e.speed * dt);
    if (e.surf === 'air') {
      e.vy -= t.gravity * dt; e.feet.y += e.vy * dt;
      if (e.feet.y <= 0) { e.feet.y = 0; e.surf = 'floor'; e.vy = 0; }
    }
  }
  e.phase += e.speed * dt * 1.9 / e.scale;
  if (e.ghostT > 0) e.ghostT -= dt;
  m.hooks.stepped?.(e);
}

// ---- The CPU: finds its way through the crossings, and uses the button -------------------
/**
 * One step of the CPU's thinking for e, chasing or fleeing other. It knows what its round map
 * shows and no more: the predator always knows where the food is; the food knows the predator
 * only within its own sight (fog_distance times food_fog_scale), and otherwise runs from where it
 * last saw it. It sets e.input, as the player's hands do.
 */
export function cpuThink(m: Match, e: Runner, other: Runner, dt: number): void {
  const ai = e.ai, w = m.world, t = m.tune, rng = m.rng;
  const nodeX = (k: number): number => W.nodeX(w, k), nodeZ = (k: number): number => W.nodeZ(w, k);
  ai.timer -= dt; ai.override = Math.max(0, ai.override - dt);
  if (ai.watch >= 0) ai.watchT += dt;
  // stuck against a corner: head for the middle of the nearest crossing for a moment
  // (standing at its goal, under a food on another surface, is not stuck)
  if (ai.has && e.speed < 0.8 && Math.hypot(ai.gx - e.feet.x, ai.gz - e.feet.z) > 1 && !ai.climb && !ai.down) { ai.stuck += dt; } else ai.stuck = 0;
  if (ai.stuck > 0.7) {
    ai.stuck = 0; ai.override = 0.5;
    let best: [number, number] | null = null; for (const ep of W.endpoints(w, e.feet.x, e.feet.z)) if (!best || ep[1] < best[1]) best = ep;
    ai.gx = nodeX(best![0]); ai.gz = nodeZ(best![0]);
    if (e.surf === 'wall' && e.cd <= 0) ai.tp = true, ai.hint.set(0, 0, 0);
  }
  if (ai.timer <= 0 && ai.override <= 0) {
    ai.timer = cpuTune(m, e, 'react') * (0.8 + 0.4 * rng());
    const skill = cpuTune(m, e, 'tp'), mistake = rng() < cpuTune(m, e, 'mistake');
    const mx = e.feet.x, mz = e.feet.z, ox = centerX(other), oz = centerZ(other);
    // what the CPU knows is what its round map shows: the predator always sees the food; the
    // food sees the predator only within its sight, and otherwise runs from where it last saw it
    const seen = e.role === 'predator' || apart(e, other) <= sightOf(t, e.role);
    if (seen && e.role === 'food') { ai.mem = true; ai.memX = other.feet.x; ai.memZ = other.feet.z; }
    const lost = e.role === 'food' && !ai.mem; // never seen yet: it roams
    // the way is found again on the map as it is now, at every thought: terrain that changed out of
    // sight is simply the new map. Past cpu_path_reach, or where the search does not reach, it heads straight there.
    const tx = seen ? other.feet.x : ai.memX, tz = seen ? other.feet.z : ai.memZ;
    const span = Math.min(t.cpu_path_reach, Math.max(Math.abs(tx - mx), Math.abs(tz - mz)));
    const found = W.distField(w, tx, tz, Math.ceil(span / w.cell) + PATH_PAD);
    const field = (k: number): number => found.get(k) ?? Math.abs(nodeX(k) - tx) + Math.abs(nodeZ(k) - tz) + w.cell;
    const eps = W.endpoints(w, mx, mz);
    const gap = seen ? bodyGap(e, other) : Infinity;
    ai.has = true;
    if (e.role === 'predator') {
      if (W.los(w, mx, mz, ox, oz)) { // seen: run at where the food will be
        const lead = Math.min(0.35, gap / 12);
        ai.gx = ox + other.heading.x * other.speed * lead; ai.gz = oz + other.heading.z * other.speed * lead;
      } else if (eps.length === 1) {
        const k = eps[0][0]; let best = -1, bv = Infinity;
        for (const o of W.adj(w, k)) { const v = mistake ? rng() : field(o); if (v < bv) { bv = v; best = o; } }
        ai.gx = nodeX(best); ai.gz = nodeZ(best);
      } else {
        const pick = eps[0][1] + field(eps[0][0]) <= eps[1][1] + field(eps[1][0]) ? eps[0][0] : eps[1][0];
        ai.gx = nodeX(pick); ai.gz = nodeZ(pick);
      }
    } else {
      if (eps.length === 1) {
        const k = eps[0][0];
        const stillGood = ai.lastK === k && ai.choice >= 0 && (lost || field(ai.choice) > w.cell * 0.75);
        if (!stillGood) {
          let best = -1, bv = -Infinity;
          for (const o of W.adj(w, k)) {
            let ahead = 0; for (const o2 of W.adj(w, o)) if (o2 !== k) ahead = Math.max(ahead, field(o2));
            const v = mistake || lost ? rng() : field(o) + 0.6 * ahead + rng() * 0.5;
            if (v > bv) { bv = v; best = o; }
          }
          ai.lastK = k; ai.choice = best;
        }
        ai.gx = nodeX(ai.choice); ai.gz = nodeZ(ai.choice);
      } else {
        ai.lastK = -1;
        const pick = lost ? (ai.choice === eps[1][0] ? eps[1][0] : eps[0][0]) : field(eps[0][0]) - eps[0][1] >= field(eps[1][0]) - eps[1][1] ? eps[0][0] : eps[1][0];
        ai.gx = nodeX(pick); ai.gz = nodeZ(pick);
      }
    }
    // the thief and the pocket watches: with the police? near it gives the watch up and runs as
    // above; otherwise it goes for the nearest one it would reach first
    const goal = e.role === 'food' ? pickWatch(m, e, seen ? other : null) : null;
    ai.down = false; ai.climb = false;
    if (goal) seekWatch(m, e, goal);
    // the button: a catch needs the same surface, so the predator follows the food onto its
    // surface and the food leaves the predator's
    const myKey = surfKey(e.surf, e.n.x, e.n.z), otKey = surfKey(other.surf, other.n.x, other.n.z);
    // the food on a wall with the predator close behind it on a wall: the middle of a wall has no
    // way off by the button, so it runs up or down into reach of the ceiling or the floor, the one
    // farther from the predator, and kicks off there (below),
    // instead of lapping the pillar until it is caught
    if (!goal && e.role === 'food' && e.surf === 'wall' && other.surf === 'wall' && gap < t.cpu_wall_exit_distance && rng() < skill) {
      if (other.feet.y < e.feet.y) ai.climb = true; else ai.down = true; // the way off away from the predator: the ceiling above it, or the floor
    }
    let follow: V3 | null = null;
    if (e.role === 'predator' && myKey !== otKey && gap < t.tp_range + 2) {
      let wall: V3 | null = null;
      if (teleportOptions(m, e).some(o => surfKey(o.surf, o.nx, o.nz) === otKey)) { follow = HINTS[0]; ai.want = otKey; } // the food's surface is in reach
      for (const h of HINTS) {
        const plan = planTeleport(m, e, h); if (!plan) continue;
        if (!follow && surfKey(plan.surf, plan.nx, plan.nz) === otKey) follow = h;
        if (!wall && plan.surf === 'wall') wall = h;
      }
      if (otKey === 'C' && e.surf === 'wall') ai.climb = true;          // run up the wall onto the ceiling
      if (!follow && e.surf !== 'wall' && (otKey === 'C') !== (e.surf === 'ceil')) { // floor to ceiling or back: by way of a wall
        follow = wall;
        if (!follow) { // not close enough to a wall to kick: walk up to the nearest one
          let bt = Infinity, bi = -1;
          AXES.forEach(([ax, az], i) => { const d = W.rayWall(w, mx, mz, ax, az, 16); if (d >= 0 && d < bt) { bt = d; bi = i; } });
          if (bi >= 0) { ai.gx = mx + AXES[bi][0] * (bt - e.r - 0.2); ai.gz = mz + AXES[bi][1] * (bt - e.r - 0.2); }
        }
      }
      if (!follow && e.surf !== 'wall' && other.surf === 'wall') { // the food is on a wall: walk in under it, close enough to kick
        // only when the spot is in straight sight: a food on the far side of a pillar is reached by
        // the way round (the path above), never by running into the pillar
        const ux = other.feet.x + other.n.x * (e.r + 0.2), uz = other.feet.z + other.n.z * (e.r + 0.2);
        if (W.los(w, mx, mz, ux, uz)) { ai.gx = ux; ai.gz = uz; }
      }
      if (!follow && !ai.climb && e.surf === 'wall') ai.down = true;    // no way across from here: step down
    }
    if (e.cd <= 0 && !goal) {
      const gx = ai.gx - mx, gz = ai.gz - mz, gl = Math.hypot(gx, gz) || 1;
      const stalled = e.surf === 'wall' && !ai.down && !ai.climb && Math.abs((gx * -e.n.z + gz * e.n.x) / gl) < 0.3;
      let chosen: V3 | null = null;
      if (follow && rng() < Math.max(skill, 0.6)) chosen = follow; // every level follows; the slow ones just react later
      if (!chosen) ai.want = null;
      if (!chosen && e.surf === 'wall' && (ai.down || stalled) && teleportOptions(m, e).some(o => o.surf === 'floor')) { chosen = HINTS[0]; ai.want = 'F'; } // low enough on the wall: step off onto the floor
      if (!chosen && e.role === 'food' && gap < t.cpu_dodge_distance && rng() < skill) {
        let bestV = gap + 0.5 + (myKey !== otKey ? 100 : 0);
        for (const h of HINTS) {
          const plan = planTeleport(m, e, h); if (!plan) continue;
          const v = planGap(e, plan, other) + (surfKey(plan.surf, plan.nx, plan.nz) !== otKey ? 100 : 0);
          if (v > bestV) { bestV = v; chosen = h; }
        }
      }
      const close = e.role === 'predator' ? gap < t.tp_range + 1 : gap < t.cpu_dodge_distance;
      if (!chosen && (stalled || (!close && (e.role === 'predator' || gap > 8) && rng() < skill * 0.35))) { // keep the flow going between surfaces
        const plan = planTeleport(m, e, HINTS[0]);
        if (plan && (plan.surf !== 'wall' || Math.abs((gx * plan.nx + gz * plan.nz) / gl) < 0.45)) chosen = HINTS[0];
      }
      if (chosen) { ai.tp = true; ai.hint.copy(chosen); }
    }
  }
  // the food running up or down a wall to get off it kicks off the moment that surface is in reach,
  // without waiting for its next thought: the choice was made then
  const off = ai.down ? 'floor' : ai.climb ? 'ceil' : null;
  if (e.role === 'food' && off && !ai.tp && e.surf === 'wall' && e.cd <= 0 && teleportOptions(m, e).some(o => o.surf === off)) {
    ai.tp = true; ai.hint.copy(HINTS[0]); ai.want = off === 'floor' ? 'F' : 'C';
  }
  // on the food's own wall: straight at it, every step
  if (e.role === 'predator') {
    ai.same = e.surf === 'wall' && sameSurface(e, other); ai.gy = other.feet.y;
    if (ai.same) { ai.gx = other.feet.x; ai.gz = other.feet.z; }
  } else { // on its watch's own wall: straight at it, along the wall and up or down it
    const wt = ai.watch >= 0 ? m.state.watches.find(o => o.id === ai.watch) : undefined;
    if (ai.watch >= 0 && !wt) { ai.watch = -1; ai.watchT = 0; ai.timer = 0; } // eaten or gone: think again
    ai.same = !!wt && onWatchWall(m, e, wt);
    if (wt && ai.same) { ai.gy = wt.y; ai.gx = wt.x; ai.gz = wt.z; }
  }
  const dx = ai.gx - e.feet.x, dz = ai.gz - e.feet.z, dl = Math.hypot(dx, dz);
  if (ai.has && dl > 0.25) e.input.dir.set(dx / dl, 0, dz / dl); else e.input.dir.set(0, 0, 0);
  e.input.tp = ai.tp; e.input.hint.copy(ai.hint); e.input.want = ai.tp ? ai.want : null; ai.tp = false; ai.want = null;
}

// ---- The CPU thief and the pocket watches: kept simple -------------------------------------
/**
 * The watch the CPU thief goes for now, or null. police is the police? when the thief can see
 * it, else null. None while the police? is within cpu_watch_giveup_distance; else the nearest
 * one, leaving out any the police? would reach first (it must be cpu_watch_lead nearer the thief
 * than the police?). One it has gone for longer than cpu_watch_patience is given up for good.
 */
function pickWatch(m: Match, e: Runner, police: Runner | null): Watch | null {
  const ai = e.ai, t = m.tune, ws = m.state.watches;
  ai.skip = ai.skip.filter(id => ws.some(w => w.id === id));
  if (ai.watch >= 0 && ai.watchT > t.cpu_watch_patience) { ai.skip.push(ai.watch); ai.watch = -1; ai.watchT = 0; }
  let best: Watch | null = null, bd = Infinity;
  if (!police || apart(e, police) > t.cpu_watch_giveup_distance) for (const w of ws) {
    if (ai.skip.includes(w.id)) continue;
    const d = Math.hypot(w.x - e.feet.x, w.y - e.feet.y, w.z - e.feet.z);
    if (police && Math.hypot(w.x - police.feet.x, w.y - police.feet.y, w.z - police.feet.z) < d + t.cpu_watch_lead) continue;
    if (d < bd) { bd = d; best = w; }
  }
  const id = best ? best.id : -1;
  if (id !== ai.watch) { ai.watch = id; ai.watchT = 0; }
  if (best) ai.wentT = m.state.t;
  return best;
}
/** True when the runner is on the very wall the watch hangs on, within a cell of it. */
function onWatchWall(m: Match, e: Runner, wt: Watch): boolean {
  if (e.surf !== 'wall' || surfKey(e.surf, e.n.x, e.n.z) !== wt.key) return false;
  const dx = wt.x - e.feet.x, dz = wt.z - e.feet.z;
  return Math.abs(dx * e.n.x + dz * e.n.z) < 0.4 && Math.hypot(dx, dz) < m.world.cell;
}
/**
 * Sets the CPU thief's goal and button for a watch: it runs to the spot under it by the
 * corridors, kicks onto its wall from beside it, and reaches the ceiling (or comes down from
 * it) by way of the nearest wall.
 */
function seekWatch(m: Match, e: Runner, wt: Watch): void {
  const ai = e.ai, w = m.world, t = m.tune, mx = centerX(e), mz = centerZ(e);
  const onWall = wt.ny === 0, myKey = surfKey(e.surf, e.n.x, e.n.z);
  // where to stand: under (or over) the watch; for one on a wall, just off that wall
  const sx = onWall ? wt.x + wt.nx * (e.r + 0.25) : wt.x, sz = onWall ? wt.z + wt.nz * (e.r + 0.25) : wt.z;
  const straight = W.los(w, mx, mz, sx, sz);
  if (straight) { ai.gx = sx; ai.gz = sz; }
  else { // by the corridors, as the police? finds the thief
    const span = Math.min(t.cpu_path_reach, Math.max(Math.abs(sx - mx), Math.abs(sz - mz)));
    const found = W.distField(w, sx, sz, Math.ceil(span / w.cell) + PATH_PAD);
    const field = (k: number): number => found.get(k) ?? Math.abs(W.nodeX(w, k) - sx) + Math.abs(W.nodeZ(w, k) - sz) + w.cell;
    const eps = W.endpoints(w, mx, mz);
    let pick = eps[0][0];
    if (eps.length === 1) { let bv = Infinity; for (const o of W.adj(w, eps[0][0])) { const v = field(o); if (v < bv) { bv = v; pick = o; } } }
    else if (eps[1][1] + field(eps[1][0]) < eps[0][1] + field(eps[0][0])) pick = eps[1][0];
    ai.gx = W.nodeX(w, pick); ai.gz = W.nodeZ(w, pick);
  }
  ai.has = true; ai.want = null;
  if (e.surf === 'wall') {
    if (onWatchWall(m, e, wt)) return;          // along and up or down the wall: set each step in cpuThink
    if (wt.key === 'C') ai.climb = true;        // up, and off onto the ceiling when it is in reach
    else ai.down = true;                        // down to the floor, then on from there
    return;
  }
  if (myKey === wt.key || e.cd > 0) return;     // on its surface already: just run there
  if (onWall) { // beside its wall: kick onto it
    if (Math.hypot(sx - e.feet.x, sz - e.feet.z) < 0.7 && teleportOptions(m, e).some(o => surfKey(o.surf, o.nx, o.nz) === wt.key)) { ai.tp = true; ai.hint.copy(HINTS[0]); ai.want = wt.key; }
    return;
  }
  // floor to ceiling or back: by way of a wall, once the watch is near
  if (!straight && Math.hypot(wt.x - mx, wt.z - mz) > t.cpu_watch_wall_search) return;
  if (teleportOptions(m, e).some(o => o.surf === 'wall')) { ai.tp = true; ai.hint.copy(HINTS[0]); return; }
  let bt = Infinity, bi = -1; // not close enough to a wall to kick: walk up to the nearest one
  AXES.forEach(([ax, az], i) => { const d = W.rayWall(w, e.feet.x, e.feet.z, ax, az, 16); if (d >= 0 && d < bt) { bt = d; bi = i; } });
  if (bi >= 0) { ai.gx = e.feet.x + AXES[bi][0] * (bt - e.r - 0.2); ai.gz = e.feet.z + AXES[bi][1] * (bt - e.r - 0.2); }
}

// ---- The match ----------------------------------------------------------------------------
/** Puts the food at a crossing and the predator restart_distance away from it along the corridors. */
function placePair(m: Match, foodNode: number): void {
  const w = m.world, f = m.state.food, p = m.state.predator, rng = m.rng;
  const nodeX = (k: number): number => W.nodeX(w, k), nodeZ = (k: number): number => W.nodeZ(w, k), adjOf = (k: number): number[] => W.adj(w, k);
  let k = foodNode, prev = -1, left = m.tune.restart_distance, x = nodeX(k), z = nodeZ(k), dirx = 0, dirz = 1, first = true, fx = 0, fz = 1;
  while (left > 0.01) {
    const opts = adjOf(k).filter(o => o !== prev);
    let next = opts.find(o => Math.abs((nodeX(o) - nodeX(k)) / w.cell - dirx) < 0.1 && Math.abs((nodeZ(o) - nodeZ(k)) / w.cell - dirz) < 0.1);
    if (first || next === undefined) next = opts[Math.floor(rng() * opts.length)];
    dirx = (nodeX(next) - nodeX(k)) / w.cell; dirz = (nodeZ(next) - nodeZ(k)) / w.cell;
    if (first) { fx = dirx; fz = dirz; first = false; }
    const go = Math.min(left, w.cell); x = nodeX(k) + dirx * go; z = nodeZ(k) + dirz * go; left -= go;
    prev = k; k = next;
  }
  // the food faces an open way that leads away from the predator, never a wall
  const away = adjOf(foodNode).map(o => [(nodeX(o) - nodeX(foodNode)) / w.cell, (nodeZ(o) - nodeZ(foodNode)) / w.cell])
    .sort((a, b) => (a[0] * fx + a[1] * fz) - (b[0] * fx + b[1] * fz))[0];
  const spots: [Runner, number, number, number, number][] = [[f, nodeX(foodNode), nodeZ(foodNode), away[0], away[1]], [p, x, z, -dirx, -dirz]];
  for (const [e, ex, ez, hx, hz] of spots) {
    e.feet.set(ex, 0, ez); e.prev.copy(e.feet); e.n.set(0, 1, 0); e.surf = 'floor'; e.heading.set(hx, 0, hz);
    e.speed = 0; e.vy = 0; e.cd = 0; e.lock = 0; e.flow = 1; e.face.copy(e.heading); e.input.want = null; e.ghostT = 0;
    e.ai.timer = 0; e.ai.has = false; e.ai.mem = false; e.ai.lastK = -1; e.ai.stuck = 0; e.ai.override = 0; e.ai.tp = false; e.ai.down = false; e.ai.climb = false; e.ai.same = false; e.ai.want = null; e.ai.watch = -1; e.ai.watchT = 0; e.ai.wentT = -Infinity;
  }
  m.hooks.placed?.(m);
}

/**
 * A new match: the map made round the start, the roles given, both runners placed. The random
 * calls come in the game's order (the map, the role when it is drawn, the places), so a seed
 * gives the game and the simulator the same start.
 */
export function newMatch<R extends Runner = Runner>(o: MatchOptions<R>): Match<R> {
  const t = o.tune, rng = makeRng(o.seed);
  const world = buildWorld(t, rng);
  const role: Role = o.role ?? (rng() < 0.5 ? 'predator' : 'food');
  const seed = rng.seed();
  const hooks = o.hooks ?? {};
  const runner = (r: Role): R => { const e = makeRunner(t, r, !!o.bothCpu || role !== r); hooks.made?.(e); return e as R; };
  const predator = runner('predator'), food = runner('food');
  const state: State<R> = {
    t: 0, gap: 0, on: 'floor', phase: 'intro', phaseT: t.role_intro, timeLeft: t.match_time, lives: t.lives,
    role, difficulty: o.difficulty, catches: 0, winner: '', gained: '', seed, played: 0, eaten: 0, watches: [],
    predator, food, player: role === 'predator' ? predator : food, cpu: role === 'predator' ? food : predator,
  };
  const m: Match<R> = {
    tune: t, rng, world, state, events: o.events ?? [], hooks,
    diffs: { predator: o.diffs?.predator ?? o.difficulty, food: o.diffs?.food ?? o.difficulty },
    shiftT: t.terrain_shift_interval, watch: newWatchState(t.watch_first_delay),
  };
  placePair(m as unknown as Match, HOME);
  return m;
}

function finish(m: Match, winner: Role): void {
  const s = m.state;
  s.winner = winner; s.phase = 'done';
  s.gained = winner === s.role ? '승리' : '패배';
  m.events.push({ t: s.t, type: 'end', winner });
}

/**
 * One step of a match in play: the clock waits through the role intro and each restart, the
 * runners move once drive() has set their hands, a touch on the same surface is a catch, and
 * the match ends when the food has no lives left or the clock runs out (state.phase 'done').
 */
export function stepMatch<R extends Runner>(m: Match<R>, dt: number, drive: () => void): void {
  const s = m.state, p = s.predator, f = s.food;
  s.t += dt;
  if (s.phase === 'intro' || s.phase === 'count' || s.phase === 'ready') { // the clock waits
    s.phaseT -= dt;
    if (s.phaseT <= 0) {
      // the role call is followed by the count (none when countdown is 0), the count and a restart by play
      if (s.phase === 'intro' && m.tune.countdown > 0) { s.phase = 'count'; s.phaseT += m.tune.countdown; }
      else s.phase = 'run';
    }
    return;
  }
  if (s.phase === 'caught') {
    s.phaseT -= dt;
    if (s.phaseT <= 0) {
      if (s.lives <= 0) { finish(m as unknown as Match, 'predator'); return; }
      let best: [number, number] | null = null; for (const ep of W.endpoints(m.world, f.feet.x, f.feet.z)) if (!best || ep[1] < best[1]) best = ep;
      placePair(m as unknown as Match, best![0]); s.phase = 'ready'; s.phaseT = m.tune.ready_pause;
    }
    return;
  }
  if (s.phase === 'done') return;
  drive();
  const pk = surfKey(p.surf, p.n.x, p.n.z), fk = surfKey(f.surf, f.n.x, f.n.z);
  updateRunner(m, p, dt); updateRunner(m, f, dt);
  if (surfKey(p.surf, p.n.x, p.n.z) !== pk) p.moves++; // a fall counts as the floor, so landing is no move
  if (surfKey(f.surf, f.n.x, f.n.z) !== fk) f.moves++;
  updateTerrain(m as unknown as Match, dt);
  s.gap = Math.round(bodyGap(p, f) * 10) / 10; s.on = s.player.surf;
  if (s.gap <= 0 && sameSurface(p, f)) { // bodies touch, on the same surface
    s.lives--; s.catches++; s.phase = 'caught'; s.phaseT = m.tune.catch_pause;
    if (f.isCpu && s.t - f.ai.wentT <= m.tune.cpu_watch_chase_window) m.watch.stats.caughtGoing++; // on its way to a watch, or just off it
    m.events.push({ t: s.t, type: 'catch', lives: s.lives });
    return;
  }
  // the pocket watches: their clock runs only here, in play, so a catch and a restart hold it too
  if (stepWatches(m as unknown as Match, dt)) { s.timeLeft = 0; finish(m as unknown as Match, 'food'); return; }
  s.played += dt;
  s.timeLeft -= dt;
  if (s.timeLeft <= 0) { s.timeLeft = 0; finish(m as unknown as Match, 'food'); }
}
