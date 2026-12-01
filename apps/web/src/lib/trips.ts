/**
 * Being in more than one trip on the same phone: listing them and switching between them.
 * Each trip's data is filed under its own id, so they never mix. One trip is "open" at a time:
 * the walkie-talkie, direct links and notifications belong to that one. The others keep syncing
 * their plan, money and messages in the background.
 */
import { readTrip, TRIP_EID, TYPES } from '@trek/core';
import { db } from './db.ts';
import { leaveNearby } from './nearby.ts';
import { getPref } from './prefs.ts';
import { getDeviceId, pendingCount } from './store.ts';
import { setTripForNextLoad } from './trip.tsx';
import { note } from './diary.ts';

export interface TripSummary {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  /** Changes made on this phone that have not reached the server yet. */
  unsent: number;
  /** A saved copy of a finished trip: view only. */
  saved: boolean;
}

/** Every trip on this phone, the open one first. */
export async function listTrips(current: string | null): Promise<TripSummary[]> {
  const out: TripSummary[] = [];
  for (const row of await db.trips.toArray()) {
    const trip = readTrip(await db.entities.get([row.id, TYPES.trip, TRIP_EID]));
    out.push({ id: row.id, name: trip?.name ?? 'A trip still loading', startDate: trip?.startDate ?? '', endDate: trip?.endDate ?? '', unsent: row.readOnly ? 0 : pendingCount(row), saved: !!row.readOnly });
  }
  return out.sort((a, b) => (a.id === current ? -1 : b.id === current ? 1 : a.name.localeCompare(b.name)));
}

/** Open another of this phone's trips. What only makes sense inside the old one is ended first. */
export async function switchTrip(from: string | null, to: string): Promise<void> {
  if (from === to) return;
  leaveNearby(); // direct links carry the old trip's proof
  if (from && getPref('push') === 'on') {
    // Notifications come from the open trip only: stop the old one's. The new one registers when it opens.
    const row = await db.trips.get(from);
    void fetch(`/api/trips/${from}/push/unsubscribe`, { method: 'POST', headers: { Authorization: `Bearer ${row?.key ?? ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ device: await getDeviceId() }) }).catch(() => undefined);
  }
  // Start the app afresh in the new trip. Everything it holds in memory (who is talking, open links,
  // what each screen had loaded, settings read from the old trip) is dropped, so nothing of one trip
  // can show in another. The trip just left carries on syncing in the background once it is back up.
  // The new trip is only written down for the reload to pick up: the screens that are open now are
  // never handed another trip's data.
  setTripForNextLoad(to);
  note('trips', 'switching');
  location.replace('/');
  // A phone that ignored that (it has been seen to leave a blank page) is told again, plainly.
  setTimeout(() => location.reload(), 1500);
}
