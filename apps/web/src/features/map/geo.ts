import { PLACE_BY_ID } from './places.ts';
import routeJson from '@/data/route.json';

export interface Leg {
  from: string;
  to: string;
  distance: number;
  ascent: number;
  descent: number;
  /** [lon, lat, elevation] */
  line: [number, number, number][];
}
export const LEGS = routeJson as Leg[];
export { PLACE_BY_ID };

export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface PathLeg extends Leg {
  /** True when the leg is walked against the direction it is stored in. */
  reversed: boolean;
}

/**
 * Trails that exist but are not the way people normally go between other places. The Jhinu Danda to
 * Ghandruk trail is a way out to the jeeps: without this, Ghandruk to Chhomrong would be sent down
 * through Jhinu Danda (shorter on paper) instead of the usual way by Komrong Danda and Kimrong Khola.
 * Such a trail is only used when it is asked for directly, end to end.
 */
const SIDE_TRAILS = new Set(['jhinu-danda|ghandruk']);
const isSideTrail = (leg: Leg) => SIDE_TRAILS.has(`${leg.from}|${leg.to}`) || SIDE_TRAILS.has(`${leg.to}|${leg.from}`);

/** The legs walked from one place to another, following the mapped trail (shortest by distance, keeping to the usual trails). */
export function pathBetween(from: string, to: string): PathLeg[] | null {
  if (from === to || !PLACE_BY_ID.has(from) || !PLACE_BY_ID.has(to)) return null;
  const best = new Map<string, { cost: number; via: PathLeg | null; prev: string | null }>([[from, { cost: 0, via: null, prev: null }]]);
  const queue = new Set([from]);
  while (queue.size > 0) {
    let current = '';
    for (const id of queue) if (!current || best.get(id)!.cost < best.get(current)!.cost) current = id;
    queue.delete(current);
    if (current === to) break;
    for (const leg of LEGS) {
      const next = leg.from === current ? leg.to : leg.to === current ? leg.from : null;
      if (!next) continue;
      const direct = (leg.from === from && leg.to === to) || (leg.from === to && leg.to === from);
      if (isSideTrail(leg) && !direct) continue;
      const cost = best.get(current)!.cost + leg.distance;
      if (cost < (best.get(next)?.cost ?? Infinity)) {
        best.set(next, { cost, via: { ...leg, reversed: leg.to === current }, prev: current });
        queue.add(next);
      }
    }
  }
  if (!best.has(to)) return null;
  const path: PathLeg[] = [];
  for (let at = to; best.get(at)!.via; at = best.get(at)!.prev!) path.unshift(best.get(at)!.via!);
  return path;
}

export interface PathStats {
  distance: number;
  ascent: number;
  descent: number;
}
export function pathStats(path: PathLeg[]): PathStats {
  return path.reduce(
    (s, leg) => ({ distance: s.distance + leg.distance, ascent: s.ascent + (leg.reversed ? leg.descent : leg.ascent), descent: s.descent + (leg.reversed ? leg.ascent : leg.descent) }),
    { distance: 0, ascent: 0, descent: 0 },
  );
}

export const km = (m: number) => (m >= 9950 ? `${Math.round(m / 1000)} km` : `${(m / 1000).toFixed(1)} km`);
