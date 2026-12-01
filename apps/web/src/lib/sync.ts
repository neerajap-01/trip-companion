/**
 * Keeps this phone and the server in step, whenever a connection happens to exist.
 * - HTTP round on start, on reconnect, when the app comes to the front, and after local changes.
 * - A WebSocket while the app is open, so the others' changes appear live.
 * Nothing here is required for the app to work: every failure just means "try again later".
 */
import { Freshness, type Op, type SyncResponse, type Vector } from '@trek/core';
import { note, sendDiary, setDiaryTrip } from './diary.ts';
import { api, ApiError, wsUrl } from './api.ts';
import { db } from './db.ts';
import { uploadPending } from './files.ts';
import { createStore } from './prefs.ts';
import { getDeviceId, isRemoved, onLocalChange, opsSince, pendingCount, receive } from './store.ts';

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error' | 'denied';
export interface SyncState {
  phase: SyncPhase;
  /** True while the live connection is up. */
  live: boolean;
  error: string;
}

/** Members with the app open and reachable right now: through the server, or directly on the same Wi-Fi. */
export const onlineMembers = createStore<string[]>([]);
let serverOnline: string[] = [];
let nearbyOnline: string[] = [];
/** Members connected through the server right now (not counting phones reached only directly). */
export const serverOnlineMembers = createStore<string[]>([]);
const publishOnline = () => {
  serverOnlineMembers.set((now) => (now.length === serverOnline.length && now.every((m) => serverOnline.includes(m)) ? now : serverOnline));
  const all = [...new Set([...serverOnline, ...nearbyOnline])];
  onlineMembers.set((now) => (now.length === all.length && now.every((m) => all.includes(m)) ? now : all));
};

/**
 * A direct link to phones nearby (see nearby.ts). Signals and live audio go out over it as well as
 * over the server connection, so the walkie-talkie works on a shared hotspot with no internet.
 */
export interface NearbyLink {
  signal: (data: unknown) => void;
  audio: (audio: Uint8Array<ArrayBuffer>) => boolean;
}
let nearby: NearbyLink | null = null;
export function setNearbyLink(link: NearbyLink | null): void {
  nearby = link;
}
/** True while at least one phone is linked directly. */
export const nearbyUp = createStore(false);
/** Called by the nearby link: who is reachable through it right now. */
export function setNearbyOnline(members: string[]): void {
  nearbyOnline = members;
  nearbyUp.set(members.length > 0);
  publishOnline();
}
/** Called by the nearby link when a signal or a piece of live audio arrives over it. */
export function deliverSignal(from: string, data: unknown): void {
  // A phone reachable both ways (server and direct) gets everything twice; each signal carries an id so the copy is dropped.
  const wrapped = data as { i?: unknown; d?: unknown } | null;
  if (!wrapped || typeof wrapped.i !== 'string') return;
  if (seenSignals.includes(wrapped.i)) return;
  seenSignals.push(wrapped.i);
  if (seenSignals.length > 300) seenSignals.splice(0, 100);
  for (const listener of signalListeners) listener(from, wrapped.d);
}
export function deliverAudio(from: string, framed: Uint8Array): void {
  // The first two bytes number the pieces of sound, so a second copy, or one arriving late, is dropped.
  if (framed.length < 3) return;
  const seq = (framed[0]! << 8) | framed[1]!;
  const last = lastAudioSeq.get(from);
  const ahead = last === undefined ? 1 : (seq - last + 65536) % 65536;
  if (ahead === 0 || ahead > 32768) return;
  lastAudioSeq.set(from, seq);
  lastAudioAt = Date.now();
  // Sound that has fallen well behind (a line slower than speech) is old news: it is not played, and
  // does not hold the channel. Otherwise a slow line keeps "talking" long after the button is up.
  let pace = freshness.get(from);
  if (!pace) freshness.set(from, (pace = new Freshness()));
  const { fresh, lateMs } = pace.accept(performance.now(), seq, framed.length - 2);
  if (!fresh) {
    note('walkie', 'late-sound-dropped', { lateS: Math.round(lateMs / 1000) });
    if (Date.now() - staleSound.get() > 10_000) staleSound.set(Date.now());
    return;
  }
  for (const listener of audioListeners) listener(from, framed.subarray(2));
}
const freshness = new Map<string, Freshness>();
/** When live sound was last dropped for arriving too late (ms), for telling the listener why it went quiet. */
export const staleSound = createStore(0);
/** When live sound last went out or came in. The diary waits for the walkie-talkie to be quiet. */
let lastAudioAt = 0;
const seenSignals: string[] = [];
const lastAudioSeq = new Map<string, number>();
let audioSeq = Math.floor(Math.random() * 65536);

type SignalListener = (from: string, data: unknown) => void;
const signalListeners = new Set<SignalListener>();
/** Short-lived messages from other phones, such as "I am talking". Not stored anywhere. */
export function onSignal(listener: SignalListener): () => void {
  signalListeners.add(listener);
  return () => signalListeners.delete(listener);
}
type AudioListener = (from: string, audio: Uint8Array) => void;
const audioListeners = new Set<AudioListener>();
/** Live walkie-talkie audio from other phones, a fraction of a second at a time. Not stored anywhere. */
export function onAudio(listener: AudioListener): () => void {
  audioListeners.add(listener);
  return () => audioListeners.delete(listener);
}
/** About two seconds of live sound. More than this waiting to leave the phone means the line cannot keep up. */
const MAX_QUEUED = 16_000;
/** True while live sound is being thrown away because the connection is too slow to carry it. */
export const slowLine = createStore(false);
/** Send a moment of live audio to everyone connected. False if this phone is not connected. */
export function sendAudio(audio: Uint8Array<ArrayBuffer>): boolean {
  audioSeq = (audioSeq + 1) % 65536;
  lastAudioAt = Date.now();
  const framed = new Uint8Array(audio.length + 2);
  framed[0] = audioSeq >> 8;
  framed[1] = audioSeq & 255;
  framed.set(audio, 2);
  const direct = nearby?.audio(framed) ?? false;
  if (!socket || !socketReady || socket.readyState !== WebSocket.OPEN) return direct;
  // Live sound is only worth sending now. If what was said two seconds ago has still not left the
  // phone, this piece is dropped rather than added to the pile: a pile is what makes a "hello" arrive
  // a minute late and keeps the channel busy long after the button is up.
  if (socket.bufferedAmount > MAX_QUEUED) {
    if (!slowLine.get()) note('walkie', 'line-too-slow', { queued: socket.bufferedAmount });
    slowLine.set(true);
    return direct;
  }
  slowLine.set(false);
  socket.send(framed);
  return true;
}
/** A piece of silence that is not sent still takes its number, so the listeners can tell silence from lateness. */
export function skipAudio(): void {
  audioSeq = (audioSeq + 1) % 65536;
}
/**
 * The button is up. Whatever sound is still waiting to leave the phone is thrown away, by dropping
 * the connection and making a new one (there is no other way to empty it).
 */
export function endAudio(): void {
  slowLine.set(false);
  if (socket && socket.bufferedAmount > 4000) {
    note('walkie', 'unsent-sound-dropped', { queued: socket.bufferedAmount });
    closeSocket();
    setTimeout(connectSocket, 300);
  }
}

/** Send a short-lived signal to everyone connected. Silently does nothing when offline. */
export function sendSignal(data: unknown): void {
  const wrapped = { i: Math.random().toString(36).slice(2, 12), d: data };
  nearby?.signal(wrapped);
  if (socket && socketReady && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'signal', data: wrapped }));
}

/** Tell the server which member this phone is. Needed when that is decided after the connection opened (just after joining). */
export function announceMember(member: string): void {
  if (member && socket && socketReady && socket.readyState === WebSocket.OPEN) void getDeviceId().then((device) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ t: 'hello', member, device, active: document.visibilityState === 'visible' })));
}

// The server sends notifications only to phones where the app is not on screen, so it is told whenever that changes.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (socket && socketReady && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'active', on: document.visibilityState === 'visible' }));
  });
}

/** Goes up whenever this phone learns the server holds more than before. Phones linked directly are told, so theirs can stop showing "waiting". */
export const serverKnows = createStore(0);

/** Id of a trip the server has just reported as erased, or null. */
export const tripGone = createStore<string | null>(null);

export const syncState = createStore<SyncState>({ phase: navigator.onLine ? 'idle' : 'offline', live: false, error: '' });

let activeTrip: string | null = null;
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let socket: WebSocket | null = null;
let socketReady = false;
let heartbeat: ReturnType<typeof setInterval> | undefined;

const PUSH_BATCH = 1500;

/** One or more HTTP rounds until both sides hold the same ops. */
async function httpSync(trip: string): Promise<void> {
  for (let round = 0; round < 200; round++) {
    const row = await db.trips.get(trip);
    if (!row || row.readOnly) return; // a saved copy has nothing to send or fetch
    const outgoing = await opsSince(trip, row.serverVector, PUSH_BATCH);
    const response: SyncResponse = await api.sync(trip, row.key, { vector: row.vector, ops: outgoing });
    await receive(trip, response.ops);
    await db.trips.update(trip, { serverVector: response.vector, lastSyncAt: Date.now() });
    serverKnows.set((n) => n + 1);
    if (!response.more && outgoing.length < PUSH_BATCH) return;
  }
}

/**
 * The trips on this phone other than the one that is open are synced too, over plain requests, so
 * what was written in one trip while offline still reaches its group after switching to another.
 * (Live things, the walkie-talkie and the direct links, belong to the open trip only.)
 */
let othersRunning = false;
export async function syncOtherTrips(): Promise<void> {
  if (othersRunning || !navigator.onLine) return;
  othersRunning = true;
  try {
    for (const row of await db.trips.toArray()) {
      if (row.id === activeTrip || row.readOnly) continue;
      try {
        await httpSync(row.id);
        await uploadPending(row.id);
      } catch {
        /* unreachable or gone: the tidy-up deals with a trip that no longer exists */
      }
    }
  } finally {
    othersRunning = false;
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void syncOtherTrips());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void syncOtherTrips());
  setInterval(() => void syncOtherTrips(), 5 * 60_000);
}

/** Sync now. Calls made while a sync is running are folded into one follow-up round. */
export function syncNow(): Promise<void> {
  const trip = activeTrip;
  if (!trip) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  if (!navigator.onLine) {
    syncState.set((s) => ({ ...s, phase: 'offline' }));
    return Promise.resolve();
  }
  syncState.set((s) => ({ ...s, phase: 'syncing', error: '' }));
  running = httpSync(trip)
    .then(() => {
      failures = 0;
      syncState.set((s) => ({ ...s, phase: 'idle', error: '' }));
      connectSocket();
      void uploadPending(trip);
      // Last of all, and only if nothing else is waiting: the diary of faults.
      setTimeout(() => void offerDiary(), 20_000);
    })
    .catch((err: unknown) => {
      failures += 1;
      note('sync', 'failed', { status: err instanceof ApiError ? err.status : 0, why: err instanceof Error ? err.message : String(err), failures });
      // The server says this trip does not exist: it was erased by its owner. Tell the app, which
      // removes the leftover copy from this phone and goes back to the start screen.
      if (err instanceof ApiError && err.status === 404) tripGone.set(trip);
      if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
        syncState.set((s) => ({ ...s, phase: 'denied', error: err.message }));
        return;
      }
      // Weak signal looks exactly like this. It is not worth alarming anyone about.
      syncState.set((s) => ({ ...s, phase: navigator.onLine ? 'error' : 'offline', error: err instanceof Error ? err.message : 'Sync failed' }));
      schedule(Math.min(5 * 60_000, 4000 * 2 ** Math.min(failures, 6)));
    })
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        void syncNow();
      }
    });
  return running;
}

/** Send a piece of the diary if the trip's own data has all gone and the walkie-talkie is quiet. */
export async function offerDiary(force = false): Promise<number> {
  const trip = activeTrip;
  if (!trip) return 0;
  const row = await db.trips.get(trip);
  if (!row) return 0;
  const idle = async () => {
    const now = await db.trips.get(trip);
    if (!now || running || pendingCount(now) > 0) return false;
    if ((await db.files.where('[trip+uploaded]').equals([trip, 0]).count()) > 0) return false;
    return Date.now() - lastAudioAt > 30_000;
  };
  return sendDiary(trip, row.key, await getDeviceId(), idle, force);
}

function schedule(delayMs: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delayMs);
}

// ------------------------------------------------------------------ live connection

function connectSocket(): void {
  const trip = activeTrip;
  if (!trip || socket || savedCopy || document.visibilityState !== 'visible' || !navigator.onLine) return;
  let ws: WebSocket;
  try {
    ws = new WebSocket(wsUrl(trip));
  } catch {
    return;
  }
  ws.binaryType = 'arraybuffer';
  socket = ws;
  socketReady = false;

  ws.onopen = async () => {
    const row = await db.trips.get(trip);
    if (!row || socket !== ws) return ws.close();
    ws.send(JSON.stringify({ t: 'auth', key: row.key }));
  };
  ws.onmessage = async (event) => {
    if (event.data === 'pong' || socket !== ws) return;
    if (event.data instanceof ArrayBuffer) {
      // Live audio: one byte saying how long the sender's id is, the id, then the sound.
      const bytes = new Uint8Array(event.data);
      const idLength = bytes[0] ?? 0;
      if (bytes.length <= 1 + idLength) return;
      const from = new TextDecoder().decode(bytes.subarray(1, 1 + idLength));
      deliverAudio(from, bytes.subarray(1 + idLength));
      return;
    }
    let message: { t: string; ops?: Op[]; vector?: Vector; online?: string[]; from?: string; data?: unknown };
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.t === 'presence') {
      serverOnline = message.online ?? [];
      return publishOnline();
    }
    if (message.t === 'signal') {
      deliverSignal(message.from ?? '', message.data);
      return;
    }
    if (message.t === 'ready') {
      socketReady = true;
      const row = await db.trips.get(trip);
      if (row?.member && !(await isRemoved(trip, row.member))) ws.send(JSON.stringify({ t: 'hello', member: row.member, device: await getDeviceId(), active: document.visibilityState === 'visible' }));
      syncState.set((s) => ({ ...s, live: true }));
      clearInterval(heartbeat);
      heartbeat = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), 25_000);
      void pushOverSocket(trip);
    } else if (message.t === 'ops' && message.ops) {
      const { gap } = await receive(trip, message.ops);
      if (gap) void syncNow(); // we missed something in between: ask for the lot
      // Ops delivered live are held by the server by definition.
      else await noteServerHas(trip, message.ops);
    } else if (message.t === 'sync' && message.vector) {
      await receive(trip, message.ops ?? []);
      await db.trips.update(trip, { serverVector: message.vector, lastSyncAt: Date.now() });
      serverKnows.set((n) => n + 1);
    }
  };
  ws.onclose = (event) => {
    if (socket !== ws) return;
    note('sync', 'live-connection-closed', { code: event.code, wasReady: socketReady });
    socket = null;
    socketReady = false;
    clearInterval(heartbeat);
    syncState.set((s) => ({ ...s, live: false }));
    serverOnline = [];
    publishOnline();
    if (document.visibilityState === 'visible' && navigator.onLine && activeTrip === trip) schedule(8000);
  };
  ws.onerror = () => ws.close();
}

async function noteServerHas(trip: string, ops: Op[]): Promise<void> {
  await db.transaction('rw', db.trips, async () => {
    const row = await db.trips.get(trip);
    if (!row) return;
    const serverVector = { ...row.serverVector };
    for (const op of ops) if (op.seq === (serverVector[op.device] ?? 0) + 1) serverVector[op.device] = op.seq;
    await db.trips.update(trip, { serverVector, lastSyncAt: Date.now() });
  });
}

async function pushOverSocket(trip: string): Promise<boolean> {
  const ws = socket;
  if (!ws || !socketReady || ws.readyState !== WebSocket.OPEN) return false;
  const row = await db.trips.get(trip);
  if (!row) return false;
  const ops = await opsSince(trip, row.serverVector, PUSH_BATCH);
  if (ops.length >= PUSH_BATCH) return false; // a big backlog goes over HTTP, which pages
  ws.send(JSON.stringify({ t: 'sync', vector: row.vector, ops }));
  return true;
}

function closeSocket(): void {
  const ws = socket;
  socket = null;
  socketReady = false;
  clearInterval(heartbeat);
  ws?.close();
  syncState.set((s) => ({ ...s, live: false }));
  serverOnline = [];
  publishOnline();
}

// ------------------------------------------------------------------ lifecycle

let started = false;
/** True while the open trip is a saved copy: no live connection is made for it. */
let savedCopy = false;

/** Point the engine at a trip (or at nothing). Safe to call repeatedly. */
export function setSyncTrip(trip: string | null): void {
  if (trip === activeTrip) return;
  activeTrip = trip;
  savedCopy = false;
  if (trip) void db.trips.get(trip).then((row) => activeTrip === trip && (savedCopy = !!row?.readOnly));
  setDiaryTrip(trip);
  closeSocket();
  failures = 0;
  if (!started) {
    started = true;
    window.addEventListener('online', () => void syncNow());
    window.addEventListener('offline', () => {
      closeSocket();
      syncState.set((s) => ({ ...s, phase: 'offline' }));
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void syncNow();
      else closeSocket(); // do not hold a connection (or the radio) while in the background
    });
    onLocalChange((changed) => {
      if (changed !== activeTrip) return;
      void pushOverSocket(changed).then((sent) => {
        if (!sent) schedule(800);
      });
    });
    // A slow heartbeat for anything missed while the app sat open without a live connection.
    setInterval(() => document.visibilityState === 'visible' && !socketReady && void syncNow(), 60_000);
    setInterval(() => document.visibilityState === 'visible' && void offerDiary(), 3 * 60_000);
  }
  if (trip) void syncNow();
}
