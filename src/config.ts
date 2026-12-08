// Every tuning value, from data/config.json: each with value, min, max and step.
// The game reads them live through tune.<name>, so a value the tweak panel moves
// takes effect at once. The panel is on the dev server only: no build has it.
import data from '../data/config.json';

/** One tunable value with its range. */
export interface Tunable {
  value: number;
  min: number;
  max: number;
  step: number;
}

type Data = typeof data;
/** The names of the tunable values (everything in the file but the seed). */
export type TuneKey = Exclude<keyof Data, 'seed'>;

/** The data file itself: the tweak panel writes into this same object. */
export const CONFIG: Data = data;

/** Live reads: tune.food_speed is CONFIG.food_speed.value, read each time. */
export const tune = new Proxy({} as Record<TuneKey, number>, {
  get: (_, k) => (CONFIG as unknown as Record<string, Tunable>)[k as string].value,
});

if (import.meta.env.DEV) await import('./dev/tune');
