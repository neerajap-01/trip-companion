/**
 * What only the person who runs this app may do (clear a chat, delete uploaded files, delete a
 * trip), made to work with no internet as well.
 *
 * The creator key is never saved. Two things stand in for it:
 * - To open Owner tools offline, the device keeps a scrambled check of the key from the last time it
 *   was confirmed by the server on this device. It can tell a right key from a wrong one; the key
 *   cannot be read back out of it.
 * - Each action is written into the trip as an ordinary change carrying a one-off proof: a
 *   signature made with the key, for that one action on that one trip. It syncs like everything
 *   else, whenever there is a connection. The server, which knows the key, checks the proof and
 *   only then carries the action out. A proof cannot be reused or turned into a different action.
 */
import { newEntityId } from '@trek/core';
import { db } from './db.ts';
import { isOwnerKey } from './pin.ts';
import { commit } from './store.ts';

export const OWNER_ACT = 'owneract';
export type OwnerAction = 'clear-chat' | 'purge-files' | 'erase';

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const text = (value: string) => new TextEncoder().encode(value);
const KV_CHECK = 'ownerCheck';

async function scramble(key: string, salt: string): Promise<string> {
  const material = await crypto.subtle.importKey('raw', text(key), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text(`owner:${salt}`), iterations: 200_000 }, material, 256));
}

/**
 * Is this the creator key? With internet the server decides (and this device remembers a check for
 * later). Without, the remembered check decides. 'unknown' = offline on a device that has never
 * confirmed the key, so there is nothing to check it against.
 */
export async function checkOwnerKey(typed: string): Promise<'yes' | 'no' | 'unknown'> {
  const key = typed.trim();
  const online = await isOwnerKey(key);
  if (online === true) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(12)).buffer);
    await db.kv.put({ k: KV_CHECK, v: { salt, hash: await scramble(key, salt) } }).catch(() => undefined);
    return 'yes';
  }
  if (online === false) return 'no';
  const kept = (await db.kv.get(KV_CHECK).catch(() => undefined))?.v as { salt: string; hash: string } | undefined;
  if (!kept) return 'unknown';
  return (await scramble(key, kept.salt)) === kept.hash ? 'yes' : 'no';
}

/**
 * Ask for an owner action on a trip. Saved on this device at once and sent when there is a
 * connection; the server carries it out when it arrives.
 */
export async function ownerAct(trip: string, creatorKey: string, action: OwnerAction): Promise<void> {
  const row = await db.trips.get(trip);
  if (!row) return;
  const eid = newEntityId();
  const tripMark = hex(await crypto.subtle.digest('SHA-256', text(row.key))); // what the server knows the trip by
  const signer = await crypto.subtle.importKey('raw', text(creatorKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const proof = hex(await crypto.subtle.sign('HMAC', signer, text(`${tripMark}:${action}:${eid}`)));
  await commit(trip, { type: OWNER_ACT, eid, fields: { action, proof, at: Date.now() } });
}
