/**
 * The offline map: one big tile file downloaded once and kept on the phone.
 * It is stored in pieces in IndexedDB (which every browser supports for large blobs), fetched with
 * range requests so a download that dies on hotel Wi-Fi carries on from where it stopped.
 */
import extras from '@/data/extraPacks.json';
import pack from '@/data/mapPack.json';
import { db, type PackRow } from './db.ts';

export const MAP_PACK = pack as { name: string; source: string; bytes: number; maxZoom: number; build: string; bounds: [number, number, number, number] };
const CHUNK = 2 * 1024 * 1024;

/** A map file that can be kept on the phone: the main trek map, a city, or an add-on such as 3D terrain. */
export interface PackInfo {
  /** The name it is stored under on this phone. */
  name: string;
  /** The file to fetch from the server. */
  source: string;
  bytes: number;
}
/** Maps beyond the main one. `terrain` packs are height data for the tilted view; `needs` names the map they sit on. */
export interface ExtraPack extends PackInfo {
  id: string;
  title: string;
  detail: string;
  kind: 'vector' | 'terrain';
  bounds: [number, number, number, number];
  centre: [number, number];
  maxZoom: number;
  needs?: string;
  /** The heading it is listed under: a country. */
  group?: string;
  /** 'overview': a whole country at lower detail, drawn underneath the detailed maps wherever those have nothing. */
  role?: 'overview';
}
export const EXTRA_PACKS = extras as ExtraPack[];

export const packRow = () => db.packs.get(MAP_PACK.name);

export interface PackProgress {
  received: number;
  total: number;
}

/** Download the main trek map. */
export async function downloadPack(trip: string, key: string, onProgress: (p: PackProgress) => void, signal: AbortSignal): Promise<void> {
  await downloadFile(trip, key, MAP_PACK, onProgress, signal);
  await warmMapAssets();
  // Earlier builds of the trek map are no longer needed. (Other maps on the phone are left alone.)
  for (const other of await db.packs.toArray()) if (other.name !== MAP_PACK.name && other.name.startsWith('trek-z')) await deletePack(other.name);
}

/** Download any map file in pieces, carrying on from wherever an earlier attempt stopped. */
export async function downloadFile(trip: string, key: string, pack: PackInfo, onProgress: (p: PackProgress) => void, signal: AbortSignal): Promise<void> {
  const total = pack.bytes;
  const count = Math.ceil(total / CHUNK);
  let row: PackRow = (await db.packs.get(pack.name)) ?? { name: pack.name, bytes: total, chunkSize: CHUNK, have: 0, done: 0, updatedAt: Date.now() };
  if (row.bytes !== total || row.chunkSize !== CHUNK) {
    await deletePack(pack.name);
    row = { name: pack.name, bytes: total, chunkSize: CHUNK, have: 0, done: 0, updatedAt: Date.now() };
  }
  await db.packs.put(row);
  onProgress({ received: Math.min(total, row.have * CHUNK), total });

  for (let index = row.have; index < count; index++) {
    const start = index * CHUNK;
    const end = Math.min(total, start + CHUNK) - 1;
    const res = await fetch(`/api/trips/${trip}/packs/${pack.source}`, { headers: { Authorization: `Bearer ${key}`, Range: `bytes=${start}-${end}` }, signal });
    if (res.status !== 206) throw new Error(res.status === 404 ? 'That map is not on the server yet.' : `Download failed (${res.status}).`);
    const blob = await res.blob();
    if (blob.size !== end - start + 1) throw new Error('A piece of the map arrived incomplete.');
    await db.transaction('rw', db.packs, db.packChunks, async () => {
      await db.packChunks.put({ name: pack.name, index, blob });
      await db.packs.update(pack.name, { have: index + 1, updatedAt: Date.now() });
    });
    onProgress({ received: end + 1, total });
  }
  await db.packs.update(pack.name, { done: 1, updatedAt: Date.now() });
}
/** Fetch the map's fonts and icons once, so the offline cache holds them. */
export async function warmMapAssets(): Promise<void> {
  try {
    const { files } = (await (await fetch('/map/manifest.json')).json()) as { files: string[] };
    await Promise.all(files.map((f) => fetch(f).then((r) => r.arrayBuffer()).catch(() => undefined)));
  } catch {
    /* labels will load when next online */
  }
}

/** A stored map as one File, ready for the map to read tiles from. Null if it is not fully downloaded. */
export async function openPack(name = MAP_PACK.name): Promise<File | null> {
  const row = await db.packs.get(name);
  if (!row?.done) return null;
  const chunks = await db.packChunks.where('[name+index]').between([name, 0], [name, Infinity]).sortBy('index');
  if (chunks.length !== Math.ceil(row.bytes / row.chunkSize)) return null;
  return new File(chunks.map((c) => c.blob), name);
}

export async function deletePack(name = MAP_PACK.name): Promise<void> {
  await db.transaction('rw', db.packs, db.packChunks, async () => {
    await db.packChunks.where('[name+index]').between([name, 0], [name, Infinity]).delete();
    await db.packs.delete(name);
  });
}
