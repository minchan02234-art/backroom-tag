// The map and the questions the game asks of it. No browser in here.
// Nodes are the crossings (grid_size+1 a side). Every crossing keeps at least two ways out and
// the whole map stays connected, so there is never a dead end.
import type { Seg, World, WorldTuning } from './types';

/** True when the stretch of corridor is open (not merged into a pillar). */
export function isOpen(w: World, s: Seg): boolean {
  return (s.h ? w.openH : w.openV)[s.idx];
}

/** Makes one map from the tuning and a seeded random source. */
export function generateWorld(t: WorldTuning, rng: () => number): World {
  const N = t.gridSize, cell = t.cellSize, cw = Math.min(t.corridorWidth, cell - 1), H = t.ceilingHeight;
  const M = N + 1, size = N * cell + cw;
  const w: World = { N, M, cell, cw, H, size, openH: new Array<boolean>(N * M).fill(true), openV: new Array<boolean>(M * N).fill(true), adj: [], segs: [] };
  const segs: Seg[] = [];
  for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) segs.push({ h: true, idx: i + j * N, a: i + j * M, b: i + 1 + j * M });
  for (let j = 0; j < N; j++) for (let i = 0; i < M; i++) segs.push({ h: false, idx: i + j * M, a: i + j * M, b: i + (j + 1) * M });
  const deg = new Array<number>(M * M).fill(0);
  for (const s of segs) { deg[s.a]++; deg[s.b]++; }
  const setOpen = (s: Seg, v: boolean): void => { (s.h ? w.openH : w.openV)[s.idx] = v; };
  const connected = (): boolean => {
    const seen = new Array<boolean>(M * M).fill(false); const q = [0]; seen[0] = true; let n = 1;
    const nb: number[][] = new Array(M * M).fill(0).map(() => []);
    for (const s of segs) if (isOpen(w, s)) { nb[s.a].push(s.b); nb[s.b].push(s.a); }
    while (q.length) { const k = q.pop()!; for (const o of nb[k]) if (!seen[o]) { seen[o] = true; n++; q.push(o); } }
    return n === M * M;
  };
  for (let i = segs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [segs[i], segs[j]] = [segs[j], segs[i]]; }
  for (const s of segs) {
    if (rng() >= t.mergeChance()) continue;
    if (deg[s.a] <= 2 || deg[s.b] <= 2) continue;
    setOpen(s, false);
    if (connected()) { deg[s.a]--; deg[s.b]--; } else setOpen(s, true);
  }
  for (let k = 0; k < M * M; k++) w.adj.push([]);
  for (const s of segs) if (isOpen(w, s)) { w.adj[s.a].push(s.b); w.adj[s.b].push(s.a); }
  w.segs = segs;
  return w;
}

/** True when the spot is inside a pillar block or outside the map. */
export function solid(w: World, x: number, z: number): boolean {
  if (x < 0 || z < 0 || x >= w.size || z >= w.size) return true;
  const i = Math.floor(x / w.cell), j = Math.floor(z / w.cell);
  const nx = x - i * w.cell < w.cw, nz = z - j * w.cell < w.cw;
  if (nx && nz) return false;
  if (!nx && !nz) return true;
  if (nx) return !w.openV[i + j * w.M];
  return !w.openH[i + j * w.N];
}

/** The x of a crossing's centre. */
export function nodeX(w: World, k: number): number { return (k % w.M) * w.cell + w.cw / 2; }
/** The z of a crossing's centre. */
export function nodeZ(w: World, k: number): number { return Math.floor(k / w.M) * w.cell + w.cw / 2; }

/** The crossings this spot hangs off, each with its distance. */
export function endpoints(w: World, x: number, z: number): [number, number][] {
  const i = Math.max(0, Math.min(w.N, Math.floor(x / w.cell))), j = Math.max(0, Math.min(w.N, Math.floor(z / w.cell)));
  const nx = x - i * w.cell < w.cw, nz = z - j * w.cell < w.cw;
  const ks = [i + j * w.M];
  if (nx && !nz && j < w.N) ks.push(i + (j + 1) * w.M);
  else if (!nx && nz && i < w.N) ks.push(i + 1 + j * w.M);
  return ks.map(k => [k, Math.hypot(x - nodeX(w, k), z - nodeZ(w, k))]);
}

/** Walking distance from this spot to every crossing. */
export function distField(w: World, x: number, z: number): number[] {
  const d = new Array<number>(w.M * w.M).fill(Infinity), q: number[] = [];
  for (const [k, dist] of endpoints(w, x, z)) { d[k] = dist; q.push(k); }
  while (q.length) {
    const k = q.shift()!;
    for (const o of w.adj[k]) if (d[k] + w.cell < d[o] - 1e-6) { d[o] = d[k] + w.cell; q.push(o); }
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
