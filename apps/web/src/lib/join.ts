import { DEFAULT_RATES, isId, MEMBER_COLORS, newEntityId, newTripId, newTripKey, TRIP_EID, TYPES, type Member, type MemberColor } from '@trek/core';
import { api, ApiError } from './api.ts';
import { db, type TripRow } from './db.ts';
import { addTrip, commit, setMyMember } from './store.ts';
import { setCurrentTrip } from './trip.tsx';

export interface Invite {
  trip: string;
  key: string;
}

/** Read an invite from a full link, or from just the part after the #. */
export function parseInvite(text: string): Invite | null {
  const hash = text.includes('#') ? text.slice(text.indexOf('#') + 1) : text.trim();
  const params = new URLSearchParams(hash);
  const trip = params.get('t');
  const key = params.get('k');
  return isId(trip, 22) && isId(key, 32) ? { trip, key } : null;
}

/** The key sits after the #, which browsers never send to servers or write into logs. */
export const inviteLink = (row: Pick<TripRow, 'id' | 'key'>) => `${location.origin}/join#t=${row.id}&k=${row.key}`;

/** Join a trip from an invite. Needs a connection this one time, to check the link and download the trip. */
export async function joinTrip(invite: Invite): Promise<void> {
  try {
    await api.access(invite.trip, invite.key);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 404)) throw new Error('That invite link is not valid. Ask for it again and check it was copied whole.');
    throw new Error('Could not reach the server. Joining needs a connection once; after that the app works without one.');
  }
  await addTrip(invite.trip, invite.key);
  setCurrentTrip(invite.trip);
}

export async function createTrip(input: { name: string; startDate: string; endDate: string; creatorKey: string }): Promise<void> {
  const trip = newTripId();
  const key = newTripKey();
  try {
    await api.create(trip, key, input.creatorKey.trim());
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) throw new Error('That creator key is not right.');
    throw new Error('Could not reach the server. Creating a trip needs a connection.');
  }
  await addTrip(trip, key);
  await commit(trip, {
    type: TYPES.trip,
    eid: TRIP_EID,
    fields: { name: input.name.trim(), startDate: input.startDate, endDate: input.endDate, baseCurrency: 'INR', rates: DEFAULT_RATES },
  });
  setCurrentTrip(trip);
}

export const nextColor = (members: readonly Member[]): MemberColor =>
  MEMBER_COLORS.find((c) => !members.some((m) => m.color === c)) ?? MEMBER_COLORS[members.length % MEMBER_COLORS.length]!;

/**
 * Add yourself to the trip as a new member and mark this phone as yours.
 * One transaction: if the app is closed halfway, neither half has happened.
 */
export async function addMyself(trip: string, name: string, color: MemberColor, avatar = '', photo = ''): Promise<void> {
  const eid = newEntityId();
  await db.transaction('rw', [db.ops, db.entities, db.trips, db.kv], async () => {
    await setMyMember(trip, eid); // set first, so the op that creates the member is attributed to it
    await commit(trip, { type: TYPES.member, eid, fields: { name: name.trim(), color, avatar, ...(photo ? { photo } : {}) } });
  });
}

/**
 * Join again as someone the owner had removed from the trip: this phone becomes them and they are back
 * in the group, with their old expenses, messages and check-ins still theirs.
 */
export async function rejoinAs(trip: string, member: string): Promise<void> {
  await db.transaction('rw', [db.ops, db.entities, db.trips, db.kv], async () => {
    await setMyMember(trip, member);
    await commit(trip, { type: TYPES.member, eid: member, fields: { removed: false } });
  });
}
