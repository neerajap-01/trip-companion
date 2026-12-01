/**
 * A whistle from the phone's speaker, for the signal code on the emergency card.
 * A phone speaker is far quieter than a real whistle and carries perhaps a few tens of metres outdoors:
 * useful across a teahouse yard or to someone just out of sight, not across a valley.
 */
let context: AudioContext | null = null;
let stopCurrent: (() => void) | null = null;

/** One blast: a piercing tone around 3 kHz (where hearing is sharpest) with a pea-whistle flutter. */
function blast(ctx: AudioContext, at: number, length: number): void {
  const tone = ctx.createOscillator();
  const flutter = ctx.createOscillator();
  const flutterDepth = ctx.createGain();
  const volume = ctx.createGain();
  tone.type = 'square';
  tone.frequency.value = 3000;
  flutter.frequency.value = 38;
  flutterDepth.gain.value = 180;
  flutter.connect(flutterDepth).connect(tone.frequency);
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(0.9, at + 0.02);
  volume.gain.setValueAtTime(0.9, at + length - 0.04);
  volume.gain.linearRampToValueAtTime(0, at + length);
  tone.connect(volume).connect(ctx.destination);
  tone.start(at);
  flutter.start(at);
  tone.stop(at + length);
  flutter.stop(at + length);
}

export function stopWhistle(): void {
  stopCurrent?.();
  stopCurrent = null;
}

/**
 * Play `count` blasts. With `repeatEveryMs`, the pattern repeats until stopped (the distress call:
 * six blasts across a minute, a minute of silence, and again). Must be started from a tap.
 */
export function playWhistle(count: number, opts: { spacingMs?: number; repeatEveryMs?: number; onEnd?: () => void } = {}): void {
  stopWhistle();
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  context ??= new Ctx();
  const ctx = context;
  void ctx.resume();
  const spacing = (opts.spacingMs ?? 1100) / 1000;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const round = () => {
    if (cancelled) return;
    const start = ctx.currentTime + 0.05;
    for (let i = 0; i < count; i++) blast(ctx, start + i * spacing, Math.min(0.8, spacing * 0.7));
    const total = (count - 1) * spacing + 0.9;
    timer = setTimeout(opts.repeatEveryMs ? round : () => (opts.onEnd?.(), (stopCurrent = null)), opts.repeatEveryMs ?? total * 1000);
  };
  round();
  stopCurrent = () => {
    cancelled = true;
    clearTimeout(timer);
    // Closing the context cuts off anything already scheduled.
    void ctx.close();
    context = null;
    opts.onEnd?.();
  };
}
