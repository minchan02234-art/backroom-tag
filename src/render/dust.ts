// A small puff of dust where a runner lands on a wall: soft specks that burst out along the wall,
// drift a little off it, slow, sink and fade. Drawing only: the rules never see it. Each puff's
// spread comes from a counter, not Math.random, so a replay draws the same dust.
import * as THREE from 'three';

/** The puff's values, read at each burst and step (from data/config.json through tune). */
export interface DustLook { dust_count: number; dust_speed: number; dust_time: number; dust_size: number }

const MAX = 96;
function hash(n: number): number { const s = Math.sin(n * 91.7) * 43758.5453; return s - Math.floor(s); }

/** A pool of dust specks drawn as one THREE.Points. */
export class Dust {
  /** Add this to the scene. */
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private vel = new Float32Array(MAX * 3);
  private age = new Float32Array(MAX).fill(1);
  private life = new Float32Array(MAX).fill(1);
  private next = 0;
  private seed = 0;
  private _t = new THREE.Vector3();
  private _b = new THREE.Vector3();

  constructor(private look: DustLook, patch: (m: THREE.PointsMaterial) => THREE.PointsMaterial) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d')!, r = x.createRadialGradient(16, 16, 0, 16, 16, 15);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = r; x.fillRect(0, 0, 32, 32);
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const mat = patch(new THREE.PointsMaterial({
      size: look.dust_size, map, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true,
    }));
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
  }

  /** A puff at `at` on a surface whose outward normal is n. */
  burst(at: THREE.Vector3, n: THREE.Vector3): void {
    const t = this._t.set(0, 1, 0).cross(n); // along the wall, level
    if (t.lengthSq() < 1e-4) t.set(1, 0, 0); t.normalize();
    const b = this._b.crossVectors(n, t).normalize(); // up the wall
    const count = Math.min(MAX, Math.round(this.look.dust_count));
    for (let i = 0; i < count; i++) {
      const s = ++this.seed, k = this.next; this.next = (this.next + 1) % MAX;
      const a = hash(s * 1.3) * Math.PI * 2, sp = this.look.dust_speed * (0.4 + hash(s * 2.7) * 0.8);
      const out = this.look.dust_speed * (0.15 + hash(s * 4.1) * 0.35), up = 0.3 + hash(s * 6.3) * 1.2; // from the feet up the body
      this.pos[k * 3] = at.x + n.x * 0.05 + b.x * up; this.pos[k * 3 + 1] = at.y + n.y * 0.05 + b.y * up; this.pos[k * 3 + 2] = at.z + n.z * 0.05 + b.z * up;
      const ct = Math.cos(a) * sp, cb = Math.sin(a) * sp;
      this.vel[k * 3] = t.x * ct + b.x * cb + n.x * out;
      this.vel[k * 3 + 1] = t.y * ct + b.y * cb + n.y * out;
      this.vel[k * 3 + 2] = t.z * ct + b.z * cb + n.z * out;
      this.age[k] = 0; this.life[k] = this.look.dust_time * (0.6 + hash(s * 8.9) * 0.6);
    }
  }

  /** Moves the specks on by dt seconds. */
  step(dt: number): void {
    const drag = Math.exp(-3.2 * dt);
    for (let k = 0; k < MAX; k++) {
      this.age[k] += dt;
      const f = Math.min(1, this.age[k] / this.life[k]);
      this.vel[k * 3] *= drag; this.vel[k * 3 + 1] = this.vel[k * 3 + 1] * drag - 0.5 * dt; this.vel[k * 3 + 2] *= drag;
      this.pos[k * 3] += this.vel[k * 3] * dt; this.pos[k * 3 + 1] += this.vel[k * 3 + 1] * dt; this.pos[k * 3 + 2] += this.vel[k * 3 + 2] * dt;
      this.col[k * 4] = 0.78; this.col[k * 4 + 1] = 0.71; this.col[k * 4 + 2] = 0.52; // old plaster dust
      this.col[k * 4 + 3] = f >= 1 ? 0 : 0.55 * Math.min(1, f * 8) * (1 - f) ** 1.4;
    }
    (this.points.material as THREE.PointsMaterial).size = this.look.dust_size;
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }

  /** Clears every speck (a new match). */
  clear(): void { this.age.fill(1); this.life.fill(1); for (let k = 0; k < MAX; k++) this.col[k * 4 + 3] = 0; this.points.geometry.attributes.color.needsUpdate = true; }
}
