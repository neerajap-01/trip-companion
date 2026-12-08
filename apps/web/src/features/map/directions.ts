/**
 * Directions along the route being walked: what comes next (a climb, a way down, a fork, a village),
 * how far off it is, and a voice that says so shortly before it arrives.
 *
 * Everything is worked out on the phone from the mapped trails: their shape, their heights, and the
 * places where they meet. It follows today's walk from the plan when the phone is on it, and otherwise
 * the group's chosen route. It needs no signal, only the GPS, and so only works while the app is open.
 *
 * What it cannot know: paths that are not in the app's trail data. A village has many small paths, and
 * only the mapped junctions are called out. The off-route warning is what catches a wrong one.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { sharedAudioContext } from '@/features/group/voice.ts';
import { metres, useItinerary } from '@/features/itinerary/data.ts';
import { createStore, getPref, setPref, soundMuted } from '@/lib/prefs.ts';
import { appNow, deviceZone, nowLocal, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { km, LEGS, pathBetween, PLACE_BY_ID, type PathLeg } from './geo.ts';
import { wayWord } from './offroute.ts';
import { GOAL_REACH_M, useDayWalk } from './goal.ts';
import { useRoutes } from './routes.ts';
import { arrivalFor, liveFix, noteFix, stretchMinutes, trailBetween, trailWay, walkTime } from './walktime.ts';

// ------------------------------------------------------------------ switches

/** Directions are off until someone asks for them: they keep the GPS running. */
export const directionsOn = createStore(getPref('directions') === 'on');
export function setDirectionsOn(on: boolean): void {
  setPref('directions', on ? 'on' : 'off');
  directionsOn.set(on);
  // Directions to one place end with the directions themselves.
  if (!on) setDestination(null);
}
/** Whether the directions are also spoken. The app's Mute switch silences them as well. */
export const directionsVoice = createStore(getPref('directionsVoice') !== 'off');
export function setDirectionsVoice(on: boolean): void {
  setPref('directionsVoice', on ? 'on' : 'off');
  directionsVoice.set(on);
}

// ------------------------------------------------------------------ directions to one place, on this phone only

/**
 * A place this phone is being guided to, from where it was when that was asked. It is this phone's own:
 * the group's goal and the plan are not touched. It ends on arriving, with the day, or when directions are
 * switched off or pointed somewhere else.
 */
export interface Destination {
  name: string;
  lat: number;
  lon: number;
  from: { lat: number; lon: number };
  date: string;
  at: number;
}
function keptDestination(): Destination | null {
  try {
    const kept = JSON.parse(getPref('directionsTo') || 'null') as Destination | null;
    return kept && kept.date === nowLocal().date && Number.isFinite(kept.lat) && Number.isFinite(kept.lon) && Number.isFinite(kept.from?.lat) && Number.isFinite(kept.from?.lon) ? kept : null;
  } catch {
    return null;
  }
}
export const destination = createStore<Destination | null>(keptDestination());
/** Guide this phone to a place from where it is. Says why not, when it cannot: 'far' (no mapped trail joins the two) or 'there' (already at it). */
export function setDestination(to: { name: string; lat: number; lon: number } | null, from?: { lat: number; lon: number }): 'ok' | 'far' | 'there' {
  if (!to || !from) {
    if (destination.get()) {
      setPref('directionsTo', null);
      destination.set(null);
    }
    return 'ok';
  }
  const way = trailBetween(from, to, GOAL_REACH_M, GOAL_REACH_M);
  if (!way) return 'far';
  if (way.distance < 100) return 'there';
  const next: Destination = { name: to.name, lat: to.lat, lon: to.lon, from: { lat: from.lat, lon: from.lon }, date: nowLocal().date, at: Date.now() };
  setPref('directionsTo', JSON.stringify(next));
  destination.set(next);
  return 'ok';
}

// ------------------------------------------------------------------ a route with its steps

type Point = [lon: number, lat: number, ele: number | null];

export interface Step {
  /** Metres along the route where it happens, and for a climb or a way down, where it ends. */
  at: number;
  until?: number;
  kind: 'fork' | 'place' | 'climb' | 'descent' | 'end';
  title: string;
  detail: string;
  /** The same thing, as a sentence to be spoken. */
  say: string;
}

export interface Guide {
  id: string;
  name: string;
  line: Point[];
  /** Metres walked at each point of the line. */
  dist: number[];
  steps: Step[];
}

/** A point of any line: longitude, latitude, and sometimes a height. */
type XY = readonly (number | null)[];
const RAD = Math.PI / 180;
const flatM = (a: XY, b: XY) => Math.hypot((b[0]! - a[0]!) * 111_320 * Math.cos(a[1]! * RAD), (b[1]! - a[1]!) * 110_540);
const bearing = (a: XY, b: XY) => (Math.atan2((b[0]! - a[0]!) * Math.cos(a[1]! * RAD), b[1]! - a[1]!) / RAD + 360) % 360;
const turn = (from: number, to: number) => ((to - from + 540) % 360) - 180;
const round10 = (m: number) => Math.max(10, Math.round(m / 10) * 10);

function measured(line: readonly XY[]): number[] {
  const dist = [0];
  for (let i = 1; i < line.length; i++) dist.push(dist[i - 1]! + flatM(line[i - 1]!, line[i]!));
  return dist;
}

/** The nearest point of a line: how far along it is, and how far off to the side. */
function nearest(line: readonly XY[], dist: number[], here: XY, from = 0, to = Infinity): { s: number; off: number } {
  const kx = 111_320 * Math.cos(here[1]! * RAD);
  const ky = 110_540;
  let best = { s: 0, off: Infinity };
  for (let i = 1; i < line.length; i++) {
    if (dist[i]! < from || dist[i - 1]! > to) continue;
    const a = line[i - 1]!;
    const b = line[i]!;
    const ax = (a[0]! - here[0]!) * kx;
    const ay = (a[1]! - here[1]!) * ky;
    const dx = (b[0]! - a[0]!) * kx;
    const dy = (b[1]! - a[1]!) * ky;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { s: dist[i - 1]! + t * (dist[i]! - dist[i - 1]!), off };
  }
  return best;
}

/** The point a given distance along a line. */
function pointAt(line: readonly XY[], dist: number[], s: number): XY {
  if (s <= 0) return line[0]!;
  for (let i = 1; i < line.length; i++) {
    if (dist[i]! < s) continue;
    const span = dist[i]! - dist[i - 1]!;
    const t = span === 0 ? 0 : (s - dist[i - 1]!) / span;
    return line[i - 1]!.map((v, k) => (v === null || line[i]![k] == null ? v : v + (line[i]![k]! - v) * t));
  }
  return line[line.length - 1]!;
}

// -------- how to say things aloud: a voice reads "1.8 km" and "1 h 50 min" badly

const sayDistance = (m: number) => (m < 950 ? `${Math.max(50, Math.round(m / 50) * 50)} metres` : `${(m / 1000).toFixed(1).replace(/\.0$/, '')} kilometres`);
function sayTime(minutes: number): string {
  const m = minutes < 20 ? Math.max(5, Math.round(minutes / 5) * 5) : minutes < 120 ? Math.round(minutes / 10) * 10 : Math.round(minutes / 15) * 15;
  const h = Math.floor(m / 60);
  return [h ? `${h} ${h === 1 ? 'hour' : 'hours'}` : '', m % 60 ? `${m % 60} minutes` : ''].filter(Boolean).join(' ');
}
const list = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/** "Machhapuchhre Base Camp (MBC)" is said and shown without the brackets. */
const plain = (name: string) => name.replace(/\s*\([^)]*\)/g, '');

// -------- climbs and ways down, from the heights along the line

/** A rise or fall smaller than this is the trail wobbling, not a change of direction. */
const WOBBLE_M = 40;
/** Climbs and descents smaller than this are not worth saying. */
const WORTH_M = 60;
/** Steeper than one in four, on average, is called steep. */
const STEEP = 0.25;

function slopes(line: Point[], dist: number[], places: { name: string; s: number }[]): Step[] {
  if (line.some((p) => p[2] === null)) return [];
  const ele = (i: number) => line[i]![2]!;
  const turns = [0];
  let dir = 0;
  let extreme = 0;
  for (let i = 1; i < line.length; i++) {
    if (dir >= 0 && ele(i) > ele(extreme)) {
      extreme = i;
      if (dir === 0 && ele(i) - ele(0) >= WOBBLE_M) dir = 1;
    } else if (dir <= 0 && ele(i) < ele(extreme)) {
      extreme = i;
      if (dir === 0 && ele(0) - ele(i) >= WOBBLE_M) dir = -1;
    }
    if ((dir === 1 && ele(extreme) - ele(i) >= WOBBLE_M) || (dir === -1 && ele(i) - ele(extreme) >= WOBBLE_M)) {
      turns.push(extreme);
      extreme = i;
      dir = -dir;
    }
  }
  turns.push(line.length - 1);
  const steps: Step[] = [];
  for (let k = 1; k < turns.length; k++) {
    const from = turns[k - 1]!;
    const to = turns[k]!;
    const change = ele(to) - ele(from);
    const length = dist[to]! - dist[from]!;
    if (Math.abs(change) < WORTH_M || length <= 0) continue;
    const up = change > 0;
    const steep = Math.abs(change) / length >= STEEP;
    const size = round10(Math.abs(change));
    const minutes = stretchMinutes({ distance: length, ascent: up ? change : 0, descent: up ? 0 : -change });
    const ends = places.find((p) => Math.abs(p.s - dist[to]!) <= 250);
    steps.push({
      at: dist[from]!,
      until: dist[to]!,
      kind: up ? 'climb' : 'descent',
      title: `${steep ? 'Steep ' : ''}${up ? 'climb' : 'descent'} of ${metres(size)}`.replace(/^./, (c) => c.toUpperCase()),
      detail: `Over ${km(length)}, about ${walkTime(minutes)}${ends ? `, ${up ? 'up' : 'down'} to ${plain(ends.name)}` : ''}`,
      say: `The trail ${up ? 'climbs' : 'goes down'} ${size} metres over ${sayDistance(length)}${ends ? `, ${up ? 'up' : 'down'} to ${plain(ends.name)}` : ''}.${steep ? ' It is steep.' : ''} About ${sayTime(minutes)}.`,
    });
  }
  return steps;
}

// -------- forks: where another mapped trail leaves the one being walked

/** Two trails closer together than this are one trail. */
const SAME_TRAIL_M = 35;
/** A direction is judged over this much of a trail, so that one kink does not decide it. */
const LOOK_M = 120;

function forks(path: PathLeg[], line: Point[], dist: number[], places: { id: string; name: string; s: number }[]): Step[] {
  const total = dist[dist.length - 1]!;
  const walked = new Set(path.map((leg) => `${leg.from}|${leg.to}`));
  const found: { s: number; side: number; to: string }[] = [];
  for (const place of places.slice(0, -1)) {
    for (const other of LEGS) {
      if (walked.has(`${other.from}|${other.to}`) || (other.from !== place.id && other.to !== place.id)) continue;
      const out: XY[] = other.from === place.id ? other.line : [...other.line].reverse();
      const outDist = measured(out);
      // Trails often share their first stretch out of a village. The fork is where they part.
      let last = -1;
      let lastS = place.s;
      let parted = false;
      for (let i = 0; i < out.length; i++) {
        const near = nearest(line, dist, out[i]!, place.s - 2500, place.s + 2500);
        if (near.off > SAME_TRAIL_M) {
          parted = last >= 0;
          break;
        }
        last = i;
        lastS = near.s;
      }
      if (!parted || lastS + LOOK_M > total) continue;
      const heading = bearing(pointAt(line, dist, lastS), pointAt(line, dist, lastS + LOOK_M));
      const side = turn(heading, bearing(out[last]!, pointAt(out, outDist, outDist[last]! + LOOK_M)));
      // A trail that comes in from behind is not a choice for someone walking forwards.
      if (Math.abs(side) > 125) continue;
      found.push({ s: lastS, side, to: plain(PLACE_BY_ID.get(other.from === place.id ? other.to : other.from)?.name ?? 'somewhere else') });
    }
  }
  found.sort((a, b) => a.s - b.s);
  const steps: Step[] = [];
  for (let i = 0; i < found.length; ) {
    const here = found.filter((f) => f.s - found[i]!.s <= 60 && f.s >= found[i]!.s);
    i += here.length;
    const at = here[0]!.s;
    const ours = plain(places.find((p) => p.s > at + 30)?.name ?? places[places.length - 1]!.name);
    const way = wayWord(bearing(pointAt(line, dist, at), pointAt(line, dist, at + LOOK_M)));
    const others = list([...new Set(here.map((f) => f.to))]);
    const lefts = here.filter((f) => f.side < -20).length;
    const rights = here.filter((f) => f.side > 20).length;
    const clear = lefts + rights === here.length && (lefts === 0 || rights === 0);
    if (at <= 40) {
      steps.push({ at, kind: 'fork', title: `Take the trail for ${ours}`, detail: `It heads ${way}. Other trails here go to ${others}.`, say: `Take the trail for ${ours}, heading ${way}. Other trails here go to ${others}.` });
    } else if (clear) {
      const keep = lefts ? 'right' : 'left';
      steps.push({ at, kind: 'fork', title: `Fork: keep ${keep} for ${ours}`, detail: `Yours heads ${way}. The ${lefts ? 'left' : 'right'} one goes to ${others}.`, say: `The trail forks. Keep ${keep} for ${ours}, heading ${way}. The ${lefts ? 'left' : 'right'} trail goes to ${others}.` });
    } else {
      steps.push({ at, kind: 'fork', title: `Fork: take the trail for ${ours}`, detail: `It heads ${way}. Other trails go to ${others}.`, say: `The trail forks. Take the one for ${ours}, heading ${way}. Other trails go to ${others}.` });
    }
  }
  return steps;
}

/** A guide along mapped trails: heights, villages and junctions are all known. */
export function guideAlong(id: string, name: string, path: PathLeg[]): Guide | null {
  if (path.length === 0) return null;
  const line: Point[] = [];
  const joints: number[] = [0];
  for (const leg of path) {
    const points = leg.reversed ? [...leg.line].reverse() : leg.line;
    for (const p of line.length ? points.slice(1) : points) line.push([p[0], p[1], p[2]]);
    joints.push(line.length - 1);
  }
  const dist = measured(line);
  const ids = [path[0]!.reversed ? path[0]!.to : path[0]!.from, ...path.map((leg) => (leg.reversed ? leg.from : leg.to))];
  const places = ids.map((placeId, i) => ({ id: placeId, name: PLACE_BY_ID.get(placeId)?.name ?? placeId, ele: PLACE_BY_ID.get(placeId)?.ele, s: dist[joints[i]!]! }));
  const total = dist[dist.length - 1]!;
  const steps: Step[] = [
    ...slopes(line, dist, places),
    ...forks(path, line, dist, places),
    ...places.slice(1, -1).map((p): Step => ({ at: p.s, kind: 'place', title: plain(p.name), detail: p.ele !== undefined ? metres(p.ele) : '', say: `${plain(p.name)}.` })),
    { at: total, kind: 'end', title: plain(places[places.length - 1]!.name), detail: `The end of ${name}`, say: `You have reached ${plain(places[places.length - 1]!.name)}.` },
  ];
  // At the same spot a fork is said before the village or the climb it leads to.
  const order = { fork: 0, place: 1, end: 1, climb: 2, descent: 2 };
  steps.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  return { id, name, line, dist, steps };
}

/** A guide along a line from a file, a link or a recorded walk: only its stops are known. */
export function guideOnLine(id: string, name: string, points: [number, number][], stops: { name: string; lat: number; lon: number }[]): Guide | null {
  if (points.length < 2) return null;
  const line = points.map(([lon, lat]): Point => [lon, lat, null]);
  const dist = measured(line);
  const total = dist[dist.length - 1]!;
  const steps: Step[] = stops
    .map((stop) => ({ name: stop.name, ...nearest(line, dist, [stop.lon, stop.lat]) }))
    .filter((stop) => stop.name && stop.off <= 150 && stop.s > 60 && stop.s < total - 60)
    .map((stop): Step => ({ at: stop.s, kind: 'place', title: stop.name, detail: '', say: `${stop.name}.` }));
  steps.push({ at: total, kind: 'end', title: 'The end of the route', detail: name, say: 'You have reached the end of the route.' });
  steps.sort((a, b) => a.at - b.at);
  return { id, name, line, dist, steps };
}

/**
 * A guide along part of the mapped trails: from a point on one leg to a point on another, such as from a
 * lodge to the day's goal. Everything known about the whole legs is kept, cut down to the part walked.
 */
export function guideOnWay(id: string, name: string, way: { path: PathLeg[]; skip: number; short: number }, endName: string, endNote: string): Guide | null {
  const full = guideAlong(id, name, way.path);
  if (!full) return null;
  const all = full.dist[full.dist.length - 1]!;
  const s0 = Math.min(all, Math.max(0, way.skip));
  const s1 = Math.max(s0, all - Math.max(0, way.short));
  if (s1 - s0 < 30) return null;
  const line: Point[] = [pointAt(full.line, full.dist, s0) as unknown as Point, ...full.line.filter((_, i) => full.dist[i]! > s0 && full.dist[i]! < s1), pointAt(full.line, full.dist, s1) as unknown as Point];
  const dist = measured(line);
  const total = dist[dist.length - 1]!;
  const kept = full.steps.filter((step) => (step.kind === 'fork' || step.kind === 'place') && step.at > s0 + 30 && step.at < s1 - 60).map((step): Step => ({ ...step, at: step.at - s0 }));
  const places = [...kept.filter((step) => step.kind === 'place').map((step) => ({ name: step.title, s: step.at })), { name: endName, s: total }];
  const steps: Step[] = [...slopes(line, dist, places), ...kept, { at: total, kind: 'end', title: endName, detail: endNote, say: `You have reached ${endName}.` }];
  const order = { fork: 0, place: 1, end: 1, climb: 2, descent: 2 };
  steps.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  return { id, name, line, dist, steps };
}

const turnedRound = (path: PathLeg[]): PathLeg[] => [...path].reverse().map((leg) => ({ ...leg, reversed: !leg.reversed }));

// ------------------------------------------------------------------ following it

export interface StepAhead {
  /** Metres still to walk to it. */
  inM: number;
  kind: Step['kind'];
  title: string;
  detail: string;
}

export interface Guidance {
  /** 'none': no route to follow. 'waiting': no position yet. 'away': not on the route. 'on': following it. */
  state: 'none' | 'waiting' | 'away' | 'on';
  /** The route being followed, or the one it would follow. */
  name: string;
  next: StepAhead | null;
  then: StepAhead | null;
  /** What the trail is doing under the walker's feet, such as how much of a climb is left. */
  now: string;
  /** What is left to the day's stop if it lies ahead on the route, else to the next village. Minutes are null when the heights are not known. */
  toGo: { name: string; distanceM: number; minutes: number | null } | null;
  /** The last thing said aloud, for the screen to show and to say again. */
  said: string;
}
/** Null while directions are switched off. */
export const guidance = createStore<Guidance | null>(null);

/** The phone is on a route within this distance of it (plus what the GPS admits it may be wrong by). */
const ON_M = 60;
/** A step is said when it is this close ahead. */
const SAY_AHEAD_M = 110;
/** Walked this far back along the route, the directions turn round too. */
const TURN_ROUND_M = 120;
const FRESH_MS = 2 * 60_000;
/** While walking, what is left to go is said this often. (The setting is in minutes, and is there for the tests.) */
const UPDATE_MS = (Number(getPref('directionsEvery')) || 30) * 60_000;

interface Source {
  id: string;
  name: string;
  /** Where the plan ends today's walk, as a place id, or ''. */
  dayStop: string;
  /** True when the route itself ends at the day's stop (today's goal): what is left is then counted to its end. */
  toEnd?: boolean;
  /** Called once the walker has reached the end of it. */
  arrive?: () => void;
  forwards: () => Guide | null;
  backwards: () => Guide | null;
}

let following: { id: string; backwards: boolean; furthest: number; said: Set<number>; greeted: boolean; told: number } | null = null;
let lastSaid = '';

function speak(text: string): void {
  lastSaid = text;
  if (soundMuted.get() || !directionsVoice.get()) return;
  try {
    navigator.vibrate?.(80);
    const voice = window.speechSynthesis;
    if (voice && typeof SpeechSynthesisUtterance !== 'undefined') {
      const words = new SpeechSynthesisUtterance(text);
      words.lang = navigator.language?.startsWith('en') ? navigator.language : 'en-US';
      words.rate = 0.95;
      voice.speak(words);
      return;
    }
    // A phone with no voice: two soft rising notes say "look at the screen".
    const ctx = sharedAudioContext;
    if (!ctx) return;
    void ctx.resume();
    [523, 659].forEach((hz, i) => {
      const at = ctx.currentTime + i * 0.2;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.4, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.45);
    });
  } catch {
    // no sound on this phone: the screen still says it
  }
}

/** Called from the tap that switches directions or their voice on: a phone only lets a page speak once a tap has started it. */
export const primeVoice = (words: string) => speak(words);

/** Say the next direction again (or for the first time, on a phone that stays silent until it is touched). */
export function sayAgain(): void {
  const now = guidance.get();
  if (!now || now.state !== 'on') return;
  const next = now.next;
  speak(lastSaid || (next ? `Next, in ${sayDistance(next.inM)}: ${next.title}. ${next.detail}.` : 'Nothing more on this route.'));
}

function follow(sources: Source[]): void {
  if (sources.length === 0) {
    following = null;
    return guidance.set({ state: 'none', name: '', next: null, then: null, now: '', toGo: null, said: '' });
  }
  const fix = liveFix.get();
  if (!fix || Date.now() - fix.at > FRESH_MS) return guidance.set({ state: 'waiting', name: sources[0]!.name, next: null, then: null, now: '', toGo: null, said: lastSaid });
  const here = [fix.lon, fix.lat];
  const reach = ON_M + Math.min(fix.accuracy, 40);
  let source: Source | undefined;
  let forwards: Guide | null = null;
  let spot = { s: 0, off: Infinity };
  for (const candidate of sources) {
    const guide = candidate.forwards();
    if (!guide) continue;
    const near = nearest(guide.line, guide.dist, here);
    if (near.off > reach) continue;
    [source, forwards, spot] = [candidate, guide, near];
    break;
  }
  if (!source || !forwards) {
    following = null;
    return guidance.set({ state: 'away', name: sources[0]!.name, next: null, then: null, now: '', toGo: null, said: lastSaid });
  }
  if (following?.id !== source.id) {
    following = { id: source.id, backwards: false, furthest: spot.s, said: new Set(), greeted: false, told: Date.now() };
    lastSaid = '';
  }
  // Which way is being walked is read from the walking itself: a route chosen for the way up still guides on the way down.
  const state = following;
  if (state.backwards ? spot.s - state.furthest >= TURN_ROUND_M : state.furthest - spot.s >= TURN_ROUND_M) {
    state.backwards = !state.backwards;
    state.furthest = spot.s;
    state.said = new Set();
    state.greeted = false;
    state.told = Date.now();
  } else {
    state.furthest = state.backwards ? Math.min(state.furthest, spot.s) : Math.max(state.furthest, spot.s);
  }
  const guide = (state.backwards ? source.backwards() : forwards) ?? forwards;
  const total = guide.dist[guide.dist.length - 1]!;
  const s = guide === forwards ? spot.s : total - spot.s;

  const ahead = guide.steps.map((step, i) => ({ step, i })).filter(({ step }) => step.at > s - 40);
  for (const { step, i } of guide.steps.map((step, i) => ({ step, i }))) if (step.at <= s - 40) state.said.add(i);
  const due = ahead.filter(({ step, i }) => step.at - s <= SAY_AHEAD_M && !state.said.has(i));
  const view = (entry: (typeof ahead)[number] | undefined): StepAhead | null => (entry ? { inM: Math.max(0, entry.step.at - s), kind: entry.step.kind, title: entry.step.title, detail: entry.step.detail } : null);
  const upcoming = ahead.filter(({ step }) => step.at > s + 15);
  const lead = (m: number) => (m > 50 ? `In about ${sayDistance(m)}: ` : '');
  if (due.length > 0) {
    for (const { i } of due) state.said.add(i);
    speak(`${state.greeted ? '' : `Following ${guide.name}. `}${lead(due[0]!.step.at - s)}${due.map(({ step }) => step.say).join(' ')}`);
    state.greeted = true;
  } else if (!state.greeted) {
    state.greeted = true;
    const first = upcoming[0];
    speak(`Following ${guide.name}.${first ? ` Next, in ${sayDistance(first.step.at - s)}: ${first.step.say}` : ''}`);
  }

  // On a climb or a way down: how much of it is left.
  let now = '';
  const under = guide.steps.find((step) => (step.kind === 'climb' || step.kind === 'descent') && step.until !== undefined && step.at <= s && step.until > s + 30);
  const height = pointAt(guide.line, guide.dist, s)[2];
  if (under && height !== null && height !== undefined) {
    const end = pointAt(guide.line, guide.dist, under.until!)[2]!;
    const left = Math.abs(end - height);
    if (left >= 20) now = `${under.kind === 'climb' ? 'Climbing' : 'Going down'}: ${metres(round10(left))} more ${under.kind === 'climb' ? 'up' : 'down'}, over ${km(under.until! - s)}`;
  }

  // What is left to walk: to the day's stop when it lies ahead on this route, else to the next village.
  // Always on the card, and said aloud every so often.
  const stop = PLACE_BY_ID.get(source.dayStop);
  const stopAt = stop ? nearest(guide.line, guide.dist, [stop.lon, stop.lat]) : null;
  const village = ahead.find(({ step }) => (step.kind === 'place' || step.kind === 'end') && step.at > s + 100)?.step;
  const last = source.toEnd && guide === forwards ? guide.steps.findLast((step) => step.kind === 'end') : undefined;
  const goal = last && last.at > s + 100 ? { name: last.title, s: last.at } : stop && stopAt && stopAt.off <= 150 && stopAt.s > s + 100 ? { name: plain(stop.name), s: stopAt.s } : village ? { name: village.title.replace(/^The /, 'the '), s: village.at } : null;
  let toGo: Guidance['toGo'] = null;
  if (goal) {
    const end = pointAt(guide.line, guide.dist, goal.s);
    const along = goal.s - s;
    const walk = trailBetween({ lat: fix.lat, lon: fix.lon }, { lat: end[1]!, lon: end[0]! }, reach + 60);
    // The time is only trusted when the trails agree with the route about how far it is.
    const agrees = walk && Math.abs(walk.distance - along) <= along * 0.3 + 200;
    toGo = { name: goal.name, distanceM: agrees ? walk.distance : along, minutes: agrees ? walk.minutes : null };
    if (state.greeted && due.length === 0 && Date.now() - state.told >= UPDATE_MS && toGo.distanceM > 300) {
      state.told = Date.now();
      const arrival = toGo.minutes !== null ? arrivalFor(appNow(), toGo.minutes, nowLocal().date, deviceZone(), end[1]!, end[0]!) : null;
      const first = upcoming[0]?.step;
      speak(
        `${sayDistance(toGo.distanceM)} to go to ${toGo.name}${toGo.minutes !== null ? `, about ${sayTime(toGo.minutes)}` : ''}.` +
          (arrival && arrival.spare < 0 ? ' That is after the valley loses its light. Keep headlamps ready.' : '') +
          (first && first.title !== goal.name ? ` Next, in ${sayDistance(first.at - s)}: ${first.title}.` : ''),
      );
    }
  }
  guidance.set({ state: 'on', name: guide.name, next: view(upcoming[0]), then: view(upcoming[1]), now, toGo, said: lastSaid });
  if (source.arrive && guide === forwards && total - s <= ARRIVED_M) source.arrive();
}

/** Within this distance of the end of the way to a place, the walker is there. */
const ARRIVED_M = 40;

/** Mounted once for the whole app: keeps the directions going on whatever screen is open. */
export function useDirections(): void {
  const { readOnly } = useTrip();
  const on = useSyncExternalStore(directionsOn.subscribe, directionsOn.get) && !readOnly;
  const { chosen } = useRoutes();
  const itinerary = useItinerary();
  const today = nowLocal(useNow()).date;
  const trek = itinerary?.byDate.get(today)?.find((s) => s.kind === 'trek' && s.fromPlace && s.toPlace);
  const from = trek?.fromPlace ?? '';
  const to = trek?.toPlace ?? '';
  const chosenKey = chosen ? `${chosen.id}:${chosen.line.length}` : '';
  const dayWalk = useDayWalk(useNow());
  const goal = dayWalk?.kind === 'goal' ? dayWalk : null;
  const asked = useSyncExternalStore(destination.subscribe, destination.get);
  const to_ = asked && asked.date === today ? asked : null;

  // Built only when first needed, and once: a long route takes a moment to read through.
  const sources = useMemo(() => {
    const once = <T,>(make: () => T | null) => {
      let made: T | null | undefined;
      return () => (made === undefined ? (made = make()) : made);
    };
    const out: Source[] = [];
    // A place this phone asked to be guided to comes before everything else.
    if (to_) {
      const way = once(() => trailWay(to_.from, to_, GOAL_REACH_M));
      const name = `the way to ${to_.name}`;
      out.push({
        id: `to:${to_.at}`,
        name: `To ${to_.name}`,
        dayStop: '',
        toEnd: true,
        arrive: () => setDestination(null),
        forwards: once(() => {
          const w = way();
          return w ? guideOnWay('to', name, w, to_.name, 'Where you asked to go') : null;
        }),
        backwards: once(() => {
          const w = way();
          return w ? guideOnWay('to-back', `${name}, the other way`, { path: turnedRound(w.path), skip: w.short, short: w.skip }, 'where you started', 'Where you started') : null;
        }),
      });
    }
    // The group's goal for today comes next: it is where the group is actually walking to.
    const way = goal?.way;
    if (goal && way) {
      const back = { path: turnedRound(way.path), skip: way.short, short: way.skip };
      out.push({
        id: goal.key,
        name: goal.name,
        dayStop: '',
        toEnd: true,
        forwards: once(() => guideOnWay('goal', goal.name, way, goal.to.name, "Today's goal")),
        backwards: once(() => guideOnWay('goal-back', `${goal.name}, the other way`, back, goal.from?.name || 'the start', 'Where today started')),
      });
    }
    const walk = from && to ? pathBetween(from, to) : null;
    if (walk) {
      const name = `${plain(PLACE_BY_ID.get(from)!.name)} to ${plain(PLACE_BY_ID.get(to)!.name)}`;
      out.push({ id: `walk:${from}:${to}`, name, dayStop: to, forwards: once(() => guideAlong('walk', name, walk)), backwards: once(() => guideAlong('walk-back', `${plain(PLACE_BY_ID.get(to)!.name)} to ${plain(PLACE_BY_ID.get(from)!.name)}`, turnedRound(walk))) });
    }
    if (chosen) {
      const legs = chosen.legs;
      out.push({
        id: `route:${chosenKey}`,
        name: chosen.name,
        dayStop: to,
        forwards: once(() => (legs ? guideAlong(chosen.id, chosen.name, legs) : guideOnLine(chosen.id, chosen.name, chosen.line, chosen.stops))),
        backwards: once(() => (legs ? guideAlong(`${chosen.id}:back`, `${chosen.name}, the other way`, turnedRound(legs)) : guideOnLine(`${chosen.id}:back`, `${chosen.name}, the other way`, [...chosen.line].reverse(), chosen.stops))),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, chosenKey, goal?.key, to_?.at]);

  useEffect(() => {
    if (!on) {
      following = null;
      lastSaid = '';
      return guidance.set(null);
    }
    const run = () => follow(sources);
    run();
    const stopListening = liveFix.subscribe(run);
    const timer = setInterval(run, 30_000);
    return () => {
      stopListening();
      clearInterval(timer);
    };
  }, [on, sources]);

  // Its own reading of the GPS, when location is already allowed. It never asks: the map's button does that.
  useEffect(() => {
    if (!on || sources.length === 0 || !navigator.geolocation) return;
    let watch: number | null = null;
    let status: PermissionStatus | null = null;
    let ended = false;
    const start = () => {
      if (ended || watch !== null) return;
      watch = navigator.geolocation.watchPosition((pos) => noteFix(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy), () => undefined, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60_000 });
    };
    const stop = () => {
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      watch = null;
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
  }, [on, sources]);
}
