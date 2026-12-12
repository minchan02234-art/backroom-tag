// The pocket watches the thief eats to cut the clock: where one may appear, when, when it goes,
// and when it is eaten. No browser in here. Every number is a watch_* value of data/config.json.
// Design: design/game-brief.md, Features, "회중시계".
import type { Match, Runner } from './match';
import { STEP, surfKey } from './rules';
import * as W from './world';
import type { World } from './types';

/** One pocket watch. (x, y, z) is its spot on the surface; it floats watch_hover off it along the normal. */
export interface Watch {
  id: number;
  x: number; y: number; z: number;
  /** The surface's normal: (0, 1, 0) the floor, (0, -1, 0) the ceiling, else out of a wall. */
  nx: number; ny: number; nz: number;
  /** The surface it is on (rules.ts surfKey): the thief eats it only from that one. */
  key: string;
  /** True when the thief was on another surface when it appeared: eating it took a change of surface. */
  crossed: boolean;
}

/** What the simulation counts about a match's watches. */
export interface WatchStats {
  /** Watches that appeared. */
  made: number;
  eaten: number;
  /** Watches that went because the thief got too far from them. */
  lost: number;
  /** Eaten watches that were on another surface than the thief's when they appeared. */
  crossed: number;
  /** Catches while the CPU thief was on its way to a watch. */
  caughtGoing: number;
}

/** The watches' own clock and counts, kept by the match. */
export interface WatchState {
  /** Seconds of play until the next watch is due. It runs only while the match clock does. */
  t: number;
  /** Watches owed and not placed yet (no free spot was found): tried again each step. */
  due: number;
  /** The next watch's id. */
  next: number;
  stats: WatchStats;
}

/** The watches' state at the start of a match: the first one is due watch_first_delay into play. */
export function newWatchState(firstDelay: number): WatchState {
  return { t: firstDelay, due: 0, next: 1, stats: { made: 0, eaten: 0, lost: 0, crossed: 0, caughtGoing: 0 } };
}

/** A spot on a corridor's middle line, and the way the walk was going there. */
export interface Spot { x: number; z: number; dx: number; dz: number }

/**
 * The spot dist metres ahead of (x, z) along the corridors, by a way that can really be run:
 * first toward the crossing the heading (hx, hz) points at, then on through open corridors,
 * never straight back. rng picks the way at each crossing.
 */
export function spotAhead(w: World, x: number, z: number, hx: number, hz: number, dist: number, rng: () => number): Spot {
  const nx = (k: number): number => W.nodeX(w, k), nz = (k: number): number => W.nodeZ(w, k);
  const ahead = (k: number, o: number): number => (nx(o) - nx(k)) * hx + (nz(o) - nz(k)) * hz;
  const pick = (k: number, prev: number, forward: boolean): number => {
    let opts = W.adj(w, k).filter(o => o !== prev);
    if (!opts.length) opts = W.adj(w, k);
    if (forward) { const f = opts.filter(o => ahead(k, o) > -0.5 * w.cell); if (f.length) opts = f; }
    return opts[Math.floor(rng() * opts.length)];
  };
  const eps = W.endpoints(w, x, z);
  let fromX = x, fromZ = z, prev: number, k: number;
  if (eps.length === 2) { // in a stretch: toward the end the heading points at
    const a = (nx(eps[0][0]) - x) * hx + (nz(eps[0][0]) - z) * hz >= (nx(eps[1][0]) - x) * hx + (nz(eps[1][0]) - z) * hz ? 0 : 1;
    k = eps[a][0]; prev = eps[1 - a][0];
    if (nx(k) !== nx(prev)) fromZ = nz(k); else fromX = nx(k); // onto the stretch's middle line
  } else { // in a crossing: from its centre, out by an open way that is not behind
    prev = eps[0][0]; fromX = nx(prev); fromZ = nz(prev);
    k = pick(prev, -1, true);
  }
  let left = dist;
  for (let n = 0; n < 64; n++) {
    const lx = nx(k) - fromX, lz = nz(k) - fromZ, len = Math.hypot(lx, lz);
    if (len > 1e-6 && left <= len) return { x: fromX + lx * left / len, z: fromZ + lz * left / len, dx: lx / len, dz: lz / len };
    left -= len; fromX = nx(k); fromZ = nz(k);
    const next = pick(k, prev, false);
    prev = k; k = next;
  }
  return { x: fromX, z: fromZ, dx: 0, dz: 1 };
}

/** The four places a watch can sit, in the order of their chances in data/config.json. */
type Place = 'floor' | 'left' | 'right' | 'ceil';
const PLACES: Place[] = ['floor', 'left', 'right', 'ceil'];

/** Draws a place by the watch_chance_* weights. */
function pickPlace(m: Match): Place {
  const t = m.tune, ws = [t.watch_chance_floor, t.watch_chance_wall_left, t.watch_chance_wall_right, t.watch_chance_ceiling];
  const sum = ws.reduce((a, b) => a + Math.max(0, b), 0);
  let r = m.rng() * sum;
  for (let i = 0; i < ws.length; i++) { r -= Math.max(0, ws[i]); if (r < 0) return PLACES[i]; }
  return 'floor';
}

/**
 * A watch at the spot, on the place drawn, or null when the thief could not stand there to eat
 * it: a floor or ceiling spot the body does not fit, or a side of the corridor with no wall.
 */
function placeAt(m: Match, s: Spot, place: Place): Omit<Watch, 'id' | 'crossed'> | null {
  const w = m.world, f = m.state.food, rng = m.rng, half = w.cw / 2;
  const lx = s.dz, lz = -s.dx; // the left of the way the walk was going
  if (place === 'floor' || place === 'ceil') {
    const off = (rng() * 2 - 1) * Math.max(0, half - f.r - 0.2);
    const x = s.x + lx * off, z = s.z + lz * off;
    if (W.blocked(w, x, z, f.r + 0.05)) return null;
    return place === 'floor' ? { x, y: 0, z, nx: 0, ny: 1, nz: 0, key: 'F' } : { x, y: w.H, z, nx: 0, ny: -1, nz: 0, key: 'C' };
  }
  const side = place === 'left' ? 1 : -1, sx = lx * side, sz = lz * side;
  if (W.solid(w, s.x, s.z) || !W.solid(w, s.x + sx * (half + 0.3), s.z + sz * (half + 0.3))) return null; // no wall on that side
  const lo = f.r + 0.05, hi = w.H - f.r - 0.05; // as high and as low as a body runs on a wall
  const nx = -sx, nz = -sz;
  return { x: s.x + sx * (half - 0.02), y: lo + rng() * (hi - lo), z: s.z + sz * (half - 0.02), nx, ny: 0, nz, key: surfKey('wall', nx, nz) };
}

/** Tries of a spot for one watch in one step, before it waits for the next step. */
const TRIES = 8;

/**
 * A new watch ahead of the thief, or null when no try found a spot: watch_spawn_min to
 * watch_spawn_max along the corridors the way the thief is running, on a surface drawn by the
 * watch_chance_* weights, at least watch_min_gap from every other watch.
 */
export function spawnWatch(m: Match): Watch | null {
  const t = m.tune, f = m.state.food, rng = m.rng;
  const fx = f.surf === 'wall' ? f.feet.x + f.n.x * f.h / 2 : f.feet.x, fz = f.surf === 'wall' ? f.feet.z + f.n.z * f.h / 2 : f.feet.z;
  const lo = Math.min(t.watch_spawn_min, t.watch_spawn_max), hi = Math.max(t.watch_spawn_min, t.watch_spawn_max);
  for (let n = 0; n < TRIES; n++) {
    const spot = spotAhead(m.world, fx, fz, f.heading.x, f.heading.z, lo + rng() * (hi - lo), rng);
    const at = placeAt(m, spot, pickPlace(m));
    if (!at) continue;
    if (m.state.watches.some(o => Math.hypot(o.x - at.x, o.y - at.y, o.z - at.z) < t.watch_min_gap)) continue;
    return { id: m.watch.next++, ...at, crossed: surfKey(f.surf, f.n.x, f.n.z) !== at.key };
  }
  return null;
}

/** Metres from the point (px, py, pz) to the body's middle line (feet to head along its surface's normal). */
function bodyDist(e: Runner, px: number, py: number, pz: number): number {
  const ax = e.feet.x + e.n.x * e.r, ay = e.feet.y + e.n.y * e.r, az = e.feet.z + e.n.z * e.r, len = e.h - 2 * e.r;
  const k = Math.max(0, Math.min(len, (px - ax) * e.n.x + (py - ay) * e.n.y + (pz - az) * e.n.z));
  return Math.hypot(px - ax - e.n.x * k, py - ay - e.n.y * k, pz - az - e.n.z * k);
}

/** True when the runner, on the watch's own surface, touches it. */
export function touchesWatch(e: Runner, w: Watch, hover: number, touch: number): boolean {
  if (surfKey(e.surf, e.n.x, e.n.z) !== w.key) return false;
  return bodyDist(e, w.x + w.nx * hover, w.y + w.ny * hover, w.z + w.nz * hover) <= e.r + touch;
}

/**
 * One step of play for the watches. A watch farther than watch_despawn_distance from the thief
 * goes, and another is owed at once; every watch_interval of play one more is owed, unless
 * watch_max are out; an owed watch is placed as soon as a spot is found. Then the thief eats
 * each one it touches on its own surface (the police? never does): watch_time_cut comes off the
 * clock. Returns true when a watch was eaten with no more than watch_time_cut left: the thief
 * has won.
 */
export function stepWatches(m: Match, dt: number): boolean {
  const t = m.tune, s = m.state, f = s.food, ws = s.watches, st = m.watch, max = Math.round(t.watch_max);
  for (let i = ws.length - 1; i >= 0; i--) {
    const w = ws[i];
    if (Math.hypot(w.x - f.feet.x, w.z - f.feet.z) <= t.watch_despawn_distance) continue;
    ws.splice(i, 1); st.stats.lost++; st.due++;
    m.events.push({ t: s.t, type: 'watch', what: 'lost', id: w.id });
  }
  st.t -= dt;
  if (st.t <= 0) { st.t += Math.max(STEP, t.watch_interval); if (ws.length + st.due < max) st.due++; }
  st.due = Math.max(0, Math.min(st.due, max - ws.length));
  while (st.due > 0) {
    const w = spawnWatch(m);
    if (!w) break;
    ws.push(w); st.due--; st.stats.made++;
    m.events.push({ t: s.t, type: 'watch', what: 'made', id: w.id, on: w.key });
  }
  for (let i = ws.length - 1; i >= 0; i--) {
    const w = ws[i];
    if (!touchesWatch(f, w, t.watch_hover, t.watch_touch)) continue;
    ws.splice(i, 1); s.eaten++; st.stats.eaten++; if (w.crossed) st.stats.crossed++;
    const wins = s.timeLeft <= t.watch_time_cut + 1e-9, cut = wins ? 0 : t.watch_time_cut;
    s.timeLeft -= cut;
    m.events.push({ t: s.t, type: 'watch', what: 'eaten', id: w.id, cut });
    m.hooks.ate?.(w, cut);
    if (wins) return true;
  }
  return false;
}
