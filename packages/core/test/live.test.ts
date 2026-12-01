/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EchoDetector, Freshness, VoiceGate } from '../src/live.ts';

/** Real (computer-spoken) speech, 8,000 samples a second. */
function speech(name: string): Float32Array {
  const bytes = readFileSync(join(import.meta.dirname, 'fixtures', `${name}.wav`));
  const at = bytes.indexOf('data') + 8;
  const out = new Float32Array((bytes.length - at) >> 1);
  for (let i = 0; i < out.length; i++) out[i] = bytes.readInt16LE(at + i * 2) / 32768;
  return out;
}

const PIECE = 341;

/**
 * Someone talking into phone A while phone B, `coupling` loud and `delayMs` later, plays A's sound
 * back into A's microphone. Returns when the echo was noticed (seconds, or null), and how loud the
 * last second sent was.
 */
function talk(voice: Float32Array, coupling: number, delayMs: number, speaker = 1) {
  const delay = Math.round((delayMs / 1000) * 8000);
  const sent = new Float32Array(voice.length);
  const gate = new VoiceGate();
  const detector = new EchoDetector();
  let noticed: number | null = null;
  let high = 0;
  let low = 0;
  let strongest = 0;
  for (let start = 0; start + PIECE <= voice.length; start += PIECE) {
    const mic = new Float32Array(PIECE);
    for (let i = 0; i < PIECE; i++) {
      const n = start + i;
      let echo = 0;
      if (coupling > 0 && n - delay > 0) {
        // The other phone's small speaker: thin, and pushed hard.
        high = 0.85 * (high + sent[n - delay]! - sent[n - delay - 1]!);
        low += 0.6 * (high - low);
        echo = (Math.tanh(low * 2.5) / Math.tanh(2.5)) * 1.6 * speaker;
      }
      mic[i] = voice[n]! * 0.5 + coupling * echo + Math.sin(n * 12.9898) * 0.002;
    }
    const { open, gain } = gate.process(mic);
    for (let i = 0; i < PIECE; i++) sent[start + i] = open ? Math.max(-1, Math.min(1, mic[i]! * gain)) : 0;
    if (detector.push(sent.subarray(start, start + PIECE)) && noticed === null) noticed = start / 8000;
    strongest = Math.max(strongest, detector.lastScore);
  }
  let tail = 0;
  for (let i = sent.length - 8000; i < sent.length; i++) tail += sent[i]! ** 2;
  return { noticed, strongest, tail: Math.sqrt(tail / 8000) };
}

describe('echo between phones that are close together', () => {
  const voices = [speech('speech-a'), speech('speech-b')];

  it('ordinary talking is never taken for an echo', () => {
    for (const voice of voices) {
      const result = talk(voice, 0, 400);
      expect(result.noticed).toBeNull();
      // A passing likeness now and then is normal; an echo is a strong one that keeps coming back at the same delay.
      expect(result.strongest).toBeLessThan(0.6);
    }
  });

  it('a faint echo, a strong one and a runaway one are all noticed within a few seconds, at any delay', () => {
    for (const voice of voices)
      for (const coupling of [0.1, 0.3, 0.6])
        for (const delayMs of [250, 500, 1000]) {
          const { noticed } = talk(voice, coupling, delayMs);
          expect(noticed, `coupling ${coupling}, delay ${delayMs}`).not.toBeNull();
          expect(noticed!).toBeLessThan(7);
        }
  });

  it('turning the other phone down stops a runaway echo', () => {
    const loud = talk(voices[0]!, 0.6, 500);
    const quiet = talk(voices[0]!, 0.6, 500, 0.2);
    expect(loud.tail).toBeGreaterThan(0.5); // ringing at full blast
    expect(quiet.tail).toBeLessThan(0.15); // back to the level of a voice
  });
});

describe('the gate', () => {
  it('sends speech and holds back the quiet between, without turning the quiet up', () => {
    const gate = new VoiceGate();
    const loud = Float32Array.from({ length: PIECE }, (_, i) => Math.sin(i / 3) * 0.3);
    const room = Float32Array.from({ length: PIECE }, (_, i) => Math.sin(i * 7.1) * 0.004);
    for (let i = 0; i < 20; i++) expect(gate.process(loud).open).toBe(true);
    const during = gate.process(loud).gain;
    let open = true;
    for (let i = 0; i < 40; i++) open = gate.process(room).open; // 1.7 seconds of room noise
    expect(open).toBe(false);
    // Long quiet does not raise the volume: the loudness is set by speech alone.
    expect(gate.process(room).gain).toBeLessThanOrEqual(during * 1.15);
    // A much quieter copy of the voice (another phone's speaker across the table) stays shut out.
    const copy = loud.map((v) => v * 0.1);
    expect(gate.process(copy).open).toBe(false);
    expect(gate.process(loud).open).toBe(true);
  });
});

describe('freshness of live sound', () => {
  const samples = 341;
  const pieceMs = (samples / 8000) * 1000;

  it('sound arriving at the pace it was spoken is always fresh, however long the delay', () => {
    const fresh = new Freshness();
    for (let i = 0; i < 1400; i++) expect(fresh.accept(5000 + i * pieceMs, i, samples).fresh).toBe(true);
  });

  it('a line slower than speech: pieces fall behind and are dropped, never played late', () => {
    const fresh = new Freshness();
    const played: number[] = [];
    // Each piece takes twice as long to arrive as it lasts.
    for (let i = 0; i < 400; i++) if (fresh.accept(i * pieceMs * 2, i, samples).fresh) played.push(i);
    expect(played.length).toBeGreaterThan(10);
    expect(played.length).toBeLessThan(40); // about the first 1.2 seconds, then nothing stale
    expect(Math.max(...played)).toBeLessThan(40);
  });

  it('a short hiccup is ridden out; silence that was not sent is not mistaken for lateness; a new press starts afresh', () => {
    const fresh = new Freshness();
    let now = 0;
    for (let i = 0; i < 50; i++) expect(fresh.accept((now = i * pieceMs), i, samples).fresh).toBe(true);
    // 600 ms stall, then the held pieces arrive together.
    now += 600;
    for (let i = 50; i < 64; i++) expect(fresh.accept(now, i, samples).fresh).toBe(true);
    // The sender skipped 20 pieces of silence (their numbers are skipped too): the next piece is on time.
    now += 20 * pieceMs;
    expect(fresh.accept(now, 84, samples).lateMs).toBeLessThan(700);
    // Far behind, then a pause and a new press: fresh again.
    expect(fresh.accept(now + 1400, 85, samples).fresh).toBe(false);
    expect(fresh.accept(now + 9000, 86, samples).fresh).toBe(true);
  });

  it('piece numbers wrap round without confusion', () => {
    const fresh = new Freshness();
    for (let i = 0; i < 100; i++) expect(fresh.accept(i * pieceMs, (65500 + i) % 65536, samples).fresh).toBe(true);
  });
});
