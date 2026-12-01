import {
  activeStops, addDays, ascentWarnings, dateRange, daysBetween, groupByDate, nights, readChoice, readStop, readTask, TYPES,
  type AscentWarning, type Choice, type Night, type Stop, type Task,
} from '@trek/core';
import { useMemo, useSyncExternalStore } from 'react';
import { createStore } from '@/lib/prefs.ts';
import { nowLocal } from '@/lib/time.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';

export interface AltGroup {
  id: string;
  chosen: string;
  /** label → the stops in that alternative, across all days. */
  options: Map<string, Stop[]>;
}

export interface Itinerary {
  /**
   * The dates to list: every date of the trip, plus any date outside it that has stops. For a long
   * trip (months or years) only a stretch around today is listed, plus every day that has a plan;
   * `hidden` then says whether there are more days before or after, which `showMoreDays` brings in.
   */
  dates: string[];
  hidden: { earlier: boolean; later: boolean };
  /** Stops per date with unchosen alternatives removed. */
  byDate: Map<string, Stop[]>;
  all: Stop[];
  active: Stop[];
  nights: Map<string, Night>;
  ascent: Map<string, AscentWarning>;
  tasks: Task[];
  tasksByStop: Map<string, Task[]>;
  groups: Map<string, AltGroup>;
  choices: Choice[];
}

const byTaskOrder = (a: Task, b: Task) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1);

/** The trip's plan, live. Null while the first read is in flight. */
export function useItinerary(): Itinerary | null {
  const { tripId, trip, me } = useTrip();
  const everyStop = useEntities(tripId, TYPES.stop, readStop);
  const choices = useEntities(tripId, TYPES.choice, readChoice);
  const everyTask = useEntities(tripId, TYPES.task, readTask);
  const myId = me?.id ?? '';

  const days = useSyncExternalStore(planWindow.subscribe, planWindow.get);
  return useMemo(() => {
    if (!everyStop || !choices || !everyTask) return null;
    // Someone else's personal plans are not this person's to see: they, and the to-dos attached to
    // them, are dropped here, so no screen (plan, today, map, lists, counts) ever has them.
    const notMine = new Set(everyStop.filter((s) => s.owner && s.owner !== myId).map((s) => s.id));
    const stops = everyStop.filter((s) => !notMine.has(s.id));
    // The same goes for things on someone else's own list (a to-do, a packing item, a document): only the
    // group's items and this person's own are kept, so nobody ever sees or counts another person's list.
    const tasks = everyTask.filter((t) => (!t.stopId || !notMine.has(t.stopId)) && (!t.assignee || t.assignee === myId));
    const active = activeStops(stops, choices);
    const byDate = groupByDate(active);
    // A trip with no last day runs up to its latest planned day, or today, whichever is later.
    // (Capped, so a start date years back cannot make a list of thousands of days.)
    const todayDate = nowLocal().date;
    const lastPlanned = stops.reduce((latest, s) => (s.date > latest ? s.date : latest), '');
    const until = trip.endDate || (lastPlanned > todayDate ? lastPlanned : todayDate);
    const from = trip.startDate && !trip.endDate && until > trip.startDate ? [trip.startDate, addDays(until, -399)].sort()[1]! : trip.startDate;
    // A long trip is not listed day by day from end to end: thousands of empty days make the screen
    // slow on a modest phone and bury the days that matter. A stretch around today is listed instead.
    let lo = from;
    let hi = until;
    const long = !!from && until >= from && daysBetween(from, until) + 1 > LONG_TRIP_DAYS;
    if (long) {
      const anchor = todayDate < from ? from : todayDate > until ? until : todayDate;
      lo = [from, addDays(anchor, -days.before)].sort()[1]!;
      hi = [until, addDays(anchor, days.after)].sort()[0]!;
    }
    const dates = new Set(lo && hi >= lo ? dateRange(lo, hi) : []);
    for (const s of stops) dates.add(s.date);
    const hidden = { earlier: long && lo > from, later: long && hi < until };

    const chosen = new Map(choices.map((c) => [c.id, c.chosen]));
    const groups = new Map<string, AltGroup>();
    for (const s of stops) {
      if (!s.altGroup) continue;
      const group = groups.get(s.altGroup) ?? { id: s.altGroup, chosen: chosen.get(s.altGroup) ?? 'A', options: new Map() };
      group.options.set(s.altLabel, [...(group.options.get(s.altLabel) ?? []), s]);
      groups.set(s.altGroup, group);
    }

    const sortedTasks = [...tasks].sort(byTaskOrder);
    const tasksByStop = new Map<string, Task[]>();
    for (const t of sortedTasks) if (t.stopId) tasksByStop.set(t.stopId, [...(tasksByStop.get(t.stopId) ?? []), t]);

    return {
      dates: [...dates].sort(),
      hidden,
      byDate,
      all: stops,
      active,
      nights: nights(active),
      ascent: new Map(ascentWarnings(active).map((w) => [w.date, w])),
      tasks: sortedTasks,
      tasksByStop,
      groups,
      choices,
    };
  }, [everyStop, choices, everyTask, myId, trip.startDate, trip.endDate, days]);
}

/** A trip longer than this is listed as a stretch around today rather than end to end. */
const LONG_TRIP_DAYS = 120;
/** How far before and after today a long trip is listed. Grows when "show more days" is tapped. */
const planWindow = createStore({ before: 7, after: 45 });
export function showMoreDays(which: 'earlier' | 'later'): void {
  planWindow.set((w) => (which === 'earlier' ? { ...w, before: Math.min(w.before + 60, 380) } : { ...w, after: Math.min(w.after + 60, 380) }));
}

export const KIND_LABEL: Record<Stop['kind'], string> = {
  trek: 'Trek',
  transport: 'Travel',
  stay: 'Stay',
  activity: 'Activity',
  food: 'Food',
  sight: 'Sightseeing',
  rest: 'Rest day',
  other: 'Other',
  note: 'Note',
};
export const MODE_LABEL: Record<Stop['mode'], string> = { flight: 'Flight', bus: 'Bus', jeep: 'Jeep', taxi: 'Taxi', walk: 'On foot', other: 'Travel' };
export const STATUS_LABEL: Record<Stop['status'], string> = { idea: 'Idea', tentative: 'Not booked', booked: 'Booked', done: 'Done' };

/** A stop with both ends is a route; the group writes those in brackets, as on their paper plan. */
export const isRoute = (stop: Stop) => !!stop.from && !!stop.to && (stop.kind === 'trek' || stop.kind === 'transport');
export const stopTitle = (stop: Stop) => (isRoute(stop) ? `${stop.from} → ${stop.to}` : stop.title || stop.to || KIND_LABEL[stop.kind]);

export const metres = (m: number) => `${Math.round(m).toLocaleString('en-US')} m`;
