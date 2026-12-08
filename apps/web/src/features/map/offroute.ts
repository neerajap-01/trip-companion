/**
 * Leaving the route. While the app is open and can read the phone's position, it notices when the
 * person has walked away from the way the group is going, and says so: a short soft sound, a buzz and
 * a bar across the top. It is meant to be heard once and not to nag:
 * - nothing is said until the phone has actually been on the route (so not in a city, nor in a lodge
 *   that sits away from the trail when the app is opened there);
 * - the phone has to be clearly off it, for several positions in a row, before anything is said;
 * - after that it speaks up again only if the person keeps getting farther away, and three times at most;
 * - "Stop warning me" silences it until the person is back on the route.
 *
 * "The route" is the group's chosen route and today's walk from the plan: being near either counts as on it.
 * There is no path-finding off the mapped trails, so the way back that is shown is the surest one in
 * the mountains: the way the person came, back to where they left the route.
 *
 * A web app only gets positions while it is open on screen (pocket mode keeps it so).
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { sharedAudioContext } from '@/features/group/voice.ts';
import { useItinerary } from '@/features/itinerary/data.ts';
import { createStore, getPref, setPref, soundMuted } from '@/lib/prefs.ts';
import { nowLocal, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { pathBetween } from './geo.ts';
import { useDayWalk } from './goal.ts';
import { useRoutes } from './routes.ts';
import { noteFix } from './walktime.ts';

type Line = [number, number][];

/** Off the route once the phone is surely this far from it (its own doubt about the position is taken off first). */
const OFF_M = 50;
/** Back on it within this. The gap between the two stops a path that runs beside the trail from flickering. */
const BACK_M = 35;
/** A position the phone is less sure of than this says nothing either way. */
const MAX_ACCURACY_M = 50;
/** Off for this many positions in a row, over at least this long, before anything is said. */
const OFF_FIXES = 3;
const OFF_MS = 10_000;
/** Said again only when this much farther away than last time, no sooner than this, and this many times in all. */
const REMIND_M = 100;
const REMIND_MS = 2 * 60_000;
const MAX_ALERTS = 3;
/** This far away is not a wrong turn: it is a jeep, a bus or a city. Nothing is said, and the GPS is left alone for a while. */
const FAR_M = 3000;
const FAR_RETRY_MS = 10 * 60_000;
/** The way back is kept as a point every few metres. */
const CRUMB_M = 8;
const MAX_CRUMBS = 600;

export interface OffRoute {
  /** How far the nearest point of the route is, in metres. */
  distanceM: number;
  /** Which way that point lies, in degrees from north. */
  bearing: number;
  /** From where the person is now, back the way they came, to where they left the route. */
  wayBack: Line;
  /** When they were first found to be off it (ms). */
  since: number;
  /** True once the person has asked not to be warned again this time. */
  quiet: boolean;
}
/** Set while this phone is off the route; null while it is on it, or when there is nothing to judge by. */
export const offRoute = createStore<OffRoute | null>(null);
/** The newest thing said, for the bar across the top. */
export const offRouteSaid = createStore<{ kind: 'left' | 'farther' | 'back'; at: number; distanceM: number } | null>(null);
/** Set by the bar to ask the map to bring the way back into view. */
export const showWayBack = createStore(false);

/** On unless switched off in Settings. Remembered per phone. */
export const offRouteOn = createStore(getPref('offRoute') !== 'off');
export function setOffRouteOn(on: boolean): void {
  setPref('offRoute', on ? null : 'off');
  offRouteOn.set(on);
  if (!on) reset();
}

// ------------------------------------------------------------------ geometry

const RAD = Math.PI / 180;
const M_PER_DEG = 111_320;

/** The nearest point of some lines to a position: how far, and which way. Null if there is no line. */
export function nearestOnLines(lines: Line[], here: { lat: number; lon: number }): { distanceM: number; bearing: number } | null {
  // Over a few kilometres the ground is as good as flat: east and north in metres from where the person stands.
  const kx = Math.cos(here.lat * RAD) * M_PER_DEG;
  let best = Infinity;
  let bx = 0;
  let by = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const ax = (line[i]![0] - here.lon) * kx;
      const ay = (line[i]![1] - here.lat) * M_PER_DEG;
      let px = ax;
      let py = ay;
      const next = line[i + 1];
      if (next) {
        const dx = (next[0] - here.lon) * kx - ax;
        const dy = (next[1] - here.lat) * M_PER_DEG - ay;
        const length2 = dx * dx + dy * dy;
        const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
        px = ax + t * dx;
        py = ay + t * dy;
      }
      const d = px * px + py * py;
      if (d < best) {
        best = d;
        bx = px;
        by = py;
      }
    }
  }
  if (best === Infinity) return null;
  return { distanceM: Math.sqrt(best), bearing: (Math.atan2(bx, by) / RAD + 360) % 360 };
}

const WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** "to the north-east", for a direction in degrees. */
export const wayWord = (bearing: number) => WAYS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8]!;
/** A distance a walker can use: to the nearest ten metres, then in kilometres. */
export const roughly = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);

// ------------------------------------------------------------------ judging each position

let lines: Line[] = [];
/** True once the phone has been on the route since the app was opened (or the route was changed). */
let armed = false;
let lastOn: [number, number] | null = null;
let crumbs: Line = [];
let offSince = 0;
let offFixes = 0;
let backFixes = 0;
let alerts = 0;
let alertedAt = 0;
let alertedM = 0;
let lastFix = { lat: 0, lon: 0, at: 0 };

function reset(): void {
  armed = false;
  lastOn = null;
  crumbs = [];
  offSince = offFixes = backFixes = alerts = alertedAt = alertedM = 0;
  offRoute.set(null);
}

/** The lines that count as the route. Changing them starts afresh. */
export function setGuideLines(next: Line[]): void {
  lines = next.filter((l) => l.length > 1);
  reset();
}

/** A falling pair of soft notes for "off the route", a rising pair for "back on it". Never when muted. */
function chime(kind: 'left' | 'farther' | 'back'): void {
  try {
    const ctx = sharedAudioContext;
    if (!ctx || soundMuted.get()) return; // muted, or the app has not been touched yet so the phone allows no sound
    void ctx.resume();
    const pair = kind === 'back' ? [659, 880] : [784, 587];
    const times = kind === 'left' ? 2 : 1;
    for (let n = 0; n < times; n++) {
      pair.forEach((hz, i) => {
        const at = ctx.currentTime + n * 0.75 + i * 0.24;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = hz;
        // A struck note that rings out, rather than a flat beep.
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.45);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.5);
      });
    }
  } catch {
    /* no sound */
  }
}

function say(kind: 'left' | 'farther' | 'back', distanceM: number): void {
  offRouteSaid.set({ kind, at: Date.now(), distanceM });
  chime(kind);
  navigator.vibrate?.(kind === 'left' ? [200, 120, 200] : kind === 'farther' ? [200] : [60]);
}

/**
 * Take one position from the GPS. Returns 'far' when the phone is nowhere near the route, so whoever
 * is running the GPS only for this can let it rest.
 */
export function reportFix(lat: number, lon: number, accuracy: number): 'far' | undefined {
  noteFix(lat, lon, accuracy);
  if (lines.length === 0 || !offRouteOn.get()) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(accuracy <= MAX_ACCURACY_M)) return;
  const now = Date.now();
  // Several parts of the app read the GPS at once and each passes on the same position: it counts once.
  if (lat === lastFix.lat && lon === lastFix.lon && now - lastFix.at < 1500) return;
  lastFix = { lat, lon, at: now };
  const near = nearestOnLines(lines, { lat, lon });
  if (!near) return;
  const current = offRoute.get();

  if (near.distanceM <= BACK_M) {
    armed = true;
    lastOn = [lon, lat];
    crumbs = [];
    offSince = offFixes = 0;
    if (current && ++backFixes >= 2) {
      backFixes = alerts = 0;
      offRoute.set(null);
      say('back', near.distanceM);
    }
    return;
  }
  backFixes = 0;
  if (near.distanceM > FAR_M) {
    if (armed || current) reset();
    return 'far';
  }
  if (!armed) return;

  const last = crumbs[crumbs.length - 1] ?? lastOn;
  if (!last || (Math.hypot((lon - last[0]) * Math.cos(lat * RAD), lat - last[1]) * M_PER_DEG >= CRUMB_M && crumbs.length < MAX_CRUMBS)) crumbs.push([lon, lat]);
  const wayBack = (): Line => [[lon, lat], ...[...crumbs].reverse(), ...(lastOn ? [lastOn] : [])];
  const surelyOff = near.distanceM - accuracy >= OFF_M;

  if (!current) {
    if (!surelyOff) {
      offSince = offFixes = 0;
      return;
    }
    if (!offSince) offSince = now;
    offFixes += 1;
    if (offFixes < OFF_FIXES || now - offSince < OFF_MS) return;
    alerts = 1;
    alertedAt = now;
    alertedM = near.distanceM;
    offRoute.set({ distanceM: near.distanceM, bearing: near.bearing, wayBack: wayBack(), since: now, quiet: false });
    say('left', near.distanceM);
    return;
  }

  offRoute.set({ ...current, distanceM: near.distanceM, bearing: near.bearing, wayBack: wayBack() });
  if (surelyOff && !current.quiet && alerts < MAX_ALERTS && now - alertedAt >= REMIND_MS && near.distanceM - alertedM >= REMIND_M) {
    alerts += 1;
    alertedAt = now;
    alertedM = near.distanceM;
    say('farther', near.distanceM);
  }
}

/** "Stop warning me": nothing more is said until the person is back on the route. */
export function quietOffRoute(): void {
  offRoute.set((now) => (now ? { ...now, quiet: true } : now));
  offRouteSaid.set(null);
}

// ------------------------------------------------------------------ running it

/** The lines that count as the route: the group's chosen route, and today's walk from the plan. */
function useGuideLines(): Line[] {
  const { trip } = useTrip();
  const chosen = useRoutes().chosen;
  const itinerary = useItinerary();
  const today = nowLocal(useNow()).date;
  const day = trip.startDate && today < trip.startDate ? trip.startDate : today;
  const trek = itinerary?.byDate.get(day)?.find((s) => s.kind === 'trek' && s.fromPlace && s.toPlace);
  const from = trek?.fromPlace ?? '';
  const to = trek?.toPlace ?? '';
  // Keyed by which route it is, not by the object: the trip's data is read afresh on every sync, and
  // a fresh copy of the same route must not start the judging over.
  const chosenKey = chosen ? `${chosen.id}:${chosen.line.length}` : '';
  const dayWalk = useDayWalk(useNow());
  const goal = dayWalk?.kind === 'goal' ? dayWalk : null;
  return useMemo(() => {
    const walk: Line = (from && to ? (pathBetween(from, to) ?? []) : []).flatMap((leg) => (leg.reversed ? [...leg.line].reverse() : leg.line).map(([lon, lat]): [number, number] => [lon, lat]));
    // Walking to the group's goal for today is being on the route, whatever the plan says.
    const toGoal: Line = (goal?.points ?? []).map(([lon, lat]): [number, number] => [lon, lat]);
    return [chosen?.line ?? [], walk, toGoal].filter((l) => l.length > 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenKey, from, to, goal?.key]);
}

/**
 * Mounted once, for the whole app. Keeps the route in hand and, where the phone already allows
 * location, reads the GPS for this alone, so the warning comes on any screen and not only the map.
 * It never asks for location itself: that is asked from the map's own buttons.
 */
export function useOffRouteWatch(): void {
  const { readOnly } = useTrip();
  const on = useSyncExternalStore(offRouteOn.subscribe, offRouteOn.get);
  const guide = useGuideLines();
  const active = on && !readOnly && guide.length > 0;

  useEffect(() => {
    setGuideLines(active ? guide : []);
    return () => setGuideLines([]);
  }, [active, guide]);

  useEffect(() => {
    if (!active || !navigator.geolocation) return;
    let watch: number | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let status: PermissionStatus | null = null;
    let ended = false;
    const stop = () => {
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      watch = null;
      clearTimeout(retry);
    };
    const start = () => {
      if (ended || watch !== null) return;
      clearTimeout(retry);
      watch = navigator.geolocation.watchPosition(
        (pos) => {
          if (reportFix(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy) !== 'far') return;
          // Nowhere near the route: no need to keep the GPS running. Look again in a while.
          stop();
          retry = setTimeout(start, FAR_RETRY_MS);
        },
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 60_000 },
      );
    };
    void navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((p) => {
        if (ended) return;
        status = p;
        p.onchange = () => (p.state === 'granted' ? start() : stop());
        if (p.state === 'granted') start();
      })
      .catch(() => undefined);
    return () => {
      ended = true;
      stop();
      if (status) status.onchange = null;
    };
  }, [active]);
}
