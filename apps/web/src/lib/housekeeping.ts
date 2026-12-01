/**
 * Keeping one trip's leftovers out of the next.
 *
 * Everything a trip stores on the phone is filed under that trip's id, so two trips never mix. Two
 * things still need tidying when a phone moves from one trip to another:
 * - a trip that is no longer the current one would stay on the phone for ever. If the server says it
 *   no longer exists (it was erased), it is removed here too. One that still exists is kept, and is
 *   listed under More, Storage, where it can be removed by hand;
 * - a few small settings are per phone, not per trip (last position, "chat read up to", which map
 *   layers are shown). They are cleared when the current trip changes.
 */
import { readTrip, TRIP_EID, TYPES } from '@trek/core';
import Dexie from 'dexie';
import { api, ApiError } from './api.ts';
import { db } from './db.ts';
import { liveDocHashes } from './docCopies.ts';
import { dropUnusedCopies } from './files.ts';
import { getPref, PER_TRIP_PREFS, setPref } from './prefs.ts';
import { deletePack, EXTRA_PACKS, MAP_PACK } from './mapPack.ts';
import { forgetTrip, pendingCount } from './store.ts';

/** Kept for leaving a trip: the per-trip settings, plus the last GPS fix, which is cleared whenever the trip changes. */
export const TRIP_PREFS = ['fix', ...PER_TRIP_PREFS];

/**
 * Called whenever a trip becomes the open one. Per-trip settings are saved under each trip's own id
 * (see prefs.ts), so there is nothing to carry over or wipe. What is cleared: copies saved under the
 * old shared names by earlier versions of the app, and the last GPS fix when the trip has changed.
 */
export function settleInto(trip: string): void {
  setPref(`opened.${trip}`, String(Date.now()));
  try {
    for (const key of PER_TRIP_PREFS) localStorage.removeItem(`trek.${key}`);
  } catch {
    /* no settings store */
  }
  const before = getPref('prefsTrip');
  if (before === trip) return;
  if (before) setPref('fix', null);
  setPref('prefsTrip', trip);
}

const checked = new Set<string>();
/**
 * Look at every other trip still on this phone and remove the ones the server says are gone.
 * Needs a connection; with none, nothing is touched and it is tried again next time.
 */
export async function tidyOtherTrips(current: string): Promise<void> {
  if (!navigator.onLine) return;
  for (const row of await db.trips.toArray()) {
    if (row.id === current || checked.has(row.id) || row.readOnly) continue;
    try {
      await api.access(row.id, row.key);
      checked.add(row.id); // still exists: kept, and not asked about again this session
    } catch (err) {
      // "No such trip" is the only answer that removes anything. A refused key or a dropped connection proves nothing.
      if (err instanceof ApiError && err.status === 404) await forgetTrip(row.id);
    }
  }
}

export interface OtherTrip {
  id: string;
  name: string;
  /** Changes made on this phone that never reached the server. */
  unsent: number;
  bytes: number;
}

/** Trips on this phone other than the current one, for the Storage screen. */
export async function otherTrips(current: string | null): Promise<OtherTrip[]> {
  const out: OtherTrip[] = [];
  for (const row of await db.trips.toArray()) {
    if (row.id === current) continue;
    const entity = await db.entities.get([row.id, TYPES.trip, TRIP_EID]);
    let bytes = 0;
    await db.ops
      .where('[trip+device+seq]')
      .between([row.id, Dexie.minKey, Dexie.minKey], [row.id, Dexie.maxKey, Dexie.maxKey])
      .each((op) => {
        bytes += JSON.stringify(op).length * 2;
      });
    // All its files, "Only me" document pages (state 2) included: removing the trip removes those too.
    await db.files
      .where('[trip+uploaded]')
      .between([row.id, 0], [row.id, 2], true, true)
      .each((file) => {
        bytes += file.blob.size;
      });
    out.push({ id: row.id, name: readTrip(entity)?.name ?? 'A trip that never finished loading', unsent: pendingCount(row), bytes });
  }
  return out;
}

// ------------------------------------------------------------------ the daily tidy-up

/** Spare copies of voice messages and photos are kept this long, so recent ones still open with no signal. */
const KEEP_FILES_MS = 7 * 24 * 60 * 60 * 1000;
/** A trip other than the open one is cleared from the phone this long after its last day, if it has also not been opened for this long. */
const FINISHED_MS = 14 * 24 * 60 * 60 * 1000;
/** A map download nobody has continued for this long is given up on. */
const STALE_DOWNLOAD_MS = 7 * 24 * 60 * 60 * 1000;

export interface TidyResult {
  at: number;
  /** Bytes freed, as near as can be told. */
  freed: number;
  /** How many things were removed. */
  removed: number;
}

/**
 * Remove what the phone no longer needs. The rule for everything here: only things that are either
 * safely on the server already, or can be downloaded again, or belong to a trip that no longer
 * exists. Anything not yet sent is never touched:
 * - changes (the plan, money, messages) of a trip that is on this phone are never removed at all;
 * - a voice message or photo is removed only if it has been uploaded, and only when over a week old;
 * - an uploaded file the trip used once and nothing uses now (a deleted document's page) is removed;
 * - an "Only me" document is never removed, and a trip holding one is never cleared by itself;
 * - a trip is removed only when the server itself says it no longer exists, or when it finished over
 *   two weeks ago, has not been opened since, and has nothing left to send.
 */
export async function tidyUp(current: string | null): Promise<TidyResult> {
  const now = Date.now();
  let freed = 0;
  let removed = 0;

  // 1. Trips that have been erased on the server (needs a connection; skipped without one).
  if (current) {
    const before = await db.trips.count();
    const sizes = new Map((await otherTrips(current)).map((t) => [t.id, t.bytes]));
    checked.clear();
    await tidyOtherTrips(current);
    const left = new Set((await db.trips.toArray()).map((t) => t.id));
    for (const [id, bytes] of sizes) if (!left.has(id)) freed += bytes;
    removed += before - (await db.trips.count());
  }

  // 1b. A trip that finished a while ago and has not been looked at since: 14 days after its last day,
  // if it is not the open one, has not been opened for 14 days, and has nothing left to send. A trip
  // that is still running, was opened lately, or holds anything unsent is never touched. (It can be
  // joined again with its invite link; everything is on the server.)
  for (const row of await db.trips.toArray()) {
    if (row.id === current || row.readOnly) continue; // a saved copy stays until its owner removes it
    const trip = readTrip(await db.entities.get([row.id, TYPES.trip, TRIP_EID]));
    const ended = trip?.endDate ? Date.parse(`${trip.endDate}T23:59:59`) : NaN;
    const opened = Number(getPref(`opened.${row.id}`));
    if (!Number.isFinite(opened) || opened === 0) {
      setPref(`opened.${row.id}`, String(now)); // never recorded: start counting from today
      continue;
    }
    const waitingFiles = await db.files.where('[trip+uploaded]').equals([row.id, 0]).count();
    // "Only me" documents exist on this phone alone, not on the server: a trip holding any is never cleared by itself.
    const privateDocs = await db.privateDocs.where('trip').equals(row.id).count();
    if (!Number.isFinite(ended) || now - ended < FINISHED_MS || now - opened < FINISHED_MS || pendingCount(row) > 0 || waitingFiles > 0 || privateDocs > 0) continue;
    await forgetTrip(row.id);
    setPref(`opened.${row.id}`, null);
    removed += 1;
  }

  // 2. Leftovers filed under a trip that is no longer on this phone at all.
  const trips = new Set((await db.trips.toArray()).map((t) => t.id));
  const strays = new Set<string>();
  await db.ops.orderBy('[trip+device+seq]').eachKey((key) => {
    const trip = (key as unknown as [string, string, number])[0];
    if (!trips.has(trip)) strays.add(trip);
  });
  await db.files.each((file) => {
    if (!trips.has(file.trip)) strays.add(file.trip);
  });
  await db.privateDocs.each((doc) => {
    if (!trips.has(doc.trip)) strays.add(doc.trip);
  });
  for (const trip of strays) {
    await forgetTrip(trip);
    removed += 1;
  }

  // 3. Old spare copies of voice messages and photos. "Uploaded" is the guard: one still waiting is never removed,
  // and neither is a private document's page (state 2), which exists nowhere else.
  // Only sound: voice messages are heard once and pile up. Pictures (receipts, photos kept with the
  // plan) are looked at again on the trail, with no signal to fetch them back, so they stay.
  // (Not those of a saved copy: its voice messages exist nowhere else.)
  const saved = new Set((await db.trips.toArray()).filter((t) => t.readOnly).map((t) => t.id));
  // Pages of the group's shared documents are kept on purpose (see docCopies.ts), whatever their type.
  const docPages = new Set<string>();
  for (const t of await db.trips.toArray()) for (const hash of await liveDocHashes(t.id)) docPages.add(hash);
  const old = await db.files.filter((file) => file.uploaded === 1 && file.type.startsWith('audio/') && !saved.has(file.trip) && !docPages.has(file.hash) && now - file.createdAt > KEEP_FILES_MS).toArray();
  for (const file of old) {
    freed += file.blob.size;
    removed += 1;
  }
  await db.files.bulkDelete(old.map((file) => file.hash));

  // 3b. Copies of files a trip used once and nothing uses any more (a deleted document, a replaced
  // receipt). The server has deleted those already. This also catches what the phone missed while it
  // was closed. Files still waiting to upload and private pages are never touched (see dropUnusedCopies).
  for (const row of await db.trips.toArray()) {
    if (row.readOnly) continue;
    const dropped = await dropUnusedCopies(row.id);
    freed += dropped.bytes;
    removed += dropped.count;
  }

  // 4. Maps: downloads abandoned midway, and maps from an earlier version of the app, but an earlier
  // map only once its replacement is fully on the phone. (An old map is better than none on the trail.)
  const wanted = new Set([MAP_PACK.name, ...EXTRA_PACKS.map((p) => p.name)]);
  const all = await db.packs.toArray();
  const haveCurrentTrek = all.some((p) => p.name === MAP_PACK.name && p.done);
  for (const pack of all) {
    const abandoned = !pack.done && now - pack.updatedAt > STALE_DOWNLOAD_MS;
    const superseded = !wanted.has(pack.name) && pack.name.startsWith('trek-z') && haveCurrentTrek;
    if (!abandoned && !superseded) continue;
    freed += Math.min(pack.bytes, pack.have * pack.chunkSize);
    removed += 1;
    await deletePack(pack.name);
  }
  // Pieces of a map whose record is gone.
  const packs = new Set((await db.packs.toArray()).map((p) => p.name));
  const lost = new Set<string>();
  await db.packChunks.orderBy('[name+index]').eachKey((key) => {
    const name = (key as unknown as [string, number])[0];
    if (!packs.has(name)) lost.add(name);
  });
  for (const name of lost) {
    await deletePack(name);
    removed += 1;
  }

  const result = { at: now, freed, removed };
  setPref('lastTidy', JSON.stringify(result));
  return result;
}

export function lastTidy(): TidyResult | null {
  try {
    const value = JSON.parse(getPref('lastTidy') ?? 'null') as TidyResult | null;
    return value && typeof value.at === 'number' ? value : null;
  } catch {
    return null;
  }
}

const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
let watching = false;
let currentTrip: string | null = null;
/**
 * Run the tidy-up once a day: at the first chance after midnight, phone time. A web app cannot wake
 * itself while closed, so that is midnight itself if the app is open then, and otherwise the next
 * time it is opened. Call whenever the current trip is known; it starts the daily watch once.
 */
export function watchDaily(trip: string | null): void {
  currentTrip = trip;
  if (watching) return;
  watching = true;
  const maybe = () => {
    const last = lastTidy();
    if (last && localDay(last.at) === localDay(Date.now())) return;
    void tidyUp(currentTrip).catch(() => undefined);
  };
  // Not in the first seconds: opening the app comes first.
  setTimeout(maybe, 15_000);
  setInterval(maybe, 10 * 60_000);
}
