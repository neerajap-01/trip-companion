import { MEET_EID, newEntityId, readMeet, readMessage, readNudge, readPresence, readSeen, TYPES, type Meet, type Member, type Message, type Presence, type Seen } from '@trek/core';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { db } from '@/lib/db.ts';
import { putFile } from '@/lib/files.ts';
import { saveFix } from '@/lib/position.ts';
import { createStore, getPref, setPref } from '@/lib/prefs.ts';
import { commit } from '@/lib/store.ts';
import { nearbyUp, onlineMembers, onSignal, sendSignal, syncState } from '@/lib/sync.ts';
import { ago } from '@/lib/time.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';

// ------------------------------------------------------------------ who is talking

/** Members who are speaking right now: recording, or their clip is playing on this phone. */
export const talking = createStore<string[]>([]);
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function setTalking(member: string, on: boolean): void {
  clearTimeout(timers.get(member));
  talking.set((list) => (on ? (list.includes(member) ? list : [...list, member]) : list.filter((m) => m !== member)));
  // A lost "stopped" signal must not leave someone glowing forever.
  if (on) timers.set(member, setTimeout(() => setTalking(member, false), 65_000));
}

onSignal((from, data) => {
  const signal = data as { kind?: string; on?: boolean } | null;
  if (from && signal?.kind === 'talk') setTalking(from, signal.on === true);
});

/** Tell the others (if connected) that this phone's owner started or stopped talking. */
export function announceTalking(member: string, on: boolean): void {
  setTalking(member, on);
  sendSignal({ kind: 'talk', on });
}

// ------------------------------------------------------------------ sharing my location

/** Off until the person turns it on. Remembered per phone. */
export const sharingLocation = createStore(getPref('shareLocation') === 'on');
export function setSharingLocation(on: boolean): void {
  setPref('shareLocation', on ? 'on' : null);
  sharingLocation.set(on);
}

const MIN_MOVE_M = 40;
const MIN_GAP_MS = 3 * 60_000;
function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/**
 * While sharing is on and the app is open, publish this phone's position to the group: at once, then
 * whenever it has moved 40 m or three minutes have passed. Each update replaces the last, and travels
 * like any other change, so it also reaches the others later if there is no signal now.
 */
export function useLocationSharing(on: boolean): void {
  const { tripId, me } = useTrip();
  const member = me?.id;
  useEffect(() => {
    if (!on || !member || !navigator.geolocation) return;
    let last: { lat: number; lon: number; at: number } | null = null;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const here = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
        saveFix(here.lat, here.lon);
        if (last && metresBetween(last, here) < MIN_MOVE_M && here.at - last.at < MIN_GAP_MS) return;
        last = here;
        void commit(tripId, {
          type: TYPES.presence,
          eid: member,
          fields: { lat: +here.lat.toFixed(5), lon: +here.lon.toFixed(5), accuracy: Math.round(pos.coords.accuracy), altitude: pos.coords.altitude === null ? null : Math.round(pos.coords.altitude), at: here.at },
        });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 60_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, member, tripId]);
}

// ------------------------------------------------------------------ data

export interface Group {
  /** Last shared position per member id. */
  presence: Map<string, Presence>;
  /** Oldest first. */
  messages: Message[];
}

export function useGroup(): Group | null {
  const { tripId } = useTrip();
  const presence = useEntities(tripId, TYPES.presence, readPresence);
  const messages = useEntities(tripId, TYPES.message, readMessage);
  return useMemo(() => {
    if (!presence || !messages) return null;
    return { presence: new Map(presence.map((p) => [p.id, p])), messages: [...messages].sort((a, b) => a.at - b.at || (a.created < b.created ? -1 : 1)) };
  }, [presence, messages]);
}

// ------------------------------------------------------------------ sending

export const sendText = (trip: string, member: string, text: string) => commit(trip, { type: TYPES.message, eid: newEntityId(), fields: { member, text: text.trim(), audio: '', mime: '', durationMs: 0, at: Date.now() } });

/** Put a position into the chat, for the others to open on their map. */
export const sendLocation = (trip: string, member: string, lat: number, lon: number) =>
  commit(trip, { type: TYPES.message, eid: newEntityId(), fields: { member, text: 'My location', audio: '', mime: '', durationMs: 0, at: Date.now(), lat: +lat.toFixed(5), lon: +lon.toFixed(5) } });

/** A voice message in the chat. */
export async function sendVoice(trip: string, member: string, clip: Blob, durationMs: number): Promise<void> {
  const audio = await putFile(trip, clip);
  await commit(trip, { type: TYPES.message, eid: newEntityId(), fields: { member, text: '', audio, mime: clip.type, durationMs: Math.round(durationMs), at: Date.now() } });
}

// ------------------------------------------------------------------ unread

/** When this phone's owner last looked at the group chat. */
export const lastReadChat = createStore(Number(getPref('chatRead')) || 0);
let lastPublishedRead = 0;

/**
 * Note that the chat has been read up to now. `publish` also tells the others (for the blue ticks),
 * at most once every few seconds and only when there was something new to read.
 */
export function markChatRead(publish?: { trip: string; member: string; newestFromOthers: number }): void {
  const now = Date.now();
  setPref('chatRead', String(now));
  lastReadChat.set(now);
  if (publish && publish.newestFromOthers > lastPublishedRead && now - lastPublishedRead > 3000) {
    lastPublishedRead = now;
    void commit(publish.trip, { type: TYPES.chatread, eid: publish.member, fields: { at: now } });
  }
}

/** Member id → when they last read the chat. */
export function useChatRead(): Map<string, number> {
  const { tripId } = useTrip();
  const rows = useLiveQuery(() => db.entities.where('[trip+type]').equals([tripId, TYPES.chatread]).toArray(), [tripId]);
  return useMemo(() => new Map((rows ?? []).map((r) => [r.eid, typeof r.fields.at === 'number' ? r.fields.at : 0])), [rows]);
}

/**
 * Ids of this phone's messages that have not reached the server yet: either the message itself
 * or, for a voice clip, its sound file is still waiting for a connection.
 */
export function useUnsentMessages(): Set<string> {
  const { tripId } = useTrip();
  const ids = useLiveQuery(async () => {
    const row = await db.trips.get(tripId);
    if (!row) return [];
    const waiting = new Set<string>();
    const sentTo = row.serverVector;
    for (const [device, have] of Object.entries(row.vector)) {
      const from = sentTo[device] ?? 0;
      if (from >= have) continue;
      const ops = await db.ops.where('[trip+device+seq]').between([tripId, device, from + 1], [tripId, device, Dexie.maxKey], true, true).toArray();
      for (const op of ops) if (op.type === TYPES.message) waiting.add(op.eid);
    }
    const files = new Set((await db.files.where('[trip+uploaded]').equals([tripId, 0]).toArray()).map((f) => f.hash));
    if (files.size > 0) {
      for (const e of await db.entities.where('[trip+type]').equals([tripId, TYPES.message]).toArray()) if (typeof e.fields.audio === 'string' && files.has(e.fields.audio)) waiting.add(e.eid);
    }
    return [...waiting];
  }, [tripId]);
  return useMemo(() => new Set(ids ?? []), [ids]);
}


// ------------------------------------------------------------------ last seen, and battery

const BEAT_MS = 15 * 60_000;
type BatteryManager = { level: number; charging: boolean; addEventListener: (type: string, listener: () => void) => void; removeEventListener: (type: string, listener: () => void) => void };

/**
 * While the app is open, say "I am here" for the group now and then: when the app comes to the front,
 * every quarter of an hour, and when the battery has dropped a good way or the charger goes in or out.
 * It travels like any other change, so it also reaches the others later, or over a direct link.
 * (Battery level is only given by Android phones and computers; an iPhone will not tell a web app.)
 */
export function useHeartbeat(): void {
  const { tripId, me } = useTrip();
  const member = me?.id;
  useEffect(() => {
    if (!member) return;
    let battery: BatteryManager | null = null;
    let last = { at: 0, level: -1, charging: false };
    const beat = (force = false) => {
      if (document.visibilityState !== 'visible') return;
      // Only while it can reach someone (the server, or a phone linked directly). Saved up with no
      // connection it would only show as a change "waiting" that the person never made.
      if (!navigator.onLine || !(syncState.get().live || nearbyUp.get())) return;
      const level = battery ? Math.round(battery.level * 100) : -1;
      const charging = battery?.charging ?? false;
      const due = Date.now() - last.at >= BEAT_MS;
      const changed = level >= 0 && (Math.abs(level - last.level) >= 10 || charging !== last.charging);
      // Not more than once in five minutes, however often the app is opened and closed.
      if (!due && !(changed && Date.now() - last.at > 5 * 60_000) && !(force && Date.now() - last.at > 5 * 60_000)) return;
      last = { at: Date.now(), level, charging };
      void commit(tripId, { type: TYPES.seen, eid: member, fields: { at: last.at, battery: level >= 0 ? level : null, charging } }).catch(() => undefined);
    };
    const onBattery = () => beat();
    const onFront = () => beat(true);
    void (navigator as Navigator & { getBattery?: () => Promise<BatteryManager> })
      .getBattery?.()
      .then((manager) => {
        battery = manager;
        manager.addEventListener('levelchange', onBattery);
        manager.addEventListener('chargingchange', onBattery);
      })
      .catch(() => undefined)
      .finally(() => beat(true));
    if (!('getBattery' in navigator)) beat(true);
    const timer = setInterval(() => beat(), 60_000);
    // The first one goes as soon as a connection is up.
    const offLive = syncState.subscribe(() => beat(true));
    const offNear = nearbyUp.subscribe(() => beat(true));
    document.addEventListener('visibilitychange', onFront);
    return () => {
      clearInterval(timer);
      offLive();
      offNear();
      document.removeEventListener('visibilitychange', onFront);
      battery?.removeEventListener('levelchange', onBattery);
      battery?.removeEventListener('chargingchange', onBattery);
    };
  }, [tripId, member]);
}

/** Member id → when their phone was last heard from, and its battery. */
export function useSeen(): Map<string, Seen> {
  const { tripId } = useTrip();
  const rows = useEntities(tripId, TYPES.seen, readSeen);
  return useMemo(() => new Map((rows ?? []).map((s) => [s.id, s])), [rows]);
}

/**
 * One line about a person for lists: "Connected now · battery 64%", or "Last seen 40 min ago · battery 12%".
 * `low` is true when the battery was at 15% or less and not charging.
 */
export function useSeenLine(): (member: Pick<Member, 'id'>, now: number) => { text: string; low: boolean } {
  const seen = useSeen();
  const online = useSyncExternalStore(onlineMembers.subscribe, onlineMembers.get);
  const { readOnly } = useTrip();
  return (member, now) => {
    // A saved copy has no live presence: "not seen yet" or "last seen" would only mislead.
    if (readOnly) return { text: '', low: false };
    const s = seen.get(member.id);
    const here = online.includes(member.id);
    const battery = s?.battery !== undefined ? `battery ${s.battery}%${s.charging ? ', charging' : ''}` : '';
    const when = here ? 'Connected now' : s ? `Last seen ${ago(s.at, now)}` : 'Not seen yet';
    return { text: [when, battery].filter(Boolean).join(' · '), low: s?.battery !== undefined && s.battery <= 15 && !s.charging };
  };
}

// ------------------------------------------------------------------ the meeting point

/** A meeting point stops being shown a day after it was set: it was for then, not for tomorrow. */
const MEET_MS = 24 * 60 * 60_000;

/** The group's current meeting point, if there is one. */
export function useMeet(now: number): Meet | null {
  const { tripId } = useTrip();
  const rows = useEntities(tripId, TYPES.meet, readMeet);
  const meet = rows?.find((m) => m.id === MEET_EID);
  return meet && !meet.cleared && now - meet.at < MEET_MS ? meet : null;
}

/** Mark a spot for everyone to gather at. Replaces any earlier one, and is announced in the chat (so it also notifies). */
export async function setMeet(trip: string, member: string, at: { lat: number; lon: number }): Promise<void> {
  const lat = +at.lat.toFixed(5);
  const lon = +at.lon.toFixed(5);
  await commit(trip, [
    { type: TYPES.meet, eid: MEET_EID, fields: { lat, lon, member, at: Date.now(), cleared: false } },
    { type: TYPES.message, eid: newEntityId(), fields: { member, text: 'Meet here', audio: '', mime: '', durationMs: 0, at: Date.now(), lat, lon } },
  ]);
}
/**
 * Take the meeting point away, for everyone. Said in the chat as well, so nobody keeps walking to
 * a place the group has given up on, and so phones with the app closed are notified.
 */
export const clearMeet = (trip: string, member: string) =>
  commit(trip, [
    { type: TYPES.meet, eid: MEET_EID, fields: { cleared: true } },
    { type: TYPES.message, eid: newEntityId(), fields: { member, text: MEET_REMOVED, audio: '', mime: '', durationMs: 0, at: Date.now() } },
  ]);
export const MEET_REMOVED = 'Meeting point removed';

/** Is this chat message the "Meet here" for the meeting point that stands right now? (An older one, or one since removed, is not.) */
export const isCurrentMeet = (meet: Meet | null, message: Pick<Message, 'text' | 'lat' | 'lon' | 'at'>) => !!meet && message.text === 'Meet here' && message.lat === meet.lat && message.lon === meet.lon && Math.abs(message.at - meet.at) < 10_000;


// ------------------------------------------------------------------ nudges

const NUDGE_GAP_MS = 30_000;
const lastNudge = new Map<string, number>();
/**
 * Ask one person for their attention. Only they are told: their phone buzzes if the app is open, and
 * gets a notification if it is not. Nothing is written in the group chat. Returns false if this
 * person was nudged a moment ago (it would only annoy).
 */
export async function sendNudge(trip: string, from: string, to: string): Promise<boolean> {
  if (Date.now() - (lastNudge.get(to) ?? 0) < NUDGE_GAP_MS) return false;
  lastNudge.set(to, Date.now());
  await commit(trip, { type: TYPES.nudge, eid: `${from}-${to}`, fields: { from, to, at: Date.now() } });
  return true;
}

/** Nudges meant for this person that they have not been shown yet, oldest first. Marks them shown. */
export function useIncomingNudges(onNudge: (from: string) => void): void {
  const { tripId, me } = useTrip();
  const nudges = useEntities(tripId, TYPES.nudge, readNudge);
  const myId = me?.id;
  useEffect(() => {
    if (!nudges || !myId) return;
    const shownUpTo = Number(getPref('nudgeSeen')) || 0;
    const fresh = nudges.filter((n) => n.to === myId && n.at > shownUpTo && Date.now() - n.at < 10 * 60_000).sort((a, b) => a.at - b.at);
    if (fresh.length === 0) return;
    setPref('nudgeSeen', String(fresh.at(-1)!.at));
    for (const n of fresh) onNudge(n.from);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nudges, myId]);
}
