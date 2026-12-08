// The game: scenes, the loop, the drawing and the runners. The rules with no browser in them
// live in src/game/ (the map, the random source, the small formulas) and are tested there.
import * as THREE from 'three';
import { CONFIG, tune } from './config';
import { clock, install, manual, params } from './hook';
import { STEP, approach, flowAfterTeleport, fmtClock, inTeleportBand, makeRng, rad, surfKey, teleportCooldown, type Rng } from './game/rules';
import * as W from './game/world';
import type { Surf, TeleportPlan, Viewer, World } from './game/types';

type Role = 'predator' | 'food';
type Diff = 'easy' | 'mid' | 'hard';
type SceneName = 'figures' | 'title' | 'play' | 'pause' | 'results';
type Figure = THREE.Group;
type Parts = Record<string, THREE.Group>;
/** What the CPU is thinking: where it is heading and what it means to do with the button. */
interface AI {
  timer: number; gx: number; gz: number; has: boolean; tp: boolean; down: boolean; climb: boolean;
  /** The CPU food's memory: where it last saw the predator (mem false: never yet). */
  mem: boolean; memX: number; memZ: number;
  /** On the same wall as the food: run at it, along the wall and up or down it, to the height gy. */
  same: boolean; gy: number;
  /** The surface the button should reach, when the CPU has chosen one. */
  want: string | null;
  hint: V3; lastK: number; choice: number; stuck: number; override: number;
}
/** One body in the match. What draws it (mesh and the rest) stays out of what a check reads. */
interface Runner {
  role: Role; isCpu: boolean; scale: number; h: number; r: number;
  feet: V3; prev: V3; n: V3; surf: Surf; heading: V3; face: V3;
  speed: number; vy: number; cd: number; lock: number; flow: number; phase: number; ghostT: number;
  /** want: the surface (surfKey) the button should reach, when there is a choice. */
  input: { dir: V3; hint: V3; tp: boolean; want: string | null };
  ai: AI;
  readonly mesh: Figure; readonly ghost: Figure;
  readonly blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly mat: THREE.MeshPhongMaterial; readonly ghostMat: THREE.MeshBasicMaterial; readonly vq: THREE.Quaternion;
}
/** The match as a check reads it (window.game.state). The order of the keys is the order a run logs. */
interface State {
  t: number; gap: number; on: Surf; phase: 'intro' | 'ready' | 'run' | 'caught' | 'done'; phaseT: number;
  timeLeft: number; lives: number; role: Role; difficulty: Diff; catches: number; winner: '' | Role; gained: string; seed: number;
  predator: Runner; food: Runner; player: Runner; cpu: Runner;
}
/** A CPU value for the chosen difficulty: cpu_<difficulty>_<what> in data/config.json. */
const cpuTune = (what: 'react' | 'speed' | 'tp' | 'mistake'): number => tune[`cpu_${difficulty}_${what}`];

const CHEAP = params.get('render') === 'cheap'; // a headless shot or check: 3D draws cheap; players never see it
let rng: Rng = makeRng(1); // every gameplay random call reads this, never Math.random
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
function sightOf(role: Role): number { return tune.fog_distance * (role === 'food' ? tune.food_fog_scale : 1); }
/** Horizontal distance between two runners, in m: the one sight is measured against. */
function apart(a: Runner, b: Runner): number { return Math.hypot(a.feet.x - b.feet.x, a.feet.z - b.feet.z); }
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
addEventListener('keydown', e => {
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
const texWall = canvasTex(256, 512, (g, w, h) => { // 1.5 m wide, full wall height
  g.fillStyle = '#c9b25a'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) { // wallpaper stripes
    g.fillStyle = 'rgba(120,98,30,0.16)'; g.fillRect(x, 0, 14, h);
    g.fillStyle = 'rgba(255,240,170,0.10)'; g.fillRect(x + 14, 0, 2, h);
  }
  g.strokeStyle = 'rgba(110,90,28,0.28)'; g.lineWidth = 2; // small chevrons
  for (let y = 10; y < h; y += 28) for (let x = 0; x < w; x += 32) {
    g.beginPath(); g.moveTo(x + 18, y + 8); g.lineTo(x + 24, y); g.lineTo(x + 30, y + 8); g.stroke();
  }
  for (let i = 0; i < 2600; i++) { // age speckle
    g.fillStyle = `rgba(${hash(i) > 0.5 ? '70,55,10' : '255,245,190'},${0.04 + hash(i + 9) * 0.06})`;
    g.fillRect(hash(i * 3.1) * w, hash(i * 7.7) * h, 2, 2);
  }
  const top = g.createLinearGradient(0, 0, 0, h);
  top.addColorStop(0, 'rgba(60,45,5,0.20)'); top.addColorStop(0.25, 'rgba(0,0,0,0)');
  top.addColorStop(0.8, 'rgba(0,0,0,0)'); top.addColorStop(1, 'rgba(60,45,5,0.32)');
  g.fillStyle = top; g.fillRect(0, 0, w, h);
  g.fillStyle = '#6d5c26'; g.fillRect(0, h - 18, w, 18); // skirting board
  g.fillStyle = '#8a7636'; g.fillRect(0, h - 18, w, 3);
});
const texFloor = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#a8975a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const v = hash(i * 1.7);
    g.fillStyle = v > 0.5 ? `rgba(70,58,24,${0.10 + hash(i) * 0.14})` : `rgba(220,205,140,${0.06 + hash(i) * 0.10})`;
    g.fillRect(hash(i * 5.3) * w, hash(i * 2.9) * h, 2, 2);
  }
});
const texCeil = canvasTex(256, 256, (g, w, h) => { // 2 x 2 tiles of 0.6 m
  g.fillStyle = '#cfc692'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(90,80,40,${0.05 + hash(i) * 0.08})`; g.fillRect(hash(i * 3.3) * w, hash(i * 6.1) * h, 2, 2); }
  g.strokeStyle = '#8f8452'; g.lineWidth = 4;
  for (let k = 0; k <= 2; k++) { g.beginPath(); g.moveTo(k * 128, 0); g.lineTo(k * 128, h); g.moveTo(0, k * 128); g.lineTo(w, k * 128); g.stroke(); }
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
const matWall = new THREE.MeshLambertMaterial({ map: texWall });
const matFloor = new THREE.MeshLambertMaterial({ map: texFloor });
const matCeil = new THREE.MeshLambertMaterial({ map: texCeil });
const matLight = new THREE.MeshBasicMaterial({ map: texLight });

scene3.add(new THREE.AmbientLight(0xfff1c0, 1.15));
scene3.add(new THREE.HemisphereLight(0xfff7d6, 0x7a6a2c, 0.9));
const sun = new THREE.DirectionalLight(0xfff6dc, 0.9); sun.position.set(0.35, 1, 0.22); scene3.add(sun);

// ---- The map: src/game/world.ts makes it, endless, and remakes what is past the fog; here it is drawn ----
let world: World, worldGroup: THREE.Group | null = null;
let shiftT = 0; // seconds until hidden terrain is made again
/** The crossing a match starts round. */
const HOME = W.nodeKey(0, 0);
/** The two runners as the terrain sees them: it changes only out of the sight of both. The view sits cam_distance behind the body, so that is added. */
function viewers(): Viewer[] {
  return [state.predator, state.food].map(e => ({ x: e.feet.x, z: e.feet.z, sight: sightOf(e.role) + tune.cam_distance + tune.terrain_shift_margin }));
}
function buildWorld(): void {
  world = W.makeWorld({ cellSize: tune.cell_size, corridorWidth: tune.corridor_width, ceilingHeight: tune.ceiling_height });
  // nobody has seen anything yet: everything the two could see from their starting spots is made now
  const sight = tune.fog_distance + tune.restart_distance + tune.cam_distance + tune.terrain_shift_margin;
  W.extend(world, [{ x: nodeX(HOME), z: nodeZ(HOME), sight }], tune.terrain_reach, tune.merge_chance, rng, true);
  shiftT = tune.terrain_shift_interval;
}
/** Each step of the chase: the map is made ahead of the runners, and now and then what neither can see is made again. */
function updateTerrain(dt: number): void {
  const v = viewers();
  W.extend(world, v, tune.terrain_reach, tune.merge_chance, rng);
  shiftT -= dt;
  if (shiftT > 0) return;
  shiftT += Math.max(STEP, tune.terrain_shift_interval);
  const changed = W.shift(world, v, tune.terrain_shift_share, tune.merge_chance, rng);
  if (changed) events.push({ t: state.t, type: 'terrain', changed });
}
const solid = (x: number, z: number): boolean => W.solid(world, x, z);
const nodeX = (k: number): number => W.nodeX(world, k);
const nodeZ = (k: number): number => W.nodeZ(world, k);
const adjOf = (k: number): number[] => W.adj(world, k);
const endpoints = (x: number, z: number): [number, number][] => W.endpoints(world, x, z);
const los = (x1: number, z1: number, x2: number, z2: number): boolean => W.los(world, x1, z1, x2, z2);
const blocked = (x: number, z: number, r: number): boolean => W.blocked(world, x, z, r);
const rayWall = (x: number, z: number, dx: number, dz: number, max: number): number => W.rayWall(world, x, z, dx, dz, max);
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
}

// ---- Figures: faceless, faceted, one flat colour each; drawn from tapered prisms ----
// The predator is broad, long-armed and hunched with a wedge head; the food is slim and upright.
function limb(mat: THREE.Material, rTop: number, rBot: number, len: number, sides: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, sides), mat);
  m.position.y = -len / 2; return m;
}
function buildFigure(kind: Role, mat: THREE.Material): Figure {
  const P = kind === 'predator';
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const legLen = 0.42, hipY = 0.86;
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(P ? 0.17 : 0.14, 0.11, 0.2, 5), mat);
  pelvis.position.y = hipY + 0.02; pelvis.scale.z = 0.7; body.add(pelvis);
  const chest = new THREE.Group(); chest.position.y = hipY + 0.1; body.add(chest);
  chest.rotation.x = P ? 0.32 : 0.08; // the hunch
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(P ? 0.27 : 0.19, P ? 0.15 : 0.13, 0.5, P ? 4 : 5), mat);
  torso.position.y = 0.25; torso.scale.z = P ? 0.62 : 0.6; chest.add(torso);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.1, 4), mat); neck.position.y = 0.54; chest.add(neck);
  const head = P ? new THREE.Mesh(new THREE.OctahedronGeometry(0.15, 0), mat) : new THREE.Mesh(new THREE.IcosahedronGeometry(0.125, 0), mat);
  head.position.y = P ? 0.7 : 0.69; head.scale.set(P ? 0.8 : 0.88, P ? 1.25 : 1.15, P ? 1.05 : 0.95);
  if (P) head.rotation.x = 0.25;
  chest.add(head);
  const parts: Parts = { body, chest };
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(s * 0.085, hipY, 0); body.add(hip);
    hip.add(limb(mat, 0.078, 0.055, legLen, 4));
    const knee = new THREE.Group(); knee.position.y = -legLen; hip.add(knee);
    knee.add(limb(mat, 0.055, 0.038, legLen + 0.02, 4));
    const armLen = P ? 0.38 : 0.29, sh = new THREE.Group();
    sh.position.set(s * (P ? 0.31 : 0.23), 0.46, 0); sh.rotation.z = s * (P ? 0.2 : 0.1); chest.add(sh);
    sh.add(limb(mat, P ? 0.06 : 0.05, 0.042, armLen, 4));
    const elbow = new THREE.Group(); elbow.position.y = -armLen; sh.add(elbow);
    elbow.add(limb(mat, 0.042, P ? 0.05 : 0.03, armLen, 4)); // the predator's forearm flares to a blunt wedge
    parts[s < 0 ? 'hipL' : 'hipR'] = hip; parts[s < 0 ? 'kneeL' : 'kneeR'] = knee;
    parts[s < 0 ? 'shL' : 'shR'] = sh; parts[s < 0 ? 'elbL' : 'elbR'] = elbow;
  }
  g.userData.parts = parts;
  return g;
}
function poseFigure(g: Figure, phase: number, amount: number): void { // a run cycle; amount 0 stands still
  const p: Parts = g.userData.parts, s = Math.sin(phase) * amount, c = Math.cos(phase) * amount;
  p.hipL.rotation.x = -s * 0.95; p.hipR.rotation.x = s * 0.95;
  p.kneeL.rotation.x = 0.15 + Math.max(0, c) * 1.3; p.kneeR.rotation.x = 0.15 + Math.max(0, -c) * 1.3;
  p.shL.rotation.x = s * 0.9; p.shR.rotation.x = -s * 0.9;
  p.elbL.rotation.x = -0.35 - amount * 0.9; p.elbR.rotation.x = -0.35 - amount * 0.9;
  p.body.position.y = Math.abs(c) * 0.04 * amount;
}
function copyPose(dst: Figure, src: Figure): void {
  const a: Parts = dst.userData.parts, b: Parts = src.userData.parts;
  for (const k in a) { a[k].rotation.copy(b[k].rotation); a[k].position.copy(b[k].position); }
  dst.position.copy(src.position); dst.quaternion.copy(src.quaternion); dst.scale.copy(src.scale);
}
const COLORS: Record<Role, number> = { predator: 0xd42a22, food: 0xf3f1ea };

// ---- Runners ----------------------------------------------------------------------------
const UP = new V3(0, 1, 0);
function makeRunner(role: Role, isCpu: boolean): Runner {
  const s = role === 'predator' ? tune.predator_scale : 1;
  const mat = new THREE.MeshPhongMaterial({ color: COLORS[role], flatShading: true, shininess: 6, specular: 0x222222 });
  const ghostMat = new THREE.MeshBasicMaterial({ color: COLORS[role], transparent: true, opacity: 0, depthWrite: false });
  const mesh = buildFigure(role, mat), ghost = buildFigure(role, ghostMat);
  mesh.scale.setScalar(s); ghost.visible = false;
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.5 * s, 1.5 * s), new THREE.MeshBasicMaterial({ map: texBlob, transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2;
  actors.add(mesh, ghost, blob);
  const e = {
    role, isCpu, scale: s, h: tune.body_height * s, r: tune.body_radius * s,
    feet: new V3(), prev: new V3(), n: new V3(0, 1, 0), surf: 'floor', heading: new V3(0, 0, 1),
    face: new V3(0, 0, 1), // face: the way the body runs on a wall (it can point up or down)
    speed: 0, vy: 0, cd: 0, lock: 0, flow: 1, phase: 0, ghostT: 0,
    input: { dir: new V3(), hint: new V3(), tp: false, want: null },
    ai: { timer: 0, gx: 0, gz: 0, has: false, mem: false, memX: 0, memZ: 0, tp: false, down: false, climb: false, same: false, gy: 0, want: null, hint: new V3(), lastK: -1, choice: -1, stuck: 0, override: 0 },
  };
  // what draws the runner stays out of the state a check reads
  for (const [k, v] of Object.entries({ mesh, ghost, blob, mat, ghostMat, vq: new THREE.Quaternion() }))
    Object.defineProperty(e, k, { value: v, enumerable: false });
  return e as unknown as Runner;
}
const actors = new THREE.Group(); scene3.add(actors);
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
const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3();
const _p1 = new V3(), _q1 = new V3(), _p2 = new V3(), _q2 = new V3(), _n = new V3(), _f = new V3();
function bodyGap(a: Runner, b: Runner): number { bodySegment(a, _p1, _q1); bodySegment(b, _p2, _q2); return segDist(_p1, _q1, _p2, _q2) - a.r - b.r; }
function planGap(e: Runner, plan: TeleportPlan, other: Runner): number { // the gap to the other body if e stood where the plan lands
  _n.set(plan.nx, plan.ny, plan.nz); _f.set(plan.x, plan.y, plan.z);
  _p1.copy(_f).addScaledVector(_n, e.r); _q1.copy(_f).addScaledVector(_n, e.h - e.r);
  bodySegment(other, _p2, _q2);
  return segDist(_p1, _q1, _p2, _q2) - e.r - other.r;
}
function sameSurface(a: Runner, b: Runner): boolean { return surfKey(a.surf, a.n.x, a.n.z) === surfKey(b.surf, b.n.x, b.n.z); }
function centerX(e: Runner): number { return e.surf === 'wall' ? e.feet.x + e.n.x * e.h / 2 : e.feet.x; }
function centerZ(e: Runner): number { return e.surf === 'wall' ? e.feet.z + e.n.z * e.h / 2 : e.feet.z; }

function moveXZ(e: Runner, dx: number, dz: number): void {
  const r = e.r + 0.05; let x = e.feet.x + dx, z = e.feet.z;
  if (blocked(x, z, r)) x = e.feet.x;
  z += dz; if (blocked(x, z, r)) z = e.feet.z;
  e.feet.x = x; e.feet.z = z;
}
const AXES: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// Where the one button can take you: to a surface next to the one you are on, and only when you
// are close to it. Floor or ceiling: a wall. Wall: the ceiling above or the floor below. Never
// straight across (floor to ceiling, wall to facing wall), never from one wall to the next (a
// run does that by itself at a corner), and never from the middle between two facing surfaces
// (tp_dead_zone).
type Option = TeleportPlan & { t: number };
function teleportOptions(e: Runner): Option[] {
  const R = tune.tp_range, H = world.H, f = e.feet, zone = tune.tp_dead_zone, out: Option[] = [];
  if (e.surf === 'wall') {
    const ox = e.n.x, oz = e.n.z, x = f.x + ox * (e.r + 0.3), z = f.z + oz * (e.r + 0.3);
    if (inTeleportBand(H - f.y, H, zone)) out.push({ surf: 'ceil', x, y: H, z, nx: 0, ny: -1, nz: 0, t: H - f.y });
    if (inTeleportBand(f.y, H, zone)) out.push({ surf: 'floor', x, y: 0, z, nx: 0, ny: 1, nz: 0, t: f.y });
    return out;
  }
  const wy = e.surf === 'ceil' ? H - e.r - 0.5 : Math.min(tune.wall_run_height, H - e.r - 0.1);
  for (const [ax, az] of AXES) {
    const t = rayWall(f.x, f.z, ax, az, R);
    if (t < 0) continue;
    const far = t * (1 + zone) / (1 - zone) + 1; // a facing wall farther off than this cannot put you in the middle
    const back = rayWall(f.x, f.z, -ax, -az, far); // the wall facing that one
    if (!inTeleportBand(t, t + (back < 0 ? far : back), zone)) continue;
    out.push({ surf: 'wall', x: f.x + ax * (t - 0.02), y: wy, z: f.z + az * (t - 0.02), nx: -ax, ny: 0, nz: -az, t });
  }
  return out;
}
// The one the button picks: the surface asked for (want), else the one on the side you are
// pushing toward (hint), else the nearest.
function planTeleport(e: Runner, hint: V3, want: string | null = null): TeleportPlan | null {
  let near: Option | null = null, side: Option | null = null;
  for (const o of teleportOptions(e)) {
    if (want && surfKey(o.surf, o.nx, o.nz) === want) return o;
    if (!near || o.t < near.t) near = o;
    const toward = o.surf === 'wall' ? -(hint.x * o.nx + hint.z * o.nz) : hint.y * -o.ny; // the hint points at the surface
    if (toward > 0.5 && (!side || o.t < side.t)) side = o;
  }
  return side || near;
}
function doTeleport(e: Runner, plan: TeleportPlan): void {
  if (tune.afterimage_time > 0) { copyPose(e.ghost, e.mesh); e.ghost.visible = true; e.ghostT = tune.afterimage_time; }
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
  e.cd = teleportCooldown(e.role, tune.predator_tp_cooldown, tune.food_tp_cooldown); // counted from touching the new surface
  e.lock = tune.tp_lock_time;
  e.flow = flowAfterTeleport(e.flow, tune.flow_gain, tune.flow_max);
  targetQuat(e, e.vq);
  if (e === state.player) cam.shake = tune.shake_time;
  events.push({ t: state.t, type: 'teleport', who: e.role, to: plan.surf });
}
const _mx = new THREE.Matrix4(), _r = new V3(), _fw = new V3();
function targetQuat(e: Runner, out: THREE.Quaternion): void {
  const fwd = e.surf === 'wall' ? e.face : e.heading;
  _fw.copy(fwd).addScaledVector(e.n, -fwd.dot(e.n));
  if (_fw.lengthSq() < 1e-6) _fw.set(1, 0, 0); _fw.normalize();
  _r.crossVectors(e.n, _fw);
  _mx.makeBasis(_r, e.n, _fw); out.setFromRotationMatrix(_mx);
}
function updateRunner(e: Runner, dt: number): void {
  const P = e.role === 'predator';
  e.prev.copy(e.feet);
  e.cd = Math.max(0, e.cd - dt); e.lock = Math.max(0, e.lock - dt);
  e.flow = Math.max(1, e.flow - tune.flow_decay * dt);
  if (e.input.tp && e.cd <= 0) { const plan = planTeleport(e, e.input.hint, e.input.want); if (plan) doTeleport(e, plan); }
  e.input.tp = false; e.input.want = null;
  const cpuMul = e.isCpu ? cpuTune('speed') : 1;
  const base = (P ? tune.predator_speed : tune.food_speed) * e.flow * cpuMul;
  const d = e.input.dir, len = Math.min(1, Math.hypot(d.x, d.z));
  if (e.surf === 'wall') {
    // free running on the wall: along it, and up or down it. Pushing into the wall is up.
    const tx = -e.n.z, tz = e.n.x, ox = e.n.x, oz = e.n.z;
    let s = d.x * tx + d.z * tz, u = -(d.x * ox + d.z * oz);
    if (e.isCpu) { if (e.ai.same) { u = Math.max(-1, Math.min(1, (e.ai.gy - e.feet.y) * 4)); if (Math.abs(s) < 0.3) s = 0; } else if (e.ai.climb) { s = 0; u = 1; } else if (!e.ai.down && Math.abs(s) > 0.3) u = 0; else { s = 0; u = -1; } } // the CPU runs along, or steps down to the floor
    const m = Math.hypot(s, u);
    let target = 0;
    if (m > 0.2) {
      s /= m; u /= m;
      const back = e.face.x * tx * s + e.face.y * u + e.face.z * tz * s < -0.2;
      if (!(e.lock > 0 && back)) { // right after a kick you cannot swing round
        if (back) e.speed = 0;
        e.face.set(tx * s, u, tz * s); target = base * Math.min(1, m);
        if (Math.abs(s) > 0.3) { const sg = s < 0 ? -1 : 1; e.heading.set(tx * sg, 0, tz * sg); }
      }
    }
    e.speed = approach(e.speed, target, tune.accel, tune.decel, dt);
    const mv = e.speed * dt, top = world.H - e.r - 0.05, bot = e.r + 0.05;
    const ny = e.feet.y + e.face.y * mv;
    // The top and the bottom of a wall stop you: only the button takes you to the ceiling or the
    // floor. The one exception is wall to wall: a run carries on round a pillar's corner, and onto
    // a wall that meets this one, by itself.
    e.feet.y = Math.max(bot, Math.min(top, ny));
    const hs = e.face.x * tx + e.face.z * tz, sg = hs < 0 ? -1 : 1, hx = tx * sg, hz = tz * sg, step = Math.abs(hs) * mv;
    const nx = e.feet.x + hx * step, nz = e.feet.z + hz * step;
    const turned = (tox: number, toz: number): void => { // the held keys keep meaning the same way round the corner
      if (!e.isCpu && latch) { latch.yaw += Math.atan2(tox, toz) - Math.atan2(hx, hz); latch.on = surfKey(e.surf, e.n.x, e.n.z); }
      e.prev.copy(e.feet); targetQuat(e, e.vq);
    };
    if (step > 0 && solid(nx + hx * e.r + ox * 0.25, nz + hz * e.r + oz * 0.25)) {
      // a wall meets this one: carry on along it
      let t = 0; while (t < 2 && !solid(e.feet.x + ox * 0.25 + hx * t, e.feet.z + oz * 0.25 + hz * t)) t += 0.02;
      const off = e.r + 0.15;
      e.feet.x += hx * (t - 0.03) + ox * off; e.feet.z += hz * (t - 0.03) + oz * off;
      e.n.set(-hx, 0, -hz); e.heading.set(ox, 0, oz); e.face.set(ox * Math.abs(hs), e.face.y, oz * Math.abs(hs));
      turned(ox, oz);
    } else if (step > 0) {
      if (solid(nx - ox * 0.2, nz - oz * 0.2)) { e.feet.x = nx; e.feet.z = nz; }
      else { // the wall ends at a pillar's corner: round it, onto the next face
        let t = 0; while (t < 2 && solid(e.feet.x - ox * 0.2 + hx * t, e.feet.z - oz * 0.2 + hz * t)) t += 0.02;
        const off = e.r + 0.25, cx = e.feet.x + hx * (t + 0.03) - ox * off, cz = e.feet.z + hz * (t + 0.03) - oz * off;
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
      const rate = rad(P ? tune.predator_turn_rate : tune.food_turn_rate) * (e.lock > 0 ? tune.tp_lock_turn : 1);
      const turn = Math.max(-rate * dt, Math.min(rate * dt, ang));
      const c = Math.cos(turn), s = Math.sin(turn), hx = e.heading.x, hz = e.heading.z;
      e.heading.set(hx * c - hz * s, 0, hz * c + hx * s).normalize(); // turns by +turn in the atan2 sense above
      const mis = Math.min(1, Math.abs(ang) / (Math.PI / 2));
      target = base * len * (1 - (P ? tune.predator_corner_slow : tune.food_corner_slow) * mis);
    }
    e.speed = approach(e.speed, target, tune.accel, tune.decel, dt);
    moveXZ(e, e.heading.x * e.speed * dt, e.heading.z * e.speed * dt);
    if (e.surf === 'air') {
      e.vy -= tune.gravity * dt; e.feet.y += e.vy * dt;
      if (e.feet.y <= 0) { e.feet.y = 0; e.surf = 'floor'; e.vy = 0; }
    }
  }
  e.phase += e.speed * dt * 1.9 / e.scale;
  targetQuat(e, _q); e.vq.slerp(_q, 0.35);
  if (e.ghostT > 0) { e.ghostT -= dt; if (e.ghostT <= 0) e.ghost.visible = false; }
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

// ---- The CPU: finds its way through the crossings, and uses the button -------------------
/** Crossings the CPU's search looks past the two runners, so a way round a closed corridor is found. */
const PATH_PAD = 6;
const HINTS = [new V3(0, 0, 0), new V3(1, 0, 0), new V3(-1, 0, 0), new V3(0, 0, 1), new V3(0, 0, -1)];
function cpuThink(e: Runner, other: Runner, dt: number): void {
  const ai = e.ai, w = world;
  ai.timer -= dt; ai.override = Math.max(0, ai.override - dt);
  // stuck against a corner: head for the middle of the nearest crossing for a moment
  // (standing at its goal, under a food on another surface, is not stuck)
  if (ai.has && e.speed < 0.8 && Math.hypot(ai.gx - e.feet.x, ai.gz - e.feet.z) > 1 && !ai.climb && !ai.down) { ai.stuck += dt; } else ai.stuck = 0;
  if (ai.stuck > 0.7) {
    ai.stuck = 0; ai.override = 0.5;
    let best: [number, number] | null = null; for (const ep of endpoints(e.feet.x, e.feet.z)) if (!best || ep[1] < best[1]) best = ep;
    ai.gx = nodeX(best![0]); ai.gz = nodeZ(best![0]);
    if (e.surf === 'wall' && e.cd <= 0) ai.tp = true, ai.hint.set(0, 0, 0);
  }
  if (ai.timer <= 0 && ai.override <= 0) {
    ai.timer = cpuTune('react') * (0.8 + 0.4 * rng());
    const skill = cpuTune('tp'), mistake = rng() < cpuTune('mistake');
    const mx = e.feet.x, mz = e.feet.z, ox = centerX(other), oz = centerZ(other);
    // what the CPU knows is what its round map shows: the predator always sees the food; the
    // food sees the predator only within its sight, and otherwise runs from where it last saw it
    const seen = e.role === 'predator' || apart(e, other) <= sightOf(e.role);
    if (seen && e.role === 'food') { ai.mem = true; ai.memX = other.feet.x; ai.memZ = other.feet.z; }
    const lost = e.role === 'food' && !ai.mem; // never seen yet: it roams
    // the way is found again on the map as it is now, at every thought: terrain that changed out of
    // sight is simply the new map. Past cpu_path_reach, or where the search does not reach, it heads straight there.
    const tx = seen ? other.feet.x : ai.memX, tz = seen ? other.feet.z : ai.memZ;
    const span = Math.min(tune.cpu_path_reach, Math.max(Math.abs(tx - mx), Math.abs(tz - mz)));
    const found = W.distField(w, tx, tz, Math.ceil(span / w.cell) + PATH_PAD);
    const field = (k: number): number => found.get(k) ?? Math.abs(nodeX(k) - tx) + Math.abs(nodeZ(k) - tz) + w.cell;
    const eps = endpoints(mx, mz);
    const gap = seen ? bodyGap(e, other) : Infinity;
    ai.has = true;
    if (e.role === 'predator') {
      if (los(mx, mz, ox, oz)) { // seen: run at where the food will be
        const lead = Math.min(0.35, gap / 12);
        ai.gx = ox + other.heading.x * other.speed * lead; ai.gz = oz + other.heading.z * other.speed * lead;
      } else if (eps.length === 1) {
        const k = eps[0][0]; let best = -1, bv = Infinity;
        for (const o of adjOf(k)) { const v = mistake ? rng() : field(o); if (v < bv) { bv = v; best = o; } }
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
          for (const o of adjOf(k)) {
            let ahead = 0; for (const o2 of adjOf(o)) if (o2 !== k) ahead = Math.max(ahead, field(o2));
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
    // the button: a catch needs the same surface, so the predator follows the food onto its
    // surface and the food leaves the predator's
    const myKey = surfKey(e.surf, e.n.x, e.n.z), otKey = surfKey(other.surf, other.n.x, other.n.z);
    ai.down = false; ai.climb = false;
    let follow: V3 | null = null;
    if (e.role === 'predator' && myKey !== otKey && gap < tune.tp_range + 2) {
      let wall: V3 | null = null;
      if (teleportOptions(e).some(o => surfKey(o.surf, o.nx, o.nz) === otKey)) { follow = HINTS[0]; ai.want = otKey; } // the food's surface is in reach
      for (const h of HINTS) {
        const plan = planTeleport(e, h); if (!plan) continue;
        if (!follow && surfKey(plan.surf, plan.nx, plan.nz) === otKey) follow = h;
        if (!wall && plan.surf === 'wall') wall = h;
      }
      if (otKey === 'C' && e.surf === 'wall') ai.climb = true;          // run up the wall onto the ceiling
      if (!follow && e.surf !== 'wall' && (otKey === 'C') !== (e.surf === 'ceil')) { // floor to ceiling or back: by way of a wall
        follow = wall;
        if (!follow) { // not close enough to a wall to kick: walk up to the nearest one
          let bt = Infinity, bi = -1;
          AXES.forEach(([ax, az], i) => { const t = rayWall(mx, mz, ax, az, 16); if (t >= 0 && t < bt) { bt = t; bi = i; } });
          if (bi >= 0) { ai.gx = mx + AXES[bi][0] * (bt - e.r - 0.2); ai.gz = mz + AXES[bi][1] * (bt - e.r - 0.2); }
        }
      }
      if (!follow && e.surf !== 'wall' && other.surf === 'wall') { // the food is on a wall: walk in under it, close enough to kick
        ai.gx = other.feet.x + other.n.x * (e.r + 0.2); ai.gz = other.feet.z + other.n.z * (e.r + 0.2);
      }
      if (!follow && !ai.climb && e.surf === 'wall') ai.down = true;    // no way across from here: step down
    }
    if (e.cd <= 0) {
      const gx = ai.gx - mx, gz = ai.gz - mz, gl = Math.hypot(gx, gz) || 1;
      const stalled = e.surf === 'wall' && !ai.down && !ai.climb && Math.abs((gx * -e.n.z + gz * e.n.x) / gl) < 0.3;
      let chosen: V3 | null = null;
      if (follow && rng() < Math.max(skill, 0.6)) chosen = follow; // every level follows; the slow ones just react later
      if (!chosen) ai.want = null;
      if (!chosen && e.surf === 'wall' && (ai.down || stalled) && teleportOptions(e).some(o => o.surf === 'floor')) { chosen = HINTS[0]; ai.want = 'F'; } // low enough on the wall: step off onto the floor
      if (!chosen && e.role === 'food' && gap < tune.cpu_dodge_distance && rng() < skill) {
        let bestV = gap + 0.5 + (myKey !== otKey ? 100 : 0);
        for (const h of HINTS) {
          const plan = planTeleport(e, h); if (!plan) continue;
          const v = planGap(e, plan, other) + (surfKey(plan.surf, plan.nx, plan.nz) !== otKey ? 100 : 0);
          if (v > bestV) { bestV = v; chosen = h; }
        }
      }
      const close = e.role === 'predator' ? gap < tune.tp_range + 1 : gap < tune.cpu_dodge_distance;
      if (!chosen && (stalled || (!close && (e.role === 'predator' || gap > 8) && rng() < skill * 0.35))) { // keep the flow going between surfaces
        const plan = planTeleport(e, HINTS[0]);
        if (plan && (plan.surf !== 'wall' || Math.abs((gx * plan.nx + gz * plan.nz) / gl) < 0.45)) chosen = HINTS[0];
      }
      if (chosen) { ai.tp = true; ai.hint.copy(chosen); }
    }
  }
  // on the food's own wall: straight at it, every step
  ai.same = e.role === 'predator' && e.surf === 'wall' && sameSurface(e, other); ai.gy = other.feet.y;
  if (ai.same) { ai.gx = other.feet.x; ai.gz = other.feet.z; }
  const dx = ai.gx - e.feet.x, dz = ai.gz - e.feet.z, dl = Math.hypot(dx, dz);
  if (ai.has && dl > 0.25) e.input.dir.set(dx / dl, 0, dz / dl); else e.input.dir.set(0, 0, 0);
  e.input.tp = ai.tp; e.input.hint.copy(ai.hint); e.input.want = ai.tp ? ai.want : null; ai.tp = false; ai.want = null;
}

// ---- The match ----------------------------------------------------------------------------
const isDiff = (v: string | null): v is Diff => v === 'easy' || v === 'mid' || v === 'hard';
const askedDiff = params.get('diff');
let scene: SceneName = 'title', state: State, difficulty: Diff = isDiff(askedDiff) ? askedDiff : 'mid';
const cam = { yaw: 0, yawVel: 0, prevYaw: 0, focus: new V3(), prevFocus: new V3(), shake: 0, t: 0, dist: 0, prevDist: 0 };
function placePair(foodNode: number): void { // the food at a crossing, the predator restart_distance away along the corridors
  const w = world, f = state.food, p = state.predator;
  let k = foodNode, prev = -1, left = tune.restart_distance, x = nodeX(k), z = nodeZ(k), dirx = 0, dirz = 1, first = true, fx = 0, fz = 1;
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
    e.speed = 0; e.vy = 0; e.cd = 0; e.lock = 0; e.flow = 1; e.face.copy(e.heading); e.input.want = null; e.ghost.visible = false; e.ghostT = 0;
    e.ai.timer = 0; e.ai.has = false; e.ai.mem = false; e.ai.lastK = -1; e.ai.stuck = 0; e.ai.override = 0; e.ai.tp = false; e.ai.down = false; e.ai.climb = false; e.ai.same = false; e.ai.want = null;
    targetQuat(e, e.vq);
  }
  snapCamera();
}
// Where the view looks: at the body, or out in the corridor beside a body on a wall.
function lookX(e: Runner): number { return e.surf === 'wall' ? e.feet.x + e.n.x * tune.cam_wall_out : e.feet.x; }
function lookZ(e: Runner): number { return e.surf === 'wall' ? e.feet.z + e.n.z * tune.cam_wall_out : e.feet.z; }
function snapCamera(): void {
  const e = state.player;
  cam.yaw = cam.prevYaw = Math.atan2(e.heading.x, e.heading.z);
  cam.focus.set(lookX(e), 0, lookZ(e)); cam.prevFocus.copy(cam.focus); cam.shake = 0; latch = null; cam.yawVel = 0;
  cam.dist = cam.prevDist = camRoom(cam.focus.x, cam.focus.z, cam.yaw);
}
function reset(): void {
  rng = makeRng(Number(params.get('seed')) || CONFIG.seed || (window.GAME_CLOCK ? 1 : (Date.now() & 0x7fffffff)) || 1);
  buildWorld();
  actors.clear();
  const forced = params.get('role');
  const role: Role = forced === 'predator' || forced === 'food' ? forced : (rng() < 0.5 ? 'predator' : 'food');
  const seed = rng.seed();
  const predator = makeRunner('predator', role !== 'predator'), food = makeRunner('food', role !== 'food');
  state = {
    t: 0, gap: 0, on: 'floor', phase: 'intro', phaseT: tune.role_intro, timeLeft: tune.match_time, lives: tune.lives,
    role, difficulty, catches: 0, winner: '', gained: '', seed,
    predator, food, player: role === 'predator' ? predator : food, cpu: role === 'predator' ? food : predator,
  };
  placePair(HOME);
  if (scene === 'figures' || params.get('scene') === 'figures') { // side by side, facing the viewer
    const x = nodeX(HOME), z = nodeZ(HOME);
    state.predator.feet.set(x - 0.75, 0, z + 0.4); state.food.feet.set(x + 0.75, 0, z + 0.4);
    for (const e of [state.predator, state.food]) { e.heading.set(0.25, 0, 1).normalize(); e.prev.copy(e.feet); targetQuat(e, e.vq); e.phase = 0.9; }
  }
}
function finish(winner: Role): void {
  state.winner = winner; state.phase = 'done';
  const won = winner === state.role;
  state.gained = won ? '승리' : '패배';
  events.push({ t: state.t, type: 'end', winner });
  scene = 'results'; resultsLock = 0.6;
}
let resultsLock = 0;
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
      const order: Diff[] = ['easy', 'mid', 'hard'], i = order.indexOf(difficulty);
      if (pressed('ArrowLeft') || pressed('KeyA')) difficulty = order[Math.max(0, i - 1)];
      if (pressed('ArrowRight') || pressed('KeyD')) difficulty = order[Math.min(2, i + 1)];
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
      state.t += dt;
      const p = state.predator, f = state.food;
      if (state.phase === 'intro' || state.phase === 'ready') { // the clock waits
        state.phaseT -= dt; if (state.phaseT <= 0) state.phase = 'run';
        updateCamera(dt); return;
      }
      if (state.phase === 'caught') {
        state.phaseT -= dt;
        if (state.phaseT <= 0) {
          if (state.lives <= 0) { finish('predator'); return; }
          let best: [number, number] | null = null; for (const ep of endpoints(f.feet.x, f.feet.z)) if (!best || ep[1] < best[1]) best = ep;
          placePair(best![0]); state.phase = 'ready'; state.phaseT = tune.ready_pause;
        }
        return;
      }
      readHuman(state.player); cpuThink(state.cpu, state.player, dt);
      updateRunner(p, dt); updateRunner(f, dt);
      updateTerrain(dt);
      updateCamera(dt);
      state.gap = Math.round(bodyGap(p, f) * 10) / 10; state.on = state.player.surf;
      if (state.gap <= 0 && sameSurface(p, f)) { // bodies touch, on the same surface
        state.lives--; state.catches++; state.phase = 'caught'; state.phaseT = tune.catch_pause;
        events.push({ t: state.t, type: 'catch', lives: state.lives });
        return;
      }
      state.timeLeft -= dt;
      if (state.timeLeft <= 0) { state.timeLeft = 0; finish('food'); }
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
    const run = still >= 0 ? still : Math.min(1, e.speed / 4);
    poseFigure(e.mesh, e.phase, run);
    if (e.ghost.visible) e.ghostMat.opacity = 0.45 * Math.max(0, e.ghostT / Math.max(0.01, tune.afterimage_time));
    const hgt = e.mesh.position.y + e.n.y * 0; // a soft shadow on the floor under the body
    e.blob.visible = true;
    e.blob.position.set(e.mesh.position.x + (e.surf === 'wall' ? e.n.x * e.h / 2 : 0), 0.02, e.mesh.position.z + (e.surf === 'wall' ? e.n.z * e.h / 2 : 0));
    e.blob.material.opacity = e.surf === 'floor' ? 1 : 0.5 - Math.min(0.2, hgt * 0.05);
    let glow = 0;
    if (state.phase === 'caught') { // the catch: a held beat, the predator flares, the food flickers
      const t = state.t * 30;
      if (e.role === 'predator') glow = 0.5 + 0.5 * Math.sin(t);
      else e.mesh.visible = Math.sin(t * 1.3) > -0.3;
    }
    e.mat.emissive.setRGB(glow * 0.7, glow * 0.05, glow * 0.03);
  }
}

// ---- HTML screens and the HUD -----------------------------------------------------------
const ui = { scene: '', clock: '', lives: -1, phase: '', diff: '', flash: -1 };
function drawUI(): void {
  if (ui.scene !== scene || ui.phase !== state.phase) {
    ui.scene = scene; ui.phase = state.phase;
    const on = (id: string, v: boolean) => $(id).classList.toggle('on', v);
    on('title', scene === 'title'); on('pause', scene === 'pause'); on('results', scene === 'results');
    on('labels', scene === 'figures');
    on('hud', scene === 'play' || scene === 'pause' || scene === 'results');
    on('intro', scene === 'play' && state.phase === 'intro');
    if (state.phase === 'intro') {
      const P = state.role === 'predator';
      $('introRole').innerHTML = P ? '당신은 <span class="pred">프레데터</span>입니다' : '당신은 <span class="food">푸드</span>입니다';
      $('introGoal').textContent = P ? `${fmtClock(tune.match_time)} 안에 푸드를 ${tune.lives}번 잡으세요` : `${fmtClock(tune.match_time)} 동안 잡히지 말고 버티세요`;
    }
    if (scene === 'results') {
      const won = state.winner === state.role, P = state.role === 'predator';
      $('resHead').textContent = won ? '승리!' : '패배';
      $('resHead').className = won ? 'food' : 'pred';
      $('resWhy').textContent = state.winner === 'food'
        ? (P ? '푸드가 끝까지 버텼습니다' : `${fmtClock(tune.match_time)}을 버텨 냈습니다`)
        : (P ? `푸드를 ${tune.lives}번 모두 잡았습니다` : `${tune.lives}번 모두 잡혔습니다`);
      const names: Record<Diff, string> = { easy: '쉬움', mid: '중간', hard: '어려움' };
      $('resStat').textContent = `역할: ${P ? '프레데터' : '푸드'} · 잡은/잡힌 횟수: ${state.catches} · 남은 시간: ${fmtClock(state.timeLeft)} · CPU: ${names[state.difficulty]}`;
    }
  }
  if (scene === 'play' || scene === 'pause' || scene === 'results') drawMap();
  const c = fmtClock(state.timeLeft);
  if (ui.clock !== c) { ui.clock = c; $('clock').textContent = c; }
  if (ui.lives !== state.lives) {
    ui.lives = state.lives;
    document.querySelectorAll('#lives .pip').forEach((p, i) => p.classList.toggle('full', i < state.lives));
  }
  if (ui.diff !== difficulty) {
    ui.diff = difficulty;
    document.querySelectorAll<HTMLButtonElement>('#diffs button').forEach(b => b.classList.toggle('sel', b.dataset.diff === difficulty));
  }
  const fl = scene === 'play' && state.phase === 'caught' ? Math.round(Math.min(1, state.phaseT / Math.max(0.01, tune.catch_pause) + 0.25) * 20) : 0;
  if (ui.flash !== fl) { ui.flash = fl; $('flash').style.opacity = String(fl / 20 * 0.8); }
}
document.querySelectorAll<HTMLButtonElement>('#diffs button').forEach(b => b.addEventListener('click', () => { if (isDiff(b.dataset.diff ?? null)) difficulty = b.dataset.diff as Diff; b.blur(); }));
$('startBtn').addEventListener('click', () => { if (scene === 'title') startMatch(); });
$('againBtn').addEventListener('click', () => { if (scene === 'results') startMatch(); });
$('resumeBtn').addEventListener('click', e => { if (scene === 'pause') scene = 'play'; (e.currentTarget as HTMLElement).blur(); });
$('quitBtn').addEventListener('click', e => { if (scene === 'pause') { reset(); scene = 'title'; } (e.currentTarget as HTMLElement).blur(); });
$('toTitleBtn').addEventListener('click', () => { if (scene === 'results') { reset(); scene = 'title'; } });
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
  const d = apart(me, them);
  if (me.role === 'predator' || d <= see) {
    let [tx, ty] = toMap(lerp(them, 'x'), lerp(them, 'z'));
    const k = Math.hypot(tx - R, ty - R), lim = R - px * 0.04;
    if (k > lim) { tx = R + (tx - R) * lim / k; ty = R + (ty - R) * lim / k; }
    g.fillStyle = them.role === 'food' ? '#ffffff' : '#ff2d22';
    g.beginPath(); g.arc(tx, ty, px * 0.035, 0, Math.PI * 2); g.fill();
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
  if (camera.fov !== tune.fov) { camera.fov = tune.fov; camera.updateProjectionMatrix(); }
  const see = sightOf(state.player.role); // the food sees less far
  if (fog.far !== see) { fog.far = see; fog.near = see * FOG_NEAR; }
  syncWorldMeshes();
  scenes[scene].draw(); drawUI(); renderer.render(scene3, camera);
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
reset();
last = clock.now();
if (manual) drawFrame();
else { requestAnimationFrame(frame); setInterval(timer, 50); }
