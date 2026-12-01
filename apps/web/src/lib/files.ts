/**
 * Files that belong to the trip (voice clips, photos, documents). Each is stored on the phone under the
 * SHA-256 of its contents, referenced from an op by that hash, and uploaded when there is a connection.
 *
 * Pages of an "Only me" document are the exception: they are stored with `uploaded: 2` and are never
 * uploaded (see putPrivateFile).
 */
import { FILE_HOLDER_TYPES, fileHashes, liveFileHashes, type Op } from '@trek/core';
import { db } from './db.ts';

/** The kinds of file the app keeps: pictures, PDFs and voice clips. The same list the server accepts uploads by (apps/worker/src/index.ts). */
export const FILE_TYPES = /^(image\/(jpeg|png|webp|gif)|application\/pdf|audio\/(webm|mp4|ogg|mpeg|aac)(;.*)?)$/;

export async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Keep a file on this phone and queue it for upload. Returns the hash to reference it by. */
export async function putFile(trip: string, blob: Blob): Promise<string> {
  const hash = await sha256(blob);
  const existing = await db.files.get(hash);
  if (!existing) await db.files.put({ hash, trip, type: blob.type, blob, uploaded: 0, createdAt: Date.now() });
  // The same picture was kept privately before; now it is being shared on purpose, so it may go.
  else if (existing.uploaded === 2) await db.files.update(hash, { uploaded: 0 });
  // A copy marked "on the server" may not be there any more: the server deletes a file once nothing
  // uses it (a page removed, a document deleted). Chosen again now, it is sent again. Sending a file
  // the server already has costs one upload and changes nothing.
  else if (existing.uploaded === 1 && existing.trip === trip) await db.files.update(hash, { uploaded: 0 });
  void uploadPending(trip);
  return hash;
}

/**
 * Keep a file on this phone only, for an "Only me" document. It is never queued for upload. If the very
 * same file is already shared for something else, that copy is left as it is (it is not private anyway).
 */
export async function putPrivateFile(trip: string, blob: Blob): Promise<string> {
  const hash = await sha256(blob);
  if (!(await db.files.get(hash))) await db.files.put({ hash, trip, type: blob.type, blob, uploaded: 2, createdAt: Date.now() });
  return hash;
}

/** A private file the person has now chosen to share: queue it for upload. */
export async function shareFile(trip: string, hash: string): Promise<void> {
  const row = await db.files.get(hash);
  if (row?.uploaded === 2) await db.files.update(hash, { uploaded: 0 });
  void uploadPending(trip);
}

/**
 * A shared file the person has now made private again. If it has not gone up yet, it never will. This
 * phone keeps it as private (never sent, never freed). The copy on the server is deleted by the server
 * itself once the shared record that used it is deleted.
 */
export async function keepFilePrivate(hash: string): Promise<void> {
  const row = await db.files.get(hash);
  if (row && row.uploaded !== 2) await db.files.update(hash, { uploaded: 2 });
}

let uploading = false;
/**
 * Trips asked for while a round was already running. The running round took its list of files at the
 * start, so a file kept after that (the second page of a document, saved a moment after the first)
 * would wait for some later sync. Instead, one more round runs as soon as this one ends.
 */
const askedMeanwhile = new Set<string>();
/** Send every file that has not reached the server yet. Safe to call often. Private files are never sent. */
export async function uploadPending(trip: string): Promise<void> {
  if (!navigator.onLine) return;
  if (uploading) {
    askedMeanwhile.add(trip);
    return;
  }
  uploading = true;
  try {
    const row = await db.trips.get(trip);
    if (!row) return;
    for (const file of await db.files.where('[trip+uploaded]').equals([trip, 0]).toArray()) {
      // Read again just before sending: it may have been made private since the list was taken.
      if ((await db.files.get(file.hash))?.uploaded !== 0) continue;
      const res = await fetch(`/api/trips/${trip}/files/${file.hash}`, { method: 'PUT', headers: { Authorization: `Bearer ${row.key}`, 'Content-Type': file.type || 'application/octet-stream' }, body: file.blob });
      // Only a file still waiting is marked as sent: one made private meanwhile keeps its private state.
      const mark = () => db.files.where('hash').equals(file.hash).and((f) => f.uploaded === 0).modify({ uploaded: 1 });
      if (res.ok) await mark();
      else if (res.status >= 500 || res.status === 401) break; // try again later
      else await mark(); // refused for good (wrong type, too large): stop retrying
    }
  } catch {
    /* offline or weak signal: the next sync tries again */
  } finally {
    uploading = false;
    // One follow-up round per trip asked for meanwhile. It ends by itself: it only repeats if asked again while it runs.
    const next = [...askedMeanwhile];
    askedMeanwhile.clear();
    if (next.length > 0) {
      void (async () => {
        for (const t of next) await uploadPending(t);
      })();
    }
  }
}

/** A file by its hash: from this phone if it is here, otherwise fetched and kept. Null if not available yet. */
export async function getFile(trip: string, hash: string): Promise<Blob | null> {
  const local = await db.files.get(hash);
  if (local) return local.blob;
  const row = await db.trips.get(trip);
  if (!row || !navigator.onLine) return null;
  try {
    const res = await fetch(`/api/trips/${trip}/files/${hash}`, { headers: { Authorization: `Bearer ${row.key}` } });
    if (!res.ok) return null;
    const blob = await res.blob();
    await db.files.put({ hash, trip, type: blob.type, blob, uploaded: 1, createdAt: Date.now() });
    return blob;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ copies nothing uses any more

/** Every file any trip on this phone still uses: its live records, and the "Only me" documents kept here. */
async function filesInUse(): Promise<Set<string>> {
  const used = new Set<string>();
  // All trips, not only one: a file is kept under one trip's id, but the very same file may be used in another.
  for (const row of await db.trips.toArray()) {
    for (const type of FILE_HOLDER_TYPES) {
      await db.entities.where('[trip+type]').equals([row.id, type]).each((e) => {
        for (const hash of liveFileHashes(e)) used.add(hash);
      });
    }
  }
  await db.privateDocs.each((d) => {
    for (const f of d.files) used.add(f.hash);
  });
  return used;
}

/**
 * Remove this phone's copies of a trip's files that the trip used once and nothing uses any more: the
 * pages of a document that was deleted, made private by its owner, or had pages taken off; a receipt
 * or photo that was replaced. The server deletes those files too, so the copies are not worth keeping.
 *
 * Only copies already on the server (state 1) are touched. A file still waiting to upload (0) or a
 * private page (2) is never removed here, and neither is a file the trip's history never pointed to
 * (a photo just picked in an editor, not saved yet). Returns how much was removed.
 */
export async function dropUnusedCopies(trip: string): Promise<{ count: number; bytes: number }> {
  const none = { count: 0, bytes: 0 };
  const row = await db.trips.get(trip);
  if (!row || row.readOnly) return none; // a saved copy holds the only copies there are
  const once = new Set<string>();
  for (const type of FILE_HOLDER_TYPES) {
    await db.ops.where('[trip+type]').equals([trip, type]).each((op) => {
      for (const hash of fileHashes(op.fields)) once.add(hash);
    });
  }
  if (once.size === 0) return none;
  const used = await filesInUse();
  // Read and removed in one go, so a page made private a moment ago (now state 2) is never caught.
  return db.transaction('rw', db.files, async () => {
    const spare = await db.files
      .where('[trip+uploaded]')
      .equals([trip, 1])
      .filter((f) => once.has(f.hash) && !used.has(f.hash))
      .toArray();
    await db.files.bulkDelete(spare.map((f) => f.hash));
    return { count: spare.length, bytes: spare.reduce((sum, f) => sum + f.blob.size, 0) };
  });
}

/** True for a change that can leave a file unused: a record deleted, or a file field changed. A new chat message (with `audio`) never takes a file away. */
export const mayDropFiles = (op: Pick<Op, 'fields'>) => ['deleted', 'files', 'photos', 'receipt', 'clip'].some((k) => k in op.fields);

const dropTimers = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * Run `dropUnusedCopies` for a trip shortly. Called after changes arrive or are made here; many
 * changes in a row lead to one run.
 */
export function dropUnusedCopiesSoon(trip: string): void {
  const waiting = dropTimers.get(trip);
  if (waiting) clearTimeout(waiting);
  dropTimers.set(
    trip,
    setTimeout(() => {
      dropTimers.delete(trip);
      void dropUnusedCopies(trip).catch(() => undefined);
    }, 1500),
  );
}
