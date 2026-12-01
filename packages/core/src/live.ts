/**
 * The arithmetic behind the live walkie-talkie, kept apart from microphones and speakers so it can
 * be tested with recorded speech:
 * - Freshness: is a piece of sound that has just arrived still "now", or is it old news from a slow line?
 * - VoiceGate: is the person talking, or is the microphone only hearing the room (or another phone's speaker)?
 * - EchoDetector: is this phone's own voice coming back into its microphone from a phone close by?
 */

/** Live sound travels at 8,000 samples a second. */
export const LIVE_RATE = 8000;

// ------------------------------------------------------------------ freshness

/**
 * Judges each piece of sound by when it arrived compared with when it should have, counted from the
 * first piece of the same stretch of talking. A line slower than speech delivers each piece later
 * than the one before; once a piece is more than `maxLateMs` behind, it is old and must not be played
 * (a walkie-talkie that plays a minute-old "hello" is worse than a silent one).
 */
export class Freshness {
  private start = 0;
  private audioMs = 0;
  private lastAt = -Infinity;
  private lastSeq = 0;
  private readonly maxLateMs: number;
  private readonly restartMs: number;

  constructor(maxLateMs = 1200, restartMs = 1500) {
    this.maxLateMs = maxLateMs;
    this.restartMs = restartMs;
  }

  /**
   * `seq` numbers the pieces as the sender made them (0 to 65535, wrapping; numbers are skipped for
   * silence that was not sent). Returns how late this piece is in ms, and whether to play it.
   */
  accept(now: number, seq: number, samples: number): { fresh: boolean; lateMs: number } {
    const pieceMs = (samples / LIVE_RATE) * 1000;
    if (now - this.lastAt > this.restartMs) {
      // A new stretch of talking: this piece sets the pace.
      this.start = now;
      this.audioMs = 0;
    } else {
      const step = (seq - this.lastSeq + 65536) % 65536;
      this.audioMs += Math.min(step, 200) * pieceMs;
    }
    this.lastSeq = seq;
    this.lastAt = now;
    let lateMs = now - this.start - this.audioMs;
    if (lateMs < -150) {
      // Arriving early means the first piece was itself held up: take this one as the pace instead.
      this.start = now - this.audioMs;
      lateMs = 0;
    }
    return { fresh: lateMs <= this.maxLateMs, lateMs };
  }
}

// ------------------------------------------------------------------ the gate

const rms = (frame: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i]! * frame[i]!;
  return Math.sqrt(sum / Math.max(1, frame.length));
};

/**
 * Decides, piece by piece, whether the microphone is hearing its owner talk. Sound well below the
 * level of their own voice (the room, the wind, another phone's speaker a little way off) is not
 * sent. It also evens out how loud people are, by the level of their speech only, so that quiet
 * background is never turned up (which is what a phone's own automatic volume does, and what makes
 * two nearby phones ring).
 */
export class VoiceGate {
  /** The level of this person's speech, falling slowly when they stop. */
  private voice = 0.05;
  /** The level of the background, rising slowly when it gets noisier. */
  private floor = 0.004;
  private holdLeft = 0;
  private gain = 1;

  /** Returns whether to send this piece, and what to multiply it by. `frame` is samples from -1 to 1. */
  process(frame: ArrayLike<number>): { open: boolean; gain: number; level: number } {
    const level = rms(frame);
    const ms = (frame.length / LIVE_RATE) * 1000;
    // Background: follows quiet moments quickly downwards, creeps upwards.
    this.floor = level < this.floor ? level * 0.5 + this.floor * 0.5 : Math.min(this.floor * (1 + ms / 4000), 0.05);
    const threshold = Math.max(0.006, this.floor * 3, this.voice * 0.18);
    const loud = level > threshold;
    if (loud) {
      this.holdLeft = 350;
      // Speech level: up at once, down slowly.
      this.voice = level > this.voice ? level : this.voice * (1 - ms / 6000) + level * (ms / 6000);
    } else {
      this.holdLeft -= ms;
      this.voice = Math.max(0.02, this.voice * (1 - ms / 20_000));
    }
    const open = loud || this.holdLeft > 0;
    // Bring speech to a comfortable level. Only ever worked out from speech, and changed gently.
    const wanted = Math.min(6, Math.max(1, 0.16 / this.voice));
    this.gain += (wanted - this.gain) * Math.min(1, ms / 400);
    return { open, gain: this.gain, level };
  }
}

// ------------------------------------------------------------------ echo between nearby phones

/**
 * Two phones close together on the walkie-talkie: what A says comes out of B's speaker a moment
 * later, A's microphone hears it and sends it again, and round it goes. That is the ringing.
 *
 * It shows in what A is sending: the sound contains a copy of itself from a fixed moment earlier
 * (the trip to B and back). Ordinary speech does not repeat itself like that. So the sound sent is
 * compared with itself at every delay from 0.15 to 1.6 seconds; a strong match that stays at the same
 * delay, check after check, is an echo.
 */
export class EchoDetector {
  /** Worked on at 2,000 samples a second: enough to recognise a voice, a quarter of the arithmetic. */
  private static readonly RATE = 2000;
  /** Half a second at a time. Shorter than a whole phrase on purpose: real microphones lose a moment of sound now and then, and a long stretch with a hole in it no longer lines up with its echo. */
  private static readonly WINDOW = 1000;
  private static readonly MIN_LAG = 300; // 0.15 s
  private static readonly MAX_LAG = 3200; // 1.6 s
  private readonly ring = new Float32Array(EchoDetector.WINDOW + EchoDetector.MAX_LAG + 8);
  private filled = 0;
  private sinceCheck = 0;
  private carry = 0;
  private carried = 0;
  private previous = 0;
  private hits: { lag: number; at: number }[] = [];
  private clock = 0;

  /** Feed the samples being sent (8,000 a second, silence included as zeros). True once an echo is found. */
  push(samples: ArrayLike<number>): boolean {
    const step = LIVE_RATE / EchoDetector.RATE;
    let found = false;
    for (let i = 0; i < samples.length; i++) {
      this.carry += samples[i]!;
      if (++this.carried < step) continue;
      const value = this.carry / step;
      this.carry = 0;
      this.carried = 0;
      // Lean towards the higher part of the voice, where one moment of speech differs most from the next.
      const sharp = value - 0.9 * this.previous;
      this.previous = value;
      this.ring.copyWithin(0, 1);
      this.ring[this.ring.length - 1] = sharp;
      this.filled = Math.min(this.ring.length, this.filled + 1);
      this.clock++;
      if (++this.sinceCheck >= EchoDetector.RATE / 4 && this.filled === this.ring.length) {
        this.sinceCheck = 0;
        if (this.check()) found = true;
      }
    }
    return found;
  }

  private check(): boolean {
    const { WINDOW, MIN_LAG, MAX_LAG, RATE } = EchoDetector;
    const ring = this.ring;
    const end = ring.length;
    const from = end - WINDOW;
    let energy = 0;
    for (let i = from; i < end; i++) energy += ring[i]! * ring[i]!;
    if (energy / WINDOW < 1e-6) return false; // nothing being sent: nothing to judge
    let best = 0;
    let bestLag = 0;
    let second = 0;
    const scores = new Float32Array(MAX_LAG - MIN_LAG + 1);
    // Energy of the earlier stretch, kept up to date as the delay grows rather than summed afresh each time.
    let past = 0;
    for (let i = from - MIN_LAG; i < end - MIN_LAG; i++) past += ring[i]! * ring[i]!;
    for (let lag = MIN_LAG; lag <= MAX_LAG; lag++) {
      if (lag > MIN_LAG) {
        const out = ring[end - lag]!;
        const into = ring[from - lag]!;
        past += into * into - out * out;
      }
      let dot = 0;
      for (let i = from; i < end; i++) dot += ring[i]! * ring[i - lag]!;
      const score = past > 1e-9 ? Math.abs(dot) / Math.sqrt(energy * past) : 0;
      scores[lag - MIN_LAG] = score;
      if (score > best) {
        best = score;
        bestLag = lag;
      }
    }
    // The next-best match somewhere else. A held note matches itself at many delays; an echo at one.
    for (let lag = MIN_LAG; lag <= MAX_LAG; lag++) if (Math.abs(lag - bestLag) > RATE * 0.03 && scores[lag - MIN_LAG]! > second) second = scores[lag - MIN_LAG]!;
    this.lastScore = best;
    this.lastLagMs = (bestLag / RATE) * 1000;
    if (best < 0.38) return false;
    // A faint match must stand alone. A strong one need not: once the sound is going round and round,
    // it also matches itself at twice and three times the delay.
    if (best < 0.6 && second > best * 0.8) return false;
    const now = this.clock;
    this.hits = this.hits.filter((h) => now - h.at < RATE * 8);
    this.hits.push({ lag: bestLag, at: now });
    // The same delay (or a whole number of times it) at several checks in the last few seconds.
    const related = (a: number, b: number) => {
      const [small, large] = a < b ? [a, b] : [b, a];
      const times = Math.round(large / small);
      return Math.abs(large - small * times) <= RATE * 0.03 * times;
    };
    return this.hits.filter((h) => related(h.lag, bestLag)).length >= (best >= 0.6 ? 3 : 4);
  }

  /** For the diary and for tests: the strongest match at the last check, and its delay. */
  lastScore = 0;
  lastLagMs = 0;
}
