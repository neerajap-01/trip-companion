/**
 * What this phone is keeping, and ways to free it: downloaded maps, the trip's own data, voice
 * messages and photos, and the map's fonts and icons. Also leaving a trip, which clears what only
 * that trip needed.
 */
import Dexie from 'dexie';
import { EXTRA_PACKS, MAP_PACK, deletePack } from './mapPack.ts';
import { db } from './db.ts';
import { liveDocHashes } from './docCopies.ts';
import { TRIP_PREFS } from './housekeeping.ts';
import { leaveNearby } from './nearby.ts';
import { disablePush } from './push.ts';
import { forgetTrip, pendingByHand, pendingCount } from './store.ts';
import { syncNow } from './sync.ts';

export interface StoredMap {
  name: string;
  title: string;
  bytes: number;
  /** False while a download is unfinished. */
  complete: boolean;
}
export interface Usage {
  maps: StoredMap[];
  /** The trip's plan, money, messages and history. */
  trip: { changes: number; bytes: number };
  /** Voice messages and photos already safely on the server: these copies can go and be fetched again. */
  spareFiles: { count: number; bytes: number };
  /** Voice messages and photos not uploaded yet: removing these would lose them. */
  waitingFiles: { count: number; bytes: number };
  /** Pages of "Only me" documents: on this phone alone, never uploaded, never freed. Gone only by leaving the trip. */
  privateFiles: { count: number; bytes: number };
  /** Pages of the group's shared documents: kept so a permit or a boarding pass opens with no signal, never freed. */
  docFiles: { count: number; bytes: number };
  /** The map's fonts and icons. */
  mapAssets: number;
  /** Everything this app holds on the phone, as the phone reports it (0 if it will not say). */
  total: number;
  /** How much the phone lets the app use (0 if it will not say). */
  quota: number;
}

const titleOf = (name: string) => (name === MAP_PACK.name ? 'Annapurna trek map' : (EXTRA_PACKS.find((p) => p.name === name)?.title ?? (name.startsWith('trek-z') ? 'An older trek map' : name)));

async function cacheBytes(cacheName: string): Promise<number> {
  try {
    if (!('caches' in window) || !(await caches.has(cacheName))) return 0;
    const cache = await caches.open(cacheName);
    let total = 0;
    for (const request of await cache.keys()) total += (await (await cache.match(request))?.blob())?.size ?? 0;
    return total;
  } catch {
    return 0;
  }
}

/** Measure what is stored. `trip` may be null when no trip is on the phone. */
export async function measure(trip: string | null): Promise<Usage> {
  const maps = (await db.packs.toArray()).map((p) => ({ name: p.name, title: titleOf(p.name), bytes: Math.min(p.bytes, p.have * p.chunkSize), complete: !!p.done }));
  let changes = 0;
  let bytes = 0;
  const spare = { count: 0, bytes: 0 };
  const waiting = { count: 0, bytes: 0 };
  const privateFiles = { count: 0, bytes: 0 };
  const docFiles = { count: 0, bytes: 0 };
  if (trip) {
    const docPages = await liveDocHashes(trip);
    await db.ops
      .where('[trip+device+seq]')
      .between([trip, Dexie.minKey, Dexie.minKey], [trip, Dexie.maxKey, Dexie.maxKey])
      .each((op) => {
        changes += 1;
        bytes += JSON.stringify(op).length * 2; // kept twice: once as history, once as the current state
      });
    // State 2 (an "Only me" document's page) has its own bucket: it is neither spare nor waiting to upload.
    await db.files
      .where('[trip+uploaded]')
      .between([trip, 0], [trip, 2], true, true)
      .each((file) => {
        const bucket = file.uploaded === 2 ? privateFiles : file.uploaded === 0 ? waiting : docPages.has(file.hash) ? docFiles : spare;
        bucket.count += 1;
        bucket.bytes += file.blob.size;
      });
  }
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  return { maps, trip: { changes, bytes }, spareFiles: spare, waitingFiles: waiting, privateFiles, docFiles, mapAssets: await cacheBytes('map-assets'), total: estimate?.usage ?? 0, quota: estimate?.quota ?? 0 };
}

/**
 * Remove the copies of voice messages and photos that are already on the server. They download again when
 * opened. Only state 1: a private document's page (state 2) exists nowhere else and is never removed here.
 * Pages of the group's shared documents stay too: they are kept on purpose, for when there is no signal
 * (and would only be fetched straight back).
 */
export async function freeSpareFiles(trip: string): Promise<void> {
  const keep = await liveDocHashes(trip);
  await db.files
    .where('[trip+uploaded]')
    .equals([trip, 1])
    .filter((file) => !keep.has(file.hash))
    .delete();
}
export const freeMapAssets = async () => void (await caches.delete('map-assets').catch(() => false));
export async function freeAllMaps(): Promise<void> {
  for (const pack of await db.packs.toArray()) await deletePack(pack.name);
  await freeMapAssets();
}

/**
 * What on this phone has not reached the server yet. `privateDocs` counts the "Only me" documents: they are
 * never sent, so leaving the trip loses them whatever happens; they are counted only so it can be said.
 */
export async function unsynced(trip: string): Promise<{ changes: number; files: number; privateDocs: number }> {
  const row = await db.trips.get(trip);
  return {
    changes: row ? await pendingByHand(trip) : 0,
    files: await db.files.where('[trip+uploaded]').equals([trip, 0]).count(),
    privateDocs: await db.privateDocs.where('trip').equals(trip).count(),
  };
}

/** Try to send everything now. Resolves with what is still waiting afterwards. */
export async function syncBeforeLeaving(trip: string): Promise<{ changes: number; files: number; privateDocs: number }> {
  await syncNow();
  // Uploads of voice messages and photos follow the sync; give them a moment.
  for (let i = 0; i < 10 && (await db.files.where('[trip+uploaded]').equals([trip, 0]).count()) > 0; i++) await new Promise((r) => setTimeout(r, 500));
  return unsynced(trip);
}

/**
 * Leave a trip on this phone: its data is removed here (the others keep everything), direct links
 * are dropped, and what only this trip needed is cleared. `maps` also removes the downloaded maps.
 */
export async function leaveTrip(trip: string, maps: boolean): Promise<void> {
  leaveNearby();
  await disablePush(trip).catch(() => undefined); // before the trip key is forgotten: the server needs it to unsubscribe
  await forgetTrip(trip);
  try {
    for (const key of [...TRIP_PREFS, 'prefsTrip']) localStorage.removeItem(`trek.${key}`);
    for (const key of Object.keys(localStorage)) if (key.startsWith('trek.') && key.includes(trip)) localStorage.removeItem(key);
  } catch {
    /* no settings store */
  }
  if (maps) await freeAllMaps();
}

export const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${bytes >= 1e8 ? Math.round(bytes / 1e6) : (bytes / 1e6).toFixed(1)} MB` : bytes >= 1000 ? `${Math.round(bytes / 1000)} KB` : bytes > 0 ? 'under 1 KB' : '0 KB');
