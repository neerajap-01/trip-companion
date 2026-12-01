/**
 * Recording a walk: from Start to Stop the phone's GPS positions are kept as a path. The path is saved
 * as it goes, in stretches, as ordinary trip changes, so it is on the phone at once and reaches the
 * others (and the server) whenever there is a connection or a nearby link.
 *
 * A web app can only read the GPS while it is open on screen, so the screen is kept awake while recording.
 */
import { DEVICE } from '@/lib/device.ts';
import { newEntityId, readTrack, readTrackPart, TYPES, type Track, type TrackPoint } from '@trek/core';
import { useMemo } from 'react';
import { createStore } from '@/lib/prefs.ts';
import { commit } from '@/lib/store.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';
import { haversine } from './geo.ts';
import { reportFix } from './offroute.ts';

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
}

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

let watch: number | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let wake: { release: () => Promise<void> } | null = null;
let pending: TrackPoint[] = [];
let parts = 0;
let lastSaved = 0;
let climbFrom: number | null = null;
let target = { trip: '', member: '' };

async function flush(end = false): Promise<void> {
  const now = recording.get();
  if (!now) return;
  const changes: Parameters<typeof commit>[1] = [];
  if (pending.length > 0) {
    changes.push({ type: TYPES.trackpart, eid: `${now.id}.${parts}`, fields: { track: now.id, n: parts, pts: pending } });
    parts += 1;
    pending = [];
  }
  changes.push({ type: TYPES.track, eid: now.id, fields: { member: target.member, startedAt: now.startedAt, endedAt: end ? Date.now() : 0, distanceM: Math.round(now.distanceM), ascentM: Math.round(now.ascentM) } });
  lastSaved = Date.now();
  await commit(target.trip, changes);
}

function keepAwake(): void {
  void (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
    ?.request('screen')
    .then((lock) => (wake = lock))
    .catch(() => null);
}
const onVisible = () => document.visibilityState === 'visible' && recording.get() && keepAwake();

/** Begin recording. Returns a message if it cannot start. */
export function startTrack(trip: string, member: string): string {
  if (recording.get()) return '';
  if (!navigator.geolocation) return `This ${DEVICE} does not share its location with the browser.`;
  target = { trip, member };
  pending = [];
  parts = 0;
  climbFrom = null;
  lastSaved = Date.now();
  recording.set({ id: newEntityId(), startedAt: Date.now(), line: [], distanceM: 0, ascentM: 0, at: null, problem: '', course: null });
  watch = navigator.geolocation.watchPosition(
    (pos) => {
      const now = recording.get();
      if (!now) return;
      const here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      reportFix(here.lat, here.lon, pos.coords.accuracy);
      if (pos.coords.accuracy > MAX_ACCURACY_M) return recording.set({ ...now, at: now.at ?? here, problem: 'Waiting for a sharper GPS fix…' });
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
  void flush(); // the walk exists from the first moment, even if the app is closed before the first stretch
  return '';
}

/** Stop and save. Returns the finished walk's totals. */
export async function stopTrack(): Promise<{ distanceM: number; ascentM: number; ms: number } | null> {
  const now = recording.get();
  if (!now) return null;
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisible);
  void wake?.release();
  wake = null;
  await flush(true);
  recording.set(null);
  return { distanceM: now.distanceM, ascentM: now.ascentM, ms: Date.now() - now.startedAt };
}

export interface SavedTrack extends Track {
  line: [number, number][];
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
      .map((t) => ({
        ...t,
        line: (byTrack.get(t.id) ?? []).sort((a, b) => a.n - b.n).flatMap((p) => p.points.map((pt): [number, number] => [pt[0], pt[1]])),
      }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }, [tracks, pieces]);
}

export const duration = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` : `${m}:${String(total % 60).padStart(2, '0')}`;
};
