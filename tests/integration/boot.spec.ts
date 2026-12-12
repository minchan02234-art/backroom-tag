// Playwright: the single-file build opened from disk, driven through the
// game-state hook (src/hook.ts). npm run smoke runs only the @boot test.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const config = JSON.parse(readFileSync('data/config.json', 'utf8'));
const build = (query: string): string => `${pathToFileURL(resolve('dist-single/index.html')).href}?${query}`;

/** Opens the build and collects every page error and console error. */
async function open(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(build(query));
  await expect.poll(() => page.evaluate(() => typeof window.game?.step)).toBe('function');
  return errors;
}

interface Body { feet: { x: number; y: number; z: number }; surf: string }
interface Seen { scene: string; phase: string; role: string; timeLeft: number; lives: number; on: string; player: Body }

/** Steps from the press of Enter until play: the role call and the 3, 2, 1, plus a few. */
const TO_PLAY = Math.ceil((config.role_intro.value + config.countdown.value) * 60) + 4;

test('boots to the title screen with no errors @boot', async ({ page }) => {
  const errors = await open(page, 'manual=1&render=cheap');
  expect(await page.evaluate(() => window.game!.scene)).toBe('title');
  const size = await page.locator('#stage canvas').boundingBox();
  expect(size && size.width > 0 && size.height > 0).toBe(true);
  await expect(page.locator('#title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('names the game and both roles as police? and thief everywhere they are written @boot', async ({ page }) => {
  // Arrange
  const errors = await open(page, 'manual=1&render=cheap');
  // Assert: the tab, the lobby and the scoreboard; no old name anywhere in the page's text
  await expect(page).toHaveTitle('경찰?과 도둑');
  await expect(page.locator('#title h1')).toHaveText('경찰?과 도둑');
  await expect(page.locator('#plays button[data-play="predator"]')).toHaveText('경찰?로 플레이');
  await expect(page.locator('#plays button[data-play="food"]')).toHaveText('도둑으로 플레이');
  await expect(page.locator('#board .pol')).toHaveText('경찰?');
  await expect(page.locator('#board .thf')).toHaveText('도둑');
  const text = await page.evaluate(() => document.body.innerText + document.title);
  for (const old of ['프레데터', '푸드', '백룸 태그', 'FOOD']) expect(text).not.toContain(old);
  expect(errors).toEqual([]);
});

test('a catch draws the tentacles and the baton snatch frame by frame with no errors, then the thief starts again', async ({ page }) => {
  // Arrange: a match as the thief, past the role call, the police? put on the thief's spot
  const errors = await open(page, 'manual=1&render=cheap&seed=5&role=food');
  const phases = await page.evaluate(() => {
    const g = window.game!;
    type V = { x: number; y: number; z: number; copy(v: V): void };
    type B = { feet: V; prev: V; n: V; surf: string };
    g.press('Enter'); g.step(1, false);
    const st = g.state as unknown as { phase: string; lives: number; predator: B; food: B }; // the match's own, once it has begun
    for (let i = 0; i < 600 && st.phase !== 'run'; i++) g.step(1, false);
    const p = st.predator, f = st.food;
    p.feet.copy(f.feet); p.prev.copy(f.feet); p.n.copy(f.n); p.surf = f.surf;
    // Act: step through the catch, drawing every frame, and on into the next life
    const seen: string[] = [];
    // draw every frame of the beat (that is what is checked), then step on without drawing
    for (let i = 0; i < 200; i++) { g.step(1, st.phase === 'caught' || i % 20 === 0); if (seen[seen.length - 1] !== st.phase) seen.push(st.phase); }
    g.step(1, true);
    return { seen, lives: st.lives, gone: document.querySelectorAll('#batons .baton.gone').length, left: document.querySelectorAll('#batons .baton:not(.gone)').length };
  });
  // Assert: the board lost one baton
  expect(phases.seen.slice(0, 3)).toEqual(['caught', 'ready', 'run']);
  expect(phases.lives).toBe(2);
  expect(phases.gone).toBe(1);
  expect(phases.left).toBe(config.lives.value - 1);
  expect(errors).toEqual([]);
});

test('a scripted run starts a match, cannot kick from mid-corridor, kicks to a wall beside it, and the same seed repeats it exactly', async ({ page }) => {
  // ?manual=1 stops the loop, so only step() moves the game: one mechanism, no fake clock.
  // The reference replay's opening: Enter, wait 2 s and the 3, 2, 1, ArrowUp 2 s, Space.
  async function run(): Promise<{ start: Seen; middle: Seen; ran: Seen; kicked: Seen; teleports: number; state: unknown }> {
    // seed 5: a map where the food starts facing down a straight corridor, which this script needs
    await open(page, 'manual=1&render=cheap&seed=5&role=food');
    return page.evaluate(wait => {
      const g = window.game!;
      const seen = (): Seen => JSON.parse(JSON.stringify({ scene: g.scene, ...(g.state as object) }));
      g.press('Enter'); g.step(1, false);
      g.step(wait, false);
      const start = seen();
      g.hold('ArrowUp', true); g.step(30, false);
      g.press('Space'); g.step(1, false); // halfway between the corridor's two walls: the button does nothing
      const middle = seen();
      g.step(89, false);
      const ran = seen();
      g.press('Space'); g.step(1, false);
      const kicked = seen();
      g.hold('ArrowUp', false);
      const teleports = (g.events as { type: string; who: string }[]).filter(e => e.type === 'teleport' && e.who === 'food').length;
      return { start, middle, ran, kicked, teleports, state: JSON.parse(JSON.stringify(g.state)) };
    }, TO_PLAY);
  }
  const first = await run();
  expect(first.start.scene).toBe('play');
  expect(first.start.role).toBe('food');
  expect(first.start.phase).toBe('run'); // the role intro and the count are over
  expect(first.start.lives).toBe(config.lives.value);
  expect(first.start.on).toBe('floor');
  const dx = first.ran.player.feet.x - first.start.player.feet.x, dz = first.ran.player.feet.z - first.start.player.feet.z;
  expect(Math.hypot(dx, dz)).toBeGreaterThan(1); // two seconds of running went somewhere
  expect(first.ran.timeLeft).toBeLessThan(first.start.timeLeft); // the clock runs while the chase does
  expect(first.ran.lives).toBe(config.lives.value);
  expect(first.middle.on).toBe('floor'); // the dead zone between two facing walls
  expect(first.kicked.on).toBe('wall'); // the one button took the food from the floor to a wall
  expect(first.teleports).toBe(1);
  expect(first.kicked.player.feet.y).toBeGreaterThan(0);
  expect(await run()).toEqual(first);
});

test('terrain past the fog is remade during a chase, with no errors, and the same seed remakes it the same way', async ({ page }) => {
  // Ten seconds of a match with the player running: longer than several terrain_shift_interval.
  const steps = Math.ceil(config.terrain_shift_interval.value * 5 * 60);
  async function run(): Promise<{ errors: string[]; shifts: { t: number; changed: number }[]; scene: string; x: number; z: number }> {
    const errors = await open(page, 'manual=1&render=cheap&seed=7&role=food');
    const seen = await page.evaluate(([n, wait]) => {
      const g = window.game!;
      g.press('Enter'); g.step(1, false);
      g.step(wait, false);
      g.hold('ArrowUp', true); g.step(n, true);
      g.hold('ArrowUp', false);
      const s = g.state as { player: { feet: { x: number; z: number } } };
      const shifts = (g.events as { t: number; type: string; changed: number }[]).filter(e => e.type === 'terrain').map(e => ({ t: e.t, changed: e.changed }));
      return { shifts, scene: g.scene as string, x: s.player.feet.x, z: s.player.feet.z };
    }, [steps, TO_PLAY]);
    return { errors, ...seen };
  }
  const first = await run();
  expect(first.errors).toEqual([]);
  expect(first.shifts.length).toBeGreaterThanOrEqual(3);
  expect(first.shifts.every(e => e.changed > 0)).toBe(true);
  expect(Number.isFinite(first.x) && Number.isFinite(first.z)).toBe(true);
  expect(await run()).toEqual(first);
});

test('the scoreboard holds police?, the clock and thief with its batons, and counts 3, 2, 1 with the clock still @boot', async ({ page }) => {
  // Arrange
  const errors = await open(page, 'manual=1&render=cheap&seed=5&role=food');
  // Act: start, then watch the count step by step
  const seen = await page.evaluate(() => {
    const g = window.game!;
    g.press('Enter'); g.step(1, true);
    const st = g.state as unknown as { phase: string; timeLeft: number; predator: { feet: { x: number; z: number } } };
    for (let i = 0; i < 600 && st.phase !== 'count'; i++) g.step(1, true);
    const shown: string[] = [], clocks = new Set<number>(), moved = new Set<string>();
    while (st.phase === 'count') {
      const n = document.getElementById('countNum')!.textContent!;
      if (shown[shown.length - 1] !== n) shown.push(n);
      clocks.add(st.timeLeft); moved.add(st.predator.feet.x.toFixed(4) + ',' + st.predator.feet.z.toFixed(4));
      g.step(1, true);
    }
    const board = document.getElementById('board')!;
    return {
      shown, clocks: clocks.size, moved: moved.size, after: st.phase,
      countShown: getComputedStyle(document.getElementById('count')!).display,
      left: board.querySelector('.pol')!.textContent, clock: document.getElementById('clock')!.textContent,
      right: board.querySelector('.thf')!.textContent, batons: board.querySelectorAll('.baton:not(.gone)').length,
      oldHud: !!document.getElementById('lives'),
    };
  });
  // Assert
  expect(seen.shown).toEqual(['3', '2', '1']);
  expect(seen.clocks).toBe(1); // the clock does not run in the count
  expect(seen.moved).toBe(1); // nor does anyone move
  expect(seen.after).toBe('run');
  expect(seen.countShown).toBe('none');
  expect(seen.left).toBe('경찰?');
  expect(seen.clock).toBe(`${Math.floor(config.match_time.value / 60)}:${String(config.match_time.value % 60).padStart(2, '0')}`); // 5:00
  expect(seen.right).toBe('도둑');
  expect(seen.batons).toBe(config.lives.value);
  expect(seen.oldHud).toBe(false); // one board: no separate lives box
  expect(errors).toEqual([]);
});

test('the results show who won and the match record: time lasted, surface changes, batons taken, watches eaten', async ({ page }) => {
  // Arrange: a match as the thief, caught at once every life
  const errors = await open(page, 'manual=1&render=cheap&seed=5&role=food');
  const out = await page.evaluate(() => {
    const g = window.game!;
    type V = { copy(v: V): void };
    type B = { feet: V; prev: V; n: V; surf: string };
    g.press('Enter'); g.step(1, false);
    const st = g.state as unknown as { phase: string; played: number; predator: B; food: B; player: { moves: number } };
    // Act
    for (let i = 0; i < 6000 && g.scene !== 'results'; i++) {
      if (st.phase === 'run') { const p = st.predator, f = st.food; p.feet.copy(f.feet); p.prev.copy(f.feet); p.n.copy(f.n); p.surf = f.surf; }
      g.step(1, i % 30 === 0); // the screens follow the drawn frames; a few are enough
    }
    g.step(1, true);
    const text = (id: string): string => document.getElementById(id)!.textContent!;
    return { scene: g.scene, head: text('resHead'), time: text('statTime'), moves: text('statMoves'), batons: text('statBatons'), watches: text('statWatches'),
      played: st.played, playerMoves: st.player.moves, shown: getComputedStyle(document.getElementById('resStats')!).display };
  });
  // Assert
  expect(out.scene).toBe('results');
  expect(out.head).toBe('패배');
  expect(out.batons).toBe(`${config.lives.value}개`);
  expect(out.moves).toBe(`${out.playerMoves}번`);
  expect(out.watches).toBe('0개');
  const held = Math.floor(out.played + 1e-6);
  expect(out.time).toBe(`${Math.floor(held / 60)}:${String(held % 60).padStart(2, '0')}`);
  expect(out.shown).not.toBe('none');
  expect(errors).toEqual([]);
});

test('a pocket watch appears, shows on the thief\'s board when eaten as −10초, cuts the clock, and counts in the results', async ({ page }) => {
  // Arrange: a match as the thief, played until the first watch is out
  const errors = await open(page, 'manual=1&render=cheap&seed=5&role=food');
  const out = await page.evaluate(() => {
    const g = window.game!;
    type V = { set(x: number, y: number, z: number): void; copy(v: V): void };
    type Wt = { x: number; y: number; z: number; nx: number; ny: number; nz: number };
    g.press('Enter'); g.step(1, false);
    const st = g.state as unknown as { phase: string; timeLeft: number; eaten: number; watches: Wt[]; food: { feet: V; prev: V; n: V; surf: string }; predator: { feet: V; prev: V } };
    const far = (): void => { st.predator.feet.set(4000, 0, 4000); st.predator.prev.copy(st.predator.feet); }; // the police? out of the way
    for (let i = 0; i < 3000 && st.watches.length === 0; i++) { if (st.phase === 'run') far(); g.step(1, false); }
    g.step(1, true);
    const made = st.watches.length, cutBefore = document.getElementById('cut')!.classList.contains('on'), clock = st.timeLeft;
    // Act: the thief stands on the watch's spot, on its surface
    const w = st.watches[0];
    st.food.feet.set(w.x, w.y, w.z); st.food.prev.copy(st.food.feet); st.food.n.set(w.nx, w.ny, w.nz);
    st.food.surf = w.ny > 0 ? 'floor' : w.ny < 0 ? 'ceil' : 'wall';
    g.step(1, true);
    const cut = document.getElementById('cut')!;
    const seen = { made, cutBefore, eaten: st.eaten, dropped: clock - st.timeLeft, cutOn: cut.classList.contains('on'), cutText: cut.textContent };
    // then caught every life, to the results
    for (let i = 0; i < 6000 && g.scene !== 'results'; i++) {
      if (st.phase === 'run') { st.predator.feet.copy(st.food.feet); st.predator.prev.copy(st.food.feet); (st.predator as unknown as { n: V; surf: string }).n.copy(st.food.n); (st.predator as unknown as { surf: string }).surf = st.food.surf; }
      g.step(1, i % 30 === 0);
    }
    g.step(1, true);
    return { ...seen, scene: g.scene, watches: document.getElementById('statWatches')!.textContent, eatenAtEnd: st.eaten };
  });
  // Assert
  expect(out.made).toBe(1);
  expect(out.cutBefore).toBe(false);
  expect(out.eaten).toBe(1);
  expect(out.dropped).toBeCloseTo(config.watch_time_cut.value + 1 / 60, 6);
  expect(out.cutOn).toBe(true);
  expect(out.cutText).toBe(`−${config.watch_time_cut.value}초`);
  expect(out.scene).toBe('results');
  expect(out.watches).toBe(`${out.eatenAtEnd}개`);
  expect(errors).toEqual([]);
});

test('the whistle blows twice when the count ends, and not again on a restart after a catch', async ({ page }) => {
  // Arrange: an AudioContext that counts the blasts (each blast starts one noise source)
  await page.addInitScript(() => {
    const ctx = new AudioContext(), w = window as unknown as { GAME_AUDIO: AudioContext; blasts: number };
    w.blasts = 0;
    const make = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => { w.blasts++; return make(); };
    w.GAME_AUDIO = ctx;
  });
  const errors = await open(page, 'manual=1&render=cheap&seed=5&role=food');
  await page.keyboard.press('Shift'); // a real key: the browser lets sound start only after one
  // Act
  const seen = await page.evaluate(() => {
    const g = window.game!, w = window as unknown as { blasts: number };
    type V = { copy(v: V): void };
    type B = { feet: V; prev: V; n: V; surf: string };
    g.press('Enter'); g.step(1, false);
    const st = g.state as unknown as { phase: string; predator: B; food: B };
    let inCount = -1;
    for (let i = 0; i < 600 && st.phase !== 'run'; i++) { g.step(1, false); if (st.phase === 'count') inCount = w.blasts; }
    const atStart = w.blasts;
    const p = st.predator, f = st.food; // a catch, then on into the next life
    p.feet.copy(f.feet); p.prev.copy(f.feet); p.n.copy(f.n); p.surf = f.surf;
    let wasReady = false;
    for (let i = 0; i < 600 && !(wasReady && st.phase === 'run'); i++) { g.step(1, false); if (st.phase === 'ready') wasReady = true; }
    g.step(30, false); // a little into the new life
    return { inCount, atStart, afterRestart: w.blasts, phase: wasReady ? 'restarted' : st.phase };
  });
  // Assert
  expect(seen.inCount).toBe(0); // silent through the 3, 2, 1
  expect(seen.atStart).toBe(2); // 삑, 삐익~
  expect(seen.phase).toBe('restarted');
  expect(seen.afterRestart).toBe(2); // no whistle for a restart
  expect(errors).toEqual([]);
});

/** Where the poster image is drawn and what of the lobby shows, as the page has it. */
async function lobbyShot(page: Page): Promise<{ img: { x: number; y: number; w: number; h: number }; loaded: boolean; natural: number; inline: boolean;
  poster: string; title: string; buttons: number; vw: number; vh: number }> {
  return page.evaluate(async () => {
    const img = document.getElementById('posterImg') as HTMLImageElement;
    await img.decode().catch(() => undefined);
    for (let i = 0; i < 2; i++) await new Promise(r => requestAnimationFrame(r)); // a resize is laid out
    const r = img.getBoundingClientRect(), shown = (id: string): string => getComputedStyle(document.getElementById(id)!).display;
    return { img: { x: r.x, y: r.y, w: r.width, h: r.height }, loaded: img.complete && img.naturalWidth > 0, natural: img.naturalWidth,
      inline: img.src.startsWith('data:'), poster: shown('poster'), title: shown('title'),
      buttons: [...document.querySelectorAll('#plays button')].filter(b => (b as HTMLElement).offsetParent !== null).length, vw: innerWidth, vh: innerHeight };
  });
}
/** The kept part of the poster (src/ui/poster.ts POSTER_KEEP) lies inside the window. */
function keptInside(s: Awaited<ReturnType<typeof lobbyShot>>): boolean {
  const k = { x: 0.13, y: 0.19, w: 0.77, h: 0.78 }, e = 1;
  const x0 = s.img.x + k.x * s.img.w, x1 = x0 + k.w * s.img.w, y0 = s.img.y + k.y * s.img.h, y1 = y0 + k.h * s.img.h;
  return x0 >= -e && x1 <= s.vw + e && y0 >= -e && y1 <= s.vh + e;
}

test('the lobby shows the poster under its title and buttons, from inside the file, with both runners whole at any window size @boot', async ({ page }) => {
  // Arrange
  const errors = await open(page, 'manual=1&render=cheap');
  // Act and assert, at a wide, a laptop and an upright window
  for (const [w, h] of [[1280, 720], [1440, 900], [600, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    const s = await lobbyShot(page);
    expect(s.loaded).toBe(true);
    expect(s.natural).toBe(1672);
    expect(s.inline).toBe(true); // in the file itself: no network needed
    expect(s.poster).not.toBe('none');
    expect(s.title).not.toBe('none');
    expect(s.buttons).toBe(3);
    expect(s.img.w / s.img.h).toBeCloseTo(1672 / 941, 2);
    expect(keptInside(s)).toBe(true);
  }
  expect(errors).toEqual([]);
});

test('?poster shows the picture alone, with no title or buttons', async ({ page }) => {
  // Arrange
  const errors = await open(page, 'manual=1&render=cheap&poster');
  // Act
  const s = await lobbyShot(page);
  // Assert
  expect(s.loaded).toBe(true);
  expect(s.poster).not.toBe('none');
  expect(s.title).toBe('none');
  expect(s.buttons).toBe(0);
  expect(s.img.x).toBeLessThanOrEqual(0); expect(s.img.x + s.img.w).toBeGreaterThanOrEqual(s.vw); // fills a 16:9 window
  expect(keptInside(s)).toBe(true);
  expect(errors).toEqual([]);
});

test('the poster is gone once a match starts', async ({ page }) => {
  await open(page, 'manual=1&render=cheap&seed=5&role=food');
  const shown = await page.evaluate(() => { window.game!.press('Enter'); window.game!.step(1, true); return getComputedStyle(document.getElementById('poster')!).display; });
  expect(shown).toBe('none');
});
