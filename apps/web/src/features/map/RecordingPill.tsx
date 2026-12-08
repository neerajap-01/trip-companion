import { Link, useRouterState } from '@tanstack/react-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { km } from './geo.ts';
import { duration, recordedMs, recording } from './tracking.ts';

/**
 * Shown on every screen except the map while a walk is being recorded, so it is never forgotten.
 * Tapping it goes back to the map.
 */
export function RecordingPill() {
  const rec = useSyncExternalStore(recording.subscribe, recording.get);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [now, setNow] = useState(Date.now);
  const on = !!rec;
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  if (!rec || path === '/map') return null;
  return (
    <Link
      to="/map"
      className="fixed bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+10px)] left-[calc(var(--nav-w)+max(12px,(100vw-var(--nav-w)-var(--page-w))/2+12px))] z-[46] inline-flex h-11 items-center gap-2 rounded-full border-2 border-ink bg-paper px-3.5 text-sm font-bold text-ink shadow-none active:bg-wash"
      aria-label={`${rec.pausedAt !== null ? 'Recording paused' : 'Recording your walk'}: ${km(rec.distanceM)}, ${duration(recordedMs(rec, now))}. Open the map`}
    >
      <span className={rec.pausedAt !== null ? 'size-2.5 rounded-full bg-ink-soft' : 'size-2.5 animate-pulse rounded-full bg-[#c8102e]'} aria-hidden />
      <span className="tnum">
        {rec.pausedAt !== null && 'Paused · '}
        {km(rec.distanceM)} · {duration(recordedMs(rec, now))}
      </span>
    </Link>
  );
}
