import { Moon } from 'lucide-react';
import { setListening } from '@/features/group/live.ts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { km } from '@/features/map/geo.ts';
import { duration, recordedMs, recording } from '@/features/map/tracking.ts';
import { DEVICE } from '@/lib/device.ts';
import { createStore } from '@/lib/prefs.ts';

/**
 * Pocket mode: the way to keep the app working while the phone is put away.
 *
 * A web app is paused the moment the screen turns off: walk recording stops and the walkie-talkie
 * goes quiet. It cannot stop the phone doing that. What it is allowed to do is keep the screen on.
 * So pocket mode keeps the screen on but nearly black (which costs little battery, least of all on
 * an OLED screen), and ignores stray touches so nothing is pressed in a pocket.
 */
export const pocketMode = createStore(false);

type WakeLock = { release: () => Promise<void> };
const requestWake = () => (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLock> } }).wakeLock?.request('screen');

/** How long the "Turn off" button stays up after a touch, before the screen goes dark again. */
const AWAKE_MS = 5000;

export function Pocket() {
  const on = useSyncExternalStore(pocketMode.subscribe, pocketMode.get);
  const rec = useSyncExternalStore(recording.subscribe, recording.get);
  const [now, setNow] = useState(Date.now);
  const [awake, setAwake] = useState(false);
  const [held, setHeld] = useState<boolean | null>(null);
  const sleep = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Keep the screen on for as long as pocket mode is on. The phone takes the lock away whenever the
  // app is left, so it is asked for again each time the app comes back.
  // Listening with the phone put away: heard even with an iPhone's silent switch on.
  useEffect(() => {
    if (!on) return;
    setListening(true);
    return () => setListening(false);
  }, [on]);

  useEffect(() => {
    if (!on) return;
    let lock: WakeLock | null = null;
    let over = false;
    const wake = () => {
      const request = requestWake();
      if (!request) return setHeld(false);
      void request
        .then((l) => {
          if (over) return void l.release();
          lock = l;
          setHeld(true);
        })
        .catch(() => setHeld(false));
    };
    wake();
    const again = () => document.visibilityState === 'visible' && wake();
    document.addEventListener('visibilitychange', again);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', again);
      clearInterval(clock);
      void lock?.release();
      setHeld(null);
      setAwake(false);
    };
  }, [on]);

  if (!on) return null;
  const touch = () => {
    setAwake(true);
    clearTimeout(sleep.current);
    sleep.current = setTimeout(() => setAwake(false), AWAKE_MS);
  };
  const time = new Date(now).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
  // The dim words move a little each minute, so nothing is left burned into the screen.
  const drift = (Math.floor(now / 60_000) % 5) - 2;

  return (
    <div
      className="fixed inset-0 z-[75] flex select-none flex-col items-center justify-center bg-black px-8 text-center"
      role="dialog"
      aria-modal="true"
      aria-label="Pocket mode"
      onPointerDown={touch}
      style={{ touchAction: 'none' }}
    >
      <div className={awake ? 'text-white/80' : 'text-white/25'} style={{ transform: `translateY(${drift * 14}px)` }}>
        <p className="flex items-center justify-center gap-2 text-sm font-semibold">
          <Moon className="size-4" aria-hidden />
          Pocket mode
        </p>
        <p className="display tnum mt-2 text-3xl">{time}</p>
        {rec && (
          <p className="tnum mt-1 text-lg">
            {rec.pausedAt !== null && 'Paused · '}
            {km(rec.distanceM)} · {duration(recordedMs(rec, now))}
          </p>
        )}
        <p className="mt-3 text-sm">{rec ? 'Recording your walk. The walkie-talkie is listening.' : 'The walkie-talkie is listening.'}</p>
        {held === false && <p className="mt-3 text-sm font-semibold text-[#ffb347]">This {DEVICE} will not keep its screen on for the app. Set the screen to never lock in its settings while you use this.</p>}
      </div>

      <div className="mt-10 h-14">
        {awake ? (
          <button type="button" onClick={() => pocketMode.set(false)} className="h-14 rounded-full bg-white px-7 font-bold text-black active:opacity-80">
            Turn off pocket mode
          </button>
        ) : (
          <p className="pt-4 text-sm text-white/25">Touch the screen to turn this off</p>
        )}
      </div>
    </div>
  );
}
