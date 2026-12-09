// Vitest: when the start whistle blows and the shape of its two blasts (src/audio/whistle.ts).
import { describe, expect, it } from 'vitest';
import { startsPlay, whistleBlasts } from '../../src/audio/whistle';

describe('the start whistle', () => {
  it('blows when the 3, 2, 1 ends and play starts', () => {
    expect(startsPlay('count', 'run')).toBe(true);
  });

  it('blows at the start even with no count (countdown 0)', () => {
    expect(startsPlay('intro', 'run')).toBe(true);
  });

  it('does not blow on a restart after a catch, nor while the count runs, nor mid-play', () => {
    expect(startsPlay('ready', 'run')).toBe(false);
    expect(startsPlay('intro', 'count')).toBe(false);
    expect(startsPlay('count', 'count')).toBe(false);
    expect(startsPlay('run', 'run')).toBe(false);
  });

  it('is two blasts: a short one, a gap, then a longer one that sags at its end', () => {
    // Act
    const [a, b, ...rest] = whistleBlasts();
    // Assert
    expect(rest).toHaveLength(0);
    expect(a.start).toBe(0);
    expect(b.start).toBeGreaterThan(a.start + a.dur); // a breath between them
    expect(b.dur).toBeGreaterThan(a.dur * 2);
    expect(a.sag).toBe(0);
    expect(b.sag).toBeGreaterThan(0);
    expect(b.start + b.dur).toBeLessThan(1); // the whole whistle is under a second
  });
});
