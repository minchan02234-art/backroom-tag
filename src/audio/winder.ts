// The sound of a pocket watch being eaten: a spring wound up fast, a run of ratchet clicks that
// quicken and rise, then one small chime. Made in Web Audio, no sound file. The schedule is a
// plain function, so Vitest checks it in Node; only Winder touches the browser.
// Design: design/game-brief.md, Features (회중시계).

/** One ratchet click: when it starts after the wind begins, and its pitch as a share of the base pitch. */
export interface Click {
  start: number;
  pitch: number;
}

/** How many clicks one wind has. */
export const WIND_CLICKS = 8;
/** Seconds from the first click to the chime. */
export const WIND_LENGTH = 0.4;

/** The clicks of one wind: each gap shorter than the last, each click higher than the last. */
export function windClicks(): Click[] {
  const out: Click[] = [];
  for (let i = 0; i < WIND_CLICKS; i++) {
    const k = i / WIND_CLICKS; // 0 to just under 1
    out.push({ start: WIND_LENGTH * (1 - (1 - k) * (1 - k)), pitch: 1 + 0.5 * k });
  }
  return out;
}

/** The base pitch of the ratchet, in Hz. */
const PITCH = 1700;

/** Plays the wind on an AudioContext another sound unlocked (the whistle's): none yet, no sound. */
export class Winder {
  private noise: AudioBuffer | null = null;

  /** ctx gives the unlocked AudioContext, or null before a key or a click has made one. */
  constructor(private readonly ctx: () => AudioContext | null) {}

  /** Winds once now, at volume (0 silent, 1 full). */
  wind(volume: number): void {
    const ctx = this.ctx();
    if (volume <= 0 || !ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.01, out = ctx.createGain();
    out.gain.value = Math.min(1, volume) * 0.35;
    out.connect(ctx.destination);
    for (const c of windClicks()) this.click(ctx, out, t0 + c.start, PITCH * c.pitch);
    // the chime as the spring catches
    const at = t0 + WIND_LENGTH + 0.03, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = PITCH * 1.5;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.5, at + 0.005); g.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + 0.24);
  }

  /** One click: a tick of filtered noise with a short metal ring under it. */
  private click(ctx: AudioContext, out: AudioNode, at: number, pitch: number): void {
    const n = ctx.createBufferSource(), band = ctx.createBiquadFilter(), ng = ctx.createGain();
    n.buffer = this.noise ??= tick(ctx);
    band.type = 'bandpass'; band.frequency.value = pitch * 1.6; band.Q.value = 3;
    ng.gain.setValueAtTime(0.9, at); ng.gain.exponentialRampToValueAtTime(0.001, at + 0.022);
    n.connect(band); band.connect(ng); ng.connect(out);
    n.start(at); n.stop(at + 0.03);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = pitch;
    g.gain.setValueAtTime(0.35, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.03);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + 0.04);
  }
}

/** A twentieth of a second of white noise, made once. */
function tick(ctx: AudioContext): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.05), ctx.sampleRate), d = buf.getChannelData(0);
  let s = 24680; // a fixed seed: the same tick every time
  for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
  return buf;
}
