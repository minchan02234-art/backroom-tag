// The match record the results screen shows. No browser in here.
// Design: design/game-brief.md, Features (중계 화면).

/** What the record is read from: the end of a match (src/game/match.ts State) and its length. */
export interface RecordInput {
  /** Seconds the match clock really ran (State.played): a pocket watch cuts the clock, never this. */
  played: number;
  /** The match's whole clock (match_time), in seconds. */
  matchTime: number;
  /** How many times the player went onto another surface. */
  moves: number;
  /** How many times the thief was caught: one baton taken each time. */
  catches: number;
  /** Pocket watches the thief ate. */
  watches: number;
}

/** The four figures of the record. */
export interface MatchRecord {
  /** Seconds the thief really lasted, whole seconds. */
  held: number;
  /** held as m:ss. */
  heldText: string;
  /** Surface changes by the player. */
  moves: number;
  /** Batons the police? took. */
  batonsLost: number;
  /** Pocket watches the thief ate. */
  watchesEaten: number;
}

/**
 * The record: how long the thief really lasted (whole seconds played, never rounded up, and
 * never more than the match's clock), how many times the player changed surface, how many
 * batons were taken, and how many pocket watches the thief ate.
 */
export function matchRecord(r: RecordInput): MatchRecord {
  const held = Math.max(0, Math.min(r.matchTime, Math.floor(r.played + 1e-6)));
  return {
    held,
    heldText: Math.floor(held / 60) + ':' + String(held % 60).padStart(2, '0'),
    moves: r.moves,
    batonsLost: r.catches,
    watchesEaten: r.watches,
  };
}

/** The number the count shows with left seconds still to go: 3, 2, 1 (never 0 while counting). */
export function countNumber(left: number): number {
  return Math.max(1, Math.ceil(left - 1e-6));
}
