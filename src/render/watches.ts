// The pocket watches as drawn: a golden watch that floats off its surface, turns slowly and
// glows, and, eaten, runs its hands backward fast as it shrinks away. The rules are in
// src/game/watch.ts; nothing here changes play. Sizes and speeds are watch_* values of
// data/config.json. Design: design/game-brief.md, Features (회중시계).
import * as THREE from 'three';
import type { Watch } from '../game/watch';

/** The values the drawing reads, live (src/config.ts tune). */
export interface WatchLook {
  watch_hover: number; watch_size: number; watch_spin: number; watch_glow: number; watch_eat_time: number;
}

interface Model { root: THREE.Group; hands: THREE.Group[]; halo: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> }
interface Vanish { model: Model; x: number; y: number; z: number; nx: number; ny: number; nz: number; turn: number; age: number }

const UP = new THREE.Vector3(0, 1, 0), _n = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Quaternion();
/** Watches that can be vanishing at once: one is eaten at a time, so a few is plenty. */
const VANISHING = 4;
/** Turns the hands run backward while a watch vanishes. */
const REWIND_TURNS = 5;

/** Every pocket watch on screen: the ones out now, and the ones just eaten. */
export class Watches {
  /** Add this to the scene. */
  readonly group = new THREE.Group();
  private readonly live: Model[] = [];
  private readonly spare: Model[] = [];
  private readonly gone: Vanish[] = [];

  /**
   * max: the most watches that can be out (watch_max's top); look: the live tuning values;
   * wrap: gives each material the room's grade (the lamps' 'glow' kind: lit by nothing, so it
   * shows in the dark between lamps, and the fog still takes it).
   */
  constructor(max: number, private readonly look: WatchLook, wrap: <M extends THREE.Material>(m: M) => M) {
    const mat = (color: number): THREE.MeshBasicMaterial => wrap(new THREE.MeshBasicMaterial({ color }));
    const gold = mat(0xe2ad24), bright = mat(0xffd95a), dial = mat(0xfff6d6), dark = mat(0x3a2a08);
    const glow = new THREE.CanvasTexture(haloCanvas()); glow.colorSpace = THREE.SRGBColorSpace;
    const halo = (): Model['halo'] => new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    const build = (): Model => { // a watch of radius 1: its crown along +y, its two dials facing +z and -z
      const root = new THREE.Group(), hands: THREE.Group[] = [];
      const body = new THREE.CylinderGeometry(1, 1, 0.28, 24); body.rotateX(Math.PI / 2);
      root.add(new THREE.Mesh(body, gold), new THREE.Mesh(new THREE.TorusGeometry(1, 0.1, 6, 24), bright));
      for (const side of [1, -1]) {
        const face = new THREE.Mesh(new THREE.CircleGeometry(0.86, 24), dial);
        face.position.z = side * 0.145; if (side < 0) face.rotation.y = Math.PI;
        const pair = new THREE.Group(); pair.position.z = side * 0.16;
        const long = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.72, 0.02), dark); long.position.y = 0.3;
        const short = new THREE.Group(), bar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.46, 0.02), dark);
        bar.position.y = 0.19; short.add(bar); short.rotation.z = -2.2 * side;
        pair.add(long, short); hands.push(pair);
        root.add(face, pair);
      }
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.24, 8), gold); crown.position.y = 1.1;
      const bow = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.05, 6, 12), bright); bow.position.y = 1.4;
      root.add(crown, bow);
      const h = halo();
      root.visible = h.visible = false;
      this.group.add(root, h);
      return { root, hands, halo: h };
    };
    for (let i = 0; i < max; i++) this.live.push(build());
    for (let i = 0; i < VANISHING; i++) this.spare.push(build());
  }

  /** Places one model: at (x, y, z) off its surface, turned by turn about the normal, its hands at angle. */
  private pose(m: Model, x: number, y: number, z: number, nx: number, ny: number, nz: number, lift: number, turn: number, hands: number, size: number, glow: number, cam: THREE.Quaternion): void {
    m.root.visible = true;
    m.root.position.set(x + nx * lift, y + ny * lift, z + nz * lift);
    m.root.quaternion.copy(_q.setFromUnitVectors(UP, _n.set(nx, ny, nz))).multiply(_s.setFromAxisAngle(UP, turn));
    m.root.scale.setScalar(size);
    m.hands[0].rotation.z = hands; m.hands[1].rotation.z = -hands; // the far dial shows the same time from its own side
    m.halo.visible = glow > 0.001 && size > 0.001;
    m.halo.position.copy(m.root.position); m.halo.quaternion.copy(cam); m.halo.scale.setScalar(size * 7);
    m.halo.material.opacity = glow;
  }

  /**
   * Draws the watches out now and the ones vanishing. time is the match's own clock in seconds
   * (the slow turn and the bob run on it); cam is the camera's turn, so each glow faces the view.
   */
  sync(ws: readonly Watch[], time: number, cam: THREE.Quaternion): void {
    const k = this.look, spin = k.watch_spin * Math.PI / 180;
    this.live.forEach((m, i) => {
      const w = ws[i];
      if (!w) { m.root.visible = m.halo.visible = false; return; }
      const bob = Math.sin(time * 2 + w.id) * 0.05;
      this.pose(m, w.x, w.y, w.z, w.nx, w.ny, w.nz, k.watch_hover + bob, spin * time + w.id, -time * 0.6, k.watch_size, k.watch_glow, cam);
    });
    for (const v of this.gone) { // eaten: the hands race backward, the watch spins up, shrinks and lifts away
      const a = Math.min(1, v.age / Math.max(0.01, k.watch_eat_time)), left = 1 - a;
      this.pose(v.model, v.x, v.y, v.z, v.nx, v.ny, v.nz, k.watch_hover + a * 0.35, v.turn + a * a * 9, a * REWIND_TURNS * Math.PI * 2,
        k.watch_size * left * (1 + 0.5 * Math.sin(a * Math.PI)), k.watch_glow * left + 0.4 * Math.sin(a * Math.PI), cam);
    }
  }

  /** A watch was eaten at time (the match's clock, as sync gets it): it vanishes from where it turned. */
  eat(w: Watch, time: number): void {
    const model = this.spare.pop() ?? this.gone.shift()?.model;
    if (!model) return;
    this.gone.push({ model, x: w.x, y: w.y, z: w.z, nx: w.nx, ny: w.ny, nz: w.nz, turn: this.look.watch_spin * Math.PI / 180 * time + w.id, age: 0 });
  }

  /** Moves the vanishing ones on by dt seconds. */
  step(dt: number): void {
    for (let i = this.gone.length - 1; i >= 0; i--) {
      const v = this.gone[i];
      v.age += dt;
      if (v.age < this.look.watch_eat_time) continue;
      v.model.root.visible = v.model.halo.visible = false;
      this.spare.push(v.model); this.gone.splice(i, 1);
    }
  }

  /** How many are vanishing now (a check reads it). */
  get vanishing(): number { return this.gone.length; }

  /** Drops every vanishing watch (a new match). */
  clear(): void {
    for (const v of this.gone) { v.model.root.visible = v.model.halo.visible = false; this.spare.push(v.model); }
    this.gone.length = 0;
  }
}

/** A soft round golden glow, bright in the middle and gone at the rim. */
function haloCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255, 214, 90, 0.75)'); r.addColorStop(0.35, 'rgba(255, 190, 50, 0.28)'); r.addColorStop(1, 'rgba(255, 170, 30, 0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return c;
}
