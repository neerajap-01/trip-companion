/**
 * Saved copies of finished trips.
 *
 * When a trip is over, the server writes all of it into one file (the plan, the money, the chat,
 * the pictures and voice messages) and clears the rest. That file can be opened here, on any phone,
 * with no invite and no connection. It opens as a trip like any other, to look through: nothing in
 * it can be added, changed or deleted, and it never talks to the server.
 */
import { applyOp, newTripId, type Op } from '@trek/core';
import { db, type EntityRow, type OpRow } from './db.ts';
import { FILE_TYPES, sha256 } from './files.ts';

const MAGIC = 'TRIPARC1';

interface Manifest {
  format: string;
  version: number;
  madeAt: string;
  trip: { id: string; name: string; startDate: string; endDate: string };
  ops: Op[];
  files: { hash: string; type: string; size: number }[];
}

/** Read a saved copy and put it on this device as a view-only trip. Returns the new trip's id here. */
export async function openSavedTrip(file: Blob): Promise<{ id: string; name: string }> {
  const start = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (start.length < 12 || new TextDecoder().decode(start.subarray(0, 8)) !== MAGIC) throw new Error('That file is not a saved trip from this app.');
  const length = new DataView(start.buffer).getUint32(8);
  let manifest: Manifest;
  try {
    manifest = JSON.parse(await file.slice(12, 12 + length).text()) as Manifest;
  } catch {
    throw new Error('That file is damaged: its contents could not be read.');
  }
  if (manifest.format !== 'trip-archive' || !Array.isArray(manifest.ops) || !Array.isArray(manifest.files) || !manifest.files.every((f) => Number.isInteger(f?.size) && f.size >= 0)) throw new Error('That file is not a saved trip from this app.');
  const expected = 12 + length + manifest.files.reduce((sum, f) => sum + f.size, 0);
  if (file.size !== expected) throw new Error('That file is incomplete. Ask for it to be sent again.');

  // Each picture, PDF and voice clip is checked the way the server checks an upload: it must be a kind
  // the app keeps, and its contents must match the id it is kept under. Anything else in the file (a
  // web page dressed up as a PDF) is never put on this phone. Checked one at a time, so only one is held
  // in memory at once; the copies kept are still cut straight out of the file.
  const files: { hash: string; type: string; blob: Blob }[] = [];
  let at = 12 + length;
  for (const f of manifest.files) {
    const type = String(f.type);
    const blob = file.slice(at, at + f.size, type);
    at += f.size;
    if (!FILE_TYPES.test(type)) continue;
    if ((await sha256(blob)) !== f.hash) throw new Error('That file is damaged: its contents could not be read.');
    files.push({ hash: f.hash, type, blob });
  }

  // A copy opened twice is not put on the device twice.
  const already = (await db.trips.toArray()).find((t) => t.readOnly && t.savedFrom === manifest.trip.id && t.savedAt === manifest.madeAt);
  if (already) return { id: already.id, name: manifest.trip.name };

  // Its own id on this device, so it can sit beside the live trip it was made from.
  const id = newTripId();
  const entities = new Map<string, EntityRow>();
  const rows: OpRow[] = [];
  for (const op of manifest.ops) {
    const key = `${op.type}:${op.eid}`;
    entities.set(key, { ...applyOp(entities.get(key), op), trip: id });
    rows.push({ ...op, trip: id });
  }
  await db.transaction('rw', [db.ops, db.entities, db.trips, db.files], async () => {
    await db.trips.add({ id, key: '', member: '', seq: 0, vector: {}, serverVector: {}, lastSyncAt: 0, joinedAt: Date.now(), readOnly: true, savedFrom: manifest.trip.id, savedAt: manifest.madeAt });
    await db.ops.bulkPut(rows);
    await db.entities.bulkPut([...entities.values()]);
    for (const f of files) {
      if (!(await db.files.get(f.hash))) await db.files.put({ hash: f.hash, trip: id, type: f.type, blob: f.blob, uploaded: 1, createdAt: Date.now() });
    }
  });
  return { id, name: manifest.trip.name };
}
