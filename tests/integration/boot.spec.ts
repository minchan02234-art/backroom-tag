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

test('boots to the title screen with no errors @boot', async ({ page }) => {
  const errors = await open(page, 'manual=1&render=cheap');
  expect(await page.evaluate(() => window.game!.scene)).toBe('title');
  const size = await page.locator('#stage canvas').boundingBox();
  expect(size && size.width > 0 && size.height > 0).toBe(true);
  await expect(page.locator('#title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a scripted run starts a match, cannot kick from mid-corridor, kicks to a wall beside it, and the same seed repeats it exactly', async ({ page }) => {
  // ?manual=1 stops the loop, so only step() moves the game: one mechanism, no fake clock.
  // The reference replay's opening: Enter, wait 2 s, ArrowUp 2 s, Space.
  async function run(): Promise<{ start: Seen; middle: Seen; ran: Seen; kicked: Seen; teleports: number; state: unknown }> {
    // seed 5: a map where the food starts facing down a straight corridor, which this script needs
    await open(page, 'manual=1&render=cheap&seed=5&role=food');
    return page.evaluate(() => {
      const g = window.game!;
      const seen = (): Seen => JSON.parse(JSON.stringify({ scene: g.scene, ...(g.state as object) }));
      g.press('Enter'); g.step(1, false);
      g.step(120, false);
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
    });
  }
  const first = await run();
  expect(first.start.scene).toBe('play');
  expect(first.start.role).toBe('food');
  expect(first.start.phase).toBe('run'); // the role intro is over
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
    const seen = await page.evaluate(n => {
      const g = window.game!;
      g.press('Enter'); g.step(1, false);
      g.step(120, false);
      g.hold('ArrowUp', true); g.step(n, true);
      g.hold('ArrowUp', false);
      const s = g.state as { player: { feet: { x: number; z: number } } };
      const shifts = (g.events as { t: number; type: string; changed: number }[]).filter(e => e.type === 'terrain').map(e => ({ t: e.t, changed: e.changed }));
      return { shifts, scene: g.scene as string, x: s.player.feet.x, z: s.player.feet.z };
    }, steps);
    return { errors, ...seen };
  }
  const first = await run();
  expect(first.errors).toEqual([]);
  expect(first.shifts.length).toBeGreaterThanOrEqual(3);
  expect(first.shifts.every(e => e.changed > 0)).toBe(true);
  expect(Number.isFinite(first.x) && Number.isFinite(first.z)).toBe(true);
  expect(await run()).toEqual(first);
});
