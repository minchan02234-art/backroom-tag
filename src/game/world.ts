// The map and the questions the game asks of it. No browser in here.
// The map is an endless lattice: crossings at whole steps (i, j), a stretch of corridor between
// each pair of neighbours. Only the part near the runners is made (extend); what nobody can see
// is made again and again (shift). Every crossing keeps at least two ways out and every closed
// stretch keeps a way round it, so there is never a dead end and no part is ever cut off.
// Design: design/game-brief.md, Features, "시야 밖 지형 재생성".
import type { Seg, Viewer, World, WorldTuning } from './types';

const OFF = 32768, SPAN = 65536; // crossings from -32768 to 32767 a side fit one number
/** How many crossings away a way round a closed stretch may lead. */
const DETOUR = 2;

/** The one number that names crossing (i, j). */
export function nodeKey(i: number, j: number): number { return (i + OFF) + (j + OFF) * SPAN; }
/** The i (step along x) of a crossing. */
export function nodeI(k: number): number { return k % SPAN - OFF; }
/** The j (step along z) of a crossing. */
export function nodeJ(k: number): number { return Math.floor(k / SPAN) - OFF; }
/** The x of a crossing's centre. */
export function nodeX(w: World, k: number): number { return nodeI(k) * w.cell + w.cw / 2; }
/** The z of a crossing's centre. */
export function nodeZ(w: World, k: number): number { return nodeJ(k) * w.cell + w.cw / 2; }

const segKey = (h: boolean, i: number, j: number): number => nodeKey(i, j) * 2 + (h ? 1 : 0);
const segOf = (key: number): Seg => { const h = key % 2 === 1, k = (key - (h ? 1 : 0)) / 2; return { h, i: nodeI(k), j: nodeJ(k) }; };

/** An empty map: nothing made yet, so every stretch is open. */
export function makeWorld(t: WorldTuning): World {
  const cell = t.cellSize;
  return { cell, cw: Math.min(t.corridorWidth, cell - 1), H: t.ceilingHeight, made: new Map(), version: 0 };
}

/** True when the stretch of corridor is open (not closed into a pillar). One not made yet is open. */
export function isOpen(w: World, h: boolean, i: number, j: number): boolean {
  return w.made.get(segKey(h, i, j)) !== false;
}

/** The crossings one open corridor away from this one. */
export function adj(w: World, k: number): number[] {
  const i = nodeI(k), j = nodeJ(k), out: number[] = [];
  if (isOpen(w, true, i, j)) out.push(nodeKey(i + 1, j));
  if (isOpen(w, true, i - 1, j)) out.push(nodeKey(i - 1, j));
  if (isOpen(w, false, i, j)) out.push(nodeKey(i, j + 1));
  if (isOpen(w, false, i, j - 1)) out.push(nodeKey(i, j - 1));
  return out;
}

/** True when the two ends of a stretch still reach each other without it, by a short way round. */
function joined(w: World, s: Seg): boolean {
  const a = nodeKey(s.i, s.j), b = s.h ? nodeKey(s.i + 1, s.j) : nodeKey(s.i, s.j + 1);
  const seen = new Set<number>([a]), q = [a];
  for (let n = 0; n < q.length; n++) {
    for (const o of adj(w, q[n])) {
      if (o === b) return true;
      if (seen.has(o) || Math.abs(nodeI(o) - s.i) > DETOUR || Math.abs(nodeJ(o) - s.j) > DETOUR) continue;
      seen.add(o); q.push(o);
    }
  }
  return false;
}

/**
 * Makes one stretch: closed with the chance given, but only when both its crossings keep two
 * other ways out and a way round it stays. Returns true when it ended closed.
 */
function roll(w: World, s: Seg, chance: number, rng: () => number): boolean {
  const key = segKey(s.h, s.i, s.j);
  w.made.set(key, true);
  if (rng() >= chance) return false;
  const a = nodeKey(s.i, s.j), b = s.h ? nodeKey(s.i + 1, s.j) : nodeKey(s.i, s.j + 1);
  if (adj(w, a).length <= 2 || adj(w, b).length <= 2) return false;
  w.made.set(key, false);
  if (joined(w, s)) return true;
  w.made.set(key, true);
  return false;
}

function shuffle<T>(list: T[], rng: () => number): void {
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
}

/** Metres from a spot to the nearest point of a stretch of corridor (0 inside it). */
export function segGap(w: World, s: Seg, x: number, z: number): number {
  const x0 = s.i * w.cell + (s.h ? w.cw : 0), z0 = s.j * w.cell + (s.h ? 0 : w.cw);
  const x1 = s.h ? (s.i + 1) * w.cell : x0 + w.cw, z1 = s.h ? z0 + w.cw : (s.j + 1) * w.cell;
  return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
}

/** True when the stretch is out of every viewer's sight: only then may it change. */
export function hidden(w: World, s: Seg, viewers: Viewer[]): boolean {
  return viewers.every(v => segGap(w, s, v.x, v.z) > v.sight);
}

/**
 * Keeps the map made around the viewers: every stretch within sight + reach of one of them is
 * made (once), and what all of them have left far behind is forgotten, so coming back finds it
 * made anew. A stretch in sight is never touched, except with fresh, at the start of a match,
 * when nobody has seen anything yet. Returns how many stretches opened or closed.
 */
export function extend(w: World, viewers: Viewer[], reach: number, chance: number, rng: () => number, fresh = false): number {
  let changed = 0;
  for (const [key, open] of w.made) {
    const s = segOf(key);
    if (viewers.every(v => segGap(w, s, v.x, v.z) > v.sight + reach + w.cell)) { w.made.delete(key); if (!open) changed++; }
  }
  const todo: Seg[] = [], listed = new Set<number>();
  for (const v of viewers) {
    const r = v.sight + reach;
    const i0 = Math.floor((v.x - r) / w.cell) - 1, i1 = Math.floor((v.x + r) / w.cell) + 1;
    const j0 = Math.floor((v.z - r) / w.cell) - 1, j1 = Math.floor((v.z + r) / w.cell) + 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const h of [true, false]) {
      const key = segKey(h, i, j), s = { h, i, j };
      if (w.made.has(key) || listed.has(key) || segGap(w, s, v.x, v.z) > r) continue;
      if (!fresh && !hidden(w, s, viewers)) continue;
      listed.add(key); todo.push(s);
    }
  }
  shuffle(todo, rng);
  for (const s of todo) if (roll(w, s, chance, rng)) changed++;
  if (changed) w.version++;
  return changed;
}

/**
 * Makes hidden terrain again: each made stretch out of every viewer's sight is picked with the
 * chance share, opened, and made anew. Returns how many stretches ended different.
 */
export function shift(w: World, viewers: Viewer[], share: number, chance: number, rng: () => number): number {
  const picks: Seg[] = [], was: boolean[] = [];
  for (const [key, open] of w.made) {
    const s = segOf(key);
    if (hidden(w, s, viewers) && rng() < share) { picks.push(s); was.push(open); }
  }
  for (const s of picks) w.made.set(segKey(s.h, s.i, s.j), true);
  const order = picks.map((_, n) => n);
  shuffle(order, rng);
  let changed = 0;
  for (const n of order) if (roll(w, picks[n], chance, rng) === was[n]) changed++; // closed now and open before, or the other way
  if (changed) w.version++;
  return changed;
}

/** True when the spot is inside a pillar block or a closed stretch of corridor. */
export function solid(w: World, x: number, z: number): boolean {
  const i = Math.floor(x / w.cell), j = Math.floor(z / w.cell);
  const nx = x - i * w.cell < w.cw, nz = z - j * w.cell < w.cw;
  if (nx && nz) return false;
  if (!nx && !nz) return true;
  return !isOpen(w, !nx, i, j);
}

/** The crossings this spot hangs off, each with its distance. */
export function endpoints(w: World, x: number, z: number): [number, number][] {
  const i = Math.floor(x / w.cell), j = Math.floor(z / w.cell);
  const nx = x - i * w.cell < w.cw, nz = z - j * w.cell < w.cw;
  const ks = [nodeKey(i, j)];
  if (nx && !nz) ks.push(nodeKey(i, j + 1));
  else if (!nx && nz) ks.push(nodeKey(i + 1, j));
  return ks.map(k => [k, Math.hypot(x - nodeX(w, k), z - nodeZ(w, k))]);
}

/**
 * Walking distance from this spot to every crossing within reach crossings of it (a square
 * that many steps each way). A crossing farther off, or cut off inside the square, is not in it.
 */
export function distField(w: World, x: number, z: number, reach: number): Map<number, number> {
  const d = new Map<number, number>(), q: number[] = [];
  const ci = Math.floor(x / w.cell), cj = Math.floor(z / w.cell);
  for (const [k, dist] of endpoints(w, x, z)) { d.set(k, dist); q.push(k); }
  for (let n = 0; n < q.length; n++) {
    const k = q[n], dk = d.get(k)!;
    for (const o of adj(w, k)) {
      if (Math.abs(nodeI(o) - ci) > reach || Math.abs(nodeJ(o) - cj) > reach) continue;
      if (dk + w.cell < (d.get(o) ?? Infinity) - 1e-6) { d.set(o, dk + w.cell); q.push(o); }
    }
  }
  return d;
}

/** True when nothing solid lies between the two spots. */
export function los(w: World, x1: number, z1: number, x2: number, z2: number): boolean {
  const d = Math.hypot(x2 - x1, z2 - z1), n = Math.ceil(d / 0.3);
  for (let i = 1; i < n; i++) { const t = i / n; if (solid(w, x1 + (x2 - x1) * t, z1 + (z2 - z1) * t)) return false; }
  return true;
}

/** True when a body of radius r at the spot would touch something solid. */
export function blocked(w: World, x: number, z: number, r: number): boolean {
  return solid(w, x - r, z - r) || solid(w, x + r, z - r) || solid(w, x - r, z + r) || solid(w, x + r, z + r);
}

/** Distance to the first wall face along an axis, or -1 when none is within max. */
export function rayWall(w: World, x: number, z: number, dx: number, dz: number, max: number): number {
  for (let t = 0.1; t <= max + 0.1; t += 0.1) {
    if (solid(w, x + dx * t, z + dz * t)) {
      let a = t - 0.1, b = t;
      for (let i = 0; i < 7; i++) { const m = (a + b) / 2; if (solid(w, x + dx * m, z + dz * m)) b = m; else a = m; }
      return a;
    }
  }
  return -1;
}
