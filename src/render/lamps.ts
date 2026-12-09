// The backrooms light: every ceiling panel is a real light on the floor, walls and runners.
// Hundreds of lamps are too many for three.js lights, so the materials are patched to light
// themselves from the map: each pixel finds the lamps in the 3 x 3 cells round it (the map's
// lamp layout, read from a small texture of which ways are open) and adds each one's light,
// with soft per-lamp shadows of the two runners on the floor, a soft darkening of the floor
// and ceiling round the pillars and walls, and a faded yellow grade. The black fog is
// three.js's own and comes after all of it, so everything sinks into it as before.
import * as THREE from 'three';

/** What a patched material draws: the room (with contact darkening and runner shadows), a runner, or a lamp panel or after-image (grade only). */
export type LampKind = 'room' | 'figure' | 'glow';

/** The look's values, read each frame (from data/config.json through tune). */
export interface LampLook {
  lamp_intensity: number; lamp_reach: number; ambient_light: number;
  lamp_shadow: number; contact_shadow: number; color_fade: number;
}

/** What the lamp layout needs of the map. */
export interface LampMap { cell: number; cw: number; H: number }

const GLSL_COMMON = /* glsl */`
uniform sampler2D uCells;
uniform vec2 uOrigin;
uniform vec2 uSize;
uniform float uCell, uCw, uLampY, uLampI, uReach, uAmbient, uShadow, uContact, uFade;
uniform vec3 uLampColor;
uniform vec4 uRunner[2];
varying vec3 vLampPos;
vec2 lampOpen(ivec2 c) {
  ivec2 t = c - ivec2(uOrigin);
  if (t.x < 0 || t.y < 0 || t.x >= int(uSize.x) || t.y >= int(uSize.y)) return vec2(0.0);
  return texelFetch(uCells, t, 0).rg;
}
float lampOne(vec3 P, vec3 N, vec2 at) {
  vec3 L = vec3(at.x, uLampY, at.y) - P;
  float d = max(length(L), 1e-3);
  float nl = clamp((dot(N, L / d) + 0.25) / 1.25, 0.0, 1.0);
  float fall = smoothstep(uReach * 3.4, uReach * 2.2, d) / (1.0 + d * d / (uReach * uReach));
  float sh = 1.0;
#ifdef LAMP_ROOM
  if (N.y > 0.5) for (int k = 0; k < 2; k++) {
    vec4 r = uRunner[k]; // x, height of the body's middle, z, radius (0: none)
    if (r.w <= 0.0 || r.y >= uLampY - 0.05) continue;
    float s = (uLampY - P.y) / (uLampY - r.y);
    vec2 hit = at + (r.xz - at) * s;
    float rad = r.w * s;
    sh *= 1.0 - uShadow * (1.0 - smoothstep(rad * 0.3, rad * 1.4, distance(P.xz, hit)));
  }
#endif
  return nl * fall * sh;
}
float boxDist(vec2 p, vec2 lo, vec2 hi) { return length(max(max(lo - p, p - hi), 0.0)); }
vec3 lampGrade(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, l * vec3(1.08, 0.95, 0.64), uFade);
  return c / (1.0 + c * 0.18) * 1.18;
}
`;

const GLSL_LIGHT = /* glsl */`
{
#ifdef LAMP_LIT
  vec3 P = vLampPos;
  vec3 N = normalize(cross(dFdx(P), dFdy(P)));
  float sum = 0.0, dmin = 1e3;
  ivec2 c0 = ivec2(floor(P.xz / uCell));
  float mid = uCw + (uCell - uCw) * 0.5;
  for (int dj = -1; dj <= 1; dj++) for (int di = -1; di <= 1; di++) {
    ivec2 c = c0 + ivec2(di, dj);
    vec2 o = vec2(c) * uCell;
    vec2 op = lampOpen(c);
    sum += lampOne(P, N, o + vec2(uCw * 0.5));
    if (op.x > 0.5) sum += lampOne(P, N, o + vec2(mid, uCw * 0.5));
    if (op.y > 0.5) sum += lampOne(P, N, o + vec2(uCw * 0.5, mid));
#ifdef LAMP_ROOM
    dmin = min(dmin, boxDist(P.xz, o + uCw, o + uCell));
    if (op.x < 0.5) dmin = min(dmin, boxDist(P.xz, o + vec2(uCw, 0.0), o + vec2(uCell, uCw)));
    if (op.y < 0.5) dmin = min(dmin, boxDist(P.xz, o + vec2(0.0, uCw), o + vec2(uCw, uCell)));
#endif
  }
  float ao = 1.0;
#ifdef LAMP_ROOM
  if (abs(N.y) > 0.5) ao = mix(1.0 - uContact, 1.0, smoothstep(0.0, 1.4, dmin));
  else ao = mix(1.0 - uContact * 0.7, 1.0, smoothstep(0.0, 0.8, P.y));
#endif
  outgoingLight = diffuseColor.rgb * (uAmbient + uLampColor * uLampI * sum) * ao + totalEmissiveRadiance;
#endif
  outgoingLight = lampGrade(outgoingLight);
}
`;

const GLSL_VERTEX = /* glsl */`
{
  vec4 lampP = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  lampP = instanceMatrix * lampP;
#endif
  vLampPos = (modelMatrix * lampP).xyz;
}
`;

/** The lamp light shared by every patched material: one set of uniforms, filled by the game. */
export class Lamps {
  private tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  /** The shader's uniforms; every patched material holds these same objects. */
  readonly uniforms = {
    uCells: { value: this.tex as THREE.Texture },
    uOrigin: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector2(1, 1) },
    uCell: { value: 8 }, uCw: { value: 4 }, uLampY: { value: 2.95 },
    uLampI: { value: 1.8 }, uReach: { value: 2.2 }, uAmbient: { value: 0.22 },
    uShadow: { value: 0.8 }, uContact: { value: 0.45 }, uFade: { value: 0.35 },
    uLampColor: { value: new THREE.Color(1, 0.95, 0.8) },
    uRunner: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  };

  /** Patches a material to be lit by the lamps (or only graded, for 'glow'). */
  apply<M extends THREE.Material>(mat: M, kind: LampKind): M {
    mat.defines = { ...mat.defines, ...(kind !== 'glow' ? { LAMP_LIT: '' } : {}), ...(kind === 'room' ? { LAMP_ROOM: '' } : {}) };
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLampPos;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n' + GLSL_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + GLSL_COMMON)
        .replace('#include <opaque_fragment>', GLSL_LIGHT + '#include <opaque_fragment>');
    };
    mat.customProgramCacheKey = () => 'lamps-' + kind;
    return mat;
  }

  /**
   * Writes which ways are open in the side x side cells from (i0, j0): the lamps hang over
   * every crossing and over each open way between two, as the map draws them.
   */
  fill(map: LampMap, i0: number, j0: number, side: number, isOpen: (h: boolean, i: number, j: number) => boolean): void {
    if (this.tex.image.width !== side) {
      this.tex.dispose();
      this.tex = new THREE.DataTexture(new Uint8Array(side * side * 4), side, side);
      this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
      this.uniforms.uCells.value = this.tex;
    }
    const px = this.tex.image.data as Uint8Array;
    for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) {
      const k = (b * side + a) * 4;
      px[k] = isOpen(true, i0 + a, j0 + b) ? 255 : 0;
      px[k + 1] = isOpen(false, i0 + a, j0 + b) ? 255 : 0;
      px[k + 2] = 0; px[k + 3] = 255;
    }
    this.tex.needsUpdate = true;
    const u = this.uniforms;
    u.uOrigin.value.set(i0, j0); u.uSize.value.set(side, side);
    u.uCell.value = map.cell; u.uCw.value = map.cw; u.uLampY.value = map.H - 0.05;
  }

  /** Sets runner k's shadow: the middle of its body and its radius (radius 0: no shadow). */
  runner(k: number, x: number, y: number, z: number, radius: number): void {
    this.uniforms.uRunner.value[k].set(x, y, z, radius);
  }

  /** Takes the look's values (called each frame, so the tweak panel moves them live). */
  look(t: LampLook): void {
    const u = this.uniforms;
    u.uLampI.value = t.lamp_intensity; u.uReach.value = t.lamp_reach; u.uAmbient.value = t.ambient_light;
    u.uShadow.value = t.lamp_shadow; u.uContact.value = t.contact_shadow; u.uFade.value = t.color_fade;
  }
}
