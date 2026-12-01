import { refreshPush } from './push.ts';
import { activeMembers, readAll, readMember, readTrip, TRIP_EID, TYPES, type Entity, type Member, type Trip } from '@trek/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { db, type TripRow } from './db.ts';
import { createStore, getPref, setPref } from './prefs.ts';
import { commit, forgetTrip, type Change } from './store.ts';
import { settleInto, tidyOtherTrips, watchDaily } from './housekeeping.ts';
import { announceMember, setSyncTrip, syncOtherTrips, tripGone } from './sync.ts';

const currentTrip = createStore<string | null>(getPref('trip'));

export function setCurrentTrip(id: string | null): void {
  setPref('trip', id);
  currentTrip.set(id);
}
/**
 * Choose which trip the app opens with the next time it loads, without touching what is on screen
 * now. Used for switching trips: the running screens must never be redrawn with another trip's
 * data (some of them cannot survive it); the app is reloaded instead, and starts clean in the new trip.
 */
export function setTripForNextLoad(id: string): void {
  setPref('trip', id);
}
// A trip erased on the server is removed from this phone too, so the app starts clean.
tripGone.subscribe(() => {
  const gone = tripGone.get();
  if (!gone) return;
  tripGone.set(null);
  void forgetTrip(gone).then(() => {
    try {
      sessionStorage.setItem('trek.tripErased', '1');
    } catch {
      /* no session storage: the note is simply not shown */
    }
    if (currentTrip.get() === gone) setCurrentTrip(null);
  });
});

export const useCurrentTripId = () => useSyncExternalStore(currentTrip.subscribe, currentTrip.get);

let currentMember = '';
/** For code outside React (such as raising an alert from a sound button): the open trip and who this phone is. */
export function getCurrentTripAndMember(): { trip: string; member: string } | null {
  const trip = currentTrip.get();
  return trip && currentMember ? { trip, member: currentMember } : null;
}

/** Live list of one kind of thing in the trip, re-rendering whenever any phone changes it. */
export function useEntities<T>(trip: string | null, type: string, reader: (e: Entity) => T | null): T[] | undefined {
  const rows = useLiveQuery(() => (trip ? db.entities.where('[trip+type]').equals([trip, type]).toArray() : []), [trip, type]);
  return useMemo(() => (rows ? readAll(rows, reader) : undefined), [rows, reader]);
}

export interface TripContextValue {
  tripId: string;
  row: TripRow;
  trip: Trip;
  /** The people in the group now, oldest first. Anyone the owner removed is left out. */
  members: Member[];
  /** Everyone who was ever in the trip, removed people too: for finding a name on an old record. */
  allMembers: Member[];
  /** The member using this phone, once chosen. (May be a removed one: the app then says so and offers to leave.) */
  me: Member | null;
  memberName: (id: string) => string;
  /** True for a saved copy of a finished trip: everything can be looked at, nothing changed. */
  readOnly: boolean;
  /** Make a change to the trip. Saved on the phone first, synced when possible. */
  save: (changes: Change | Change[]) => Promise<unknown>;
}

const TripContext = createContext<TripContextValue | null>(null);

export type TripLoad = { status: 'loading' } | { status: 'none' } | { status: 'syncing'; row: TripRow } | { status: 'ready'; value: TripContextValue };

/** Everything about the current trip, or why there is nothing to show yet. */
export function useTripLoad(): TripLoad {
  const tripId = useCurrentTripId();
  const row = useLiveQuery(async () => (tripId ? ((await db.trips.get(tripId)) ?? null) : null), [tripId]);
  const tripEntity = useLiveQuery(async () => (tripId ? ((await db.entities.get([tripId, TYPES.trip, TRIP_EID])) ?? null) : null), [tripId]);
  const members = useEntities(tripId, TYPES.member, readMember);

  useEffect(() => {
    setSyncTrip(row ? row.id : null);
    if (row) {
      // A different trip from last time: start clean, and clear out any earlier trip that no longer exists.
      settleInto(row.id);
      if (!row.readOnly) void tidyOtherTrips(row.id);
      // The other trips on this phone send and fetch their changes too, once this one is up.
      setTimeout(() => void syncOtherTrips(), 3000);
    }
    // The once-a-day tidy-up of what the phone no longer needs.
    watchDaily(row ? row.id : null);
  }, [row?.id]);
  // Removed from the trip by the owner: this phone stops saying it is here and stops asking for notifications.
  const removed = !!row?.member && !!members?.some((m) => m.id === row.member && m.removed);
  useEffect(() => {
    if (row?.member && !row.readOnly && !removed) announceMember(row.member);
    // Keep this device's notification address current, if notifications are switched on here.
    if (row?.member && !row.readOnly && !removed) void refreshPush(row.id, row.member);
  }, [row?.member, row?.id, removed]);
  currentMember = row?.member ?? '';

  return useMemo<TripLoad>(() => {
    if (!tripId) return { status: 'none' };
    if (row === undefined || tripEntity === undefined || members === undefined) return { status: 'loading' };
    if (row === null) return { status: 'none' };
    const trip = readTrip(tripEntity ?? undefined);
    if (!trip) return { status: 'syncing', row };
    const sorted = [...members].sort((a, b) => (a.created < b.created ? -1 : 1));
    const names = new Map(sorted.map((m) => [m.id, m.name]));
    return {
      status: 'ready',
      value: {
        tripId,
        row,
        trip,
        members: activeMembers(sorted),
        allMembers: sorted,
        me: sorted.find((m) => m.id === row.member) ?? null,
        memberName: (id) => names.get(id) ?? (id === 'kitty' ? 'Kitty' : 'Someone'),
        readOnly: !!row.readOnly,
        save: (changes) => commit(tripId, changes),
      },
    };
  }, [tripId, row, tripEntity, members]);
}

export function TripProvider({ value, children }: { value: TripContextValue; children: ReactNode }) {
  return <TripContext.Provider value={value}>{children}</TripContext.Provider>;
}

export function useTrip(): TripContextValue {
  const value = useContext(TripContext);
  if (!value) throw new Error('useTrip must be used inside a trip screen');
  return value;
}
