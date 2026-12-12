// The referee's whistle at the start of a match: two blasts, a short one and a longer one that
// trails off ("삑, 삐익~"). Made in Web Audio, no sound file. The schedule and when to blow are
// plain functions, so Vitest checks them in Node; only Whistle touches the browser.
// Design: design/game-brief.md, Features (중계 화면).

/** One blast: when it starts after the whistle is blown, and how long it sounds, in seconds. */
export interface Blast {
  start: number;
  dur: number;
  /** How far the pitch sags at its end, as a share of the pitch ("~" on the last one). */
  sag: number;
}

/** The two blasts: a short "삑", a breath, then a longer "삐익~" that sags as it ends. */
export function whistleBlasts(): Blast[] {
  return [
    { start: 0, dur: 0.13, sag: 0 },
    { start: 0.22, dur: 0.46, sag: 0.04 },
  ];
}

/**
 * True when the step from phase was to phase now is the start of play after the count (or
 * straight after the role call when there is no count). A restart after a catch is not one.
 */
export function startsPlay(was: string, now: string): boolean {
  return now === 'run' && (was === 'count' || was === 'intro');
}

/** How fast a pea whistle's ball rattles the tone, per second. */
const TRILL = 34;

/**
 * The whistle. The browser starts audio only after the player has pressed or clicked
 * something, so unlock() is called on every key and click; blow() before that makes no sound.
 */
export class Whistle {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  /** make gives the AudioContext (src/hook.ts audioContext: a check may inject its own). */
  constructor(private readonly make: () => AudioContext) {}

  /** The audio once a key or a click has made it, else null: another sound (the watch's wind) plays on it. */
  context(): AudioContext | null { return this.ctx; }

  /** Makes the audio ready, or wakes it: call from a key press or a click. */
  unlock(): void {
    try {
      this.ctx ??= this.make();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { /* no audio in this browser: the game plays silent */ }
  }

  /**
   * Blows the two blasts now, at pitch (Hz) and volume (0 silent, 1 full). Silent until a key or
   * a click has unlocked the audio: it never makes the AudioContext itself, as the browser would
   * keep it mute anyway.
   */
  blow(pitch: number, volume: number): void {
    const ctx = this.ctx;
    if (volume <= 0 || !ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.02, out = ctx.createGain();
    out.gain.value = Math.min(1, volume) * 0.3;
    out.connect(ctx.destination);
    for (const b of whistleBlasts()) this.blast(ctx, out, t0 + b.start, b, pitch);
  }

  /** One blast: a bright tone with its overtone, rattled by the ball, over a breath of noise. */
  private blast(ctx: AudioContext, out: AudioNode, at: number, b: Blast, pitch: number): void {
    const end = at + b.dur, env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(1, at + 0.012);
    env.gain.setValueAtTime(1, end - 0.05);
    env.gain.linearRampToValueAtTime(0, end);
    env.connect(out);
    // the rattle: a fast wobble of the pitch and the loudness
    const trill = ctx.createOscillator(), depth = ctx.createGain(), wob = ctx.createGain();
    trill.frequency.value = TRILL; depth.gain.value = pitch * 0.035;
    trill.connect(depth);
    const tone = ctx.createGain(); tone.gain.value = 0.8;
    wob.gain.value = 0.25; trill.connect(wob); wob.connect(tone.gain);
    tone.connect(env);
    for (const [mul, level] of [[1, 1], [2, 0.18]] as const) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; g.gain.value = level;
      o.frequency.setValueAtTime(pitch * mul, at);
      if (b.sag > 0) o.frequency.linearRampToValueAtTime(pitch * mul * (1 - b.sag), end);
      depth.connect(o.frequency);
      o.connect(g); g.connect(tone);
      o.start(at); o.stop(end + 0.02);
    }
    trill.start(at); trill.stop(end + 0.02);
    // the breath through it
    const n = ctx.createBufferSource(), band = ctx.createBiquadFilter(), ng = ctx.createGain();
    n.buffer = this.noise ??= whiteNoise(ctx);
    band.type = 'bandpass'; band.frequency.value = pitch; band.Q.value = 2.5; ng.gain.value = 0.22;
    n.connect(band); band.connect(ng); ng.connect(env);
    n.start(at); n.stop(end + 0.02);
  }
}

/** Half a second of white noise, made once. */
function whiteNoise(ctx: AudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.5), ctx.sampleRate), d = buf.getChannelData(0);
  let s = 12345; // a fixed seed: the same breath every time
  for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
  return buf;
}
