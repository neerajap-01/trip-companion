/**
 * Today's goal: a place the group means to walk to today, chosen on the map. It sits on top of the plan
 * for that one day, without changing it, and everyone in the group sees the same one. Wherever the app
 * talks about "today's walk" (the time it takes, progress, directions, the line on the map) the goal takes
 * the place of the plan's walk while it stands.
 */
import { GOAL_EID, readAll, readGoal, readTrack, readTrackPart, TYPES, zonedToUtc, type Goal, type TrackPoint } from '@trek/core';
import { useEffect, useMemo, useState } from 'react';
import { useItinerary } from '@/features/itinerary/data.ts';
import { db } from '@/lib/db.ts';
import { getPref, setPref } from '@/lib/prefs.ts';
import { commit } from '@/lib/store.ts';
import { deviceZone, nowLocal } from '@/lib/time.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';
import { haversine, pathBetween, PLACE_BY_ID, type PathLeg } from './geo.ts';
import { PLACES } from './places.ts';
import { FIX_FRESH_MS, liveFix, nearTrail, trailBetween, trailWay, walkOf, type Walk } from './walktime.ts';

/** A goal, or the start of the walk to it, counts as on the trail within this distance of one: lodges stand back from it. */
export const GOAL_REACH_M = 250;
/** Shorter than this is not a walk. */
const MIN_WALK_M = 150;

export interface Spot {
  name: string;
  lat: number;
  lon: number;
}

/** "Machhapuchhre Base Camp (MBC)" is shown without the brackets. */
const plain = (name: string) => name.replace(/\s*\([^)]*\)/g, '');

/** The mapped village a point is in, if it is in one. */
export function placeAt(at: { lat: number; lon: number }, withinM = 300): string {
  let best = '';
  let bestM = withinM;
  for (const place of PLACES) {
    const m = haversine(at, place);
    if (m < bestM) [best, bestM] = [plain(place.name), m];
  }
  return best;
}

/** Can this place be today's goal? Only one on a mapped trail: the times, the progress and the directions all follow the trail. */
export const canBeGoal = (at: { lat: number; lon: number }) => nearTrail(at, GOAL_REACH_M);

/** The group's goal for today, if one stands. */
export function useGoal(now: number): Goal | null {
  const { tripId } = useTrip();
  const rows = useEntities(tripId, TYPES.goal, readGoal);
  const today = nowLocal(now).date;
  const goal = rows?.find((g) => g.id === GOAL_EID);
  return goal && !goal.cleared && goal.date === today ? goal : null;
}

/** Today's walk: to the group's goal when one is set, else the walk in the plan. */
export interface DayWalk {
  kind: 'goal' | 'plan';
  /** Changes whenever the walk does. */
  key: string;
  /** "Chhomrong to Bamboo". */
  name: string;
  /** Null while nothing says where a goal's walk set off from. */
  from: Spot | null;
  to: Spot;
  /** The whole of it, from the start. Null with `from`. */
  whole: Walk | null;
  /** The line it follows: longitude, latitude, height. */
  points: [number, number, number][];
  /** The legs it follows, and how much of the first and last are left out, for directions. */
  way: { path: PathLeg[]; skip: number; short: number } | null;
  date: string;
  zone: string;
  /** When the plan says the walk starts, if it does. */
  plannedStart: number | null;
  goal: Goal | null;
}

/**
 * Where a goal's walk set off from, on a phone that was not told: wherever this phone is first found on
 * the trail after the goal was set. Remembered, so progress does not start again when the app is reopened.
 */
function useOwnStart(goal: Goal | null): Spot | null {
  const need = goal && !goal.start ? goal.at : 0;
  const [own, setOwn] = useState<Spot | null>(null);
  useEffect(() => {
    if (!need) return setOwn(null);
    try {
      const kept = JSON.parse(getPref('goalStart') ?? 'null') as { at: number; lat: number; lon: number } | null;
      if (kept && kept.at === need && Number.isFinite(kept.lat) && Number.isFinite(kept.lon)) return setOwn({ name: placeAt(kept), lat: kept.lat, lon: kept.lon });
    } catch {
      // nothing kept
    }
    setOwn(null);
    let stop = () => {};
    const take = () => {
      const fix = liveFix.get();
      if (!fix || Date.now() - fix.at > FIX_FRESH_MS || !nearTrail(fix, GOAL_REACH_M)) return;
      setPref('goalStart', JSON.stringify({ at: need, lat: fix.lat, lon: fix.lon }));
      setOwn({ name: placeAt(fix), lat: fix.lat, lon: fix.lon });
      stop();
    };
    stop = liveFix.subscribe(take);
    take();
    return () => stop();
  }, [need]);
  return own;
}

export function useDayWalk(now: number): DayWalk | null {
  const goal = useGoal(now);
  const own = useOwnStart(goal);
  const itinerary = useItinerary();
  const today = nowLocal(now).date;
  const trek = itinerary?.byDate.get(today)?.find((s) => s.kind === 'trek' && s.fromPlace && s.toPlace);
  const [from, to, start, zone] = [trek?.fromPlace ?? '', trek?.toPlace ?? '', trek?.start ?? '', trek?.zone ?? ''];
  return useMemo(() => {
    if (goal) {
      const begin = goal.start ?? own;
      const way = begin ? trailWay(begin, goal, GOAL_REACH_M) : null;
      const end: Spot = { name: goal.name, lat: goal.lat, lon: goal.lon };
      return {
        kind: 'goal',
        key: `goal:${goal.at}:${begin ? `${begin.lat},${begin.lon}` : ''}`,
        name: begin?.name && begin.name !== goal.name ? `${begin.name} to ${goal.name}` : `To ${goal.name}`,
        from: way ? begin : null,
        to: end,
        whole: way ? { distance: way.distance, minutes: way.minutes, ascent: way.ascent, descent: way.descent } : null,
        points: way?.points ?? [],
        way: way ? { path: way.path, skip: way.skip, short: way.short } : null,
        date: goal.date,
        zone: deviceZone(),
        plannedStart: null,
        goal,
      };
    }
    const path = from && to ? pathBetween(from, to) : null;
    const a = PLACE_BY_ID.get(from);
    const b = PLACE_BY_ID.get(to);
    if (!path || !a || !b) return null;
    return {
      kind: 'plan',
      key: `walk:${from}:${to}`,
      name: `${plain(a.name)} to ${plain(b.name)}`,
      from: { name: plain(a.name), lat: a.lat, lon: a.lon },
      to: { name: plain(b.name), lat: b.lat, lon: b.lon },
      whole: walkOf(path),
      points: path.flatMap((leg) => (leg.reversed ? [...leg.line].reverse() : leg.line)),
      way: { path, skip: 0, short: 0 },
      date: today,
      zone,
      plannedStart: start ? zonedToUtc(today, start, zone) : null,
      goal: null,
    };
  }, [goal, own, from, to, start, zone, today]);
}

// ------------------------------------------------------------------ setting it

/** Where this person's recording first found them today: where the day's walk really set off from. */
async function recordedStart(trip: string, member: string): Promise<Spot | null> {
  const [tracks, parts] = await Promise.all([db.entities.where('[trip+type]').equals([trip, TYPES.track]).toArray(), db.entities.where('[trip+type]').equals([trip, TYPES.trackpart]).toArray()]);
  const mine = new Set(readAll(tracks, readTrack).filter((t) => t.member === member).map((t) => t.id));
  const dawn = zonedToUtc(nowLocal().date, '00:00', deviceZone());
  let first: TrackPoint | null = null;
  for (const part of readAll(parts, readTrackPart)) {
    // Stretches filled in along the trail were never walked with the GPS on: their times are guesses.
    if (!mine.has(part.track) || part.est || part.n < 0) continue;
    for (const p of part.points) if (p[3] >= dawn && p[3] < dawn + 24 * 60 * 60_000 && (!first || p[3] < first[3])) first = p;
  }
  return first ? { name: placeAt({ lat: first[1], lon: first[0] }), lat: first[1], lon: first[0] } : null;
}

export interface GoalStarts {
  /** Where the plan starts today's walk. */
  planned: Spot | null;
  /** Where this phone is now. */
  here: { lat: number; lon: number } | null;
  /** Where the plan had the group sleep last night. */
  slept: Spot | null;
}

/**
 * Make a place today's goal, for the whole group. The walk to it counts from where the group set off this
 * morning: where this person's recording began today, else where the plan starts the day, else where this
 * phone is now. Returns where it was counted from, or null when nothing could say.
 */
export async function setGoal(trip: string, member: string, target: Spot, starts: GoalStarts): Promise<Spot | null> {
  const here = starts.here && nearTrail(starts.here, GOAL_REACH_M) ? { name: placeAt(starts.here), ...starts.here } : null;
  const walkTo = (from: { lat: number; lon: number }, to: { lat: number; lon: number }) => trailBetween(from, to, GOAL_REACH_M, GOAL_REACH_M)?.distance ?? null;
  const usable = (s: Spot | null): s is Spot => !!s && (walkTo(s, target) ?? 0) >= MIN_WALK_M;
  // The plan's start is only believed when this phone is on the way from it to the goal (when the phone can tell).
  const onTheWay = (s: Spot) => {
    if (!here) return true;
    const [all, done, left] = [walkTo(s, target), walkTo(s, here), walkTo(here, target)];
    return all !== null && done !== null && left !== null && done + left <= all * 1.15 + 400;
  };
  const recorded = await recordedStart(trip, member).catch(() => null);
  const start = [recorded, starts.planned && usable(starts.planned) && onTheWay(starts.planned) ? starts.planned : null, here, starts.slept].find(usable) ?? null;
  await commit(trip, {
    type: TYPES.goal,
    eid: GOAL_EID,
    fields: { date: nowLocal().date, name: target.name, lat: +target.lat.toFixed(5), lon: +target.lon.toFixed(5), startName: start?.name ?? '', startLat: start ? +start.lat.toFixed(5) : null, startLon: start ? +start.lon.toFixed(5) : null, member, at: Date.now(), cleared: false },
  });
  return start;
}

/** Take today's goal away, for everyone. The plan's own walk for today, if there is one, counts again. */
export const clearGoal = (trip: string) => commit(trip, { type: TYPES.goal, eid: GOAL_EID, fields: { cleared: true } });
