/**
 * Where the phone is, for the weather, the sun times and "you are here" labels.
 * The last fix is remembered, so screens have something to show at once and offline.
 */
import { useCallback, useEffect, useState } from 'react';
import { PLACES } from '@/features/map/places.ts';
import { getPref, setPref } from './prefs.ts';

export interface Fix {
  lat: number;
  lon: number;
  /** When the fix was taken (ms). */
  at: number;
}

/** The last position this phone knew, if any. */
export const lastFix = (): Fix | null => readFix();

function readFix(): Fix | null {
  try {
    const fix = JSON.parse(getPref('fix') ?? 'null') as Fix | null;
    return fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lon) ? fix : null;
  } catch {
    return null;
  }
}

export function saveFix(lat: number, lon: number): Fix {
  const fix = { lat, lon, at: Date.now() };
  setPref('fix', JSON.stringify(fix));
  setPref('position', `${lat},${lon}`); // read by the theme, to follow the local sunrise and sunset
  return fix;
}

/**
 * The phone's position. If location is already allowed it refreshes quietly when the screen opens;
 * otherwise nothing is asked until `request` is called from a tap.
 */
export function usePosition(): { fix: Fix | null; asking: boolean; denied: boolean; request: () => void } {
  const [fix, setFix] = useState<Fix | null>(readFix);
  const [asking, setAsking] = useState(false);
  const [denied, setDenied] = useState(false);

  const locate = useCallback((announce: boolean) => {
    if (!navigator.geolocation) return;
    if (announce) setAsking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFix(saveFix(pos.coords.latitude, pos.coords.longitude));
        setAsking(false);
        setDenied(false);
      },
      (err) => {
        setAsking(false);
        if (err.code === err.PERMISSION_DENIED) setDenied(true);
      },
      // City-level accuracy is plenty here, and far kinder to the battery than a precise fix.
      { enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 20_000 },
    );
  }, []);

  useEffect(() => {
    void navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((p) => p.state === 'granted' && locate(false))
      .catch(() => undefined);
  }, [locate]);

  return { fix, asking, denied, request: () => locate(true) };
}

/** Big cities the group passes through, for naming a position that is not on the trail map. Rough centres. */
const CITIES = [
  { name: 'Bengaluru', lat: 12.97, lon: 77.59 },
  { name: 'Delhi', lat: 28.61, lon: 77.21 },
  { name: 'Mumbai', lat: 19.08, lon: 72.88 },
  { name: 'Kathmandu', lat: 27.71, lon: 85.32 },
  { name: 'Pokhara', lat: 28.21, lon: 83.99 },
];

function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** A name for a position: the trail village you are in, else the city you are near, else its coordinates. */
export function nameOf(pos: { lat: number; lon: number }): string {
  let village: { name: string; km: number } | null = null;
  for (const p of PLACES) {
    const km = distanceKm(pos, p);
    if (km < 2.5 && (!village || km < village.km)) village = { name: p.name.replace(/\s*\([^)]*\)/g, ''), km };
  }
  if (village) return village.name;
  let city: { name: string; km: number } | null = null;
  for (const c of CITIES) {
    const km = distanceKm(pos, c);
    if (km < 60 && (!city || km < city.km)) city = { name: c.name, km };
  }
  if (city) return city.name;
  return `${Math.abs(pos.lat).toFixed(2)}°${pos.lat >= 0 ? 'N' : 'S'}, ${Math.abs(pos.lon).toFixed(2)}°${pos.lon >= 0 ? 'E' : 'W'}`;
}
