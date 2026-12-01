import { DEVICE } from '@/lib/device.ts';
/**
 * Settings that belong to a trip, not to the device: which chat messages have been read, which map
 * layers are shown, whether location is shared with that group. Each trip keeps its own copy (the
 * trip's id is part of the name they are saved under), so with several trips on one device they
 * never show through from one into another, and each is as it was left when it is opened again.
 */
export const PER_TRIP_PREFS = ['position', 'chatRead', 'mapCard', 'mapHidden', 'mapLines', 'sosTab', 'shareLocation', 'shareAsked', 'moneyTab', 'list', 'whose-todo', 'whose-packing', 'whose-documents', 'currency', 'showIn', 'nudgeSeen', 'downloads'];

function nameOf(key: string): string {
  if (!PER_TRIP_PREFS.includes(key)) return `trek.${key}`;
  return `trek.${key}@${localStorage.getItem('trek.trip') ?? ''}`;
}

/** Small saved preferences. localStorage can be unavailable (private mode), so every access is guarded. */
export function getPref(key: string): string | null {
  try {
    return localStorage.getItem(nameOf(key));
  } catch {
    return null;
  }
}
export function setPref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(nameOf(key));
    else localStorage.setItem(nameOf(key), value);
  } catch {
    /* preference simply does not persist */
  }
}

type Listener = () => void;
/** A tiny observable value, readable from React with useSyncExternalStore. */
export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set(next: T | ((current: T) => T)) {
      const resolved = typeof next === 'function' ? (next as (c: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      value = resolved;
      for (const l of listeners) l();
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * Browsers only allow the microphone, location, camera and offline mode on a secure address
 * (https, or localhost on the same machine). True when this page is not on one.
 */
export const insecureAddress = () => typeof window !== 'undefined' && window.isSecureContext === false;
export const INSECURE_REASON = `This needs the secure (https) address of the app. On this test address the browser blocks it, whatever the ${DEVICE} settings say.`;

/**
 * Mute: the app makes no sound by itself (walkie-talkie, radio beeps, alert tones). Remembered per phone.
 * Sounds the owner starts on purpose (a whistle signal, tapping play on a voice message) still play,
 * and so does the tone for someone calling for help.
 */
export const soundMuted = createStore(getPref('muted') === 'on');
export function setSoundMuted(on: boolean): void {
  setPref('muted', on ? 'on' : null);
  soundMuted.set(on);
}
