/**
 * Live walkie-talkie audio. While the button is held, the microphone is sent to the other connected
 * phones a fraction of a second at a time; nothing is recorded or kept.
 *
 * To travel over a weak mountain connection the sound is squeezed the way telephone lines do it:
 * 8,000 samples a second, one byte each ("mu-law"). That is about 8 KB a second, and it happens to
 * give the narrow, slightly harsh voice of a real handheld radio.
 */
import { DEVICE } from '@/lib/device.ts';
import { createStore, soundMuted } from '@/lib/prefs.ts';
import { sendAudio, skipAudio } from '@/lib/sync.ts';
import { note } from '@/lib/diary.ts';
import { EchoDetector, VoiceGate } from '@trek/core';
import { audioClockOk, audioContext, onAudioContextReplaced, sharedAudioContext } from './voice.ts';

const RATE = 8000;
/** Played back at three times the sent rate: some phones refuse to play anything slower than 22,050 a second. */
const UPSAMPLE = 3;

function encodeSample(sample: number): number {
  const BIAS = 0x84;
  let s = Math.max(-1, Math.min(1, sample)) * 32767;
  const sign = s < 0 ? 0x80 : 0;
  s = Math.min(32635, Math.abs(s)) + BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}
function decodeSample(byte: number): number {
  const u = ~byte & 0xff;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84;
  return ((u & 0x80 ? -magnitude : magnitude) / 32768);
}

export interface Transmission {
  /** Start sending what the microphone hears. Until this is called the microphone is open but nothing is sent. */
  go: () => void;
  stop: () => void;
}

/**
 * iPhones treat sound made by a web page as "ambient": the silent switch mutes it, unless the page
 * is also using the microphone. That is why a walkie-talkie there stayed silent until its owner had
 * pressed to talk once. Newer iPhones let a page say what its sound is for; "playback" is heard
 * whatever the switch says. (Nothing happens on phones without this setting.)
 */
type AudioSession = { type: string };
const audioSession = (): AudioSession | undefined => (navigator as Navigator & { audioSession?: AudioSession }).audioSession;
let wanted = 0;
let lastType = '';
/** While the microphone is wanted, the sound kind must allow recording: in "playback" an iPhone refuses the microphone outright, without even asking. */
let recording = 0;
function applySession(): void {
  try {
    const session = audioSession();
    const type = recording > 0 ? 'play-and-record' : wanted > 0 ? 'playback' : 'auto';
    if (!session || type === lastType) return;
    session.type = lastType = type;
    note('walkie', 'sound-kind', { type });
  } catch {
    /* an older phone: unchanged */
  }
}
/** The walkie-talkie screen and pocket mode hold "playback" for as long as they are open. */
export function setListening(on: boolean): void {
  wanted = Math.max(0, wanted + (on ? 1 : -1));
  applySession();
}
let voiceTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * On any other screen, "playback" is taken only while a voice is actually coming in, and given back
 * a few seconds after it stops. So the voice is heard with the silent switch on wherever the person
 * is in the app, and their music is only interrupted while someone is talking.
 */
function voiceArriving(): void {
  if (voiceTimer === undefined) {
    wanted += 1;
    applySession();
  }
  clearTimeout(voiceTimer);
  voiceTimer = setTimeout(() => {
    voiceTimer = undefined;
    wanted = Math.max(0, wanted - 1);
    applySession();
  }, 5000);
}

/** How many microphones this page holds open right now. It must be 0 whenever nobody is pressing. */
let openMics = 0;

/**
 * Open the microphone and start sending. Must be called from a press. Throws if the microphone is refused.
 * `onEcho` is called each time this phone hears its own voice coming back from another phone close by.
 */
export async function startTransmission(onEcho?: () => void): Promise<Transmission> {
  const ctx = audioContext();
  if (!ctx) throw new Error(`This ${DEVICE} cannot process sound`);
  // The phone's own automatic volume is off: it turns quiet sound up, including another phone's
  // speaker nearby, which is what makes two close phones ring. Loudness is evened out here instead,
  // by the level of speech only (see VoiceGate).
  recording += 1;
  applySession();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } });
  } catch (err) {
    recording -= 1;
    applySession();
    throw err;
  }
  openMics += 1;
  // Once the microphone is open the phone lets sound run, even if this press is the first touch.
  await (sharedAudioContext ?? ctx).resume().catch(() => undefined);
  let source: MediaStreamAudioSourceNode;
  let tap: ScriptProcessorNode;
  let silent: GainNode;
  let step = 1;
  let position = 0;
  let sum = 0;
  let count = 0;
  let live = false;
  let stopped = false;
  let quietPieces = 0;
  let echoQuietUntil = 0;
  const gate = new VoiceGate();
  let echo = new EchoDetector();
  const hear = (event: AudioProcessingEvent) => {
    if (!live) return;
    const input = event.inputBuffer.getChannelData(0);
    const out: number[] = [];
    // Bring the phone's sample rate down to 8,000 by averaging each group of samples.
    for (let i = 0; i < input.length; i++) {
      sum += input[i]!;
      count++;
      position++;
      if (position >= step) {
        position -= step;
        out.push(sum / count);
        sum = 0;
        count = 0;
      }
    }
    if (out.length === 0) return;
    const { open, gain } = gate.process(out);
    const piece = new Float32Array(out.length);
    if (open) for (let i = 0; i < out.length; i++) piece[i] = Math.max(-1, Math.min(1, out[i]! * gain));
    if (open) {
      quietPieces = 0;
      sendAudio(Uint8Array.from(piece, encodeSample));
    } else if (++quietPieces % 20 === 0) {
      // Not talking: nothing is sent, bar a moment of silence now and then so the others still see the channel held.
      sendAudio(new Uint8Array(piece.length).fill(encodeSample(0)));
    } else {
      skipAudio();
    }
    // The browser tests cannot make a real echo (their pretend microphone loses sound under load), so
    // they say "an echo was heard" through this switch. Recognising one is tested on recorded speech.
    const forced = (window as unknown as { __trekEchoHeard?: boolean }).__trekEchoHeard === true;
    if (forced) (window as unknown as { __trekEchoHeard?: boolean }).__trekEchoHeard = false;
    if ((forced || echo.push(piece)) && performance.now() > echoQuietUntil) {
      note('walkie', 'echo-heard', { delayMs: Math.round(echo.lastLagMs), match: +echo.lastScore.toFixed(2) });
      // Start listening afresh, and give what is done about it a moment to take effect, before judging again.
      echo = new EchoDetector();
      echoQuietUntil = performance.now() + 2000;
      onEcho?.();
    }
  };
  const wire = (on: AudioContext) => {
    source = on.createMediaStreamSource(stream);
    // Simple and supported on every phone browser, including older iPhones.
    tap = on.createScriptProcessor(2048, 1, 1);
    silent = on.createGain();
    silent.gain.value = 0; // the tap only runs while connected to an output; this keeps it inaudible
    step = on.sampleRate / RATE;
    position = sum = count = 0;
    tap.onaudioprocess = hear;
    source.connect(tap).connect(silent).connect(on.destination);
  };
  const unwire = () => {
    tap.onaudioprocess = null;
    source.disconnect();
    tap.disconnect();
    silent.disconnect();
  };
  // (Re-read: the context may have been replaced while the microphone was opening.)
  wire(sharedAudioContext ?? ctx);
  // The audio context was replaced (its clock had stopped): the same microphone is wired to the new one.
  const offReplaced = onAudioContextReplaced((fresh) => {
    unwire();
    wire(fresh);
  });
  // A stopped clock stops this tap too, and nothing would be sent: keep an eye on it while the microphone is open.
  audioClockOk();
  const watchdog = setInterval(audioClockOk, 250);
  return {
    go: () => {
      live = true;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      live = false;
      openMics -= 1;
      clearInterval(watchdog);
      offReplaced();
      unwire();
      stream.getTracks().forEach((t) => t.stop());
      recording -= 1;
      applySession();
    },
  };
}
export const microphonesOpen = () => openMics;

// ------------------------------------------------------------------ receiving

/** Goes up each time a piece of live audio arrives, so a screen can show that sound is coming in. */
export const liveHeard = createStore(0);

let chain: AudioNode | null = null;
let outGain: GainNode | null = null;
const FULL = 1.6;
/** Almost off. Any more and two phones side by side still ring; at that distance the voice is heard directly. */
const DUCKED = 0.05;
let duckedUntil = 0;
/**
 * Turn this phone's walkie-talkie speaker down for a while. Asked for by a talker whose microphone
 * is hearing itself from a phone close by; at that distance the voice is heard directly anyway.
 */
/** True while this phone's walkie-talkie speaker is turned right down, for the screen to say so. */
export const speakerDown = createStore(false);
let downTimer: ReturnType<typeof setTimeout> | undefined;
/** Until this time the owner has said "keep my speaker up", and requests to turn it down are ignored. */
let keepUpUntil = 0;
export function duckSpeaker(ms: number): void {
  if (ms > 0 && Date.now() < keepUpUntil) return note('walkie', 'turn-down-ignored');
  if (ms <= 0 && !speakerDucked()) return;
  duckedUntil = ms > 0 ? Date.now() + ms : 0;
  note('walkie', ms > 0 ? 'speaker-turned-down' : 'speaker-back-up');
  if (outGain && sharedAudioContext) outGain.gain.setTargetAtTime(ms > 0 ? DUCKED : FULL, sharedAudioContext.currentTime, 0.05);
  speakerDown.set(ms > 0);
  clearTimeout(downTimer);
  if (ms > 0) downTimer = setTimeout(() => duckSpeaker(0), ms);
}
/** The owner's own choice, for standing next to the others: speaker right down until they turn it up again. */
export function quietSpeaker(): void {
  keepUpUntil = 0;
  duckSpeaker(2 * 60 * 60_000);
  note('walkie', 'owner-turned-speaker-down');
}
/** The owner's own choice: full volume again, and stay there for ten minutes whatever the talker's phone asks. */
export function keepSpeakerUp(): void {
  duckSpeaker(0);
  keepUpUntil = Date.now() + 10 * 60_000;
  note('walkie', 'owner-kept-speaker-up');
}
export const speakerDucked = () => Date.now() < duckedUntil;
/** The "radio speaker": only the middle of the voice range, pushed a little hard. Built once. */
function speaker(ctx: AudioContext): AudioNode {
  if (chain) return chain;
  const low = ctx.createBiquadFilter();
  low.type = 'highpass';
  low.frequency.value = 380;
  const high = ctx.createBiquadFilter();
  high.type = 'lowpass';
  high.frequency.value = 3000;
  const shaper = ctx.createWaveShaper();
  const curve = new Float32Array(new ArrayBuffer(1024 * 4));
  for (let i = 0; i < 1024; i++) {
    const x = (i / 1023) * 2 - 1;
    curve[i] = Math.tanh(x * 2.5) / Math.tanh(2.5);
  }
  shaper.curve = curve;
  const out = ctx.createGain();
  out.gain.value = speakerDucked() ? DUCKED : FULL;
  outGain = out;
  low.connect(high).connect(shaper).connect(out).connect(ctx.destination);
  chain = low;
  return low;
}

/** True while a voice is coming in but the phone will not play it until the screen is touched (an iPhone just opened). */
export const soundLocked = createStore(false);

let playUntil = 0;
// A new audio context (the old one's clock had stopped) starts its clock at 0: nothing built on the old one is kept.
onAudioContextReplaced(() => {
  chain = null;
  outGain = null;
  playUntil = 0;
});
/** Play one piece of live audio straight after the previous one. */
export function playLive(audio: Uint8Array): void {
  // Made here if nothing has made it yet: someone can start talking before this phone has opened the walkie-talkie.
  const ctx = sharedAudioContext ?? audioContext();
  liveHeard.set((n) => n + 1);
  if (soundMuted.get()) return;
  voiceArriving();
  if (!ctx) return;
  // "Running" with its clock stopped (an iPhone after its sound was interrupted): nothing scheduled would
  // ever play. This piece is lost while the clock is restarted; the ones after it play.
  if (!audioClockOk()) return;
  if (ctx.state !== 'running') {
    // Asleep (not touched yet, or back from the background): wake it. Pieces arrive several times a second, so the next one plays.
    note('walkie', 'speaker-asleep', { state: ctx.state });
    soundLocked.set(true);
    void ctx.resume().catch(() => undefined);
    return;
  }
  if (soundLocked.get()) soundLocked.set(false);
  // Never more than a second waiting to be played: live sound that cannot be played now is dropped,
  // not queued, or everything after it would be heard later and later.
  if (playUntil - ctx.currentTime > 1) {
    note('walkie', 'play-queue-full');
    return;
  }
  if (outGain && !speakerDucked() && outGain.gain.value < FULL - 0.01) outGain.gain.setTargetAtTime(FULL, ctx.currentTime, 0.2);
  const buffer = ctx.createBuffer(1, audio.length * UPSAMPLE, RATE * UPSAMPLE);
  const data = buffer.getChannelData(0);
  let previous = decodeSample(audio[0]!);
  for (let i = 0; i < audio.length; i++) {
    const sample = decodeSample(audio[i]!);
    // Straight lines between the sent samples fill in the extra ones.
    for (let k = 0; k < UPSAMPLE; k++) data[i * UPSAMPLE + k] = previous + ((sample - previous) * (k + 1)) / UPSAMPLE;
    previous = sample;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(speaker(ctx));
  // A little held back at the start of a transmission, so uneven arrival does not cause gaps.
  if (playUntil < ctx.currentTime + 0.02) playUntil = ctx.currentTime + 0.14;
  source.start(playUntil);
  playUntil += buffer.duration;
}

/** Seconds of received audio still waiting to be played. */
export const liveBacklog = (): number => Math.max(0, playUntil - (sharedAudioContext?.currentTime ?? 0));
