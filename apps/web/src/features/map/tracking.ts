/**
 * Recording a walk: from Start to Stop the phone's GPS positions are kept as a path. The path is saved
 * as it goes, in stretches, as ordinary trip changes, so it is on the phone at once and reaches the
 * others (and the server) whenever there is a connection or a nearby link.
 *
 * A web app can only read the GPS while it is open on screen, so the screen is kept awake while recording.
 *
 * A recording is meant to read as one unbroken walk. So:
 * - if the app is closed while recording, the recording carries on by itself when the app is next opened;
 * - whatever was walked without being recorded is filled in along the mapped trail: from where the last
 *   recording stopped (or where the trek begins) to where this one starts, and across any gap while the app
 *   was closed, by way of the places the plan says were reached in between.
 * Filled-in stretches are saved as their own pieces, marked `est`, so they can always be told from GPS.
 */
import { DEVICE } from '@/lib/device.ts';
import { newEntityId, readTrack, readTrackPart, TYPES, unpackHlc, utcToZoned, type Track, type TrackPoint } from '@trek/core';
import { useEffect, useMemo } from 'react';
import { useItinerary } from '@/features/itinerary/data.ts';
import { createStore, getPref, setPref } from '@/lib/prefs.ts';
import { commit, getDeviceId } from '@/lib/store.ts';
import { appNow, deviceZone } from '@/lib/time.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';
import { toast } from '@/ui/Toast.tsx';
import { haversine, PLACE_BY_ID } from './geo.ts';
import { reportFix } from './offroute.ts';
import { findPlace } from './places.ts';
import { useRoutes } from './routes.ts';
import { trailLineThrough } from './walktime.ts';

export interface Recording {
  id: string;
  startedAt: number;
  /** Everything recorded so far, for drawing. */
  line: [number, number][];
  distanceM: number;
  ascentM: number;
  /** The newest position, for keeping the map on it. */
  at: { lat: number; lon: number } | null;
  problem: string;
  /** The direction being walked, in degrees from north, from the last two GPS points. Null until there are two. */
  course: number | null;
  /** When the pause now in force began, or null while recording. */
  pausedAt: number | null;
  /** How long it has been paused in all, not counting a pause now in force. */
  pausedMs: number;
}

/** How long the walk has been recorded for: from its start to now, with the pauses left out. */
export const recordedMs = (rec: Pick<Recording, 'startedAt' | 'pausedAt' | 'pausedMs'>, now: number) => Math.max(0, (rec.pausedAt ?? now) - rec.startedAt - rec.pausedMs);

/** The walk being recorded on this phone right now, or null. */
export const recording = createStore<Recording | null>(null);
/** True when the person has shrunk the recording panel to a small pill. */
export const recordingSmall = createStore(false);

function bearing(from: { lat: number; lon: number }, to: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const y = Math.sin((to.lon - from.lon) * rad) * Math.cos(to.lat * rad);
  const x = Math.cos(from.lat * rad) * Math.sin(to.lat * rad) - Math.sin(from.lat * rad) * Math.cos(to.lat * rad) * Math.cos((to.lon - from.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** A fix is used only if the phone is this sure of it, and only once it has moved this far from the last. */
const MAX_ACCURACY_M = 40;
const MIN_MOVE_M = 6;
/** A stretch is saved after this many new points, or this long. */
const PART_POINTS = 40;
const PART_MS = 60_000;
/** Height wobbles by a few metres even standing still; only climbs larger than this are counted. */
const CLIMB_STEP_M = 4;
/** Paused and then carried this far, the walker has plainly set off again: recording carries on by itself. */
const WALKED_ON_M = 150;

let watch: number | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let wake: { release: () => Promise<void> } | null = null;
let pending: TrackPoint[] = [];
let parts = 0;
let lastSaved = 0;
let climbFrom: number | null = null;
let target = { trip: '', member: '' };
/** Where the phone was when the recording was paused. */
let pausedWhere: Spot | null = null;

// ------------------------------------------------------------------ one unbroken walk

interface Spot {
  lat: number;
  lon: number;
}
/** What the recorder knows of the trip, for filling in what was walked unrecorded. Kept up to date by `useTrackContinuity`. */
interface Context {
  /** The plan's walking days, in order: where each starts and ends. */
  days: { date: string; from: Spot | null; to: Spot | null }[];
  /** Where and when each of this person's recorded walks ended. */
  ends: { id: string; lat: number; lon: number; at: number }[];
  /** Where the group's chosen route begins, if one is chosen. */
  routeStart: Spot | null;
}
let context: Context | null = null;

/** Where the unrecorded walking began: a place, and when it was left if that is known. */
interface Anchor extends Spot {
  at: number | null;
  date: string;
}
/** What the first good position after a start or a restart still has to be joined up with. */
let awaiting: 'origin' | Anchor | null = null;

const dateOf = (ms: number) => utcToZoned(ms, deviceZone()).date;
/** A gap shorter than this is not worth filling; one longer than this is not a walk. */
const FILL_MIN_M = 150;
const FILL_MAX_M = 80_000;
/** Left longer ago than this, the time something was left says nothing about when the walking was done. */
const SAME_OUTING_MS = 18 * 60 * 60_000;
const PIECE_POINTS = 400;

/** Where a walk that starts now most likely began: where this person's last recording stopped, else where the trek begins. */
function origins(trackId: string, now: number, today: string): Anchor[] {
  if (!context) return [];
  const first = context.days[0]?.date;
  const out: Anchor[] = [];
  const last = context.ends.filter((e) => e.id !== trackId && e.at < now).sort((a, b) => b.at - a.at)[0];
  if (last && (!first || dateOf(last.at) >= first)) out.push({ lat: last.lat, lon: last.lon, at: last.at, date: dateOf(last.at) });
  // Only once the walking days have begun; before that nothing has been walked.
  if (first && today < first) return out;
  for (const start of [context.days.find((d) => d.from)?.from, context.routeStart]) if (start) out.push({ ...start, at: null, date: first ?? today });
  return out;
}

/** The trail from an anchor to a position, by way of the places the plan says were reached in between. */
function fillBetween(anchor: Anchor, here: Spot, now: number, today: string): { points: TrackPoint[]; distanceM: number; ascentM: number; startedAt: number } | null {
  const via = (context?.days ?? []).filter((d) => d.date >= anchor.date && d.date < today && d.to).map((d) => d.to!);
  if (via.length === 0 && haversine(anchor, here) < FILL_MIN_M) return null;
  const trail = trailLineThrough([anchor, ...via, here], 300);
  if (!trail || trail.distance < FILL_MIN_M || trail.distance > FILL_MAX_M || trail.points.length < 2) return null;
  // The times are spread evenly along it: from when the anchor was left, if that was this same outing, else by how long the walk takes.
  const startedAt = anchor.at !== null && now > anchor.at && now - anchor.at < SAME_OUTING_MS ? anchor.at : now - trail.minutes * 60_000;
  const along = [0];
  for (let i = 1; i < trail.points.length; i++) along.push(along[i - 1]! + haversine({ lat: trail.points[i - 1]![1], lon: trail.points[i - 1]![0] }, { lat: trail.points[i]![1], lon: trail.points[i]![0] }));
  const length = along[along.length - 1]! || 1;
  return {
    points: trail.points.map((p, i): TrackPoint => [+p[0].toFixed(5), +p[1].toFixed(5), Math.round(p[2]), Math.round(startedAt + ((now - startedAt) * along[i]!) / length)]),
    distanceM: trail.distance,
    ascentM: trail.ascent,
    startedAt,
  };
}

/**
 * Join the recording up with what came before it. `front` puts the filled-in stretch ahead of everything
 * recorded so far (the walk to where the recording began); otherwise it follows on (a gap while the app was closed).
 */
function joinUp(anchors: Anchor[], here: Spot, now: number, today: string, front: boolean): void {
  const rec = recording.get();
  if (!rec) return;
  // Where the last recording stopped comes first. Failing that, of the places the trek may have begun
  // (the plan's first walking day, the start of the chosen route), the one that claims the least walking.
  const fills = anchors.map((anchor) => ({ anchor, fill: fillBetween(anchor, here, now, today) })).filter((f) => f.fill !== null);
  const chosen = fills.find((f) => f.anchor.at !== null) ?? fills.sort((a, b) => a.fill!.distanceM - b.fill!.distanceM)[0];
  for (const fill of chosen?.fill ? [chosen.fill] : []) {
    const pieces: TrackPoint[][] = [];
    for (let i = 0; i < fill.points.length; i += PIECE_POINTS) pieces.push(fill.points.slice(i, i + PIECE_POINTS));
    // Pieces ahead of the recording count down from -1, so that they sort before piece 0 and stay in order.
    const changes = pieces.map((pts, i) => {
      const n = front ? i - pieces.length : parts++;
      return { type: TYPES.trackpart, eid: `${rec.id}.${n}`, fields: { track: rec.id, n, pts, est: true } };
    });
    const line = fill.points.map((p): [number, number] => [p[0], p[1]]);
    recording.set({ ...rec, startedAt: front ? Math.min(rec.startedAt, fill.startedAt) : rec.startedAt, line: front ? [...line, ...rec.line] : [...rec.line, ...line], distanceM: rec.distanceM + fill.distanceM, ascentM: rec.ascentM + fill.ascentM });
    void commit(target.trip, changes).then(() => flush());
    return;
  }
}

async function flush(end = false): Promise<void> {
  const now = recording.get();
  if (!now) return;
  const changes: Parameters<typeof commit>[1] = [];
  if (pending.length > 0) {
    changes.push({ type: TYPES.trackpart, eid: `${now.id}.${parts}`, fields: { track: now.id, n: parts, pts: pending } });
    parts += 1;
    pending = [];
  }
  changes.push({ type: TYPES.track, eid: now.id, fields: { member: target.member, startedAt: now.startedAt, endedAt: end ? Date.now() : 0, distanceM: Math.round(now.distanceM), ascentM: Math.round(now.ascentM), pausedMs: Math.round(now.pausedMs), pausedAt: now.pausedAt ?? 0 } });
  lastSaved = Date.now();
  await commit(target.trip, changes);
}

function keepAwake(): void {
  void (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
    ?.request('screen')
    .then((lock) => (wake = lock))
    .catch(() => null);
}
const onVisible = () => document.visibilityState === 'visible' && recording.get()?.pausedAt === null && keepAwake();

/** Begin recording. Returns a message if it cannot start. */
export function startTrack(trip: string, member: string): string {
  if (recording.get()) return '';
  if (!navigator.geolocation) return `This ${DEVICE} does not share its location with the browser.`;
  target = { trip, member };
  pending = [];
  parts = 0;
  climbFrom = null;
  lastSaved = Date.now();
  // The first good position is joined up with where the last recording stopped, or where the trek begins.
  awaiting = 'origin';
  recording.set({ id: newEntityId(), startedAt: Date.now(), line: [], distanceM: 0, ascentM: 0, at: null, problem: '', course: null, pausedAt: null, pausedMs: 0 });
  listen();
  void flush(); // the walk exists from the first moment, even if the app is closed before the first stretch
  return '';
}

/**
 * Carry on a recording that was cut short when the app closed. What was walked meanwhile is filled in
 * along the trail once the phone knows where it is; and if the recording began part of the way along,
 * the walk up to that point is filled in now.
 */
export function resumeTrack(trip: string, member: string, saved: SavedTrack): void {
  if (recording.get() || !navigator.geolocation) return;
  target = { trip, member };
  pending = [];
  parts = saved.nextPart;
  climbFrom = null;
  lastSaved = Date.now();
  const first = saved.line[0];
  const last = saved.line[saved.line.length - 1];
  // A recording that was paused when the app closed carries on like any other; the time since it was paused stays left out.
  recording.set({ id: saved.id, startedAt: saved.startedAt, line: saved.line, distanceM: saved.distanceM, ascentM: saved.ascentM, at: last ? { lat: last[1], lon: last[0] } : null, problem: '', course: null, pausedAt: null, pausedMs: saved.pausedMs + (saved.pausedAt ? Math.max(0, Date.now() - saved.pausedAt) : 0) });
  const began = saved.firstAt || saved.startedAt;
  if (first && !saved.hasOrigin) joinUp(origins(saved.id, began, dateOf(began)), { lat: first[1], lon: first[0] }, began, dateOf(began), true);
  awaiting = last ? { lat: last[1], lon: last[0], at: saved.lastAt || null, date: dateOf(saved.lastAt || saved.startedAt) } : 'origin';
  listen();
}

/** Read the GPS for the recording under way, keep the screen awake, and save as it goes. */
function listen(): void {
  const now = recording.get();
  if (now) setPref('recordingNow', JSON.stringify({ trip: target.trip, id: now.id }));
  watch = navigator.geolocation.watchPosition(
    (pos) => {
      if (!recording.get()) return;
      const here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      reportFix(here.lat, here.lon, pos.coords.accuracy);
      if (pos.coords.accuracy > MAX_ACCURACY_M) {
        const waiting = recording.get()!;
        return recording.set({ ...waiting, at: waiting.at ?? here, problem: 'Waiting for a sharper GPS fix…' });
      }
      // Paused: nothing is added. But a phone carried well away from where it was paused is walking again.
      const held = recording.get()!;
      if (held.pausedAt !== null) {
        if (!pausedWhere || haversine(pausedWhere, here) < WALKED_ON_M) return recording.set({ ...held, at: here, problem: '' });
        unpauseTrack(true);
      }
      if (awaiting) {
        const from = awaiting;
        awaiting = null;
        const front = from === 'origin';
        // "Today" is the app's own day (the same one the plan is read by); the times are the real clock's.
        const today = dateOf(appNow());
        joinUp(front ? origins(recording.get()!.id, Date.now(), today) : [from], here, Date.now(), today, front && recording.get()!.line.length === 0);
      }
      const now = recording.get()!;
      const last = now.line[now.line.length - 1];
      const moved = last ? haversine({ lat: last[1], lon: last[0] }, here) : Infinity;
      if (moved < MIN_MOVE_M) return recording.set({ ...now, at: here, problem: '' });
      const ele = pos.coords.altitude === null ? null : Math.round(pos.coords.altitude);
      let ascent = now.ascentM;
      if (ele !== null) {
        if (climbFrom === null || ele < climbFrom) climbFrom = ele;
        else if (ele - climbFrom >= CLIMB_STEP_M) {
          ascent += ele - climbFrom;
          climbFrom = ele;
        }
      }
      pending.push([+here.lon.toFixed(5), +here.lat.toFixed(5), ele, Date.now()]);
      recording.set({ ...now, line: [...now.line, [here.lon, here.lat]], distanceM: now.distanceM + (last ? moved : 0), ascentM: ascent, at: here, problem: '', course: last ? bearing({ lat: last[1], lon: last[0] }, here) : now.course });
      if (pending.length >= PART_POINTS) void flush();
    },
    (err) => {
      const now = recording.get();
      if (now) recording.set({ ...now, problem: err.code === err.PERMISSION_DENIED ? `Location is switched off for this app. Allow it in the ${DEVICE} settings.` : 'No GPS fix right now. Recording carries on when it returns.' });
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 60_000 },
  );
  timer = setInterval(() => Date.now() - lastSaved >= PART_MS && void flush(), 10_000);
  keepAwake();
  document.addEventListener('visibilitychange', onVisible);
}

/** Pause: nothing more is added to the walk, and its clock stops, until it is carried on. */
export function pauseTrack(): void {
  const now = recording.get();
  if (!now || now.pausedAt !== null) return;
  const last = now.line[now.line.length - 1];
  pausedWhere = now.at ?? (last ? { lat: last[1], lon: last[0] } : null);
  recording.set({ ...now, pausedAt: Date.now(), problem: '' });
  // The screen may sleep while paused.
  void wake?.release();
  wake = null;
  void flush();
}

/**
 * Carry on after a pause. Whatever was walked meanwhile is filled in along the trail from where the pause
 * began, once the phone knows where it is. `byItself` is when the app noticed the walking and did it unasked.
 */
export function unpauseTrack(byItself = false): void {
  const now = recording.get();
  if (!now || now.pausedAt === null) return;
  const last = now.line[now.line.length - 1];
  if (last) awaiting = { lat: last[1], lon: last[0], at: now.pausedAt, date: dateOf(now.pausedAt) };
  recording.set({ ...now, pausedAt: null, pausedMs: now.pausedMs + Math.max(0, Date.now() - now.pausedAt) });
  pausedWhere = null;
  climbFrom = null;
  keepAwake();
  void flush();
  if (byItself) toast('Recording again: you have walked on from where you paused');
}

/** Stop and save. Returns the finished walk's totals. */
export async function stopTrack(): Promise<{ distanceM: number; ascentM: number; ms: number } | null> {
  let now = recording.get();
  if (!now) return null;
  // Stopped while paused: the pause ends here, and its time stays left out.
  if (now.pausedAt !== null) {
    now = { ...now, pausedAt: null, pausedMs: now.pausedMs + Math.max(0, Date.now() - now.pausedAt) };
    recording.set(now);
  }
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisible);
  void wake?.release();
  wake = null;
  await flush(true);
  awaiting = null;
  setPref('recordingNow', '');
  recording.set(null);
  return { distanceM: now.distanceM, ascentM: now.ascentM, ms: recordedMs(now, Date.now()) };
}

export interface SavedTrack extends Track {
  line: [number, number][];
  /** When its first and last points were recorded (0 if it has none). */
  firstAt: number;
  lastAt: number;
  /** The number the next saved piece gets. */
  nextPart: number;
  /** True once the walk up to where the recording began has been filled in. */
  hasOrigin: boolean;
}

/** Every recorded walk in the trip, newest first, each with its path. */
export function useTracks(): SavedTrack[] {
  const { tripId } = useTrip();
  const tracks = useEntities(tripId, TYPES.track, readTrack);
  const pieces = useEntities(tripId, TYPES.trackpart, readTrackPart);
  return useMemo(() => {
    const byTrack = new Map<string, { n: number; points: TrackPoint[] }[]>();
    for (const piece of pieces ?? []) byTrack.set(piece.track, [...(byTrack.get(piece.track) ?? []), piece]);
    return (tracks ?? [])
      .map((t) => {
        const own = (byTrack.get(t.id) ?? []).sort((a, b) => a.n - b.n);
        const points = own.flatMap((p) => p.points);
        return {
          ...t,
          line: points.map((pt): [number, number] => [pt[0], pt[1]]),
          firstAt: points[0]?.[3] ?? 0,
          lastAt: points[points.length - 1]?.[3] ?? 0,
          nextPart: own.reduce((next, p) => Math.max(next, p.n + 1), 0),
          hasOrigin: own.some((p) => p.n < 0),
        };
      })
      .sort((a, b) => b.startedAt - a.startedAt);
  }, [tracks, pieces]);
}

export const duration = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` : `${m}:${String(total % 60).padStart(2, '0')}`;
};

/** A recording left unfinished longer ago than this is not carried on: by then it is another walk. */
const CARRY_ON_MS = 48 * 60 * 60_000;
let lookedFor = '';

/**
 * Mounted once for the whole app. Keeps the recorder told of the plan and of earlier walks, and, when the
 * app opens with a recording that was cut short by the app closing, carries that recording on.
 */
export function useTrackContinuity(): void {
  const { tripId, me, readOnly } = useTrip();
  const allTracks = useEntities(tripId, TYPES.track, readTrack);
  const allPieces = useEntities(tripId, TYPES.trackpart, readTrackPart);
  const loaded = allTracks !== undefined && allPieces !== undefined;
  const tracks = useTracks();
  const itinerary = useItinerary();
  const { chosen } = useRoutes();
  const mine = me?.id ?? '';
  const routeStart = chosen?.line[0];

  useEffect(() => {
    if (!mine || !itinerary) return void (context = null);
    const spot = (id: string, name: string): Spot | null => PLACE_BY_ID.get(id) ?? findPlace(name) ?? null;
    context = {
      days: itinerary.active
        .filter((s) => s.kind === 'trek')
        .map((s) => ({ date: s.date, from: spot(s.fromPlace, s.from), to: spot(s.toPlace, s.to) }))
        .filter((d) => d.from || d.to)
        .sort((a, b) => a.date.localeCompare(b.date)),
      ends: tracks.filter((t) => t.member === mine && t.line.length > 0).map((t) => ({ id: t.id, lat: t.line[t.line.length - 1]![1], lon: t.line[t.line.length - 1]![0], at: t.lastAt || t.endedAt || t.startedAt })),
      routeStart: routeStart ? { lat: routeStart[1], lon: routeStart[0] } : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, itinerary, tracks, routeStart?.[0], routeStart?.[1]]);

  useEffect(() => {
    if (readOnly || !mine || !loaded || !itinerary || lookedFor === tripId) return;
    lookedFor = tripId;
    if (recording.get()) return;
    let remembered = '';
    try {
      const kept = JSON.parse(getPref('recordingNow') || 'null') as { trip: string; id: string } | null;
      if (kept?.trip === tripId) remembered = kept.id;
    } catch {
      // nothing remembered
    }
    const own = tracks.filter((t) => t.member === mine).sort((a, b) => b.startedAt - a.startedAt);
    // The one this phone was recording; or, from before recordings were remembered, this person's newest walk if it was never finished.
    const cut = remembered ? own.find((t) => t.id === remembered) : own[0];
    if (!cut || cut.endedAt !== 0 || Date.now() - (cut.lastAt || cut.startedAt) > CARRY_ON_MS) return void (remembered && setPref('recordingNow', ''));
    // Only on the phone that was recording it (a person can have the app on two phones), and only where
    // location is already allowed: carrying on must never be what asks for it.
    void getDeviceId()
      .then((device) => (remembered || unpackHlc(cut.created).device === device ? navigator.permissions?.query({ name: 'geolocation' }) : undefined))
      .then((p) => {
        if (!p || p.state !== 'granted' || recording.get()) return;
        resumeTrack(tripId, mine, cut);
        toast('Recording your walk again, from where it stopped');
      })
      .catch(() => undefined);
  }, [readOnly, mine, loaded, itinerary, tripId, tracks]);
}
