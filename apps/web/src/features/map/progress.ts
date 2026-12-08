/**
 * How far along the walking is: today's walk, and all the walking days of the trip together.
 *
 * Earlier days count as walked, later days as still to come. Within today the phone's position decides,
 * which is why the way up and the way down along the same trail are never confused. The last position on
 * today's walk is remembered, so the figures are still there when the GPS is not.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { useItinerary } from '@/features/itinerary/data.ts';
import { getPref, setPref } from '@/lib/prefs.ts';
import { nowLocal } from '@/lib/time.ts';
import { pathBetween, PLACE_BY_ID } from './geo.ts';
import { GOAL_REACH_M, useDayWalk } from './goal.ts';
import { FIX_FRESH_MS, liveFix, trailBetween, walkOf, type Walk } from './walktime.ts';

export interface Bar {
  /** 0 to 1. */
  fraction: number;
  doneM: number;
  leftM: number;
  climbedM: number;
  climbLeftM: number;
  /** Minutes of walking still to do. */
  minutesLeft: number;
}

export interface TrekProgress {
  /** Null when there is no walk today, or the phone has not yet been located on it. */
  today: (Bar & { /** When the position behind it was read, if that was not just now. */ asOf: number | null }) | null;
  /** True when there is a walk today (whether or not the phone has been located on it). */
  walkingToday: boolean;
  /** The group's goal for today, when today's figures are counted to it and not to the plan's stop. */
  goalName: string | null;
  /** Null when the plan has fewer than two walking days. */
  trek: (Bar & { day: number; days: number }) | null;
}

/** Closer than this to the end of the day's walk, the day is done. */
const THERE_M = 150;

interface Kept {
  date: string;
  to: string;
  left: Walk;
  at: number;
}
function kept(pref: string, date: string, to: string): Kept | null {
  try {
    const last = JSON.parse(getPref(pref) ?? 'null') as Kept | null;
    return last && last.date === date && last.to === to && Number.isFinite(last.left?.distance) ? last : null;
  } catch {
    return null;
  }
}

const bar = (whole: Walk, left: Walk): Bar => {
  const leftM = Math.min(whole.distance, Math.max(0, left.distance));
  return {
    fraction: whole.distance > 0 ? 1 - leftM / whole.distance : 0,
    doneM: whole.distance - leftM,
    leftM,
    climbedM: Math.max(0, whole.ascent - Math.min(whole.ascent, left.ascent)),
    climbLeftM: Math.min(whole.ascent, left.ascent),
    minutesLeft: Math.min(whole.minutes, left.minutes),
  };
};
const none: Walk = { distance: 0, minutes: 0, ascent: 0, descent: 0 };
const plus = (a: Walk, b: Walk): Walk => ({ distance: a.distance + b.distance, minutes: a.minutes + b.minutes, ascent: a.ascent + b.ascent, descent: a.descent + b.descent });

export function useTrekProgress(now: number): TrekProgress {
  const itinerary = useItinerary();
  const fix = useSyncExternalStore(liveFix.subscribe, liveFix.get);
  const walk = useDayWalk(now);
  const goal = walk?.kind === 'goal' ? walk : null;
  const today = nowLocal(now).date;
  // Every walking day in the plan that follows mapped trails, in order.
  const days = useMemo(
    () =>
      (itinerary?.active ?? [])
        .filter((s) => s.kind === 'trek' && s.fromPlace && s.toPlace)
        .flatMap((s) => {
          const path = pathBetween(s.fromPlace, s.toPlace);
          return path ? [{ date: s.date, to: s.toPlace, walk: walkOf(path) }] : [];
        })
        .sort((a, b) => a.date.localeCompare(b.date)),
    [itinerary],
  );

  return useMemo(() => {
    // What is left to an end of the day's walk: from the phone's position, else from where it last was today.
    const leftTo = (pref: string, key: string, end: { lat: number; lon: number }, reachToM: number): { left: Walk; asOf: number | null } | null => {
      const live = fix && Date.now() - fix.at < FIX_FRESH_MS ? trailBetween(fix, end, 120 + fix.accuracy, reachToM) : null;
      if (live) {
        const left = live.distance < THERE_M ? none : live;
        setPref(pref, JSON.stringify({ date: today, to: key, left, at: Date.now() } satisfies Kept));
        return { left, asOf: null };
      }
      const last = kept(pref, today, key);
      return last ? { left: last.left, asOf: last.at } : null;
    };
    const todays = days.filter((d) => d.date === today);
    const whole = todays.reduce((sum, d) => plus(sum, d.walk), none);
    const end = PLACE_BY_ID.get(todays[todays.length - 1]?.to ?? '');
    const planAt = end ? leftTo('walkProgress', end.id, end, 150) : null;
    const planBar = planAt ? { ...bar(whole, planAt.left), asOf: planAt.asOf } : null;
    // A goal set for today is what today's figures count to. The whole trek still follows the plan.
    const goalAt = goal ? leftTo('goalProgress', goal.key, goal.to, GOAL_REACH_M) : null;
    const goalBar = goal?.whole && goalAt ? { ...bar(goal.whole, goalAt.left), asOf: goalAt.asOf } : null;

    const before = days.filter((d) => d.date < today).reduce((sum, d) => plus(sum, d.walk), none);
    const after = days.filter((d) => d.date > today).reduce((sum, d) => plus(sum, d.walk), none);
    const all = plus(plus(before, whole), after);
    // Today counts for as much of it as has been walked; until the phone is located on it, for none.
    const stillToday: Walk = planBar ? { distance: planBar.leftM, minutes: planBar.minutesLeft, ascent: planBar.climbLeftM, descent: 0 } : whole;
    const walkedDays = new Set(days.filter((d) => d.date <= today).map((d) => d.date)).size;
    const trek = new Set(days.map((d) => d.date)).size >= 2 ? { ...bar(all, plus(stillToday, after)), day: walkedDays, days: new Set(days.map((d) => d.date)).size } : null;
    return { today: goal ? goalBar : planBar, walkingToday: !!goal || !!end, goalName: goal ? goal.to.name : null, trek };
  }, [days, today, fix, goal]);
}
