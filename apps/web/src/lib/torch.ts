/**
 * Light signals: the camera flash where the browser allows it (Chrome on Android), and the whole screen
 * flashing white everywhere else (iPhones do not let web pages switch the flash on).
 */
type TorchTrack = MediaStreamTrack & { getCapabilities?: () => MediaTrackCapabilities & { torch?: boolean } };

export interface LightSignal {
  /** True when the camera flash is being used; false when only the screen is flashing. */
  usingFlash: boolean;
  stop: () => void;
}

/** On/off steps in milliseconds: on, off, on, off… */
const UNIT = 220;
const DOT = [UNIT, UNIT];
const DASH = [UNIT * 3, UNIT];
/** · · ·  – – –  · · ·  then a pause, as in Morse code for SOS. */
export const SOS_PATTERN = [...DOT, ...DOT, UNIT, UNIT * 3, ...DASH, ...DASH, UNIT * 3, UNIT * 3, ...DOT, ...DOT, UNIT, UNIT * 7];
/** A steady blink, once a second: easy to spot and easy on the eyes. */
export const BLINK_PATTERN = [500, 500];
/**
 * A quick flicker: three flashes a second. That is the fastest rate accessibility guidance allows,
 * because faster flashing can trigger seizures in people with photosensitive epilepsy.
 */
export const FLICKER_PATTERN = [165, 168];

/**
 * Start a repeating light pattern. `onScreen(true/false)` is called for every step so the page can
 * flash too. Must be started from a tap.
 */
export async function startLight(pattern: readonly number[], onScreen: (on: boolean) => void, useFlash = true): Promise<LightSignal> {
  let track: TorchTrack | null = null;
  let stream: MediaStream | null = null;
  // Keep the screen from dimming or locking while it is the signal.
  const wake = await (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').catch(() => null);
  if (useFlash)
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const candidate = stream.getVideoTracks()[0] as TorchTrack | undefined;
    // `torch` is not in the standard type definitions yet.
    if ((candidate?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) track = candidate!;
    else stream.getTracks().forEach((t) => t.stop());
  } catch {
    /* no camera, or permission refused: the screen alone will do */
  }

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (on: boolean) => {
    onScreen(on);
    void track?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined);
  };
  let step = 0;
  const next = () => {
    if (stopped) return;
    set(step % 2 === 0);
    timer = setTimeout(next, pattern[step % pattern.length]);
    step += 1;
  };
  next();

  return {
    usingFlash: !!track,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      set(false);
      stream?.getTracks().forEach((t) => t.stop());
      void wake?.release().catch(() => undefined);
    },
  };
}
