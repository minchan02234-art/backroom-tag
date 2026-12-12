// The game: scenes, the loop, the drawing and the runners. The rules with no browser in them
// live in src/game/ (the map, the random source, the small formulas) and are tested there.
import * as THREE from 'three';
import { CONFIG, tune } from './config';
import { audioContext, clock, install, manual, params } from './hook';
import { STEP, fmtClock, rad, surfKey } from './game/rules';
import * as W from './game/world';
import * as M from './game/match';
import * as T from './game/tentacle';
import { countNumber, matchRecord } from './game/record';
import { Whistle, startsPlay } from './audio/whistle';
import { Winder } from './audio/winder';
import { posterFit, posterLane } from './ui/poster';
import type { World } from './game/types';
import { Lamps } from './render/lamps';
import { Dust } from './render/dust';
import { Watches } from './render/watches';

type Role = M.Role;
type Diff = M.Diff;
type SceneName = 'figures' | 'title' | 'play' | 'pause' | 'results';
type Figure = THREE.Group;
type Parts = Record<string, THREE.Group>;
/** One body in the match (src/game/match.ts), with what draws it: kept out of what a check reads. */
type Runner = M.Runner & {
  readonly mesh: Figure; readonly ghost: Figure;
  readonly blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly mat: THREE.MeshPhongMaterial; readonly ghostMat: THREE.MeshBasicMaterial; readonly vq: THREE.Quaternion;
  /** The predator's catch tentacles (the food has none). */
  readonly tent: THREE.Group;
  /** The thief's baton once a tentacle has taken it from the hand (the predator has none). */
  readonly loose: THREE.Mesh;
};
/** The match as a check reads it (window.game.state). */
type State = M.State<Runner>;

const CHEAP = params.get('render') === 'cheap'; // a headless shot or check: 3D draws cheap; players never see it
const events: unknown[] = []; // window.game.events: anything the game wants a run to see
const V3 = THREE.Vector3;
type V3 = THREE.Vector3;
const $ = (id: string): HTMLElement => document.getElementById(id)!;

// ---- Screen ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: !CHEAP });
renderer.setPixelRatio(CHEAP ? 0.5 : Math.min(devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = false;
$('stage').appendChild(renderer.domElement);
const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 200);
const scene3 = new THREE.Scene();
scene3.background = new THREE.Color(0x000000);
/** Black fog: nothing past tune.fog_distance shows (times tune.food_fog_scale for the food); it starts to darken at FOG_NEAR of that distance. */
const FOG_NEAR = 0.4;
/** How far a role sees, in m: the fog, the round map and what the CPU knows all use it. */
/** How far a role sees, in m: the fog, the round map and what the CPU knows all use it. */
function sightOf(role: Role): number { return M.sightOf(tune, role); }
const fog = new THREE.Fog(0x000000, tune.fog_distance * FOG_NEAR, tune.fog_distance);
scene3.fog = fog;
function fit(): void {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', fit); fit();

// ---- Input: keys by position (event.code), OS key repeat ignored ------------------------
const down = new Set<string>(), hit = new Set<string>();
const pressed = (code: string): boolean => hit.has(code); // true for one step after the key goes down
/** The referee's whistle at the start of play. The browser lets sound start only after a key or a click. */
const whistle = new Whistle(audioContext);
/** The wind of a pocket watch being eaten, on the whistle's unlocked audio. */
const winder = new Winder(() => whistle.context());
addEventListener('pointerdown', () => whistle.unlock());
addEventListener('keydown', e => {
  whistle.unlock();
  if (!e.repeat) { down.add(e.code); hit.add(e.code); }
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', e => down.delete(e.code));
addEventListener('blur', () => down.clear());
let padA = false, padAEdge = false, padX = 0, padY = 0;
function readPad(): void { // one stick and one button
  padAEdge = false; padX = 0; padY = 0;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp) continue;
    const a = !!(gp.buttons[0] && gp.buttons[0].pressed);
    if (a && !padA) padAEdge = true;
    padA = a; padX = gp.axes[0] || 0; padY = -(gp.axes[1] || 0);
    return;
  }
  padA = false;
}

// ---- Drawn textures (the look: faded yellow wallpaper, carpet, ceiling tiles, tube lights) ----
function hash(n: number): number { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); } // art only, not gameplay
type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void;
function canvasTex(w: number, h: number, paint: Paint, rx?: number, ry?: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx || 1, ry || 1);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = CHEAP ? 1 : 4;
  return t;
}
// The wallpaper and the carpet: photographed CC0 textures (assets/textures/, from ambientCG; see
// assets/provenance.yaml), each recoloured to the faded yellow the lamps are tuned for and drawn
// over with the wallpaper's stripes and the carpet's damp stains. Each canvas is painted first
// without its photo, and again when the photo has loaded (it is inlined in the build: no network).
const WALL_W = 512, WALL_H = 1024, FLOOR_N = 512;
/** Brightness 0..1 of each pixel of a photo, and their mean. */
function lumaOf(g: CanvasRenderingContext2D, w: number, h: number): { px: ImageData; mean: number } {
  const px = g.getImageData(0, 0, w, h), d = px.data;
  let sum = 0;
  for (let k = 0; k < d.length; k += 4) sum += (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255;
  return { px, mean: sum / (d.length / 4) };
}
/** Repaints each pixel as tint x (lo + span x its brightness against the mean). */
function recolour(g: CanvasRenderingContext2D, w: number, h: number, tint: [number, number, number], lo: number, span: number): void {
  const { px, mean } = lumaOf(g, w, h), d = px.data;
  for (let k = 0; k < d.length; k += 4) {
    const v = (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255 / Math.max(0.05, mean);
    const f = lo + span * v;
    d[k] = Math.min(255, tint[0] * f); d[k + 1] = Math.min(255, tint[1] * f); d[k + 2] = Math.min(255, tint[2] * f);
  }
  g.putImageData(px, 0, 0);
}
/** Soft blotches that wrap at the edges, so the tile repeats without a seam. */
function blotches(g: CanvasRenderingContext2D, w: number, h: number, n: number, seed: number, rMin: number, rMax: number, rgb: string, alpha: number): void {
  for (let i = 0; i < n; i++) {
    const x = hash(seed + i * 3.7) * w, y = hash(seed + i * 9.1) * h, r = rMin + hash(seed + i * 1.3) * (rMax - rMin);
    const a = alpha * (0.5 + hash(seed + i * 5.9) * 0.5);
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
      const cx = x + ox, cy = y + oy;
      if (cx + r < 0 || cx - r > w || cy + r < 0 || cy - r > h) continue;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
}
/** The wall: 1.5 m wide, the full wall height; the photo is 1.5 m square, twice up the wall. */
function paintWall(g: CanvasRenderingContext2D, w: number, h: number, photo?: HTMLImageElement): void {
  if (photo) {
    g.drawImage(photo, 0, 0, w, w); g.drawImage(photo, 0, w, w, w);
    recolour(g, w, h, [240, 204, 10], 0.42, 0.6); // woodchip and its mould stains, yellowed
  } else { g.fillStyle = '#dcc01e'; g.fillRect(0, 0, w, h); }
  const u = w / 256; // the pattern was drawn for a 256-wide wall
  for (let x = 0; x < w; x += 32 * u) { // wallpaper stripes
    g.fillStyle = 'rgba(120,98,30,0.16)'; g.fillRect(x, 0, 14 * u, h);
    g.fillStyle = 'rgba(255,240,170,0.10)'; g.fillRect(x + 14 * u, 0, 2 * u, h);
  }
  g.strokeStyle = 'rgba(110,90,28,0.26)'; g.lineWidth = 2 * u; // small chevrons
  for (let y = 10 * u; y < h; y += 28 * u) for (let x = 0; x < w; x += 32 * u) {
    g.beginPath(); g.moveTo(x + 18 * u, y + 8 * u); g.lineTo(x + 24 * u, y); g.lineTo(x + 30 * u, y + 8 * u); g.stroke();
  }
  if (!photo) for (let i = 0; i < 2600; i++) { // age speckle, where there is no photo to carry it
    g.fillStyle = `rgba(${hash(i) > 0.5 ? '70,55,10' : '255,245,190'},${0.04 + hash(i + 9) * 0.06})`;
    g.fillRect(hash(i * 3.1) * w, hash(i * 7.7) * h, 2 * u, 2 * u);
  }
  // water marks that run down from the ceiling and creep up from the floor
  for (let i = 0; i < 3; i++) {
    const x = hash(41 + i * 7.3) * w, ww = (40 + hash(43 + i) * 70) * u, len = (0.15 + hash(47 + i * 2.1) * 0.25) * h;
    const run = g.createLinearGradient(0, 0, 0, len);
    run.addColorStop(0, 'rgba(95,72,18,0.18)'); run.addColorStop(1, 'rgba(95,72,18,0)');
    g.fillStyle = run; g.fillRect(x - ww / 2, 0, ww, len);
  }
  const top = g.createLinearGradient(0, 0, 0, h);
  top.addColorStop(0, 'rgba(60,45,5,0.20)'); top.addColorStop(0.25, 'rgba(0,0,0,0)');
  top.addColorStop(0.8, 'rgba(0,0,0,0)'); top.addColorStop(1, 'rgba(60,45,5,0.34)');
  g.fillStyle = top; g.fillRect(0, 0, w, h);
  g.fillStyle = '#6d5c26'; g.fillRect(0, h - 18 * u, w, 18 * u); // skirting board
  g.fillStyle = '#8a7636'; g.fillRect(0, h - 18 * u, w, 3 * u);
}
/** The carpet: one tile is 2 m square. */
function paintFloor(g: CanvasRenderingContext2D, w: number, h: number, photo?: HTMLImageElement): void {
  if (photo) {
    g.drawImage(photo, 0, 0, w, h);
    recolour(g, w, h, [176, 156, 92], 0.3, 0.72); // the worn pile, in the old beige
  } else {
    g.fillStyle = '#a8975a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const v = hash(i * 1.7);
      g.fillStyle = v > 0.5 ? `rgba(70,58,24,${0.10 + hash(i) * 0.14})` : `rgba(220,205,140,${0.06 + hash(i) * 0.10})`;
      g.fillRect(hash(i * 5.3) * w, hash(i * 2.9) * h, 2, 2);
    }
  }
  blotches(g, w, h, 7, 11, w * 0.08, w * 0.22, '62,50,18', 0.28); // damp patches, soaked darker
  blotches(g, w, h, 12, 29, w * 0.02, w * 0.06, '48,36,12', 0.32); // small stains
  blotches(g, w, h, 4, 53, w * 0.1, w * 0.2, '235,215,150', 0.08); // dried, faded spots
}
const texWall = canvasTex(WALL_W, WALL_H, (g, w, h) => paintWall(g, w, h));
const texFloor = canvasTex(FLOOR_N, FLOOR_N, (g, w, h) => paintFloor(g, w, h));
/** Paints a texture again over its photo, once the photo has loaded. */
function withPhoto(tex: THREE.CanvasTexture, url: string, paint: (g: CanvasRenderingContext2D, w: number, h: number, photo: HTMLImageElement) => void): void {
  const img = new Image();
  img.onload = () => {
    const c = tex.image as HTMLCanvasElement;
    paint(c.getContext('2d', { willReadFrequently: true })!, c.width, c.height, img); tex.needsUpdate = true;
  };
  img.src = url;
}
withPhoto(texWall, new URL('../assets/textures/wallpaper.jpg', import.meta.url).href, paintWall);
withPhoto(texFloor, new URL('../assets/textures/carpet.jpg', import.meta.url).href, paintFloor);
// The ceiling: mineral-fibre ("tex") tiles, 0.6 m, in a T-bar grid. Each tile has its own shade,
// a fine grain, pinholes and short worm-like fissures, and one in four carries an old water ring.
const texCeil = canvasTex(512, 512, (g, w, h) => { // 2 x 2 tiles of 0.6 m
  const T = w / 2, edge = 7;
  for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
    const x0 = tx * T, y0 = ty * T, k = tx + ty * 2, shade = hash(k * 17.3) * 14 - 7;
    g.fillStyle = `rgb(${211 + shade},${201 + shade},${150 + shade})`; g.fillRect(x0, y0, T, T);
    for (let i = 0; i < 4200; i++) { // grain
      const n = k * 10000 + i;
      g.fillStyle = hash(n * 1.9) > 0.5 ? `rgba(120,108,62,${0.05 + hash(n) * 0.08})` : `rgba(245,238,200,${0.05 + hash(n) * 0.08})`;
      g.fillRect(x0 + hash(n * 3.3) * T, y0 + hash(n * 6.1) * T, 1.5, 1.5);
    }
    const inX = (n: number): number => x0 + edge + hash(n) * (T - edge * 2), inY = (n: number): number => y0 + edge + hash(n) * (T - edge * 2);
    for (let i = 0; i < 380; i++) { // pinholes
      const n = k * 5000 + i, r = 0.7 + hash(n * 2.3) * 1.1;
      g.fillStyle = `rgba(78,66,30,${0.35 + hash(n * 4.1) * 0.3})`;
      g.beginPath(); g.arc(inX(n * 5.7), inY(n * 8.9), r, 0, Math.PI * 2); g.fill();
    }
    g.lineCap = 'round';
    for (let i = 0; i < 55; i++) { // fissures: short wandering strokes
      const n = k * 3000 + i;
      let x = inX(n * 7.1), y = inY(n * 3.9), a = hash(n * 1.1) * Math.PI * 2;
      g.strokeStyle = `rgba(92,80,38,${0.3 + hash(n * 6.6) * 0.25})`; g.lineWidth = 1 + hash(n * 2.7) * 1.2;
      g.beginPath(); g.moveTo(x, y);
      const steps = 3 + Math.floor(hash(n * 9.3) * 4);
      for (let j = 0; j < steps; j++) {
        a += (hash(n * 13 + j) - 0.5) * 1.6; x += Math.cos(a) * 3.2; y += Math.sin(a) * 3.2;
        g.lineTo(Math.max(x0 + edge, Math.min(x0 + T - edge, x)), Math.max(y0 + edge, Math.min(y0 + T - edge, y)));
      }
      g.stroke();
    }
    if (hash(k * 31.7) < 0.25) { // an old leak: a brown ring with a paler middle
      const cx = x0 + T * (0.3 + hash(k * 5.1) * 0.4), cy = y0 + T * (0.3 + hash(k * 7.9) * 0.4), r = T * (0.18 + hash(k * 2.2) * 0.12);
      const gr = g.createRadialGradient(cx, cy, r * 0.5, cx, cy, r);
      gr.addColorStop(0, 'rgba(150,120,50,0.10)'); gr.addColorStop(0.85, 'rgba(120,88,30,0.30)'); gr.addColorStop(1, 'rgba(120,88,30,0)');
      g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    // the tile's bevel: lit on one side, in shadow on the other
    g.fillStyle = 'rgba(255,250,220,0.25)'; g.fillRect(x0 + 4, y0 + 4, T - 8, 2); g.fillRect(x0 + 4, y0 + 4, 2, T - 8);
    g.fillStyle = 'rgba(70,60,25,0.22)'; g.fillRect(x0 + 4, y0 + T - 6, T - 8, 2); g.fillRect(x0 + T - 6, y0 + 4, 2, T - 8);
  }
  g.strokeStyle = '#8f8452'; g.lineWidth = 8; // the T-bar grid (each edge line is half here, half on the next tile)
  for (let k = 0; k <= 2; k++) { g.beginPath(); g.moveTo(k * T, 0); g.lineTo(k * T, h); g.moveTo(0, k * T); g.lineTo(w, k * T); g.stroke(); }
});
const texLight = canvasTex(128, 64, (g, w, h) => { // a panel of four fluorescent tubes
  g.fillStyle = '#55502f'; g.fillRect(0, 0, w, h);
  for (let k = 0; k < 4; k++) { g.fillStyle = '#fffdf0'; g.fillRect(12 + k * 28, 6, 18, h - 12); g.fillStyle = '#ffffff'; g.fillRect(17 + k * 28, 8, 8, h - 16); }
});
const texBlob = canvasTex(64, 64, (g, w, h) => {
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  r.addColorStop(0, 'rgba(20,14,0,0.55)'); r.addColorStop(1, 'rgba(20,14,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, w, h);
});
// The light: every ceiling panel lights the room as a real lamp (src/render/lamps.ts), not three.js lights.
const lamps = new Lamps();
const matWall = lamps.apply(new THREE.MeshLambertMaterial({ map: texWall }), 'room');
const matFloor = lamps.apply(new THREE.MeshLambertMaterial({ map: texFloor }), 'room');
const matCeil = lamps.apply(new THREE.MeshLambertMaterial({ map: texCeil }), 'room');
const matLight = lamps.apply(new THREE.MeshBasicMaterial({ map: texLight }), 'glow');

// ---- The map: src/game/match.ts makes it with the match, endless, and remakes what is past the fog; here it is drawn ----
let world: World, worldGroup: THREE.Group | null = null;
/** The crossing a match starts round. */
const HOME = M.HOME;
const solid = (x: number, z: number): boolean => W.solid(world, x, z);
const nodeX = (k: number): number => W.nodeX(world, k);
const nodeZ = (k: number): number => W.nodeZ(world, k);
/** A wall block w wide (x) and d deep (z), full height, its wallpaper 1.5 m a repeat. */
function wallGeo(w: number, d: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, world.H, d);
  const uv = g.attributes.uv; // wallpaper: 1.5 m a repeat, one repeat up the wall
  for (let f = 0; f < 6; f++) {
    const span = f < 2 ? d : w;
    for (let v = 0; v < 4; v++) uv.setX(f * 4 + v, uv.getX(f * 4 + v) * span / 1.5);
  }
  return g;
}
// What is drawn of the endless map: the blocks, walls and lights within the view's reach of the
// player, as four instanced meshes that are filled again when the player enters another cell or
// the terrain changes. The floor and the ceiling are two big planes that follow the player.
interface Drawn {
  world: World; version: number; n: number; ci: number; cj: number;
  floor: THREE.Mesh; ceil: THREE.Mesh; pillars: THREE.InstancedMesh; wallsH: THREE.InstancedMesh; wallsV: THREE.InstancedMesh; lamps: THREE.InstancedMesh;
}
let drawn: Drawn | null = null;
const TILE = 6; // m: the floor (2 m) and ceiling (1.2 m) patterns both repeat in it, so a plane moved by it shows no jump
function buildWorldMeshes(n: number): Drawn {
  if (worldGroup) { scene3.remove(worldGroup); worldGroup.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); }); }
  const w = world, g = new THREE.Group(), side = n + 1, block = w.cell - w.cw;
  const S = 2 * TILE * Math.ceil((n / 2 * w.cell + TILE) / TILE);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(S, S), matFloor); floor.rotation.x = -Math.PI / 2;
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(S, S), matCeil); ceil.rotation.x = Math.PI / 2; ceil.position.y = w.H;
  texFloor.repeat.set(S / 2, S / 2); texCeil.repeat.set(S / 1.2, S / 1.2);
  const many = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number): THREE.InstancedMesh => {
    const m = new THREE.InstancedMesh(geo, mat, count); m.count = 0; m.frustumCulled = false; return m;
  };
  const panel = new THREE.PlaneGeometry(1.2, 0.6); panel.rotateX(Math.PI / 2);
  const d: Drawn = {
    world: w, version: -1, n, ci: 0, cj: 0, floor, ceil,
    pillars: many(wallGeo(block, block), matWall, side * side),
    wallsH: many(wallGeo(block, w.cw), matWall, side * side), wallsV: many(wallGeo(w.cw, block), matWall, side * side),
    lamps: many(panel, matLight, side * side * 3),
  };
  g.add(floor, ceil, d.pillars, d.wallsH, d.wallsV, d.lamps);
  scene3.add(g); worldGroup = g;
  return d;
}
const _m4 = new THREE.Matrix4(), _lq = new THREE.Quaternion(), _lp = new V3(), _one = new V3(1, 1, 1);
/** Brings what is drawn in step with the map and the player's place. Called before every frame. */
function syncWorldMeshes(): void {
  const w = world, c = w.cell, cw = w.cw, me = state.player;
  const n = 2 * Math.ceil((sightOf(me.role) + tune.cam_distance + c) / c) + 2; // crossings across: all the fog lets through, and one more
  if (!drawn || drawn.world !== w || drawn.n !== n) drawn = buildWorldMeshes(n);
  const d = drawn, ci = Math.floor(me.feet.x / c), cj = Math.floor(me.feet.z / c);
  d.floor.position.set(Math.round(me.feet.x / TILE) * TILE, 0, Math.round(me.feet.z / TILE) * TILE);
  d.ceil.position.set(d.floor.position.x, w.H, d.floor.position.z);
  if (d.version === w.version && d.ci === ci && d.cj === cj) return;
  d.version = w.version; d.ci = ci; d.cj = cj;
  let np = 0, nh = 0, nv = 0, nl = 0;
  const put = (m: THREE.InstancedMesh, at: number, x: number, y: number, z: number, turn = false): void => {
    _lq.setFromAxisAngle(UP, turn ? Math.PI / 2 : 0);
    m.setMatrixAt(at, _m4.compose(_lp.set(x, y, z), _lq, _one));
  };
  const mid = cw + (c - cw) / 2, top = w.H - 0.02;
  for (let j = cj - n / 2; j <= cj + n / 2; j++) for (let i = ci - n / 2; i <= ci + n / 2; i++) {
    const x = i * c, z = j * c;
    put(d.pillars, np++, x + mid, w.H / 2, z + mid);
    put(d.lamps, nl++, x + cw / 2, top, z + cw / 2);
    if (W.isOpen(w, true, i, j)) put(d.lamps, nl++, x + mid, top, z + cw / 2, true); else put(d.wallsH, nh++, x + mid, w.H / 2, z + cw / 2);
    if (W.isOpen(w, false, i, j)) put(d.lamps, nl++, x + cw / 2, top, z + mid); else put(d.wallsV, nv++, x + cw / 2, w.H / 2, z + mid);
  }
  const counts: [THREE.InstancedMesh, number][] = [[d.pillars, np], [d.wallsH, nh], [d.wallsV, nv], [d.lamps, nl]];
  for (const [m, count] of counts) { m.count = count; m.instanceMatrix.needsUpdate = true; }
  lamps.fill(w, ci - n / 2, cj - n / 2, n + 1, (h, i, j) => W.isOpen(w, h, i, j));
}

// ---- Figures: one faceless body for both roles, of planes only, in human proportions ----------
// About 7.5 heads tall: hips at half height, shoulders at 4/5, arms down to mid-thigh. Each part
// is a low prism whose corners are nudged a little (the same nudge for the same corner, so no
// seams open), so the flat shading breaks into uneven planes. The predator is the same body,
// scaled up by predator_scale, and red.
/** Nudges each corner of a shape by a fixed amount from its place: uneven facets, no cracks. */
function facet(geo: THREE.BufferGeometry, amt: number, seed: number): THREE.BufferGeometry {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = seed + x * 71.3 + y * 37.9 + z * 53.1;
    p.setXYZ(i, x + (hash(k) - 0.5) * amt, y + (hash(k + 3.1) - 0.5) * amt, z + (hash(k + 6.7) - 0.5) * amt);
  }
  geo.computeVertexNormals();
  return geo;
}
/** A tapering limb segment hanging down from its joint: len long, flattened front to back by depth. */
function limb(mat: THREE.Material, rTop: number, rBot: number, len: number, depth = 0.85, seed = 0): THREE.Mesh {
  const g = new THREE.CylinderGeometry(rTop, rBot, len, 6, 2); g.translate(0, -len / 2, 0); g.scale(1, 1, depth);
  return new THREE.Mesh(facet(g, Math.min(rTop, rBot) * 0.35, seed), mat);
}
/** A shape turned round the up axis from a side profile of [radius, height] points, flattened by depth. */
function turned(mat: THREE.Material, profile: [number, number][], depth: number, seed: number): THREE.Mesh {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 7); g.scale(1, 1, depth);
  return new THREE.Mesh(facet(g, 0.018, seed), mat);
}
/** The thief's red baton: a short cylinder along its own z, centred on the grip. Sizes from data/config.json. */
function buildBaton(mat: THREE.Material): THREE.Mesh {
  const g = new THREE.CylinderGeometry(tune.baton_width, tune.baton_width, tune.baton_length, 8, 1); g.rotateX(Math.PI / 2);
  return new THREE.Mesh(g, mat);
}
/**
 * One body. bulk 1 is the food's build; more widens the shoulders, chest and limbs (the predator's).
 * With batonMat the right hand (the figure faces +z, so its right is -x) grips a baton: it hangs
 * in the elbow's frame, so it swings with the arm on the floor, the walls and the ceiling alike.
 */
function buildFigure(mat: THREE.Material, bulk = 1, batonMat?: THREE.Material): Figure {
  const k = bulk, top = bulk * bulk; // the shoulders broaden more than the waist
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const hipY = 0.9, thigh = 0.43, shin = 0.42;
  // pelvis, from the hip joints up to the waist
  const pelvis = turned(mat, [[0.02, 0.84], [0.11 * k, 0.86], [0.155 * k, 0.93], [0.145 * k, 1.0], [0.125 * k, 1.04], [0.02, 1.04]], 0.66, 1);
  body.add(pelvis);
  // the chest bends at the waist and carries the neck, the head and the arms
  const chest = new THREE.Group(); chest.position.y = 1.0; body.add(chest);
  chest.add(turned(mat, [[0.02, 0], [0.125 * k, 0.02], [0.14 * k, 0.12], [0.18 * top, 0.25], [0.215 * top, 0.34], [0.2 * top, 0.4], [0.075 * k, 0.445], [0.02, 0.445]], 0.58 * k, 2));
  const neck = new THREE.Group(); neck.position.y = 0.42; chest.add(neck);
  neck.add(limb(mat, 0.05 * k, 0.058 * k, 0.09, 0.9, 3)); neck.children[0].position.y += 0.09;
  const head = new THREE.Group(); head.position.y = 0.075; neck.add(head);
  const skull = new THREE.Mesh(facet(new THREE.IcosahedronGeometry(0.12, 0), 0.02, 4), mat);
  skull.scale.set(0.8, 1.05, 0.95); skull.position.set(0, 0.125, 0.01); head.add(skull); // the cranium
  const jaw = new THREE.Mesh(facet(new THREE.CylinderGeometry(0.075, 0.045, 0.1, 5), 0.015, 5), mat);
  jaw.position.set(0, 0.04, 0.025); jaw.scale.z = 0.95; head.add(jaw); // the jaw, narrower to the chin
  const parts: Parts = { body, chest, neck, head };
  for (const s of [-1, 1]) {
    const L = s < 0 ? 'L' : 'R';
    const hip = new THREE.Group(); hip.position.set(s * 0.09 * k, hipY, 0); body.add(hip);
    hip.add(limb(mat, 0.085 * k, 0.054 * k, thigh, 0.9, 10 + s));
    const knee = new THREE.Group(); knee.position.y = -thigh; hip.add(knee);
    knee.add(limb(mat, 0.052 * k, 0.034 * k, shin, 0.85, 12 + s));
    const foot = new THREE.Mesh(facet(new THREE.BoxGeometry(0.085 * k, 0.06, 0.22), 0.012, 14 + s), mat);
    foot.position.set(0, -shin - 0.02, 0.05); knee.add(foot);
    const sh = new THREE.Group(); sh.position.set(s * 0.225 * top, 0.365, 0); sh.rotation.z = s * 0.07; chest.add(sh);
    sh.add(limb(mat, 0.062 * top, 0.044 * k, 0.29, 0.85, 20 + s));
    const elbow = new THREE.Group(); elbow.position.y = -0.29; sh.add(elbow);
    elbow.add(limb(mat, 0.045 * k, 0.032 * k, 0.25, 0.8, 22 + s));
    const hand = limb(mat, 0.032 * k, 0.024 * k, 0.09, 0.45, 24 + s); hand.position.y = -0.25; elbow.add(hand);
    if (batonMat && s < 0) { // the right hand's fist, round the middle of the baton
      const grip = new THREE.Group(); grip.position.set(0, -0.3, 0.01); grip.add(buildBaton(batonMat)); elbow.add(grip);
      parts.baton = grip;
    }
    parts['hip' + L] = hip; parts['knee' + L] = knee; parts['sh' + L] = sh; parts['elb' + L] = elbow;
  }
  g.userData.parts = parts;
  return g;
}
/**
 * A run cycle, all in the figure's own frame, so it runs the same on the floor, a wall or the
 * ceiling. amount 0 stands still, 1 is a run at the food's top speed, more is faster still: the
 * swing grows with it (the stride's beat already quickens with speed). lean is the roll into a
 * turn, in radians. Only the drawing moves: the body the rules test is untouched.
 */
function poseFigure(g: Figure, phase: number, amount: number, lean = 0): void {
  const p: Parts = g.userData.parts, a = amount * tune.run_swing;
  const s = Math.sin(phase) * a, c = Math.cos(phase) * a;
  p.hipL.rotation.x = -s * 0.95; p.hipR.rotation.x = s * 0.95;
  p.kneeL.rotation.x = 0.15 + Math.max(0, c) * 1.35; p.kneeR.rotation.x = 0.15 + Math.max(0, -c) * 1.35;
  p.shL.rotation.x = s * 0.95; p.shR.rotation.x = -s * 0.95;
  // the elbows: nearly straight standing, bent near a right angle running, most on the forward swing
  const bend = 0.12 + Math.min(1, amount) * 1.15;
  p.elbL.rotation.x = -bend - Math.max(0, -s) * 0.4; p.elbR.rotation.x = -bend - Math.max(0, s) * 0.4;
  p.chest.rotation.y = -s * 0.22; // the shoulders twist against the hips
  // the head: held level against the lean and the twist, and turned a little into a turn
  p.head.rotation.y = -p.chest.rotation.y - lean * tune.head_turn;
  p.head.rotation.x = -tune.run_lean * Math.min(1.4, amount) * 0.7;
  // the body: lower as the legs pass under it, up in the stride's flight, twice a cycle
  p.body.position.y = Math.abs(Math.sin(phase)) * tune.run_bob * Math.min(1.4, amount);
  p.body.rotation.x = tune.run_lean * Math.min(1.4, amount); // tipped forward at the feet
  p.body.rotation.z = lean;
}
/** The roll into a turn, per runner: the way it faced at the last step, and the roll now. */
const turnLean = new WeakMap<Runner, { fw: THREE.Vector3; lean: number }>();
const _tf = new V3(), _tc = new V3();
/** Faces the lean's record the way the runner faces now (after a jump, a corner or a new match), with no roll. */
function resetLean(e: Runner): void {
  const r = turnLean.get(e) ?? { fw: new V3(), lean: 0 };
  r.fw.set(0, 0, 1).applyQuaternion(e.vq); r.lean = 0; turnLean.set(e, r);
}
/** After each step: how fast the body turned about its surface's normal, eased into a roll toward the turn. */
function stepLean(e: Runner): void {
  const r = turnLean.get(e); if (!r) { resetLean(e); return; }
  _tc.set(0, 0, 1).applyQuaternion(e.vq);
  const w = Math.atan2(_tf.crossVectors(r.fw, _tc).dot(e.n), r.fw.dot(_tc)) / STEP; // rad/s, left turn positive
  const run = Math.min(1.4, e.speed / Math.max(0.1, tune.food_speed));
  const want = Math.max(-tune.turn_lean_max, Math.min(tune.turn_lean_max, -w * tune.turn_lean * run));
  r.lean += (want - r.lean) * Math.min(1, STEP * 10);
  r.fw.copy(_tc);
}
function copyPose(dst: Figure, src: Figure): void {
  const a: Parts = dst.userData.parts, b: Parts = src.userData.parts;
  for (const k in a) { a[k].rotation.copy(b[k].rotation); a[k].position.copy(b[k].position); }
  dst.position.copy(src.position); dst.quaternion.copy(src.quaternion); dst.scale.copy(src.scale);
}
/** How much bigger a runner is drawn than the body the rules test (the predator only; its hit body stays predator_scale). */
function lookScale(e: { role: Role }): number { return e.role === 'predator' ? tune.predator_look_scale : 1; }
const COLORS: Record<Role, number> = { predator: 0xd42a22, food: 0xf3f1ea };
/** The thief's baton: the same red as the police?. */
const BATON_RED = COLORS.predator;

// ---- The catch: tentacles out of the predator, wound round the food (src/game/tentacle.ts) ----
/** Pieces along one tentacle: one between each two of its points. */
const TENT_PIECES = T.REACH_POINTS + T.COIL_POINTS;
/**
 * The predator's tentacles, made once with its own flat red: as many as the tweak panel allows,
 * each a chain of faceted five-sided pieces. Hidden but in the catch beat.
 */
function buildTentacles(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group(); g.visible = false;
  const chain = (pieces: number, seed: number): THREE.Group => {
    const strand = new THREE.Group();
    for (let j = 0; j < pieces; j++) {
      const geo = new THREE.CylinderGeometry(1, 1, 1, 5, 1); geo.translate(0, 0.5, 0);
      strand.add(new THREE.Mesh(facet(geo, 0.25, seed + j), mat));
    }
    g.add(strand);
    return strand;
  };
  const strands: THREE.Group[] = [];
  for (let i = 0; i < CONFIG.tentacle_count.max; i++) strands.push(chain(TENT_PIECES, 40 + i * 31));
  g.userData.strands = strands;
  g.userData.snatch = chain(T.REACH_POINTS, 900); // one more, for the baton
  return g;
}
/** Lays a chain of pieces along points, tapering from the root; pieces past the points hide. */
function layChain(strand: THREE.Object3D, pts: T.Pt[], taperOver: number): void {
  strand.children.forEach((piece, j) => {
    piece.visible = j + 1 < pts.length;
    if (!piece.visible) return;
    _ta.set(pts[j].x, pts[j].y, pts[j].z); _tb.set(pts[j + 1].x, pts[j + 1].y, pts[j + 1].z).sub(_ta);
    const len = _tb.length(), w = tune.tentacle_width * (1 - 0.75 * j / taperOver);
    if (len < 1e-4) { piece.visible = false; return; }
    piece.position.copy(_ta); piece.quaternion.copy(_tq.setFromUnitVectors(UP, _tb.normalize()));
    piece.scale.set(w, len * 1.1, w); // a little overlap, so the chain shows no gaps at its bends
  });
}
const _ta = new V3(), _tb = new V3(), _tq = new THREE.Quaternion(), _hand = new V3();
/**
 * Lays the tentacles along the beat's reach and wrap, from the predator to the food, and the one
 * more that takes the baton: the baton leaves the hand when that tentacle closes on it. taken
 * holds the baton out of the hand with no tentacle shown (after the last catch).
 */
function poseTentacles(p: Runner, f: Runner, beat: T.Beat, taken = false): void {
  const g: THREE.Group = p.tent, n = Math.round(tune.tentacle_count);
  const grip: THREE.Group = f.mesh.userData.parts.baton;
  g.visible = beat.reach > 0;
  grip.visible = !taken; f.loose.visible = false;
  if (!g.visible) return;
  const grab: T.Grab = {
    from: p.feet, fromUp: p.n, fromH: p.h * lookScale(p),
    to: f.feet, toUp: f.n, toH: f.h * lookScale(f), coilR: f.r * 1.05 + tune.tentacle_width * 0.5,
    // the room a loop has: off the floor or ceiling the corridor's height, off a wall its width
    over: (p.surf === 'wall' ? world.cw : world.H) - 0.2,
    side: (p.surf === 'wall' ? world.H : world.cw) * 0.45,
  };
  (g.userData.strands as THREE.Group[]).forEach((strand, i) => {
    strand.visible = i < n;
    if (strand.visible) layChain(strand, T.tentaclePoints(i, n, grab, beat.reach, beat.wrap), TENT_PIECES);
  });
  // the baton: where the hand holds it now, then wherever the snatching tip carries it
  f.mesh.updateMatrixWorld(true); grip.getWorldPosition(_hand);
  const sn = T.snatchPoints(grab, { x: _hand.x, y: _hand.y, z: _hand.z }, beat.reach, beat.wrap, tune.tentacle_snatch_pull);
  layChain(g.userData.snatch, sn.pts, T.REACH_POINTS);
  grip.visible = !sn.holds;
  f.loose.visible = sn.holds;
  if (sn.holds) { // gripped across the tip, as the fist held it across the forearm
    const a = sn.pts[sn.pts.length - 2], b = sn.tip;
    _tb.set(b.x - a.x, b.y - a.y, b.z - a.z);
    if (_tb.lengthSq() < 1e-8) _tb.set(0, 1, 0);
    _ta.copy(_tb).cross(f.n); if (_ta.lengthSq() < 1e-8) _ta.set(1, 0, 0);
    f.loose.position.set(b.x, b.y, b.z);
    f.loose.quaternion.setFromUnitVectors(_tc.set(0, 0, 1), _ta.normalize());
    f.loose.scale.setScalar(f.mesh.scale.x);
  }
}
/** The catch beat now, from the 'caught' phase's time left. */
function beatNow(): T.Beat {
  return T.catchBeat(state.phaseT, tune.catch_pause, tune.catch_fade, tune.tentacle_reach_share);
}

// ---- Runners: the rules are in src/game/match.ts; here each is given what draws it ---------
const UP = new V3(0, 1, 0);
/** The match's hooks: what the game does beside the rules, the drawing and the view. */
const hooks: M.Hooks<Runner> = {
  made(e) {
    const s = e.scale;
    const mat = lamps.apply(new THREE.MeshPhongMaterial({ color: COLORS[e.role], flatShading: true, shininess: 6, specular: 0x222222 }), 'figure');
    const ghostMat = lamps.apply(new THREE.MeshBasicMaterial({ color: COLORS[e.role], transparent: true, opacity: 0, depthWrite: false }), 'glow');
    const bulk = e.role === 'predator' ? tune.predator_bulk : 1;
    const thief = e.role === 'food';
    const batonMat = thief ? lamps.apply(new THREE.MeshPhongMaterial({ color: BATON_RED, flatShading: true, shininess: 10, specular: 0x222222 }), 'figure') : undefined;
    const mesh = buildFigure(mat, bulk, batonMat), ghost = buildFigure(ghostMat, bulk, thief ? ghostMat : undefined);
    mesh.scale.setScalar(s * lookScale(e)); ghost.visible = false;
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.5 * s, 1.5 * s), new THREE.MeshBasicMaterial({ map: texBlob, transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    actors.add(mesh, ghost, blob);
    if (e.role === 'predator') { const tent = buildTentacles(mat); actors.add(tent); Object.defineProperty(e, 'tent', { value: tent, enumerable: false }); }
    if (thief) { const loose = buildBaton(batonMat!); loose.visible = false; actors.add(loose); Object.defineProperty(e, 'loose', { value: loose, enumerable: false }); }
    // what draws the runner stays out of the state a check reads
    for (const [k, v] of Object.entries({ mesh, ghost, blob, mat, ghostMat, vq: new THREE.Quaternion() }))
      Object.defineProperty(e, k, { value: v, enumerable: false });
  },
  teleporting(e) { copyPose(e.ghost, e.mesh); e.ghost.visible = true; },
  teleported(e) {
    targetQuat(e, e.vq); resetLean(e); if (e === state.player) cam.shake = tune.shake_time;
    if (e.surf === 'wall') dust.burst(e.feet, e.n); // a puff where it lands on the wall
  },
  turned(e, tox, toz, hx, hz) { // the held keys keep meaning the same way round the corner
    if (!e.isCpu && latch) { latch.yaw += Math.atan2(tox, toz) - Math.atan2(hx, hz); latch.on = surfKey(e.surf, e.n.x, e.n.z); }
    targetQuat(e, e.vq); resetLean(e);
  },
  stepped(e) { targetQuat(e, _q); e.vq.slerp(_q, 0.35); stepLean(e); if (e.ghostT <= 0) e.ghost.visible = false; },
  placed(m) {
    match_ = m; state = m.state; world = m.world;
    for (const e of [state.predator, state.food]) { e.ghost.visible = false; targetQuat(e, e.vq); resetLean(e); }
    dust.clear();
    snapCamera();
  },
  ate(w, cut) { // the watch winds itself away; the board shows what came off the clock
    watches.eat(w, state.t); winder.wind(tune.watch_volume);
    if (cut > 0) { cutFlash = tune.watch_flash_time; cutN++; }
  },
};
/** Seconds the board's "−10초" still shows, and how many times it has come up (a new one starts it again). */
let cutFlash = 0, cutN = 0;
const actors = new THREE.Group(); scene3.add(actors);
const dust = new Dust(tune, m => lamps.apply(m, 'glow')); scene3.add(dust.points);
/** The pocket watches: both roles see the ones inside their fog. */
const watches = new Watches(CONFIG.watch_max.max, tune, m => lamps.apply(m, 'glow')); scene3.add(watches.group);
const _mx = new THREE.Matrix4(), _r = new V3(), _fw = new V3();
function targetQuat(e: Runner, out: THREE.Quaternion): void {
  const fwd = e.surf === 'wall' ? e.face : e.heading;
  _fw.copy(fwd).addScaledVector(e.n, -fwd.dot(e.n));
  if (_fw.lengthSq() < 1e-6) _fw.set(1, 0, 0); _fw.normalize();
  _r.crossVectors(e.n, _fw);
  _mx.makeBasis(_r, e.n, _fw); out.setFromRotationMatrix(_mx);
}
const _q = new THREE.Quaternion();

// ---- The player's hands: move keys or the stick, and one button -------------------------
// The direction the held keys are read against, so a held turn does not spiral: the view on the
// floor and the ceiling; on a wall, the way the body runs along it (forward is along the wall, the
// key on the wall's side is up). It is taken again when the keys or the surface change.
let latch: { sig: number; yaw: number; on: string } | null = null;
function readHuman(e: Runner): void {
  let ix = (down.has('KeyD') || down.has('ArrowRight') ? 1 : 0) - (down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0);
  let iy = (down.has('KeyW') || down.has('ArrowUp') ? 1 : 0) - (down.has('KeyS') || down.has('ArrowDown') ? 1 : 0);
  if (Math.hypot(padX, padY) > 0.25) { ix = padX; iy = padY; }
  e.input.tp = pressed('Space') || padAEdge;
  const m = Math.hypot(ix, iy);
  if (m < 0.2) { e.input.dir.set(0, 0, 0); latch = null; }
  else {
    const sig = Math.round(Math.atan2(ix, iy) / (Math.PI / 4));
    const on = surfKey(e.surf, e.n.x, e.n.z);
    if (!latch || latch.sig !== sig || latch.on !== on) latch = { sig, yaw: e.surf === 'wall' ? Math.atan2(e.heading.x, e.heading.z) : cam.yaw, on };
    const fx = Math.sin(latch.yaw), fz = Math.cos(latch.yaw), k = m > 1 ? 1 / m : 1;
    e.input.dir.set((fx * iy - fz * ix) * k, 0, (fz * iy + fx * ix) * k);
  }
  const side = Math.abs(ix) > 0.5 ? Math.sign(ix) : 0;
  e.input.hint.set(-Math.cos(cam.yaw) * side, 0, Math.sin(cam.yaw) * side);
}

// ---- The match ----------------------------------------------------------------------------
const isDiff = (v: string | null): v is Diff => v === 'easy' || v === 'mid' || v === 'hard';
const askedDiff = params.get('diff');
let scene: SceneName = 'title', state: State, difficulty: Diff = isDiff(askedDiff) ? askedDiff : 'mid';
/** How the lobby starts a match: as the predator, as the food, or with the role drawn at random. */
type PlayAs = Role | 'random';
const PLAYS: PlayAs[] = ['predator', 'food', 'random'];
const isPlay = (v: string | null | undefined): v is PlayAs => v === 'predator' || v === 'food' || v === 'random';
let playAs: PlayAs = 'random';
/** The lobby's row the keys move in: 0 the CPU level, 1 the way to play. */
let menuRow = 0;
const cam = { yaw: 0, yawVel: 0, prevYaw: 0, focus: new V3(), prevFocus: new V3(), shake: 0, t: 0, dist: 0, prevDist: 0, wide: 0, prevWide: 0 };
// Where the view looks: at the body, or out in the corridor beside a body on a wall.
function lookX(e: Runner): number { return e.surf === 'wall' ? e.feet.x + e.n.x * tune.cam_wall_out : e.feet.x; }
function lookZ(e: Runner): number { return e.surf === 'wall' ? e.feet.z + e.n.z * tune.cam_wall_out : e.feet.z; }
function snapCamera(): void {
  const e = state.player;
  cam.yaw = cam.prevYaw = Math.atan2(e.heading.x, e.heading.z);
  cam.focus.set(lookX(e), 0, lookZ(e)); cam.prevFocus.copy(cam.focus); cam.shake = 0; cam.wide = cam.prevWide = 0; latch = null; cam.yawVel = 0;
  cam.dist = cam.prevDist = camRoom(cam.focus.x, cam.focus.z, cam.yaw);
}
function reset(): void {
  const forced = params.get('role');
  actors.clear(); watches.clear(); cutFlash = 0;
  M.newMatch<Runner>({ // its placed hook sets match_, state and world
    tune, seed: Number(params.get('seed')) || CONFIG.seed || (window.GAME_CLOCK ? 1 : (Date.now() & 0x7fffffff)) || 1,
    role: forced === 'predator' || forced === 'food' ? forced : playAs === 'random' ? null : playAs, difficulty, events, hooks,
  });
  if (scene === 'figures' || params.get('scene') === 'figures') { // side by side, facing the viewer
    const x = nodeX(HOME), z = nodeZ(HOME);
    state.predator.feet.set(x - 0.75, 0, z + 0.4); state.food.feet.set(x + 0.75, 0, z + 0.4);
    for (const e of [state.predator, state.food]) { e.heading.set(0.25, 0, 1).normalize(); e.prev.copy(e.feet); targetQuat(e, e.vq); e.phase = 0.9; }
  }
}
let match_: M.Match<Runner>;
let resultsLock = 0;
/** Seconds the results ignore keys after they come up. */
const RESULTS_LOCK = 0.6;
function startMatch(): void { reset(); scene = 'play'; }
function updateCamera(dt: number): void {
  const e = state.player;
  cam.prevYaw = cam.yaw; cam.prevFocus.copy(cam.focus);
  // The view swings round behind the run gently: nothing inside the dead zone, then a damped
  // turn with a speed limit, so a sharp corner never whips the screen.
  let tx = e.heading.x, tz = e.heading.z;
  if (e.surf === 'wall') {
    // Running a wall toward a corner: the view starts round it before the body gets there, so a
    // lap of a pillar is one steady turn and the view is never left behind inside the pillar.
    const hx = e.heading.x, hz = e.heading.z, ox = e.n.x, oz = e.n.z;
    const look = Math.abs(e.face.x * hx + e.face.z * hz) * e.speed * tune.cam_corner_lead;
    for (let t = 0; t < look; t += 0.1) {
      const ends = !solid(e.feet.x - ox * 0.2 + hx * t, e.feet.z - oz * 0.2 + hz * t); // an outside corner
      if (!ends && !solid(e.feet.x + ox * 0.25 + hx * (t + e.r), e.feet.z + oz * 0.25 + hz * (t + e.r))) continue; // or an inside one
      const s = ends ? -1 : 1, a = (1 - t / look) * Math.PI / 2 * (hx * s * oz - hz * s * ox > 0 ? -1 : 1); // a quarter turn, spread over the run-up
      tx = hx * Math.cos(a) + hz * Math.sin(a); tz = hz * Math.cos(a) - hx * Math.sin(a);
      break;
    }
  }
  let d = e.speed > 0.5 ? Math.atan2(tx, tz) - cam.yaw : 0;
  while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
  const dz = rad(tune.cam_turn_deadzone);
  d = Math.abs(d) <= dz ? 0 : d - Math.sign(d) * dz;
  const st = Math.max(0.02, e.surf === 'wall' ? tune.cam_turn_smooth_wall : tune.cam_turn_smooth), om = 2 / st, x = om * dt;
  const ex = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x), maxV = rad(e.surf === 'wall' ? tune.cam_turn_max_wall : tune.cam_turn_max);
  const change = Math.max(-maxV * st, Math.min(maxV * st, -d)); // critically damped spring toward the run
  const tmp = (cam.yawVel + om * change) * dt;
  cam.yawVel = (cam.yawVel - om * tmp) * ex;
  cam.yaw = cam.yaw + d + (change + tmp) * ex - (d + change);
  const k = 1 - Math.exp(-tune.cam_slide_follow * dt);
  cam.focus.x += (lookX(e) - cam.focus.x) * k; cam.focus.z += (lookZ(e) - cam.focus.z) * k;
  cam.shake = Math.max(0, cam.shake - dt); cam.t += dt;
  // a fast run widens the view a little, eased in and out so it never jumps
  const fast = Math.max(0, Math.min(1, (e.speed / Math.max(0.1, tune.food_speed) - tune.fov_speed_from) / Math.max(0.01, tune.fov_speed_full - tune.fov_speed_from)));
  cam.prevWide = cam.wide;
  cam.wide += (fast * tune.fov_speed_boost - cam.wide) * (1 - Math.exp(-tune.fov_speed_ease * dt));
  // never inside a wall: pull in quickly, ease back out, so the distance never jumps
  const room = camRoom(cam.focus.x, cam.focus.z, cam.yaw);
  cam.prevDist = cam.dist;
  cam.dist += (room - cam.dist) * (1 - Math.exp(-(room < cam.dist ? tune.cam_pull_in : tune.cam_ease_out) * dt));
}
/** How far back the camera can sit from the focus, looking along yaw, before a wall is in the way. */
function camRoom(fx: number, fz: number, yaw: number): number {
  const bx = -Math.sin(yaw), bz = -Math.cos(yaw);
  for (let t = 0.2; t <= tune.cam_distance; t += 0.2) if (solid(fx + bx * t, fz + bz * t)) return Math.max(0.5, t - 0.4);
  return tune.cam_distance;
}

const scenes: Record<SceneName, { update(dt: number): void; draw(): void }> = {
  figures: {
    update(dt: number) { state.t += dt; },
    draw() {
      const x = nodeX(HOME), z = nodeZ(HOME);
      camera.position.set(x + 0.3, 1.25, z + 4.1); camera.lookAt(x, 1.02, z + 0.4);
      drawActors(1, 0.75);
    },
  },
  title: {
    update(dt: number) {
      state.t += dt;
      if (pressed('ArrowUp') || pressed('KeyW')) menuRow = 0;
      if (pressed('ArrowDown') || pressed('KeyS')) menuRow = 1;
      const step = (pressed('ArrowRight') || pressed('KeyD') ? 1 : 0) - (pressed('ArrowLeft') || pressed('KeyA') ? 1 : 0);
      if (step && menuRow === 0) { const order: Diff[] = ['easy', 'mid', 'hard']; difficulty = order[Math.max(0, Math.min(2, order.indexOf(difficulty) + step))]; }
      if (step && menuRow === 1) playAs = PLAYS[Math.max(0, Math.min(2, PLAYS.indexOf(playAs) + step))];
      if (pressed('Enter') || pressed('Space') || padAEdge) startMatch();
    },
    draw() { // a slow look around a crossing
      const k = W.nodeKey(1, 1), a = state.t * 0.12;
      camera.position.set(nodeX(k), 1.6, nodeZ(k)); camera.lookAt(nodeX(k) + Math.sin(a) * 5, 1.5, nodeZ(k) + Math.cos(a) * 5);
      state.predator.mesh.visible = state.food.mesh.visible = false; state.predator.blob.visible = state.food.blob.visible = false;
    },
  },
  play: {
    update(dt: number) {
      if (pressed('KeyP') || pressed('Escape')) { scene = 'pause'; return; }
      const was = state.phase;
      M.stepMatch(match_, dt, () => { readHuman(state.player); M.cpuThink(match_, state.cpu, state.player, dt); });
      dust.step(dt); watches.step(dt); cutFlash = Math.max(0, cutFlash - dt);
      if (was !== 'caught') updateCamera(dt);
      if (startsPlay(was, state.phase)) whistle.blow(tune.whistle_pitch, tune.whistle_volume); // 3, 2, 1, 삑 삐익~
      if (state.phase === 'done') { scene = 'results'; resultsLock = RESULTS_LOCK; }
    },
    draw() {
      const yaw = cam.prevYaw + (cam.yaw - cam.prevYaw) * ALPHA;
      const fx = cam.prevFocus.x + (cam.focus.x - cam.prevFocus.x) * ALPHA, fz = cam.prevFocus.z + (cam.focus.z - cam.prevFocus.z) * ALPHA;
      const bx = -Math.sin(yaw), bz = -Math.cos(yaw);
      const dist = cam.prevDist + (cam.dist - cam.prevDist) * ALPHA;
      const k = tune.shake_time > 0 ? cam.shake / tune.shake_time : 0, a = tune.shake_amp * k * k;
      const sx = Math.sin(cam.t * 97) * a, sy = Math.sin(cam.t * 71 + 1.3) * a;
      const H = world.H, cy = Math.min(tune.cam_height, H - 0.25), ly = Math.min(tune.cam_look_height, H - 0.3);
      camera.position.set(fx + bx * dist + bz * sx, cy + sy, fz + bz * dist - bx * sx); // shake slides the view, never rolls it
      camera.lookAt(fx + bz * sx, ly + sy, fz - bx * sx);
      drawActors(ALPHA, -1);
    },
  },
  pause: {
    update() {
      if (pressed('KeyP') || pressed('Escape')) scene = 'play';
      else if (pressed('KeyT')) { reset(); scene = 'title'; } // back to the lobby (the title): the match is dropped
    },
    draw() { scenes.play.draw(); },
  },
  results: {
    update(dt: number) {
      resultsLock = Math.max(0, resultsLock - dt);
      if (resultsLock > 0) return;
      if (pressed('Enter') || padAEdge) startMatch();
      else if (pressed('KeyT') || pressed('Escape')) { reset(); scene = 'title'; }
    },
    draw() { scenes.play.draw(); },
  },
};
function drawActors(alpha: number, still: number): void {
  for (const e of [state.predator, state.food]) {
    e.mesh.visible = true;
    e.mesh.position.lerpVectors(e.prev, e.feet, alpha); e.mesh.quaternion.copy(e.vq);
    const run = still >= 0 ? still : Math.min(1.4, e.speed / Math.max(0.1, tune.food_speed));
    poseFigure(e.mesh, e.phase, run, still >= 0 ? 0 : turnLean.get(e)?.lean ?? 0);
    if (e.ghost.visible) e.ghostMat.opacity = 0.45 * Math.max(0, e.ghostT / Math.max(0.01, tune.afterimage_time));
    const hgt = e.mesh.position.y + e.n.y * 0; // a soft shadow on the floor under the body
    e.blob.visible = true;
    e.blob.position.set(e.mesh.position.x + (e.surf === 'wall' ? e.n.x * e.h / 2 : 0), 0.02, e.mesh.position.z + (e.surf === 'wall' ? e.n.z * e.h / 2 : 0));
    e.blob.material.opacity = e.surf === 'floor' ? 0.6 : 0.3 - Math.min(0.12, hgt * 0.03); // the contact shadow; the lamps cast the rest
    let glow = 0;
    if (state.phase === 'caught' && e.role === 'predator') glow = 0.25 + 0.25 * Math.sin(state.t * 30); // the predator flares as it grabs
    e.mat.emissive.setRGB(glow * 0.7, glow * 0.05, glow * 0.03);
  }
  // the catch: the tentacles reach and wind, only now; no other phase shows them
  // after the last catch the baton stays taken; a new life starts with a new one in hand
  poseTentacles(state.predator, state.food, state.phase === 'caught' ? beatNow() : { reach: 0, wrap: 0, dark: 0 },
    state.phase === 'done' && state.winner === 'predator');
}

// ---- HTML screens and the HUD -----------------------------------------------------------
const ui = { scene: '', clock: '', lives: -1, batons: -1, count: -1, phase: '', diff: '', play: '', row: -1, dark: -1, cutN: 0, cutOn: false };
/**
 * How dark the screen is: going dark at the end of the catch beat, then lifting over the same
 * time once the next life is placed, or as the results come up after the last catch.
 */
function darkNow(): number {
  const fade = tune.catch_fade;
  let d = 0;
  if (scene === 'play' || scene === 'pause') {
    if (state.phase === 'caught') d = beatNow().dark;
    else if (state.phase === 'ready' && state.catches > 0) d = T.darkLifting(tune.ready_pause - state.phaseT, fade);
  } else if (scene === 'results' && state.winner === 'predator') d = T.darkLifting(RESULTS_LOCK - resultsLock, fade);
  return Math.round(d * 40) / 40;
}
function drawUI(): void {
  if (ui.scene !== scene || ui.phase !== state.phase) {
    ui.scene = scene; ui.phase = state.phase;
    const on = (id: string, v: boolean) => $(id).classList.toggle('on', v);
    on('title', scene === 'title'); on('poster', scene === 'title'); on('pause', scene === 'pause'); on('results', scene === 'results');
    on('labels', scene === 'figures');
    on('hud', scene === 'play' || scene === 'pause' || scene === 'results');
    on('intro', scene === 'play' && state.phase === 'intro');
    on('count', (scene === 'play' || scene === 'pause') && state.phase === 'count');
    if (state.phase === 'intro') {
      const P = state.role === 'predator';
      $('introRole').innerHTML = P ? '당신은 <span class="pred">경찰?</span>입니다' : '당신은 <span class="food">도둑</span>입니다';
      $('introGoal').textContent = P ? `${fmtClock(tune.match_time)} 안에 도둑을 ${tune.lives}번 잡으세요` : `${fmtClock(tune.match_time)} 동안 잡히지 말고 버티세요`;
    }
    if (scene === 'results') {
      const won = state.winner === state.role, P = state.role === 'predator';
      $('resHead').textContent = won ? '승리!' : '패배';
      $('resHead').className = won ? 'food' : 'pred';
      $('resWhy').textContent = state.winner === 'food'
        ? (P ? '도둑이 끝까지 버텼습니다' : state.eaten > 0 ? `회중시계 ${state.eaten}개로 시간을 줄여 버텨 냈습니다` : `${fmtClock(tune.match_time)}을 버텨 냈습니다`)
        : (P ? `도둑을 ${tune.lives}번 모두 잡았습니다` : `${tune.lives}번 모두 잡혔습니다`);
      const names: Record<Diff, string> = { easy: '쉬움', mid: '중간', hard: '어려움' };
      const rec = matchRecord({ played: state.played, matchTime: tune.match_time, moves: state.player.moves, catches: state.catches, watches: state.eaten });
      $('statTime').textContent = rec.heldText;
      $('statMoves').textContent = `${rec.moves}번`;
      $('statBatons').textContent = `${rec.batonsLost}개`;
      $('statWatches').textContent = `${rec.watchesEaten}개`;
      $('resStat').textContent = `역할: ${P ? '경찰?' : '도둑'} · CPU: ${names[state.difficulty]}`;
    }
  }
  if (scene === 'play' || scene === 'pause' || scene === 'results') drawMap();
  const c = fmtClock(state.timeLeft);
  if (ui.clock !== c) { ui.clock = c; $('clock').textContent = c; }
  if (cutFlash > 0 && ui.cutN !== cutN) { // a watch was eaten: "−10초" pops under the clock, again for each one
    ui.cutN = cutN; ui.cutOn = true;
    const el = $('cut');
    el.textContent = `−${tune.watch_time_cut}초`; el.style.setProperty('--cut-time', `${tune.watch_flash_time}s`);
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  } else if (cutFlash <= 0 && ui.cutOn) { ui.cutOn = false; ui.cutN = cutN; $('cut').classList.remove('on'); }
  if (ui.batons !== tune.lives) { // one baton on the board for each of the thief's lives
    ui.batons = tune.lives; ui.lives = -1;
    $('batons').innerHTML = '<i class="baton"></i>'.repeat(Math.max(0, Math.round(tune.lives)));
  }
  if (state.phase === 'count') { // 3, 2, 1: each new number pops in
    const n = countNumber(state.phaseT);
    if (ui.count !== n) {
      ui.count = n; const el = $('countNum');
      el.textContent = String(n); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    }
  } else ui.count = -1;
  if (ui.lives !== state.lives) { // a caught life takes a baton off the board
    ui.lives = state.lives;
    document.querySelectorAll('#batons .baton').forEach((b, i) => b.classList.toggle('gone', i >= state.lives));
  }
  if (ui.diff !== difficulty) {
    ui.diff = difficulty;
    document.querySelectorAll<HTMLButtonElement>('#diffs button').forEach(b => b.classList.toggle('sel', b.dataset.diff === difficulty));
  }
  if (ui.play !== playAs || ui.row !== menuRow) {
    ui.play = playAs; ui.row = menuRow;
    document.querySelectorAll<HTMLButtonElement>('#plays button').forEach(b => b.classList.toggle('sel', b.dataset.play === playAs));
    $('diffRow').classList.toggle('focus', menuRow === 0); $('playRow').classList.toggle('focus', menuRow === 1);
  }
  if (ui.dark !== darkNow()) { ui.dark = darkNow(); $('dark').style.opacity = String(ui.dark); }
}
document.querySelectorAll<HTMLButtonElement>('#diffs button').forEach(b => b.addEventListener('click', () => { if (isDiff(b.dataset.diff ?? null)) { difficulty = b.dataset.diff as Diff; menuRow = 0; } b.blur(); }));
document.querySelectorAll<HTMLButtonElement>('#plays button').forEach(b => b.addEventListener('click', () => {
  if (scene === 'title' && isPlay(b.dataset.play)) { playAs = b.dataset.play; menuRow = 1; b.blur(); startMatch(); }
}));
$('againBtn').addEventListener('click', () => { if (scene === 'results') startMatch(); });
$('resumeBtn').addEventListener('click', e => { if (scene === 'pause') scene = 'play'; (e.currentTarget as HTMLElement).blur(); });
$('quitBtn').addEventListener('click', e => { if (scene === 'pause') { reset(); scene = 'title'; } (e.currentTarget as HTMLElement).blur(); });
$('toTitleBtn').addEventListener('click', () => { if (scene === 'results') { reset(); scene = 'title'; } });
// "조작 더 보기" folds and unfolds on its own; it gives the keys back so Enter starts the match, not the fold
$('moreKeys').addEventListener('toggle', () => ($('moreKeys').querySelector('summary') as HTMLElement).blur());
addEventListener('tune', () => { if (scene === 'title') reset(); }); // the tweak panel moved a value: the map is read again

// ---- The round map, bottom right: the ways within your sight, and the other runner ----------
const mapCv = $('minimap') as HTMLCanvasElement, mapG = mapCv.getContext('2d')!;
const MAP_PPM = 4; // pixels a metre in the map's picture of the whole maze
const mapImg = document.createElement('canvas');
/** The piece of the map the picture holds: its corner in metres, and what it was painted from. */
const mapAt = { x0: 0, z0: 0, world: null as World | null, version: -1, ci: 0, cj: 0, half: 0 };
/** Paints the ways around you (open floor light, the rest clear), again whenever you enter another cell or the terrain changes. */
function syncMapImage(): void {
  const w = world, c = w.cell, me = state.player;
  const ci = Math.floor(me.feet.x / c), cj = Math.floor(me.feet.z / c), half = Math.ceil(sightOf(me.role) / c) + 1;
  if (mapAt.world === w && mapAt.version === w.version && mapAt.ci === ci && mapAt.cj === cj && mapAt.half === half) return;
  Object.assign(mapAt, { x0: (ci - half) * c, z0: (cj - half) * c, world: w, version: w.version, ci, cj, half });
  const n = Math.ceil(((2 * half + 1) * c + w.cw) * MAP_PPM), g = mapImg.getContext('2d')!;
  if (mapImg.width !== n) mapImg.width = mapImg.height = n; else g.clearRect(0, 0, n, n);
  g.fillStyle = 'rgb(214, 196, 120)';
  const P = MAP_PPM, cw = w.cw * P, len = (c - w.cw) * P;
  for (let j = 0; j <= 2 * half; j++) for (let i = 0; i <= 2 * half; i++) {
    const x = i * c * P, z = j * c * P, wi = ci - half + i, wj = cj - half + j;
    g.fillRect(x, z, cw, cw);
    if (W.isOpen(w, true, wi, wj)) g.fillRect(x + cw, z, len, cw);
    if (W.isOpen(w, false, wi, wj)) g.fillRect(x, z + cw, cw, len);
  }
}
/** Draws the round map: turned with the view (ahead is up), the same scale for both roles. */
function drawMap(): void {
  syncMapImage();
  const px = Math.round(innerHeight * tune.map_size / 100 * Math.min(2, devicePixelRatio || 1));
  if (mapCv.width !== px) { mapCv.width = mapCv.height = px; }
  const css = `${tune.map_size}vh`; if (mapCv.style.width !== css) { mapCv.style.width = mapCv.style.height = css; }
  const g = mapG, R = px / 2, me = state.player, them = state.cpu;
  const see = sightOf(me.role), s = (R - 2) / Math.max(1, tune.map_range), r = Math.min(R, see * s); // px a metre; your sight's radius
  const yaw = cam.prevYaw + (cam.yaw - cam.prevYaw) * ALPHA, co = Math.cos(yaw), si = Math.sin(yaw);
  const lerp = (e: Runner, k: 'x' | 'z'): number => e.prev[k] + (e.feet[k] - e.prev[k]) * ALPHA;
  const ox = lerp(me, 'x'), oz = lerp(me, 'z');
  const toMap = (x: number, z: number): [number, number] => {
    const dx = x - ox, dz = z - oz;
    return [R + s * (-dx * co + dz * si), R - s * (dx * si + dz * co)];
  };
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, px, px);
  g.fillStyle = '#000'; g.beginPath(); g.arc(R, R, R, 0, Math.PI * 2); g.fill(); // past your sight: black
  g.save(); g.beginPath(); g.arc(R, R, r, 0, Math.PI * 2); g.clip();
  g.setTransform(-s * co / MAP_PPM, -s * si / MAP_PPM, s * si / MAP_PPM, -s * co / MAP_PPM, R + s * (co * (ox - mapAt.x0) - si * (oz - mapAt.z0)), R + s * (si * (ox - mapAt.x0) + co * (oz - mapAt.z0)));
  g.globalAlpha = 0.9; g.drawImage(mapImg, 0, 0); g.globalAlpha = 1;
  g.restore(); g.setTransform(1, 0, 0, 1, 0, 0);
  // the fog, as on screen: clear up to FOG_NEAR of your sight, then darker to black at its edge
  const fogG = g.createRadialGradient(R, R, r * FOG_NEAR, R, R, r);
  fogG.addColorStop(0, 'rgba(0, 0, 0, 0)'); fogG.addColorStop(1, 'rgba(0, 0, 0, 1)');
  g.fillStyle = fogG; g.beginPath(); g.arc(R, R, r + 1, 0, Math.PI * 2); g.fill();
  // the other runner: the food always shows on the predator's map (at the rim when far);
  // the predator shows on the food's map only within the food's sight
  const d = M.apart(me, them);
  if (me.role === 'predator' || d <= see) {
    let [tx, ty] = toMap(lerp(them, 'x'), lerp(them, 'z'));
    const k = Math.hypot(tx - R, ty - R), lim = R - px * 0.04;
    if (k > lim) { tx = R + (tx - R) * lim / k; ty = R + (ty - R) * lim / k; }
    g.fillStyle = them.role === 'food' ? '#ffffff' : '#ff2d22';
    g.beginPath(); g.arc(tx, ty, px * 0.035, 0, Math.PI * 2); g.fill();
  }
  // the pocket watches, on the thief's map only: every one of them, past the thief's sight too
  // (in the dark part of the map, and at the rim when farther than the map reaches), though the
  // fog still hides them in the 3D view. A bright dot with a dark ring, so it reads on the lit
  // corridors and on the black alike.
  if (me.role === 'food') for (const w of state.watches) {
    let [tx, ty] = toMap(w.x, w.z);
    const k = Math.hypot(tx - R, ty - R), lim = R - px * 0.05;
    if (k > lim) { tx = R + (tx - R) * lim / k; ty = R + (ty - R) * lim / k; }
    g.fillStyle = '#1a1200'; g.beginPath(); g.arc(tx, ty, px * 0.042, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffc400'; g.beginPath(); g.arc(tx, ty, px * 0.03, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff6c9'; g.beginPath(); g.arc(tx, ty, px * 0.012, 0, Math.PI * 2); g.fill();
  }
  // you: an arrow in the middle, pointing the way you run
  const hx = me.heading.x, hz = me.heading.z, a = Math.atan2(-hx * co + hz * si, hx * si + hz * co), L = px * 0.05;
  g.translate(R, R); g.rotate(a);
  g.fillStyle = me.role === 'predator' ? '#ff5a4e' : '#f1dc7a';
  g.beginPath(); g.moveTo(0, -L); g.lineTo(L * 0.7, L * 0.7); g.lineTo(0, L * 0.3); g.lineTo(-L * 0.7, L * 0.7); g.closePath(); g.fill();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.strokeStyle = 'rgba(241, 220, 122, 0.55)'; g.lineWidth = Math.max(1, px * 0.012);
  g.beginPath(); g.arc(R, R, R - g.lineWidth / 2, 0, Math.PI * 2); g.stroke();
}

// ---- Loop: fixed step, frame time clamped ---------------------------------------------
function step(): void {
  readPad();
  scenes[scene].update(STEP); hit.clear();
}
let last = 0, acc = 0, ALPHA = 1; // ALPHA: how far the frame is between the last two steps
function tick(): void {
  const now = clock.now();
  acc += Math.min(now - last, 0.25); last = now; // a stall never fast-forwards the game
  while (acc >= STEP) { step(); acc -= STEP; }
  ALPHA = acc / STEP; // draw between steps, so the view never judders
  drawFrame();
}
function drawFrame(): void {
  const fov = tune.fov + cam.prevWide + (cam.wide - cam.prevWide) * ALPHA; // degrees: the base view, widened by speed
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  const see = sightOf(state.player.role); // the food sees less far
  if (fog.far !== see) { fog.far = see; fog.near = see * FOG_NEAR; }
  syncWorldMeshes();
  scenes[scene].draw(); drawUI();
  watches.sync(scene === 'title' || scene === 'figures' ? [] : state.watches, state.t, camera.quaternion);
  lamps.look(tune);
  [state.predator, state.food].forEach((e, k) => { // each runner's soft shadow under every lamp near it
    const p = e.mesh.position, half = e.h * lookScale(e) / 2;
    lamps.runner(k, p.x + e.n.x * half, p.y + e.n.y * half, p.z + e.n.z * half, e.mesh.visible ? e.r * lookScale(e) * 1.6 : 0);
  });
  renderer.render(scene3, camera);
}
function frame(): void { tick(); requestAnimationFrame(frame); }
// A headless browser on a time budget runs timers but almost no animation frames: a timer
// ticks when no frame has come for 100 ms on a visible page; a hidden tab stays paused.
function timer(): void { if (document.visibilityState === 'visible' && clock.now() - last > 0.1) tick(); }

// ---- What a check can read and drive (?manual=1 stops the loop; players never see it) ----
install({
  get scene() { return scene; },
  get state() { return state; },
  press(code: string) { hit.add(code); },
  hold(code: string, on: boolean) { if (on) down.add(code); else down.delete(code); },
  get events() { return events; }, // the loop steps; a check empties it
  step(n = 1, draw = true, alpha = 1) {
    for (let i = 0; i < n; i++) step();
    if (draw) { ALPHA = alpha; drawFrame(); }
  },
});

scene = (params.get('scene') || 'title') as SceneName;

// ---- The lobby's poster (assets/lobby/poster.webp): over the 3D title view, under the buttons ----
const POSTER_URL = new URL('../assets/lobby/poster.webp', import.meta.url).href;
/** Sizes and places the poster for the window: filled, its shape kept, both runners never cut. */
function layoutPoster(): void {
  const b = posterFit(innerWidth, innerHeight), img = $('posterImg') as HTMLImageElement;
  img.style.left = b.x + 'px'; img.style.top = b.y + 'px'; img.style.width = b.w + 'px'; img.style.height = b.h + 'px';
  const lane = posterLane(innerWidth, innerHeight, b), menu = $('title').style; // the menu stands in the poster's empty corridor
  menu.setProperty('--lane-x', lane.centre + 'px'); menu.setProperty('--u', lane.unit + 'px');
}
($('posterImg') as HTMLImageElement).src = POSTER_URL;
($('poster').querySelector('.fill') as HTMLElement).style.backgroundImage = `url("${POSTER_URL}")`;
if (params.has('poster')) document.body.classList.add('poster-only'); // ?poster: the picture alone
layoutPoster();
addEventListener('resize', layoutPoster);
reset();
last = clock.now();
if (manual) drawFrame();
else { requestAnimationFrame(frame); setInterval(timer, 50); }
