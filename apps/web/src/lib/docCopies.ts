/**
 * Copies of the group's shared documents on this phone.
 *
 * A permit or a boarding pass is needed where there is no signal, often by someone who never opened it
 * before. So every page of every shared document is fetched quietly in the background whenever there is
 * a connection, one at a time, after everything else. "Only me" documents are never part of this: they
 * are not in the group's records at all.
 *
 * The copies are then kept: freeing space and the daily tidy-up leave alone any file a shared document
 * still points to (see `liveDocHashes`).
 */
import { readAll, readDoc, TYPES } from '@trek/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useSyncExternalStore } from 'react';
import { db } from './db.ts';
import { getFile } from './files.ts';
import { serverKnows } from './sync.ts';

/** Every page hash of the trip's shared documents that are not deleted. */
export async function liveDocHashes(trip: string): Promise<Set<string>> {
  const rows = await db.entities.where('[trip+type]').equals([trip, TYPES.doc]).toArray();
  return new Set(readAll(rows, readDoc).flatMap((d) => d.files.map((f) => f.hash)));
}

/** Pages of shared documents that are not on this phone yet. */
async function missingPages(trip: string): Promise<string[]> {
  const missing: string[] = [];
  for (const hash of await liveDocHashes(trip)) if (!(await db.files.get(hash))) missing.push(hash);
  return missing;
}

/**
 * How many times each page has been asked for without arriving. A page never tried goes within seconds;
 * one that failed once (often: someone shared it a moment ago and its upload has not finished) is tried
 * again after a short wait; after that, at most once a minute.
 */
const tries = new Map<string, number>();
const AFTER_MS = 3000; // a short pause first, so the sync and the uploads that caused this go ahead of it
const RETRY_MS = 15_000;
const EVERY_MS = 60_000;
let lastRun = 0;
let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let timerAt = 0;
let wanted: string | null = null;
let currentTrip: string | null = null;

const delayFor = (hash: string) => {
  const n = tries.get(hash) ?? 0;
  return n === 0 ? 0 : n === 1 ? RETRY_MS : EVERY_MS;
};

/**
 * Ask for the shared documents of a trip to be fetched. Safe to call as often as wanted (after every
 * sync, say): it runs at most once a minute, except for pages not tried yet or tried only once.
 */
export function fetchDocCopiesSoon(trip: string): void {
  currentTrip = trip;
  if (!navigator.onLine) return;
  void (async () => {
    const missing = await missingPages(trip);
    if (missing.length === 0 || currentTrip !== trip) return;
    const soonest = Math.min(...missing.map(delayFor));
    const at = Math.max(Date.now() + AFTER_MS, lastRun + soonest);
    wanted = trip;
    if (timer && timerAt <= at) return; // one is already planned, as soon or sooner
    if (timer) clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(() => {
      timer = undefined;
      const next = wanted;
      wanted = null;
      if (next) void run(next);
    }, at - Date.now());
  })();
}

async function run(trip: string): Promise<void> {
  if (!navigator.onLine || currentTrip !== trip) return;
  if (running) {
    // Picked up again once the one in progress has finished.
    wanted = trip;
    return;
  }
  const row = await db.trips.get(trip);
  if (!row || row.readOnly) return;
  running = true;
  const previous = lastRun;
  lastRun = Date.now();
  let retrySoon = false;
  try {
    for (const hash of await missingPages(trip)) {
      if (!navigator.onLine || currentTrip !== trip) break;
      // A page that has failed before waits its turn, even when a newer page started this run.
      if ((tries.get(hash) ?? 0) > 0 && Date.now() - previous < delayFor(hash)) continue;
      // getFile keeps what it fetches, marked as already on the server.
      if (await getFile(trip, hash)) tries.delete(hash);
      else {
        tries.set(hash, (tries.get(hash) ?? 0) + 1);
        if (tries.get(hash) === 1) retrySoon = true;
      }
    }
  } finally {
    running = false;
    // A page that failed once is tried again by itself; later ones wait for the next sync or connection.
    if (retrySoon || wanted) {
      wanted = null;
      fetchDocCopiesSoon(trip);
    }
  }
}

/** Stop fetching for a trip that is no longer open. */
export function stopDocCopies(): void {
  currentTrip = null;
  wanted = null;
  if (timer) clearTimeout(timer);
  timer = undefined;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (currentTrip) fetchDocCopiesSoon(currentTrip);
  });
}

/**
 * For the open trip (not a saved copy): fetch the shared documents' pages after every sync and whenever
 * a shared document is added or changed, as gently as `fetchDocCopiesSoon` allows.
 */
export function useDocCopies(trip: string): void {
  const synced = useSyncExternalStore(serverKnows.subscribe, serverKnows.get);
  // Changes whenever any shared document is added, changed or deleted, here or on another phone.
  const docs = useLiveQuery(async () => (await db.entities.where('[trip+type]').equals([trip, TYPES.doc]).toArray()).map((e) => e.updated).join(), [trip]);
  useEffect(() => {
    fetchDocCopiesSoon(trip);
  }, [trip, synced, docs]);
  useEffect(() => () => stopDocCopies(), [trip]);
}
