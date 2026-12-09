// The catch beat: the tentacles that reach out of the predator and wind round the food, and the
// short dark that follows. Only drawing reads this: the catch itself is the bodies touching
// (src/game/match.ts), and no tentacle exists outside the 'caught' phase. No browser in here.
// Design: design/game-brief.md, Features (the catch).

/** A point or direction in the world, in metres. */
export interface Pt { x: number; y: number; z: number }

/** Where the catch beat stands: each from 0 to 1. */
export interface Beat {
  /** How far the tentacles have reached from the predator toward the food. */
  reach: number;
  /** How far they have wound round the food once there. */
  wrap: number;
  /** How dark the screen is. */
  dark: number;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
/** Fast out of the predator, slowing as it gets there. */
const easeOut = (v: number): number => 1 - (1 - v) * (1 - v);

/**
 * The beat at a moment of the 'caught' phase. left is the phase's time still to run (state.phaseT),
 * total its whole length (catch_pause). The tentacles reach for reachShare of the time before the
 * dark, wind for the rest, and hold wound while the last fade seconds go dark: it ends wound.
 */
export function catchBeat(left: number, total: number, fade: number, reachShare: number): Beat {
  const elapsed = Math.max(0, total - left);
  const f = Math.max(0, Math.min(fade, total)), act = Math.max(1e-6, total - f);
  const r = Math.max(1e-6, act * reachShare), w = Math.max(1e-6, act - r);
  return {
    reach: easeOut(clamp01(elapsed / r)),
    wrap: easeOut(clamp01((elapsed - r) / w)),
    dark: f > 0 ? clamp01((elapsed - act) / f) : elapsed >= total ? 1 : 0,
  };
}

/** The dark lifting again: 1 at the moment it starts lifting, 0 once fade seconds have gone. */
export function darkLifting(elapsed: number, fade: number): number {
  return fade > 0 ? 1 - clamp01(elapsed / fade) : 0;
}

/** The bodies a tentacle goes between. up is each body's surface normal (unit): its head is that way. */
export interface Grab {
  /** The predator's feet and up. */
  from: Pt; fromUp: Pt;
  /** Height of the predator as drawn, in m. */
  fromH: number;
  /** The food's feet and up. */
  to: Pt; toUp: Pt;
  /** Height of the food as drawn, and the radius the coil winds at, in m. */
  toH: number; coilR: number;
  /** How high above the surface they stand on a loop may rise (the ceiling, less a margin), in m. */
  over: number;
  /** How far to either side of the line between them a loop may swing (the corridor's walls), in m. */
  side: number;
}

/** Points along a tentacle's reach (from its root) and along its coil. */
export const REACH_POINTS = 12;
export const COIL_POINTS = 10;
/** How many times a tentacle goes round the food when fully wound. */
export const COIL_TURNS = 1.2;
/** The lowest a loop's curve is pulled to above the surface they stand on, in m: it never dips under it. */
export const LOOP_FLOOR = 0.05;

const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Pt, b: Pt): Pt => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: Pt): Pt => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
/** Two unit directions at right angles to up and to each other. */
function sides(up: Pt): [Pt, Pt] {
  const any = Math.abs(up.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const a = norm(cross(up, any));
  return [a, cross(up, a)];
}

/**
 * Where strand i of n leaves the predator and meets the food: an angle round the line between
 * them (0 to one side, a quarter turn straight up, three quarters straight down) and the share of
 * each body's height it goes from and to. The strand that loops over the top grows from the head
 * and takes the food's head; the one that loops low grows from the feet and takes its feet.
 */
export function strandSlot(i: number, n: number): { ang: number; k: number } {
  const ang = Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2;
  return { ang, k: (Math.sin(ang) + 1) / 2 };
}

/**
 * Tentacle i of n at a point of the beat: the line of points from its root on the predator to
 * its tip. Each strand grows out of the predator's body (from the feet to the head, on the side
 * it swings to and a little behind), swings wide round the line between the two (over the top,
 * out to a side, or low along the surface), then comes in to the food. With reach below 1 the
 * tip is part way along that loop; at reach 1 it is at the food's side, and wrap carries it round
 * the food, each strand at its own height, so together the coils bind it from feet to head.
 */
export function tentaclePoints(i: number, n: number, g: Grab, reach: number, wrap: number): Pt[] {
  const { ang, k } = strandSlot(i, n);
  const f = frameOf(g), fup = norm(g.toUp), [fa, fb] = sides(fup);
  const swingUp = Math.sin(ang), swingSide = Math.cos(ang);
  // the root: at its share of the predator's height, on the side it swings to, a little behind
  const root = rootAt(g, f, k, swingSide);
  // where it meets the food: at its band's height, on its own side of the body
  const band = g.toH * (0.08 + 0.84 * k), coilAt = Math.atan2(swingSide, -1) + i * 0.7;
  const onCoil = (a: number, rise: number): Pt =>
    add(add(add(g.to, fup, band + rise), fa, Math.cos(a) * g.coilR), fb, Math.sin(a) * g.coilR);
  const bez = loopCurve(g, f, root, onCoil(coilAt, 0), swingUp, swingSide);
  const pts: Pt[] = [];
  const r = clamp01(reach);
  for (let j = 0; j <= REACH_POINTS; j++) pts.push(bez((j / REACH_POINTS) * r));
  if (r >= 1 && wrap > 0) {
    // each coil climbs through its own share of the body, so the stack has no bare gaps
    const turn = clamp01(wrap) * COIL_TURNS * Math.PI * 2, dir = i % 2 ? -1 : 1, climb = g.toH * 0.84 / Math.max(1, n);
    for (let j = 1; j <= COIL_POINTS; j++) {
      const s = j / COIL_POINTS;
      pts.push(onCoil(coilAt + dir * turn * s, (k >= 0.5 ? -1 : 1) * climb * s * clamp01(wrap)));
    }
  }
  return pts;
}

/** The snatching tentacle's line: its points from the root to the tip, and where the tip is. */
export interface Snatch {
  pts: Pt[];
  /** The tip: where the baton is once it has been taken (reach 1). */
  tip: Pt;
  /** True once the tip has the baton: from the end of the reach on. */
  holds: boolean;
}

/**
 * The extra tentacle that takes the thief's baton. It grows out of the predator's chest and
 * loops out to the baton's side the way the others do, reaching the hand as they reach the body.
 * There it closes on the baton, and through the wind it draws back along its own loop by pull of
 * the way (0 leaves it at the hand, 1 takes it all the way home), carrying the baton with it.
 */
export function snatchPoints(g: Grab, hand: Pt, reach: number, wrap: number, pull: number): Snatch {
  const f = frameOf(g);
  // which side of the line between them the hand is on: the loop swings out that way, and up
  const side = dot(sub(hand, g.to), f.across) >= 0 ? 1 : -1;
  const swingUp = 0.45, swingSide = side * Math.sqrt(1 - swingUp * swingUp);
  const root = rootAt(g, f, 0.62, swingSide);
  const bez = loopCurve(g, f, root, hand, swingUp, swingSide);
  const r = clamp01(reach), holds = r >= 1;
  const end = holds ? 1 - clamp01(pull) * clamp01(wrap) : r;
  const pts: Pt[] = [];
  for (let j = 0; j <= REACH_POINTS; j++) pts.push(bez((j / REACH_POINTS) * end));
  return { pts, tip: pts[pts.length - 1], holds };
}

/** The line from the predator to the food, flat along the surface they share, and its sideways. */
interface Frame { up: Pt; d: Pt; across: Pt; gap: number }
function frameOf(g: Grab): Frame {
  const up = norm(g.fromUp);
  let d = sub(g.to, g.from); d = sub(d, { x: up.x * dot(d, up), y: up.y * dot(d, up), z: up.z * dot(d, up) });
  const gap = Math.hypot(d.x, d.y, d.z);
  d = gap > 1e-6 ? norm(d) : sides(up)[0];
  return { up, d, across: cross(up, d), gap };
}
/** A root on the predator at share k of its height, on the side it swings to, a little behind. */
function rootAt(g: Grab, f: Frame, k: number, swingSide: number): Pt {
  return add(add(add(g.from, f.up, g.fromH * (0.06 + 0.88 * k)), f.across, swingSide * 0.2), f.d, -0.12);
}
/**
 * The loop from root to meet: two pulls out to its side of the line, the first behind the
 * predator, the second past the target, so the strand bows wide and comes round into it from out
 * there, kept above the floor and under the ceiling. s from 0 (root) to 1 (meet).
 */
function loopCurve(g: Grab, f: Frame, root: Pt, meet: Pt, swingUp: number, swingSide: number): (s: number) => Pt {
  const size = Math.max(f.gap, g.fromH * 0.6) * 0.9;
  const pull = (from: Pt, back: number, mul: number): Pt => {
    const c = add(add(add(from, f.d, back * size), f.across, Math.max(-g.side, Math.min(g.side, swingSide * size * mul))), f.up, swingUp * size * mul);
    const h = dot(sub(c, g.from), f.up), keep = Math.max(LOOP_FLOOR, Math.min(g.over, h)); // within the floor and the ceiling
    return add(c, f.up, keep - h);
  };
  const c1 = pull(root, -0.35, 1.1), c2 = pull(meet, 0.25, 0.9);
  return (s: number): Pt => {
    const u = 1 - s, a = u * u * u, b = 3 * u * u * s, c = 3 * u * s * s, e = s * s * s;
    return {
      x: a * root.x + b * c1.x + c * c2.x + e * meet.x,
      y: a * root.y + b * c1.y + c * c2.y + e * meet.y,
      z: a * root.z + b * c1.z + c * c2.z + e * meet.z,
    };
  };
}
