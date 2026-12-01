/**
 * Recording and playing voice clips. A clip is recorded while the button is held and sent on release,
 * so it reaches the others a second or two later, and still arrives if they are offline for now.
 */
import { note } from '@/lib/diary.ts';
import { getFile } from '@/lib/files.ts';
import { createStore } from '@/lib/prefs.ts';
import { setTalking } from './state.ts';

// AAC in MP4 plays everywhere (iPhone records nothing else); Opus in WebM is the fallback on older Chrome.
const TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export interface Recording {
  /** Finish and return the clip, or null if it was too short to be meant. */
  stop: () => Promise<{ clip: Blob; durationMs: number } | null>;
  cancel: () => void;
}

/** Start recording from the microphone. Must be called from a press or tap. */
export async function startRecording(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined);
  const chunks: Blob[] = [];
  const began = performance.now();
  recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
  recorder.start();
  const release = () => stream.getTracks().forEach((t) => t.stop());
  return {
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          release();
          const durationMs = performance.now() - began;
          const clip = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
          resolve(durationMs < 400 || clip.size === 0 ? null : { clip, durationMs });
        };
        recorder.state === 'inactive' ? recorder.onstop?.(new Event('stop')) : recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}

/**
 * One audio player for everything the app plays by itself.
 *
 * iPhones only let a page start sound in response to a touch. But a player that has once been started
 * by a touch stays allowed. So on the first touch anywhere in the app, this player plays a moment of
 * silence; after that it can play clips that arrive later, with no tap. (Desktop browsers do not need
 * this, but it does no harm there.)
 */
const player = typeof Audio !== 'undefined' ? new Audio() : null;
/** A real (not empty) quarter-second of silence as a WAV file: some phones refuse to play a file with no sound data. */
function silentWav(): string {
  const rate = 8000;
  const samples = rate / 4;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // 8-bit
  text(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 128 is silence in 8-bit audio
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}
let unlocked = false;
/** A shared Web Audio context for short beeps, unlocked by the same first touch. */
export let sharedAudioContext: AudioContext | null = null;

function unlock(): void {
  // Every touch wakes the audio context, on whatever screen it happens: live walkie-talkie audio is
  // played through it, and it must be ready before anyone has opened the walkie-talkie screen.
  // (Android also puts it back to sleep after the app has been in the background. An iPhone can say
  // "interrupted", which is asleep too.)
  const ctx = audioContext();
  if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  // "Running" with its clock stopped: a touch is the best moment to restart it (see recoverClock).
  else if (ctx && !recovering) {
    const ms = stalledMs(ctx);
    if (ms > STALL_MS) void recoverClock(ctx, ms, resumeDidNotHelp);
  }
  if (unlocked || !player) return;
  unlocked = true;
  player.src = silentWav();
  // If the phone refuses (the touch was not one it accepts), stay locked and try again on the next touch.
  void player.play().catch(() => (unlocked = false));
}

/** The shared audio context, made on first need. It may still be asleep until the phone accepts a touch. */
export function audioContext(): AudioContext | null {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!sharedAudioContext) {
      const ctx = new Ctx();
      // Asleep and awake again: its clock is judged afresh from here.
      ctx.addEventListener('statechange', () => {
        if (seen.ctx === ctx) seen.ctx = null;
      });
      sharedAudioContext = ctx;
    }
  } catch {
    /* beeps will simply be silent */
  }
  return sharedAudioContext;
}
if (typeof document !== 'undefined') {
  for (const type of ['pointerdown', 'touchend', 'pointerup', 'click', 'keydown'] as const) document.addEventListener(type, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => (seen.ctx = null));
}

/**
 * The clock watchdog.
 *
 * An iPhone can leave the audio context saying "running" while its clock has stopped (after its sound
 * kind changes, or the sound is interrupted). Then nothing scheduled on it ever plays, and the microphone
 * tap on it never runs: the walkie-talkie is silent both ways. Seen on a real iPhone, 28 Nov 2026; a
 * tap on the test beep woke it, which is what is done here by itself.
 */
const STALL_MS = 400;
/** The clock's last new value and when it was seen (wall time). */
const seen: { ctx: AudioContext | null; time: number; wall: number } = { ctx: null, time: 0, wall: 0 };
/** How long a running context's clock has stood still, in ms of wall time; 0 if it is moving, or not running. */
function stalledMs(ctx: AudioContext): number {
  const now = performance.now();
  if (seen.ctx !== ctx || ctx.state !== 'running' || document.visibilityState === 'hidden' || ctx.currentTime !== seen.time) {
    seen.ctx = ctx;
    seen.time = ctx.currentTime;
    seen.wall = now;
    return 0;
  }
  return now - seen.wall;
}

let recovering = false;
/** Set when stopping and starting the context did not restart its clock: the next try goes straight to a new context. */
let resumeDidNotHelp = false;
let retryAt = 0;
let retryMs = 5000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** A stuck context may never answer: give up waiting after a second. */
const settle = (p: Promise<unknown>) => Promise.race([p.catch(() => undefined), wait(1000)]);
/** A moment of silence played at once, as the test beep played a sound: it gets the phone's sound going. */
function kick(ctx: AudioContext): void {
  try {
    const source = ctx.createBufferSource();
    source.buffer = ctx.createBuffer(1, 1, 22050);
    source.connect(ctx.destination);
    source.start();
  } catch {
    /* nothing to do */
  }
}
async function keepsTime(ctx: AudioContext): Promise<boolean> {
  const from = ctx.currentTime;
  await wait(300);
  return ctx.state === 'running' && ctx.currentTime - from > 0.1;
}

/** Told each time the shared context is replaced, so whatever was built on the old one is built again. */
const replacedListeners = new Set<(ctx: AudioContext) => void>();
export function onAudioContextReplaced(fn: (ctx: AudioContext) => void): () => void {
  replacedListeners.add(fn);
  return () => replacedListeners.delete(fn);
}
function replaceAudioContext(): AudioContext | null {
  const old = sharedAudioContext;
  sharedAudioContext = null;
  const fresh = audioContext();
  if (!fresh) {
    sharedAudioContext = old;
    return null;
  }
  for (const fn of replacedListeners) {
    try {
      fn(fresh);
    } catch {
      /* one listener failing must not stop the others */
    }
  }
  if (old) void old.close().catch(() => undefined);
  return fresh;
}

/**
 * Restart a stopped clock: first stop and start the context (with a moment of silence), and if its clock
 * still stands still, replace it with a new one. Each first step is taken before anything is awaited, so
 * when this runs from a touch the phone counts it as the touch's doing. A new context made without a touch
 * may stay asleep on an iPhone; then the "tap here to hear" bar asks for one.
 */
async function recoverClock(ctx: AudioContext, behindMs: number, straightToNew = false): Promise<void> {
  recovering = true;
  note('walkie', 'clock-stalled', { state: ctx.state, behindMs: Math.round(behindMs) });
  try {
    if (!straightToNew) {
      const stopped = ctx.suspend();
      const started = ctx.resume();
      kick(ctx);
      await settle(Promise.all([stopped, started]));
      if (await keepsTime(ctx)) {
        resumeDidNotHelp = false;
        retryMs = 5000;
        return note('walkie', 'clock-recovered', { how: 'resume' });
      }
      resumeDidNotHelp = true;
    }
    const fresh = replaceAudioContext();
    if (fresh) {
      const started = fresh.resume();
      kick(fresh);
      await settle(started);
      if (await keepsTime(fresh)) {
        resumeDidNotHelp = false;
        retryMs = 5000;
        return note('walkie', 'clock-recovered', { how: 'new-context' });
      }
    }
    retryAt = performance.now() + retryMs;
    retryMs = Math.min(60_000, retryMs * 2);
    note('walkie', 'clock-recover-failed', { state: sharedAudioContext?.state ?? 'none' });
  } finally {
    recovering = false;
    seen.ctx = null;
  }
}

/**
 * Check the shared context's clock before scheduling sound on it. False while it is stalled or being
 * restarted (the caller drops what it was about to play); a stall found here starts the restart.
 * A context that is not running at all counts as fine here: callers deal with that themselves.
 */
export function audioClockOk(): boolean {
  const ctx = sharedAudioContext;
  if (recovering) return false;
  if (!ctx) return true;
  const ms = stalledMs(ctx);
  if (ms <= STALL_MS) return true;
  if (performance.now() >= retryAt) void recoverClock(ctx, ms, resumeDidNotHelp);
  return false;
}
/** True once the app has been touched, so sound can start by itself. */
export const soundReady = () => unlocked;

/** The clip (by file hash) that is playing right now, for the chat to show which one. */
export const nowPlaying = createStore<string | null>(null);

/** Another way of playing a clip. It is handed a function to register how to stop it early. */
export type SpecialPlayer = (blob: Blob, onStop: (stop: () => void) => void) => Promise<boolean>;
let stopSpecial: (() => void) | null = null;

let playing = false;
const queue: (() => Promise<void>)[] = [];
let draining = false;

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  while (queue.length > 0) await queue.shift()!();
  draining = false;
}

/** Play a clip now, stopping whatever was playing. Resolves when it ends. Marks `member` as talking meanwhile. */
export function playClip(trip: string, hash: string, member: string, special?: SpecialPlayer): Promise<boolean> {
  stopClip();
  return playOne(trip, hash, member, special);
}

/** Stop whatever is playing and forget anything queued. */
export function stopClip(): void {
  queue.length = 0;
  if (playing) player?.pause();
  stopSpecial?.();
}

/**
 * Play a clip after any that are already queued: incoming clips are heard in order, never on top of each other.
 * `onBlocked` is called if the phone would not let it play by itself.
 */
export function queueClip(trip: string, hash: string, member: string, onBlocked?: () => void, around?: { before: () => Promise<void>; after: () => Promise<void>; play?: SpecialPlayer }): void {
  queue.push(async () => {
    // `around` wraps the clip in sounds of its own (the radio's static and beep).
    await around?.before();
    if (!(await playOne(trip, hash, member, around?.play))) return onBlocked?.();
    await around?.after();
  });
  void drain();
}

/** Second way to play: decode the clip and play it through the shared audio context, which a touch has unlocked. */
async function playThroughContext(blob: Blob): Promise<boolean> {
  const ctx = sharedAudioContext;
  if (!ctx) return false;
  try {
    await ctx.resume();
    if (ctx.state !== 'running') return false;
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.onended = () => resolve();
      // Never wait for ever: a context with a stopped clock, or one closed and replaced meanwhile, never says "ended".
      setTimeout(resolve, buffer.duration * 1000 + 2000);
      source.start();
    });
    return true;
  } catch {
    return false;
  }
}

async function playOne(trip: string, hash: string, member: string, special?: SpecialPlayer): Promise<boolean> {
  const blob = await getFile(trip, hash);
  return blob ? playBlob(blob, hash, member, special) : false;
}

/** Play a sound that is already in hand, stopping whatever was playing. `key` names it for "now playing". */
export function playBlobNow(blob: Blob, key: string, member: string, special?: SpecialPlayer): Promise<boolean> {
  stopClip();
  return playBlob(blob, key, member, special);
}

/** Like `queueClip`, for a sound that is already in hand rather than stored under a hash. */
export function queueBlob(blob: Blob, key: string, member: string, onBlocked?: () => void, around?: { before: () => Promise<void>; after: () => Promise<void>; play?: SpecialPlayer }): void {
  queue.push(async () => {
    await around?.before();
    if (!(await playBlob(blob, key, member, around?.play))) return onBlocked?.();
    await around?.after();
  });
  void drain();
}

async function playBlob(blob: Blob, hash: string, member: string, special?: SpecialPlayer): Promise<boolean> {
  if (!player) return false;
  if (special) {
    // A clip with its own way of being played (the walkie-talkie's radio voice). If that fails, play it plainly.
    nowPlaying.set(hash);
    setTalking(member, true);
    const done = await special(blob, (stop) => (stopSpecial = stop)).catch(() => false);
    stopSpecial = null;
    nowPlaying.set(null);
    setTalking(member, false);
    if (done) return true;
  }
  const url = URL.createObjectURL(blob);
  player.src = url;
  playing = true;
  nowPlaying.set(hash);
  setTalking(member, true);
  try {
    await new Promise<void>((resolve, reject) => {
      player.onended = () => resolve();
      player.onpause = () => resolve();
      player.onerror = () => reject(new Error('This clip could not be played'));
      player.play().catch(reject);
    });
    return true;
  } catch {
    // The player was refused (typically an iPhone that has not accepted a touch yet): try the other route.
    return playThroughContext(blob);
  } finally {
    playing = false;
    nowPlaying.set(null);
    player.onended = player.onpause = player.onerror = null;
    setTalking(member, false);
    URL.revokeObjectURL(url);
  }
}
