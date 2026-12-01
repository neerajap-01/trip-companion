import { DEFAULT_ZONE, isZone, utcToZoned, zoneOffsetMin, zoneShort } from '@trek/core';
import { useEffect, useState } from 'react';

/**
 * "Now", with an optional shift for previewing another day: open the app with ?now=2026-12-07T09:00
 * (Nepal time) to see it as it will look then. ?now=off returns to the real clock.
 */
let shiftMs = 0;
try {
  const param = new URLSearchParams(location.search).get('now');
  if (param === 'off') sessionStorage.removeItem('trek.nowShift');
  else if (param) sessionStorage.setItem('trek.nowShift', String(Date.parse(`${param}:00+05:45`) - Date.now()));
  shiftMs = Number(sessionStorage.getItem('trek.nowShift')) || 0;
} catch {
  /* no preview */
}
export const appNow = () => Date.now() + shiftMs;
export const isPreviewingTime = () => shiftMs !== 0;

/** Re-render on a timer, for "5 min ago" labels and the daylight bar. */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(appNow);
  useEffect(() => {
    const tick = () => setNow(appNow());
    const id = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);
  return now;
}

export function ago(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** The zone the phone itself is in, whichever it is. (Two old spellings are brought to their current names.) */
export function deviceZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone === 'Asia/Katmandu') return 'Asia/Kathmandu';
    if (zone === 'Asia/Calcutta') return 'Asia/Kolkata';
    if (zone && isZone(zone)) return zone;
  } catch {
    /* fall through */
  }
  return DEFAULT_ZONE;
}

/**
 * The zone to put beside a time, or '' when there is no need: a time is tagged only when the place
 * it belongs to keeps a different clock from this phone right now. So in Nepal, on Nepal time,
 * nothing is tagged; planning the same trip from India, every Nepal time says "NPT".
 */
export const zoneTag = (zone: string): string => (zoneOffsetMin(zone) === zoneOffsetMin(deviceZone()) ? '' : zoneShort(zone));

/** Today's date and the time now, on the phone's own clock. */
export const nowLocal = (now = appNow()) => utcToZoned(now, deviceZone());
