/**
 * The sign-in code: four digits a person can set for their name in a trip.
 *
 * Without one, anyone holding the invite link could tap that person's name on the "Who are you?"
 * screen and be them, and so see their personal plans. With one, a device that is not already
 * signed in as them must give the code first.
 *
 * Only a scrambled form of the code is saved with the trip (never the digits), so every phone can
 * check it with no internet. It is a lock on the app's door, not a vault: it stops signing in as
 * someone through the app; it does not hide data from a person who takes their own phone apart.
 */
import { TYPES, type Member } from '@trek/core';
import { commit } from './store.ts';

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Slow on purpose, so trying all ten thousand codes takes real time. */
async function scramble(trip: string, member: string, pin: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(`${salt}:${trip}:${member}`), iterations: 150_000 }, key, 256));
}

export const isPin = (text: string) => /^\d{4}$/.test(text);

/** Set or change the code. Done from a device already signed in as this person, so the old code is not asked for. */
export async function setPin(trip: string, member: string, pin: string): Promise<void> {
  const salt = hex(crypto.getRandomValues(new Uint8Array(12)).buffer);
  await commit(trip, { type: TYPES.member, eid: member, fields: { pinSalt: salt, pinHash: await scramble(trip, member, pin, salt) } });
}
export const clearPin = (trip: string, member: string) => commit(trip, { type: TYPES.member, eid: member, fields: { pinSalt: '', pinHash: '' } });

// Wrong tries are counted on the device; five in a row means a five-minute wait.
const MAX_TRIES = 5;
const WAIT_MS = 5 * 60_000;
const triesKey = (trip: string, member: string) => `trek.pinTries.${trip}.${member}`;
function tries(trip: string, member: string): { count: number; at: number } {
  try {
    return JSON.parse(localStorage.getItem(triesKey(trip, member)) ?? 'null') ?? { count: 0, at: 0 };
  } catch {
    return { count: 0, at: 0 };
  }
}
/** Milliseconds still to wait before another try is allowed, or 0. */
export function pinWait(trip: string, member: string): number {
  const t = tries(trip, member);
  return t.count >= MAX_TRIES ? Math.max(0, t.at + WAIT_MS - Date.now()) : 0;
}

/** Check a code someone typed. */
export async function checkPin(trip: string, member: Member, pin: string): Promise<'ok' | 'wrong' | 'wait'> {
  if (pinWait(trip, member.id) > 0) return 'wait';
  const ok = isPin(pin) && (await scramble(trip, member.id, pin, member.pinSalt)) === member.pinHash;
  try {
    const t = tries(trip, member.id);
    if (ok) localStorage.removeItem(triesKey(trip, member.id));
    else localStorage.setItem(triesKey(trip, member.id), JSON.stringify({ count: (t.count >= MAX_TRIES ? 0 : t.count) + 1, at: Date.now() }));
  } catch {
    /* no storage: tries are simply not counted */
  }
  return ok ? 'ok' : pinWait(trip, member.id) > 0 ? 'wait' : 'wrong';
}

/** For the owner of the app: is this the creator key? Asked of the server, which is the only place that knows it. */
export async function isOwnerKey(creatorKey: string): Promise<boolean | null> {
  try {
    const res = await fetch('/api/admin/check', { method: 'POST', headers: { 'X-Creator-Key': creatorKey.trim() } });
    return res.status === 200 ? true : res.status === 403 ? false : null;
  } catch {
    return null;
  }
}
