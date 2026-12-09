// Where the lobby's poster (assets/lobby/poster.webp) sits in a window of any size. No browser in here.
// Design: design/game-brief.md, Features (로비 배경).

/** A box in pixels. */
export interface Box { x: number; y: number; w: number; h: number }

/** The poster's own size in pixels. */
export const POSTER_SIZE = { w: 1672, h: 941 };

/**
 * The part of the poster that must always show, as shares of its width and height: from the red
 * police? peeking round the left pillar to the white thief's back foot, head tops to feet.
 */
export const POSTER_KEEP = { x: 0.13, y: 0.19, w: 0.77, h: 0.78 };

/**
 * Where to draw the poster in a vw x vh window. It fills the window keeping its shape (it is
 * cropped, never stretched), but never so far that the kept part is cut: past that point it is
 * drawn smaller and the window round it shows a blurred copy. When it is cropped, the crop is
 * centred on the kept part as far as the poster's edges allow.
 */
export function posterFit(vw: number, vh: number, img = POSTER_SIZE, keep = POSTER_KEEP): Box {
  const cover = Math.max(vw / img.w, vh / img.h);
  const fits = Math.min(vw / (img.w * keep.w), vh / (img.h * keep.h));
  const s = Math.min(cover, fits), w = img.w * s, h = img.h * s;
  const place = (view: number, size: number, k0: number, kSize: number): number => {
    if (size <= view) return (view - size) / 2;
    const centred = view / 2 - (k0 + kSize / 2) * size;
    return Math.min(0, Math.max(view - size, centred));
  };
  return { x: place(vw, w, keep.x, keep.w), y: place(vh, h, keep.y, keep.h), w, h };
}

/**
 * The empty corridor between the two runners, as shares of the poster's width: right of the police?'s
 * elbow, left of the thief's leading arm. The lobby's menu stands in it.
 */
export const POSTER_LANE = { x: 0.25, w: 0.40 };

/** The lobby menu's width as a count of its own units (index.html, #title --menu-w). */
export const MENU_UNITS = 76;

/**
 * Where the lobby's menu stands in a vw x vh window: the centre of the poster's corridor, and the
 * menu's unit in pixels, a hundredth of the window's height or less so the menu is never wider than
 * the corridor nor taller than the window.
 */
export function posterLane(vw: number, vh: number, box: Box = posterFit(vw, vh), lane = POSTER_LANE): { centre: number; unit: number } {
  const w = lane.w * box.w;
  return { centre: box.x + lane.x * box.w + w / 2, unit: Math.min(vh / 100, w / MENU_UNITS) };
}
