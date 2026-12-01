/**
 * The sounds of a two-way radio, made on the spot (no sound files): the burst of static as a
 * channel opens, the "roger" beep as it closes, and a low buzz when the channel is busy.
 */
import { soundMuted } from '@/lib/prefs.ts';
import { onAudioContextReplaced, sharedAudioContext } from './voice.ts';

export type RadioSound = 'open' | 'close' | 'busy' | 'clash';

/** A stretch of hiss, shaped to sound like a small radio speaker rather than plain white noise. */
function hiss(ctx: AudioContext, at: number, seconds: number, level: number, hold = 0.6): void {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2200;
  band.Q.value = 0.6;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(level, at);
  gain.gain.setValueAtTime(level, at + seconds * hold);
  gain.gain.exponentialRampToValueAtTime(0.001, at + seconds);
  source.connect(band).connect(gain).connect(ctx.destination);
  source.start(at);
  source.stop(at + seconds);
}

function tone(ctx: AudioContext, at: number, seconds: number, hz: number, level: number, type: OscillatorType = 'sine'): void {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = hz;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.008);
  gain.gain.setValueAtTime(level, at + seconds - 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + seconds);
}

/**
 * The recorded key-up and sign-off sounds of a real handheld (cut from one recording, in public/sounds).
 * They are fetched and decoded once; until then, or if that fails, sounds made on the spot stand in.
 */
const RECORDED: Partial<Record<RadioSound, string>> = { open: '/sounds/radio-open.wav', close: '/sounds/radio-close.wav', clash: '/sounds/radio-clash.wav' };
const decoded = new Map<RadioSound, AudioBuffer>();
let loading: Promise<void> | null = null;
function loadRecorded(ctx: AudioContext): Promise<void> {
  loading ??= Promise.all(
    (Object.entries(RECORDED) as [RadioSound, string][]).map(async ([kind, url]) => {
      const bytes = await (await fetch(url)).arrayBuffer();
      decoded.set(kind, await ctx.decodeAudioData(bytes));
    }),
  ).then(
    () => undefined,
    () => undefined,
  );
  return loading;
}
// Decoded sounds play on any context, but a load cut short by the old context closing is tried again.
onAudioContextReplaced(() => {
  if (decoded.size < Object.keys(RECORDED).length) loading = null;
});
/** Get the recorded sounds ready ahead of the first press, so the first one is not late. */
export function prepareRadio(): void {
  if (sharedAudioContext) void loadRecorded(sharedAudioContext);
}

/** Play one radio sound. Resolves when it has finished (at once if the phone will not allow sound yet). */
export function radioSound(kind: RadioSound): Promise<void> {
  const ctx = sharedAudioContext;
  if (!ctx || soundMuted.get()) return Promise.resolve();
  try {
    void ctx.resume();
    void loadRecorded(ctx);
    const recorded = decoded.get(kind);
    if (recorded) {
      const source = ctx.createBufferSource();
      source.buffer = recorded;
      const gain = ctx.createGain();
      gain.gain.value = 0.8;
      source.connect(gain).connect(ctx.destination);
      source.start();
      return new Promise((resolve) => setTimeout(resolve, recorded.duration * 1000));
    }
    const now = ctx.currentTime + 0.01;
    let seconds: number;
    if (kind === 'open') {
      // The squelch opening: a short crackle of static, nothing else.
      hiss(ctx, now, 0.14, 0.3);
      seconds = 0.14;
    } else if (kind === 'close') {
      // The roger beep, then the squelch tail: the "kssh" as the channel drops.
      tone(ctx, now, 0.16, 1000, 0.22);
      hiss(ctx, now + 0.17, 0.2, 0.34);
      seconds = 0.37;
    } else if (kind === 'clash') {
      // Two radios keyed at once: a harsh burst of static.
      hiss(ctx, now, 0.6, 0.45, 0.85);
      seconds = 0.6;
    } else {
      tone(ctx, now, 0.12, 190, 0.35, 'sawtooth');
      tone(ctx, now + 0.17, 0.12, 190, 0.35, 'sawtooth');
      seconds = 0.3;
    }
    return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  } catch {
    return Promise.resolve();
  }
}
