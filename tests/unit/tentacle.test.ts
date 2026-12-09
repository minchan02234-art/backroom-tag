// Vitest: the catch beat (src/game/tentacle.ts) and the 'caught' phase it is drawn in (src/game/match.ts).
import { describe, expect, it } from 'vitest';
import config from '../../data/config.json';
import { newMatch, stepMatch, type Tune } from '../../src/game/match';
import { STEP } from '../../src/game/rules';
import { COIL_POINTS, LOOP_FLOOR, REACH_POINTS, catchBeat, darkLifting, snatchPoints, strandSlot, tentaclePoints, type Grab, type Pt } from '../../src/game/tentacle';

/** The shipped tuning values, from data/config.json. */
function shipped(): Tune {
  const t: Record<string, number> = {};
  for (const [k, v] of Object.entries(config)) if (k !== 'seed') t[k] = (v as { value: number }).value;
  return t as Tune;
}
const TOTAL = config.catch_pause.value, FADE = config.catch_fade.value, SHARE = config.tentacle_reach_share.value;
const N = config.tentacle_count.value, PULL = config.tentacle_snatch_pull.value;

/** A predator and a food 1.2 m apart on the floor, both standing up. */
function floorGrab(): Grab {
  return {
    from: { x: 0, y: 0, z: 0 }, fromUp: { x: 0, y: 1, z: 0 }, fromH: 2.1,
    to: { x: 1.2, y: 0, z: 0 }, toUp: { x: 0, y: 1, z: 0 }, toH: 1.75, coilR: 0.3,
    over: config.ceiling_height.value - 0.2, side: config.corridor_width.value * 0.45,
  };
}
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A match in play with the predator put on the food's spot, so the next step is a catch. */
function aboutToCatch(t: Tune) {
  const m = newMatch({ tune: t, seed: 3, role: 'food', difficulty: 'mid', bothCpu: true });
  m.state.phase = 'run';
  const { predator: p, food: f } = m.state;
  p.feet.copy(f.feet); p.prev.copy(f.feet); p.surf = f.surf; p.n.copy(f.n);
  return m;
}

describe('the catch beat', () => {
  it('starts with no tentacle out and the screen clear', () => {
    expect(catchBeat(TOTAL, TOTAL, FADE, SHARE)).toEqual({ reach: 0, wrap: 0, dark: 0 });
  });

  it('reaches first, then winds, before any dark', () => {
    // Arrange: the moment the reach is done, and halfway through the wind
    const act = TOTAL - FADE, reachEnd = act * SHARE;
    // Act
    const reached = catchBeat(TOTAL - reachEnd, TOTAL, FADE, SHARE);
    const winding = catchBeat(TOTAL - (reachEnd + act) / 2, TOTAL, FADE, SHARE);
    // Assert
    expect(reached.reach).toBeCloseTo(1, 9); expect(reached.wrap).toBeCloseTo(0, 9);
    expect(winding.wrap).toBeGreaterThan(0); expect(winding.wrap).toBeLessThan(1); expect(winding.dark).toBe(0);
  });

  it('ends wound round the food with the screen fully dark', () => {
    const end = catchBeat(0, TOTAL, FADE, SHARE);
    expect(end).toEqual({ reach: 1, wrap: 1, dark: 1 });
  });

  it('goes dark over the last catch_fade seconds only, wound the whole time', () => {
    const before = catchBeat(FADE + 0.01, TOTAL, FADE, SHARE), during = catchBeat(FADE / 2, TOTAL, FADE, SHARE);
    expect(before.dark).toBe(0);
    expect(during.dark).toBeCloseTo(0.5, 9);
    expect(during.wrap).toBe(1);
  });

  it('follows a longer catch_pause: the same shape stretched', () => {
    const long = TOTAL * 2;
    expect(catchBeat(long / 2, long, FADE, SHARE).reach).toBe(1);
    expect(catchBeat(0, long, FADE, SHARE)).toEqual({ reach: 1, wrap: 1, dark: 1 });
  });

  it('lifts the dark again over catch_fade seconds', () => {
    expect(darkLifting(0, FADE)).toBe(1);
    expect(darkLifting(FADE / 2, FADE)).toBeCloseTo(0.5, 9);
    expect(darkLifting(FADE, FADE)).toBe(0);
    expect(darkLifting(0, 0)).toBe(0); // no fade set: never dark
  });
});

describe('a tentacle', () => {
  it('has no length before it reaches: every point is its root on the predator', () => {
    const pts = tentaclePoints(0, N, floorGrab(), 0, 0);
    expect(pts).toHaveLength(REACH_POINTS + 1);
    for (const q of pts) expect(dist(q, pts[0])).toBeCloseTo(0, 9);
  });

  it('grows out of the predator from its feet to its head, at the body', () => {
    // Arrange
    const g = floorGrab();
    // Act
    const roots = Array.from({ length: N }, (_, i) => tentaclePoints(i, N, g, 1, 1)[0]);
    // Assert: each root on the body, and between them they span most of its height
    for (const r of roots) expect(Math.hypot(r.x - g.from.x, r.z - g.from.z)).toBeLessThan(0.3);
    const ys = roots.map(r => r.y);
    expect(Math.min(...ys)).toBeLessThan(g.fromH * 0.2);
    expect(Math.max(...ys)).toBeGreaterThan(g.fromH * 0.8);
  });

  it('loops one strand over the top, from the predator\'s head to the food\'s', () => {
    // Arrange: the strand whose slot points straight up
    const g = floorGrab(), top = Array.from({ length: N }, (_, i) => i).find(i => strandSlot(i, N).k > 0.99)!;
    // Act
    const pts = tentaclePoints(top, N, g, 1, 0);
    // Assert: it starts at the head, rises above both heads on the way, and arrives at the food's head
    expect(pts[0].y).toBeGreaterThan(g.fromH * 0.85);
    expect(Math.max(...pts.map(q => q.y))).toBeGreaterThan(g.fromH + 0.2);
    expect(pts[pts.length - 1].y).toBeGreaterThan(g.toH * 0.85);
  });

  it('swings the strands out to different sides of the line between the bodies', () => {
    const g = floorGrab(), widest = (i: number): number => {
      const pts = tentaclePoints(i, N, g, 1, 0);
      return pts.reduce((m, q) => (Math.abs(q.z) > Math.abs(m) ? q.z : m), 0); // the line runs along x
    };
    const swings = Array.from({ length: N }, (_, i) => widest(i));
    expect(Math.min(...swings)).toBeLessThan(-0.5);
    expect(Math.max(...swings)).toBeGreaterThan(0.5);
  });

  it('keeps every loop above the floor, under the ceiling and inside the corridor', () => {
    const g = floorGrab();
    for (let i = 0; i < N; i++) for (const q of tentaclePoints(i, N, g, 1, 1)) {
      expect(q.y).toBeGreaterThanOrEqual(LOOP_FLOOR - 1e-9);
      expect(q.y).toBeLessThanOrEqual(g.over + 1e-9);
      expect(Math.abs(q.z)).toBeLessThanOrEqual(g.side + 1e-9);
    }
  });

  it('binds the food from its feet to its head between the strands', () => {
    const g = floorGrab(), ys: number[] = [];
    for (let i = 0; i < N; i++) for (const q of tentaclePoints(i, N, g, 1, 1).slice(REACH_POINTS + 1)) ys.push(q.y);
    expect(Math.min(...ys)).toBeLessThan(g.toH * 0.2);
    expect(Math.max(...ys)).toBeGreaterThan(g.toH * 0.8);
  });

  it('arrives at the food\'s side, coilR from its middle, once fully reached', () => {
    const g = floorGrab(), pts = tentaclePoints(2, N, g, 1, 0), tip = pts[pts.length - 1];
    expect(pts).toHaveLength(REACH_POINTS + 1);
    expect(Math.hypot(tip.x - g.to.x, tip.z - g.to.z)).toBeCloseTo(g.coilR, 6);
  });

  it('winds round the food at coilR, within the food\'s height, when wound', () => {
    const g = floorGrab();
    for (let i = 0; i < N; i++) {
      const coil = tentaclePoints(i, N, g, 1, 1).slice(REACH_POINTS + 1);
      expect(coil).toHaveLength(COIL_POINTS);
      for (const q of coil) {
        expect(Math.hypot(q.x - g.to.x, q.z - g.to.z)).toBeCloseTo(g.coilR, 6);
        expect(q.y).toBeGreaterThan(0); expect(q.y).toBeLessThan(g.toH);
      }
    }
  });

  it('winds round the food\'s own up on a wall, not the world\'s', () => {
    // Arrange: the food on a wall facing +x, its head that way
    const g: Grab = { ...floorGrab(), to: { x: 2, y: 1, z: 0 }, toUp: { x: 1, y: 0, z: 0 } };
    // Act
    const coil = tentaclePoints(1, N, g, 1, 1).slice(REACH_POINTS + 1);
    // Assert: every coil point is coilR from the line out of the wall through the food's feet
    for (const q of coil) {
      expect(Math.hypot(q.y - g.to.y, q.z - g.to.z)).toBeCloseTo(g.coilR, 6);
      expect(q.x).toBeGreaterThan(g.to.x);
    }
  });

  it('gives each of the tentacle_count strands its own root', () => {
    const g = floorGrab(), roots = Array.from({ length: N }, (_, i) => tentaclePoints(i, N, g, 1, 1)[0]);
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) expect(dist(roots[a], roots[b])).toBeGreaterThan(0.01);
  });
});

describe('the tentacle that takes the baton', () => {
  /** The thief's right hand, at waist height out to the +z side of the line between them. */
  const HAND: Pt = { x: 1.25, y: 0.95, z: 0.3 };

  it('is not out before the catch beat starts: its tip is its root on the police?', () => {
    const g = floorGrab(), sn = snatchPoints(g, HAND, 0, 0, PULL);
    expect(sn.holds).toBe(false);
    for (const q of sn.pts) expect(dist(q, sn.pts[0])).toBeCloseTo(0, 9);
    expect(sn.pts[0].y).toBeGreaterThan(g.fromH * 0.5);
    expect(sn.pts[0].y).toBeLessThan(g.fromH * 0.75);
  });

  it('leaves the baton in the hand while it is still reaching', () => {
    const sn = snatchPoints(floorGrab(), HAND, 0.6, 0, PULL);
    expect(sn.holds).toBe(false);
    expect(dist(sn.tip, HAND)).toBeGreaterThan(0.05);
  });

  it('closes on the baton exactly at the hand once fully reached', () => {
    const sn = snatchPoints(floorGrab(), HAND, 1, 0, PULL);
    expect(sn.holds).toBe(true);
    expect(dist(sn.tip, HAND)).toBeCloseTo(0, 9);
  });

  it('draws the baton back toward the police? through the wind, by tentacle_snatch_pull of the way', () => {
    // Arrange
    const g = floorGrab(), root = snatchPoints(g, HAND, 0, 0, PULL).pts[0];
    // Act
    const pulled = snatchPoints(g, HAND, 1, 1, PULL), stays = snatchPoints(g, HAND, 1, 1, 0);
    // Assert
    expect(pulled.holds).toBe(true);
    expect(dist(pulled.tip, root)).toBeLessThan(dist(HAND, root));
    expect(dist(stays.tip, HAND)).toBeCloseTo(0, 9); // no pull: it keeps the baton at the hand
  });

  it('loops out on the hand\'s side, and swaps sides with the hand', () => {
    const g = floorGrab(), other: Pt = { ...HAND, z: -HAND.z };
    const reachZ = (h: Pt): number[] => snatchPoints(g, h, 1, 0, PULL).pts.map(q => q.z);
    expect(Math.max(...reachZ(HAND))).toBeGreaterThan(0.5);
    expect(Math.min(...reachZ(other))).toBeLessThan(-0.5);
  });

  it('stays above the floor, under the ceiling and inside the corridor', () => {
    const g = floorGrab();
    for (const w of [0, 0.5, 1]) for (const q of snatchPoints(g, HAND, 1, w, PULL).pts) {
      expect(q.y).toBeGreaterThanOrEqual(LOOP_FLOOR - 1e-9);
      expect(q.y).toBeLessThanOrEqual(g.over + 1e-9);
      expect(Math.abs(q.z)).toBeLessThanOrEqual(g.side + 1e-9);
    }
  });

});

describe('the caught phase the tentacles are drawn in', () => {
  it('is still a catch only when the bodies touch: no catch from a gap', () => {
    // Arrange: the predator just out of reach of the food's body, on the same floor
    const t = shipped(), m = aboutToCatch(t), { predator: p, food: f } = m.state;
    p.feet.x += p.r + f.r + 0.3; p.prev.copy(p.feet);
    // Act
    stepMatch(m, STEP, () => { p.input.dir.set(0, 0, 0); f.input.dir.set(0, 0, 0); });
    // Assert
    expect(m.state.phase).toBe('run');
  });

  it('holds the clock for the whole catch_pause, then places the next life', () => {
    // Arrange
    const t = shipped(), m = aboutToCatch(t), drive = (): void => {};
    stepMatch(m, STEP, drive);
    expect(m.state.phase).toBe('caught');
    const clock = m.state.timeLeft;
    // Act: step through all but the last moment of the beat
    const steps = Math.round(t.catch_pause / STEP);
    for (let i = 0; i < steps - 1; i++) stepMatch(m, STEP, drive);
    // Assert
    expect(m.state.phase).toBe('caught');
    expect(m.state.timeLeft).toBe(clock);
    for (let i = 0; i < 2; i++) stepMatch(m, STEP, drive);
    expect(m.state.phase).toBe('ready');
    expect(m.state.timeLeft).toBe(clock);
  });

  it('plays the same beat after the last catch, and only then ends the match', () => {
    // Arrange: one life left, so this catch is the last
    const t: Tune = { ...shipped(), lives: 1 }, m = aboutToCatch(t), drive = (): void => {};
    // Act
    stepMatch(m, STEP, drive);
    // Assert
    expect(m.state.phase).toBe('caught');
    expect(m.state.lives).toBe(0);
    for (let i = 0; i < Math.round(t.catch_pause / STEP) - 1; i++) stepMatch(m, STEP, drive);
    expect(m.state.phase).toBe('caught');
    for (let i = 0; i < 2; i++) stepMatch(m, STEP, drive);
    expect(m.state.phase).toBe('done');
    expect(m.state.winner).toBe('predator');
  });
});
