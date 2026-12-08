import { formatDuration, zonedToUtc, type Stop } from '@trek/core';
import { useMemo, useSyncExternalStore } from 'react';
import { km, pathBetween, PLACE_BY_ID } from '@/features/map/geo.ts';
import { arrivalFor, clockIn, FIX_FRESH_MS, liveFix, trailBetween, walkOf, walkTime, type Walk } from '@/features/map/walktime.ts';
import { Notice } from '@/ui/bits.tsx';

interface Props {
  stop: Stop;
  now: number;
  /** True when this is today's walk, so "leaving now" and "from where you are" mean something. */
  live: boolean;
}

/** Closer than this to the end of the walk, there is nothing left to estimate. */
const THERE_M = 150;
/** Less light than this to spare on arriving is worth a caution. */
const TIGHT_MIN = 45;

/** A walk to estimate: the whole of it, where it ends, and the day and clock it is walked on. */
export interface WalkToEstimate {
  whole: Walk;
  end: { lat: number; lon: number };
  date: string;
  zone: string;
  /** When the plan says it starts, if it does. */
  plannedStart: number | null;
  /** How far from a mapped trail the end may stand. */
  reachToM?: number;
}

/**
 * How long a planned walk takes on foot, when that puts the group at the other end, and whether the
 * valley still has light by then. Once the phone is on the trail it counts from where the phone is.
 */
export function WalkEstimate({ stop, now, live }: Props) {
  const walk = useMemo((): WalkToEstimate | null => {
    const path = pathBetween(stop.fromPlace, stop.toPlace);
    const end = PLACE_BY_ID.get(stop.toPlace);
    return path && end ? { whole: walkOf(path), end, date: stop.date, zone: stop.zone, plannedStart: stop.start ? zonedToUtc(stop.date, stop.start, stop.zone) : null } : null;
  }, [stop.fromPlace, stop.toPlace, stop.date, stop.zone, stop.start]);
  return walk ? <Estimate walk={walk} now={now} live={live} /> : null;
}

/** The same for any walk along the trails, such as the one to today's goal. */
export function Estimate({ walk: { whole, end, date, zone, plannedStart, reachToM = 150 }, now, live }: { walk: WalkToEstimate; now: number; live: boolean }) {
  const fix = useSyncExternalStore(liveFix.subscribe, liveFix.get);
  const here = live && fix && Date.now() - fix.at < FIX_FRESH_MS ? fix : null;
  const toGo = useMemo(() => (here ? trailBetween(here, end, 120 + here.accuracy, reachToM) : null), [here, end, reachToM]);

  const clock = (ms: number) => clockIn(ms, zone);
  const facts = (
    <p className="tnum">
      <span className="font-semibold">{km(whole.distance)}</span> on the trail, about <span className="font-semibold">{walkTime(whole.minutes)}</span> of walking
    </p>
  );
  if (toGo && toGo.distance < THERE_M) return <div className="mt-2">{facts}</div>;

  // Counted from where the phone is, else from the planned start, else (today) from this minute.
  const basis = toGo ? 'here' : plannedStart !== null && (!live || now <= plannedStart + 10 * 60_000) ? 'plan' : live ? 'now' : 'none';
  const walk = toGo ?? whole;
  const arrival = arrivalFor(basis === 'plan' ? plannedStart! : now, walk.minutes, date, zone, end.lat, end.lon);
  if (!arrival) return <div className="mt-2">{facts}</div>;

  const leaveBy = `Leave by ${clock(arrival.leaveBy)}`;
  const tooLateToStart = live && basis !== 'here' && now > arrival.leaveBy;
  return (
    <div className="mt-2" role="group" aria-label="Walking time">
      {facts}
      {basis === 'here' && (
        <p className="tnum mt-0.5">
          From where you are: <span className="font-semibold">{km(walk.distance)}</span> to go, about <span className="font-semibold">{walkTime(walk.minutes)}</span>. There by about <span className="font-semibold">{clock(arrival.at)}</span>.
        </p>
      )}
      {basis === 'plan' && (
        <p className="tnum mt-0.5">
          Leaving at {clock(plannedStart!)} as planned, you are there by about <span className="font-semibold">{clock(arrival.at)}</span>.
        </p>
      )}
      {basis === 'now' && (
        <p className="tnum mt-0.5">
          Leaving now, you are there by about <span className="font-semibold">{clock(arrival.at)}</span>.
        </p>
      )}
      {basis === 'none' ? (
        <p className="tnum mt-0.5 text-sm text-ink-soft">
          The valley loses its light about {clock(arrival.dusk)}. {leaveBy} to arrive in the light.
        </p>
      ) : arrival.spare >= TIGHT_MIN ? (
        <p className="tnum mt-0.5 text-sm text-ink-soft">
          The valley keeps its light until about {clock(arrival.dusk)}: {formatDuration(arrival.spare)} to spare.{basis === 'plan' && ` The latest start that still arrives in the light is ${clock(arrival.leaveBy)}.`}
        </p>
      ) : (
        <div className="mt-2">
          <Notice tone={arrival.at > arrival.sunset ? 'danger' : 'warn'} title={arrival.spare >= 0 ? 'Little light to spare' : arrival.at > arrival.sunset ? 'You would arrive after dark' : 'You would arrive as the light goes'}>
            The valley loses its light about {clock(arrival.dusk)}, and sunset is {clock(arrival.sunset)}.{' '}
            {arrival.spare >= 0 ? `That is only ${formatDuration(arrival.spare)} after you would arrive. Keep the stops short and have headlamps handy.` : `That is ${formatDuration(-arrival.spare)} before you would arrive. ${basis === 'here' || tooLateToStart ? 'Stop at a lodge sooner, or have headlamps ready.' : `${leaveBy}, stop sooner, or have headlamps ready.`}`}
          </Notice>
        </div>
      )}
      <p className="mt-0.5 text-sm text-ink-soft">A steady pace with short rests. Lunch and long stops come on top.</p>
    </div>
  );
}
