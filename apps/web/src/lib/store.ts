/**
 * The phone's copy of a trip: an append-only op log plus the merged state, both in IndexedDB.
 * Same rules as MemoryReplica in @trek/core, over durable storage. Every write is one transaction,
 * so a crash or a second open tab can never leave a half-applied change.
 */
import { DEVICE } from '@/lib/device.ts';
import { acceptOps, applyOp, Clock, newDeviceId, OP_VERSION, TYPES, type ClockState, type Json, type Op, type Vector } from '@trek/core';
import Dexie from 'dexie';
import { db, KV, kvGet, type EntityRow, type OpRow, type TripRow } from './db.ts';
import { dropUnusedCopiesSoon, mayDropFiles } from './files.ts';

let deviceId: string | undefined;

/** This install's id. Created once and kept for the life of the install. */
export async function getDeviceId(): Promise<string> {
  if (deviceId) return deviceId;
  deviceId = await db.transaction('rw', db.kv, async () => {
    const existing = await kvGet<string>(KV.device);
    if (existing) return existing;
    const fresh = newDeviceId();
    await db.kv.put({ k: KV.device, v: fresh });
    return fresh;
  });
  return deviceId;
}

/** The clock lives in the database, not in memory, so two open tabs can never issue the same timestamp. */
async function loadClock(device: string): Promise<Clock> {
  return new Clock(device, await kvGet<ClockState>(KV.clock));
}
const saveClock = (clock: Clock) => db.kv.put({ k: KV.clock, v: clock.state() });

export interface Change {
  type: string;
  eid: string;
  fields: Record<string, Json>;
}

const listeners = new Set<(trip: string) => void>();
/** Called after every local change, so the sync engine can send it. */
export function onLocalChange(listener: (trip: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Make one or more local changes, atomically. */
export async function commit(trip: string, changes: Change | Change[]): Promise<Op[]> {
  const list = Array.isArray(changes) ? changes : [changes];
  if (list.length === 0) return [];
  const device = await getDeviceId();
  let refused = false;
  const ops = await db.transaction('rw', [db.ops, db.entities, db.trips, db.kv], async () => {
    const row = await db.trips.get(trip);
    if (!row) throw new Error(`This ${DEVICE} has not joined that trip`);
    // A saved copy of a finished trip is only looked at: whatever was asked, nothing is written.
    if (row.readOnly) {
      refused = true;
      return [];
    }
    // Someone the owner removed from the trip: their phone adds nothing more (positions, check-ins, messages),
    // except the one change that brings them back when they join again as the same person.
    const comingBack = list.every((c) => c.type === TYPES.member && c.eid === row.member && c.fields.removed === false);
    if (!comingBack && (await isRemoved(trip, row.member))) return [];
    const clock = await loadClock(device);
    const made: OpRow[] = [];
    const touched = new Map<string, EntityRow | undefined>();
    // Never below what is already held from this device. After leaving a trip and joining it again,
    // the phone's own earlier changes come back from the server while its counter starts at nothing;
    // counting from the counter alone would reuse their numbers and the save would be refused.
    let seq = Math.max(row.seq, row.vector[device] ?? 0);
    for (const change of list) {
      const op: OpRow = { v: OP_VERSION, trip, device, seq: ++seq, member: row.member, hlc: clock.tick(), type: change.type, eid: change.eid, fields: change.fields };
      const key = `${op.type}:${op.eid}`;
      const current = touched.has(key) ? touched.get(key) : await db.entities.get([trip, op.type, op.eid]);
      touched.set(key, { ...applyOp(current, op), trip });
      made.push(op);
    }
    await db.ops.bulkAdd(made);
    await db.entities.bulkPut([...touched.values()].filter((e): e is EntityRow => !!e));
    await db.trips.update(trip, { seq, vector: { ...row.vector, [device]: seq } });
    await saveClock(clock);
    return made;
  });
  if (refused) {
    // Said to the person only when they have just tried to change something, not for the small
    // things the app writes by itself in the background.
    if (Date.now() - lastTouch < 1500) for (const tell of refusals) tell();
    return [];
  }
  for (const listener of listeners) listener(trip);
  // Deleting a shared file here (or changing its pages) leaves this phone's copy unused, as on every other phone.
  if (ops.some(mayDropFiles)) dropUnusedCopiesSoon(trip);
  return ops.map(stripTrip);
}

/** Has the owner removed this member from the trip? (False for an unknown or empty member.) */
export async function isRemoved(trip: string, member: string): Promise<boolean> {
  if (!member) return false;
  const e = await db.entities.get([trip, TYPES.member, member]);
  return !!e && !e.deleted && e.fields.removed === true;
}

let lastTouch = 0;
if (typeof document !== 'undefined') for (const type of ['pointerdown', 'keydown'] as const) document.addEventListener(type, () => (lastTouch = Date.now()), { capture: true, passive: true });
const refusals = new Set<() => void>();
/** Called when someone tries to change a saved copy, so the screen can say why nothing happened. */
export function onRefused(listener: () => void): () => void {
  refusals.add(listener);
  return () => refusals.delete(listener);
}

/** Store ops that arrived from the server or another phone. */
export async function receive(trip: string, incoming: readonly Op[]): Promise<{ accepted: number; gap: boolean }> {
  if (incoming.length === 0) return { accepted: 0, gap: false };
  const device = await getDeviceId();
  const result = await db.transaction('rw', [db.ops, db.entities, db.trips, db.kv], async () => {
    const row = await db.trips.get(trip);
    if (!row) return { accepted: 0, gap: false, dropsFiles: false };
    const { accepted, vector, gap } = acceptOps(row.vector, incoming);
    if (accepted.length === 0) return { accepted: 0, gap, dropsFiles: false };
    const clock = await loadClock(device);
    const touched = new Map<string, EntityRow | undefined>();
    for (const op of accepted) {
      clock.observe(op.hlc);
      const key = `${op.type}:${op.eid}`;
      const current = touched.has(key) ? touched.get(key) : await db.entities.get([trip, op.type, op.eid]);
      touched.set(key, { ...applyOp(current, op), trip });
    }
    await db.ops.bulkPut(accepted.map((op) => ({ ...op, trip })));
    await db.entities.bulkPut([...touched.values()].filter((e): e is EntityRow => !!e));
    await db.trips.update(trip, { vector });
    await saveClock(clock);
    return { accepted: accepted.length, gap, dropsFiles: accepted.some(mayDropFiles) };
  });
  // Someone deleted a shared file, made it private or took pages off: this phone's copy of what nothing uses any more goes too.
  if (result.dropsFiles) dropUnusedCopiesSoon(trip);
  return { accepted: result.accepted, gap: result.gap };
}

/** Ops held locally that a peer with `theirs` lacks, oldest first per device. */
export async function opsSince(trip: string, theirs: Vector, limit = 2000): Promise<Op[]> {
  const row = await db.trips.get(trip);
  if (!row) return [];
  const out: Op[] = [];
  for (const [device, have] of Object.entries(row.vector)) {
    const from = theirs[device] ?? 0;
    if (from >= have || out.length >= limit) continue;
    const rows = await db.ops
      .where('[trip+device+seq]')
      .between([trip, device, from + 1], [trip, device, Dexie.maxKey], true, true)
      .limit(limit - out.length)
      .toArray();
    out.push(...rows.map(stripTrip));
  }
  return out;
}

function stripTrip(row: OpRow): Op {
  const { trip: _trip, ...op } = row;
  return op;
}

/** How many local changes the server has not confirmed yet. */
export function pendingCount(row: Pick<TripRow, 'vector' | 'serverVector'>): number {
  let pending = 0;
  for (const [device, have] of Object.entries(row.vector)) pending += Math.max(0, have - (row.serverVector[device] ?? 0));
  return pending;
}

/**
 * Changes the app makes by itself, with nobody having done anything: "this phone is here" and "this
 * device exists". They are sent like any other, but are not what a person means by "my changes".
 */
const BACKGROUND_TYPES = new Set(['seen', 'device']);

/**
 * How many changes a person made that the server has not confirmed yet. The same count as
 * `pendingCount`, less the ones the app wrote by itself, so the number shown matches what the
 * person remembers doing.
 */
export async function pendingByHand(trip: string): Promise<number> {
  const row = await db.trips.get(trip);
  if (!row) return 0;
  const total = pendingCount(row);
  if (total === 0) return 0;
  let background = 0;
  for (const [device, have] of Object.entries(row.vector)) {
    const from = row.serverVector[device] ?? 0;
    if (from >= have) continue;
    background += await db.ops
      .where('[trip+device+seq]')
      .between([trip, device, from + 1], [trip, device, Dexie.maxKey], true, true)
      .filter((op) => BACKGROUND_TYPES.has(op.type))
      .count();
  }
  return Math.max(0, total - background);
}

/** Remember a trip on this phone. Safe to call twice at once: the check and the write are one transaction. */
export function addTrip(id: string, key: string): Promise<TripRow> {
  return db.transaction('rw', db.trips, async () => {
    const existing = await db.trips.get(id);
    if (existing) {
      if (existing.key !== key) await db.trips.update(id, { key });
      return { ...existing, key };
    }
    const row: TripRow = { id, key, member: '', seq: 0, vector: {}, serverVector: {}, lastSyncAt: 0, joinedAt: Date.now() };
    await db.trips.add(row);
    return row;
  });
}

export const setMyMember = (trip: string, member: string) => db.trips.update(trip, { member });

/** Remove a trip from this phone only. Nothing is deleted for the others. Its "Only me" documents go with it. */
export async function forgetTrip(trip: string): Promise<void> {
  await db.transaction('rw', [db.ops, db.entities, db.trips, db.files, db.privateDocs], async () => {
    await db.ops.where('[trip+device+seq]').between([trip, Dexie.minKey, Dexie.minKey], [trip, Dexie.maxKey, Dexie.maxKey]).delete();
    await db.entities.where('[trip+type+eid]').between([trip, Dexie.minKey, Dexie.minKey], [trip, Dexie.maxKey, Dexie.maxKey]).delete();
    // Every file of the trip, private documents' pages (state 2) included: leaving a trip takes them too.
    await db.files.where('[trip+uploaded]').between([trip, 0], [trip, 2], true, true).delete();
    await db.privateDocs.where('trip').equals(trip).delete();
    await db.trips.delete(trip);
  });
  // Its saved settings go too (they are saved under names that carry the trip's id).
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('trek.') && key.includes(trip)) localStorage.removeItem(key);
  } catch {
    /* no settings store */
  }
}

// ------------------------------------------------------------------ backup

export interface Backup {
  format: 'trek-backup';
  version: 1;
  exportedAt: string;
  trip: { id: string; key: string };
  ops: Op[];
}

export async function exportTrip(trip: string): Promise<Backup> {
  const row = await db.trips.get(trip);
  if (!row) throw new Error(`No such trip on this ${DEVICE}`);
  return { format: 'trek-backup', version: 1, exportedAt: new Date().toISOString(), trip: { id: row.id, key: row.key }, ops: await opsSince(trip, {}, Infinity) };
}

export async function importBackup(backup: Backup): Promise<{ trip: string; added: number }> {
  if (backup?.format !== 'trek-backup' || !backup.trip?.id || !Array.isArray(backup.ops)) throw new Error('That file is not a trip backup');
  await addTrip(backup.trip.id, backup.trip.key);
  const { accepted } = await receive(backup.trip.id, backup.ops);
  return { trip: backup.trip.id, added: accepted };
}
