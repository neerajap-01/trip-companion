import type { Entity, Json, Op } from './ops.ts';

/**
 * Which stored files a record points to.
 *
 * A file (a voice message, a photo, a page of a document) is stored once under the SHA-256 of its
 * contents, and records point to it by that hash. These are every field that can hold such a hash:
 * - `audio`: a voice message in the chat;
 * - `receipt`: the photo of an expense's receipt;
 * - `clip`: a member's small moving picture;
 * - `photos`: the photos kept with a plan entry, a list of hashes;
 * - `files`: the pages of a shared document, a list of { hash, name, type, size }.
 *
 * They are read the same way on every kind of record, so a new kind that reuses one of these names is
 * covered without a change here. The server uses this to delete a file once nothing points to it, and
 * phones use it to drop their spare copies of such files.
 */
export const FILE_FIELDS = ['audio', 'receipt', 'clip', 'photos', 'files'] as const;

/** The kinds of record that hold files today. Phones read only these to see which files are in use, rather than every record of the trip. */
export const FILE_HOLDER_TYPES = ['doc', 'message', 'expense', 'stop', 'member'] as const;

const HASH = /^[0-9a-f]{64}$/;

/** Every file hash in a record's fields, whatever kind of record it is. Values that are not a hash are ignored. */
export function fileHashes(fields: Record<string, Json>): string[] {
  const out = new Set<string>();
  const add = (v: Json | undefined) => {
    if (typeof v === 'string' && HASH.test(v)) out.add(v);
  };
  add(fields.audio);
  add(fields.receipt);
  add(fields.clip);
  if (Array.isArray(fields.photos)) for (const v of fields.photos) add(v);
  if (Array.isArray(fields.files)) for (const v of fields.files) if (typeof v === 'object' && v !== null && !Array.isArray(v)) add(v.hash);
  return [...out];
}

/** The files a record still uses: none once it is deleted. */
export const liveFileHashes = (e: Entity | undefined): string[] => (e && !e.deleted ? fileHashes(e.fields) : []);

/**
 * True when a change could add or take away a file reference: it sets one of the file fields, or
 * deletes or brings back a record (which takes away or brings back all its files at once).
 */
export const touchesFiles = (op: Pick<Op, 'fields'>): boolean => Object.keys(op.fields).some((k) => k === 'deleted' || (FILE_FIELDS as readonly string[]).includes(k));
