/**
 * How long a walk takes, and whether it ends in daylight.
 *
 * The time comes from the trail itself: how far it is and how much it climbs and drops. The rule is the
 * one printed on Swiss and German trail signs (DIN 33466): 4 km an hour on the flat, 300 m of climb an
 * hour, 500 m of descent an hour, and the smaller of the two counts half. On these trails it lands on the
 * times the guidebooks give, which already allow for short rests but not for lunch.
 */
import { formatDuration, formatTime, sunTimes, utcToZoned, VALLEY_DUSK_BUFFER_MIN, zonedToUtc } from '@trek/core';
import { createStore } from '@/lib/prefs.ts';
import { LEGS, pathBetween, type Leg, type PathLeg } from './geo.ts';

export interface Stretch {
  distance: number;
  ascent: number;
  descent: number;
}

/** Minutes on foot for one stretch of trail. */
export function stretchMinutes(s: Stretch): number {
  const flat = s.distance / 4000;
  const steep = s.ascent / 300 + s.descent / 500;
  return (Math.max(flat, steep) + Math.min(flat, steep) / 2) * 60;
}

const asWalked = (leg: PathLeg): Stretch => ({ distance: leg.distance, ascent: leg.reversed ? leg.descent : leg.ascent, descent: leg.reversed ? leg.ascent : leg.descent });

export interface Walk {
  distance: number;
  minutes: number;
  /** Metres climbed and descended along the way. */
  ascent: number;
  descent: number;
}
const total = (stretches: Stretch[]): Walk =>
  stretches.reduce<Walk>((sum, s) => ({ distance: sum.distance + s.distance, minutes: sum.minutes + stretchMinutes(s), ascent: sum.ascent + s.ascent, descent: sum.descent + s.descent }), { distance: 0, minutes: 0, ascent: 0, descent: 0 });

/** The whole of a mapped walk, leg by leg. */
export const walkOf = (path: PathLeg[]): Walk => total(path.map(asWalked));

/** An estimate is never exact to the minute, so it is not shown as if it were. */
export const roundMinutes = (m: number) => (m < 20 ? Math.max(5, Math.round(m / 5) * 5) : m < 120 ? Math.round(m / 10) * 10 : Math.round(m / 15) * 15);
export const walkTime = (minutes: number) => formatDuration(roundMinutes(minutes));

// ------------------------------------------------------------------ a position on the trails

interface Sums {
  /** Running totals at each point of the leg's line, as measured from the line itself. */
  dist: number[];
  up: number[];
  down: number[];
  /** What turns a measured total into the leg's own figures (the line's heights are noisier than the leg's totals). */
  fDist: number;
  fUp: number;
  fDown: number;
}
const sums = new Map<Leg, Sums>();
const RAD = Math.PI / 180;
const flatM = (a: number[], b: number[]) => Math.hypot((b[0]! - a[0]!) * 111_320 * Math.cos(a[1]! * RAD), (b[1]! - a[1]!) * 110_540);

function sumsOf(leg: Leg): Sums {
  let known = sums.get(leg);
  if (known) return known;
  const dist = [0];
  const up = [0];
  const down = [0];
  for (let i = 1; i < leg.line.length; i++) {
    const rise = leg.line[i]![2] - leg.line[i - 1]![2];
    dist.push(dist[i - 1]! + flatM(leg.line[i - 1]!, leg.line[i]!));
    up.push(up[i - 1]! + Math.max(0, rise));
    down.push(down[i - 1]! + Math.max(0, -rise));
  }
  const last = leg.line.length - 1;
  known = { dist, up, down, fDist: dist[last]! > 0 ? leg.distance / dist[last]! : 1, fUp: up[last]! > 0 ? leg.ascent / up[last]! : 0, fDown: down[last]! > 0 ? leg.descent / down[last]! : 0 };
  sums.set(leg, known);
  return known;
}

/** A point on one leg: how much of the leg lies before it, in the direction the leg is stored. */
interface Snap {
  leg: Leg;
  offM: number;
  dist: number;
  up: number;
  down: number;
}

/** A position counts as "on the trails" within this distance of one. */
const SNAP_M = 150;

function snap(here: { lat: number; lon: number }, reachM = SNAP_M): Snap | null {
  const kx = 111_320 * Math.cos(here.lat * RAD);
  const ky = 110_540;
  let best: Snap | null = null;
  for (const leg of LEGS) {
    for (let i = 1; i < leg.line.length; i++) {
      const a = leg.line[i - 1]!;
      const b = leg.line[i]!;
      const ax = (a[0] - here.lon) * kx;
      const ay = (a[1] - here.lat) * ky;
      const dx = (b[0] - a[0]) * kx;
      const dy = (b[1] - a[1]) * ky;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
      const offM = Math.hypot(ax + t * dx, ay + t * dy);
      if (offM > reachM || (best && offM >= best.offM)) continue;
      const s = sumsOf(leg);
      const rise = (b[2] - a[2]) * t;
      best = { leg, offM, dist: s.dist[i - 1]! + t * Math.sqrt(len2), up: s.up[i - 1]! + Math.max(0, rise), down: s.down[i - 1]! + Math.max(0, -rise) };
    }
  }
  return best;
}

/** From a point on a leg to one of the leg's two ends. */
function toEnd(p: Snap, end: 'from' | 'to'): Stretch {
  const s = sumsOf(p.leg);
  const last = p.leg.line.length - 1;
  if (end === 'to') return { distance: (s.dist[last]! - p.dist) * s.fDist, ascent: (s.up[last]! - p.up) * s.fUp, descent: (s.down[last]! - p.down) * s.fDown };
  // Walking against the stored direction: what was climbed is now descended.
  return { distance: p.dist * s.fDist, ascent: p.down * s.fDown, descent: p.up * s.fUp };
}
/**
 * A point that is at a place (the end of a leg) is that place, whichever of the place's trails it was matched
 * to. So the way on from there is the usual one, not whichever trail happens to be nearest.
 */
const AT_PLACE_M = 40;
function endsOf(p: Snap): ('from' | 'to')[] {
  const s = sumsOf(p.leg);
  if (p.dist * s.fDist < AT_PLACE_M) return ['from'];
  if ((s.dist[p.leg.line.length - 1]! - p.dist) * s.fDist < AT_PLACE_M) return ['to'];
  return ['from', 'to'];
}
const atPlace = (p: Snap) => endsOf(p).length === 1;
const flip = (s: Stretch): Stretch => ({ distance: s.distance, ascent: s.descent, descent: s.ascent });

/** The part of a leg's line between two distances along it (as measured on the line), walked from the first to the second. */
function cut(leg: Leg, d0: number, d1: number): [number, number, number][] {
  const s = sumsOf(leg);
  const lo = Math.min(d0, d1);
  const hi = Math.max(d0, d1);
  const at = (d: number): [number, number, number] => {
    for (let i = 1; i < leg.line.length; i++) {
      if (s.dist[i]! < d) continue;
      const span = s.dist[i]! - s.dist[i - 1]!;
      const t = span === 0 ? 0 : Math.max(0, d - s.dist[i - 1]!) / span;
      const p = leg.line[i - 1]!;
      const q = leg.line[i]!;
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    }
    return leg.line[leg.line.length - 1]!;
  };
  const out = [at(lo), ...leg.line.filter((_, i) => s.dist[i]! > lo && s.dist[i]! < hi), at(hi)];
  return d0 <= d1 ? out : out.reverse();
}

/** A walk with the line it follows: longitude, latitude and height at each point. */
export interface TrailLine extends Walk {
  points: [number, number, number][];
}

/** The legs a way follows, in walking order, with how much of the first lies before the start and of the last after the end (metres along the line). */
interface Followed {
  path: PathLeg[];
  skip: number;
  short: number;
}
interface Way {
  walk: Walk;
  line: () => [number, number, number][];
  legs: () => Followed;
}

function bestWay(from: { lat: number; lon: number }, to: { lat: number; lon: number }, reachM: number, reachToM = SNAP_M): Way | null {
  const a = snap(from, reachM);
  const b = snap(to, reachToM);
  if (!a || !b) return null;
  const ways: Way[] = [];
  const whole = (leg: Leg) => sumsOf(leg).dist[leg.line.length - 1]!;
  if (a.leg === b.leg && !(atPlace(a) && atPlace(b))) {
    const s = sumsOf(a.leg);
    const along: Stretch = { distance: Math.abs(b.dist - a.dist) * s.fDist, ascent: Math.abs(b.up - a.up) * s.fUp, descent: Math.abs(b.down - a.down) * s.fDown };
    const onwards = b.dist >= a.dist;
    ways.push({
      walk: total([onwards ? along : flip(along)]),
      line: () => cut(a.leg, a.dist, b.dist),
      legs: () => ({ path: [{ ...a.leg, reversed: !onwards }], skip: onwards ? a.dist : whole(a.leg) - a.dist, short: onwards ? whole(a.leg) - b.dist : b.dist }),
    });
  }
  const far = (leg: Leg, end: 'from' | 'to') => (end === 'to' ? sumsOf(leg).dist[leg.line.length - 1]! : 0);
  for (const endA of endsOf(a)) {
    for (const endB of endsOf(b)) {
      const placeA = a.leg[endA];
      const placeB = b.leg[endB];
      if (a.leg === b.leg && placeA === placeB) continue;
      const between = placeA === placeB ? [] : pathBetween(placeA, placeB);
      if (!between) continue;
      // Leaving a leg by one end only to come straight back along it is never the way.
      if (between.some((leg) => (!atPlace(a) && leg.from === a.leg.from && leg.to === a.leg.to) || (!atPlace(b) && leg.from === b.leg.from && leg.to === b.leg.to))) continue;
      ways.push({
        walk: total([toEnd(a, endA), ...between.map(asWalked), flip(toEnd(b, endB))]),
        line: () => [...cut(a.leg, a.dist, far(a.leg, endA)), ...between.flatMap((leg) => (leg.reversed ? [...leg.line].reverse() : leg.line)), ...cut(b.leg, far(b.leg, endB), b.dist)],
        // A point that is at a village starts (or ends) there: the few metres of whichever trail it was matched to are left out.
        legs: () => ({
          path: [...(atPlace(a) ? [] : [{ ...a.leg, reversed: endA === 'from' }]), ...between, ...(atPlace(b) ? [] : [{ ...b.leg, reversed: endB === 'to' }])],
          skip: atPlace(a) ? 0 : endA === 'to' ? a.dist : whole(a.leg) - a.dist,
          short: atPlace(b) ? 0 : endB === 'from' ? whole(b.leg) - b.dist : b.dist,
        }),
      });
    }
  }
  return ways.reduce<Way | null>((best, way) => (!best || way.walk.minutes < best.walk.minutes ? way : best), null);
}

/**
 * The walk between any two points, along the mapped trails. Null when either of them is not on a mapped
 * trail (give or take `reachM` for the first, which is usually a phone's position).
 */
export function trailBetween(from: { lat: number; lon: number }, to: { lat: number; lon: number }, reachM = SNAP_M, reachToM = SNAP_M): Walk | null {
  return bestWay(from, to, reachM, reachToM)?.walk ?? null;
}

/**
 * The same walk with its line, through a list of points in order. Null unless the first and the last are on
 * mapped trails; a point in between that is not on one is passed over.
 */
export function trailLineThrough(through: { lat: number; lon: number }[], reachM = SNAP_M): TrailLine | null {
  const on = through.filter((p, i) => i === 0 || i === through.length - 1 || snap(p) !== null);
  if (on.length < 2) return null;
  const out: TrailLine = { distance: 0, minutes: 0, ascent: 0, descent: 0, points: [] };
  for (let i = 1; i < on.length; i++) {
    const way = bestWay(on[i - 1]!, on[i]!, i === 1 ? reachM : SNAP_M, i === on.length - 1 ? reachM : SNAP_M);
    if (!way) return null;
    out.distance += way.walk.distance;
    out.minutes += way.walk.minutes;
    out.ascent += way.walk.ascent;
    out.descent += way.walk.descent;
    out.points.push(...way.line());
  }
  return out;
}

/** Is this point on a mapped trail, give or take `reachM`? */
export const nearTrail = (p: { lat: number; lon: number }, reachM = SNAP_M) => snap(p, reachM) !== null;

/** A walk between two points with its line and the legs it follows, for directions along it. */
export interface TrailWay extends TrailLine, Followed {}
export function trailWay(from: { lat: number; lon: number }, to: { lat: number; lon: number }, reachM = SNAP_M): TrailWay | null {
  const way = bestWay(from, to, reachM, reachM);
  return way ? { ...way.walk, points: way.line(), ...way.legs() } : null;
}

// ------------------------------------------------------------------ the phone's position, for any screen

export interface LiveFix {
  lat: number;
  lon: number;
  accuracy: number;
  at: number;
}
/** The newest sharp GPS position any part of the app has read. Kept only while the app is open. */
export const liveFix = createStore<LiveFix | null>(null);

/** Told of every GPS position the app reads. Screens are only woken when it has moved, or once in a while. */
export function noteFix(lat: number, lon: number, accuracy: number): void {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(accuracy <= 60)) return;
  const last = liveFix.get();
  const now = Date.now();
  if (last && now - last.at < 30_000 && Math.hypot((lon - last.lon) * 111_320 * Math.cos(lat * RAD), (lat - last.lat) * 110_540) < 25) return;
  liveFix.set({ lat, lon, accuracy, at: now });
}
/** A position older than this says little about where a walker is now. */
export const FIX_FRESH_MS = 3 * 60_000;

// ------------------------------------------------------------------ daylight

export interface Arrival {
  /** When the walk ends (UTC ms), to the nearest five minutes. */
  at: number;
  /** When a deep valley has lost its usable light, and the sunset itself. */
  dusk: number;
  sunset: number;
  /** Minutes of usable light left on arriving. Negative when the walk ends after it. */
  spare: number;
  /** The latest start that still arrives in the light. */
  leaveBy: number;
}

/** Where a walk of `minutes` ends if it starts at `start`, against the light at the place it ends. */
export function arrivalFor(start: number, minutes: number, date: string, zone: string, lat: number, lon: number): Arrival | null {
  const { sunset } = sunTimes(zonedToUtc(date, '12:00', zone), lat, lon);
  if (!Number.isFinite(sunset)) return null;
  const five = 5 * 60_000;
  // To the five minutes before: nobody plans to the minute, and earlier is the safe side.
  const dusk = Math.floor((sunset - VALLEY_DUSK_BUFFER_MIN * 60_000) / five) * five;
  const at = Math.round((start + roundMinutes(minutes) * 60_000) / five) * five;
  return { at, dusk, sunset, spare: Math.round((dusk - at) / 60_000), leaveBy: Math.floor((dusk - roundMinutes(minutes) * 60_000) / five) * five };
}

export const clockIn = (ms: number, zone: string) => formatTime(utcToZoned(ms, zone).time);
