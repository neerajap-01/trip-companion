import type { ClockState, Entity, Op, Vector } from '@trek/core';
import Dexie, { type Table } from 'dexie';

/** An op as stored on the phone: the op plus which trip it belongs to. */
export type OpRow = Op & { trip: string };
export type EntityRow = Entity & { trip: string };

/** A trip this phone has joined. */
export interface TripRow {
  id: string;
  /** The trip key from the invite link: the only credential. Stays on the phone. */
  key: string;
  /** Which member this phone's owner is ('' until they pick). */
  member: string;
  /** Highest op number this device has issued for this trip. */
  seq: number;
  /** Everything held locally: device → highest op number. */
  vector: Vector;
  /** What the server is known to hold (as of the last successful sync). */
  serverVector: Vector;
  /** When the last successful sync finished (ms), 0 = never. */
  lastSyncAt: number;
  joinedAt: number;
  /**
   * True for a saved copy of a finished trip (see archive.ts): it is only looked at. Nothing in it can
   * be changed, it has no key, and it never syncs.
   */
  readOnly?: boolean;
  /** For a saved copy: the id of the trip it was made from, and when the copy was made. */
  savedFrom?: string;
  savedAt?: string;
}

export interface FileRow {
  hash: string;
  trip: string;
  type: string;
  blob: Blob;
  /**
   * 0 = waiting to upload, 1 = on the server, 2 = private: a page of an "Only me" document. A private
   * file is never uploaded, never counted as waiting, and never cleared to free space: this phone may
   * hold the only copy.
   */
  uploaded: 0 | 1 | 2;
  createdAt: number;
}

/** A downloaded offline map pack, stored as fixed-size pieces so a broken download can resume. */
export interface PackRow {
  name: string;
  bytes: number;
  chunkSize: number;
  /** How many pieces are stored so far. */
  have: number;
  done: 0 | 1;
  updatedAt: number;
}
export interface PackChunkRow {
  name: string;
  index: number;
  blob: Blob;
}

/** One line of the diary this device keeps about things that went wrong or looked odd (see diary.ts). */
export interface DiaryRow {
  id?: number;
  at: number;
  /** The trip that was open, '' if none. */
  trip: string;
  area: string;
  event: string;
  data?: Record<string, string | number | boolean | null>;
}

/**
 * A document kept on this phone only ("Only me"). It is deliberately not an op: ops always sync, and
 * this must never leave the phone. Its pages are in `files` with `uploaded: 2`.
 */
export interface PrivateDocRow {
  id: string;
  trip: string;
  /** Whose it is: the member this phone was signed in as when it was attached. */
  member: string;
  title: string;
  kind: string;
  note: string;
  files: { hash: string; name: string; type: string; size: number }[];
  createdAt: number;
  /** The Documents item it is attached to. '' for one attached before files went on items. */
  taskId: string;
}

export interface KvRow {
  k: string;
  v: unknown;
}

class TrekDb extends Dexie {
  ops!: Table<OpRow, [string, string, number]>;
  entities!: Table<EntityRow, [string, string, string]>;
  trips!: Table<TripRow, string>;
  files!: Table<FileRow, string>;
  kv!: Table<KvRow, string>;
  packs!: Table<PackRow, string>;
  packChunks!: Table<PackChunkRow, [string, number]>;
  diary!: Table<DiaryRow, number>;
  privateDocs!: Table<PrivateDocRow, string>;

  constructor() {
    super('trek');
    this.version(1).stores({
      ops: '[trip+device+seq]',
      entities: '[trip+type+eid], [trip+type]',
      trips: 'id',
      files: 'hash, [trip+uploaded]',
      kv: 'k',
    });
    this.version(2).stores({ packs: 'name', packChunks: '[name+index]' });
    // Lets the history lists read only the kinds of change they show, instead of the whole log.
    this.version(3).stores({ ops: '[trip+device+seq], [trip+type]' });
    this.version(4).stores({ diary: '++id' });
    // Documents kept to this phone alone. Not ops, so they can never sync.
    this.version(5).stores({ privateDocs: 'id, trip' });
    // Files now go on an item, and each item asks for its own. Older ones get '' so they can still be found.
    this.version(6)
      .stores({ privateDocs: 'id, trip, [trip+taskId]' })
      .upgrade((tx) =>
        tx
          .table('privateDocs')
          .toCollection()
          .modify((row: { taskId?: string }) => {
            if (typeof row.taskId !== 'string') row.taskId = '';
          }),
      );
  }
}

export const db = new TrekDb();

export async function kvGet<T>(k: string): Promise<T | undefined> {
  return (await db.kv.get(k))?.v as T | undefined;
}
export const kvSet = (k: string, v: unknown) => db.kv.put({ k, v });

export const KV = { device: 'device', clock: 'clock' } as const;
export type { ClockState };
