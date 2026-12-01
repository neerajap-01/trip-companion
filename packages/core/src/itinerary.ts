import { excessSleepingGain } from './ams.ts';
import type { Choice, Stop } from './model.ts';
import { byOrder } from './order.ts';
import { sunTimes, VALLEY_DUSK_BUFFER_MIN } from './sun.ts';
import { addDays, isTime, zonedToUtc } from './time.ts';

/** Stops with the alternatives that were not chosen removed. Plan A is the default until someone chooses. */
export function activeStops(stops: readonly Stop[], choices: readonly Choice[]): Stop[] {
  const chosen = new Map(choices.map((c) => [c.id, c.chosen]));
  return stops.filter((s) => !s.altGroup || (chosen.get(s.altGroup) ?? 'A') === s.altLabel);
}

export function groupByDate(stops: readonly Stop[]): Map<string, Stop[]> {
  const days = new Map<string, Stop[]>();
  for (const stop of stops) {
    const list = days.get(stop.date) ?? [];
    list.push(stop);
    days.set(stop.date, list);
  }
  for (const list of days.values()) list.sort(byOrder);
  return days;
}

export interface Night {
  date: string;
  place: string;
  ele?: number;
}

/** Where the group sleeps on each date: the day's last stop marked `overnight`. */
export function nights(active: readonly Stop[]): Map<string, Night> {
  const out = new Map<string, Night>();
  for (const [date, stops] of groupByDate(active)) {
    const stay = [...stops].reverse().find((s) => s.overnight);
    if (stay) out.set(date, { date, place: stay.to || stay.title, ele: stay.ele });
  }
  return out;
}

export interface AscentWarning {
  date: string;
  from: Night;
  to: Night;
  gain: number;
  /** Metres beyond the usual 500 m-per-night guidance. */
  excess: number;
}

/** Nights where the planned sleeping altitude rises faster than the usual guidance. */
export function ascentWarnings(active: readonly Stop[]): AscentWarning[] {
  const byDate = nights(active);
  const out: AscentWarning[] = [];
  for (const [date, tonight] of byDate) {
    const previous = byDate.get(addDays(date, -1));
    if (!previous || previous.ele === undefined || tonight.ele === undefined) continue;
    const excess = excessSleepingGain(previous.ele, tonight.ele);
    if (excess > 0) out.push({ date, from: previous, to: tonight, gain: tonight.ele - previous.ele, excess });
  }
  return out;
}

export interface DarkWarning {
  /** UTC ms of astronomical sunset where the stop ends. */
  sunset: number;
  /** Minutes the planned end is past "usable light" (sunset minus the valley buffer). */
  minutesLate: number;
  /** True when the planned end is after the astronomical sunset itself. */
  afterSunset: boolean;
}

/** Does a stop's planned end time fall after usable daylight? Only meaningful for walking. */
export function darkWarning(stop: Stop, fallback: { lat: number; lon: number }): DarkWarning | null {
  if (!isTime(stop.end)) return null;
  const lat = stop.lat ?? fallback.lat;
  const lon = stop.lon ?? fallback.lon;
  const end = zonedToUtc(stop.date, stop.end, stop.zone);
  const { sunset } = sunTimes(zonedToUtc(stop.date, '12:00', stop.zone), lat, lon);
  if (!Number.isFinite(sunset)) return null;
  const minutesLate = Math.round((end - (sunset - VALLEY_DUSK_BUFFER_MIN * 60000)) / 60000);
  return minutesLate > 0 ? { sunset, minutesLate, afterSunset: end > sunset } : null;
}

/** Does a stop's planned start fall before sunrise? */
export function startsBeforeSunrise(stop: Stop, fallback: { lat: number; lon: number }): number | null {
  if (!isTime(stop.start)) return null;
  const start = zonedToUtc(stop.date, stop.start, stop.zone);
  const { sunrise } = sunTimes(zonedToUtc(stop.date, '12:00', stop.zone), stop.lat ?? fallback.lat, stop.lon ?? fallback.lon);
  if (!Number.isFinite(sunrise)) return null;
  const minutes = Math.round((sunrise - start) / 60000);
  return minutes > 0 ? minutes : null;
}
