// Vitest: where the lobby poster sits in windows of every shape (src/ui/poster.ts).
import { describe, expect, it } from 'vitest';
import { MENU_UNITS, POSTER_KEEP, POSTER_LANE, POSTER_SIZE, posterFit, posterLane } from '../../src/ui/poster';

/** Windows from a phone held upright to a super-wide monitor, in CSS pixels. */
const WINDOWS: [string, number, number][] = [
  ['phone upright', 390, 844], ['tablet upright', 768, 1024], ['square', 900, 900], ['4:3', 1024, 768],
  ['laptop 16:10', 1440, 900], ['16:9', 1280, 720], ['full HD', 1920, 1080], ['21:9', 2560, 1080], ['32:9', 3840, 1080],
  ['short and wide', 1600, 400], ['tiny', 320, 240],
];
const EPS = 1e-6;

describe('the lobby poster', () => {
  for (const [name, vw, vh] of WINDOWS) {
    it(`keeps both runners whole in a ${name} window (${vw} x ${vh})`, () => {
      // Act
      const b = posterFit(vw, vh);
      // Assert: the kept part of the picture lies inside the window
      const kx0 = b.x + POSTER_KEEP.x * b.w, kx1 = kx0 + POSTER_KEEP.w * b.w;
      const ky0 = b.y + POSTER_KEEP.y * b.h, ky1 = ky0 + POSTER_KEEP.h * b.h;
      expect(kx0).toBeGreaterThanOrEqual(-EPS); expect(kx1).toBeLessThanOrEqual(vw + EPS);
      expect(ky0).toBeGreaterThanOrEqual(-EPS); expect(ky1).toBeLessThanOrEqual(vh + EPS);
    });

    it(`keeps the picture's shape in a ${name} window`, () => {
      const b = posterFit(vw, vh);
      expect(b.w / b.h).toBeCloseTo(POSTER_SIZE.w / POSTER_SIZE.h, 9);
    });
  }

  it('fills a window of the picture\'s own shape exactly', () => {
    const b = posterFit(POSTER_SIZE.w / 2, POSTER_SIZE.h / 2);
    expect(b).toEqual({ x: 0, y: 0, w: POSTER_SIZE.w / 2, h: POSTER_SIZE.h / 2 });
  });

  it('fills the whole of a 16:9 window and of a laptop\'s 16:10, leaving no edge bare', () => {
    for (const [vw, vh] of [[1280, 720], [1440, 900], [1920, 1080]]) {
      const b = posterFit(vw, vh);
      expect(b.x).toBeLessThanOrEqual(EPS); expect(b.y).toBeLessThanOrEqual(EPS);
      expect(b.x + b.w).toBeGreaterThanOrEqual(vw - EPS); expect(b.y + b.h).toBeGreaterThanOrEqual(vh - EPS);
    }
  });

  it('draws smaller than the window, centred, only when filling it would cut a runner', () => {
    // Arrange: a phone upright, far narrower than the picture
    const vw = 390, vh = 844;
    // Act
    const b = posterFit(vw, vh);
    // Assert: the kept part spans the width, and the picture sits in the middle top to bottom
    expect(POSTER_KEEP.w * b.w).toBeCloseTo(vw, 6);
    expect(b.h).toBeLessThan(vh);
    expect(b.y).toBeCloseTo((vh - b.h) / 2, 6);
  });

  it('never scales the picture up past filling the window', () => {
    for (const [, vw, vh] of WINDOWS) {
      const b = posterFit(vw, vh), cover = Math.max(vw / POSTER_SIZE.w, vh / POSTER_SIZE.h);
      expect(b.w).toBeLessThanOrEqual(POSTER_SIZE.w * cover + EPS);
    }
  });
});

describe('the lobby menu in the poster\'s corridor', () => {
  for (const [name, vw, vh] of WINDOWS) {
    it(`stands between the two runners, no wider than the corridor nor taller than a ${name} window (${vw} x ${vh})`, () => {
      // Act
      const b = posterFit(vw, vh), lane = posterLane(vw, vh);
      // Assert: the menu's two edges lie inside the corridor, and a hundred units fit the window's height
      const left = lane.centre - lane.unit * MENU_UNITS / 2, right = lane.centre + lane.unit * MENU_UNITS / 2;
      expect(left).toBeGreaterThanOrEqual(b.x + POSTER_LANE.x * b.w - EPS);
      expect(right).toBeLessThanOrEqual(b.x + (POSTER_LANE.x + POSTER_LANE.w) * b.w + EPS);
      expect(lane.unit * 100).toBeLessThanOrEqual(vh + EPS);
    });
  }

  it('keeps the corridor inside the part of the picture that always shows', () => {
    expect(POSTER_LANE.x).toBeGreaterThan(POSTER_KEEP.x);
    expect(POSTER_LANE.x + POSTER_LANE.w).toBeLessThan(POSTER_KEEP.x + POSTER_KEEP.w);
  });
});
