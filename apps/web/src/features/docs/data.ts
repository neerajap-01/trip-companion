/**
 * Files attached to items on the Documents list: reading them, and saving, changing and deleting them.
 *
 * Two kinds live side by side:
 * - "The group": a synced `doc` entity. Its pages are ordinary trip files, uploaded so everyone can open them.
 * - "Only me": a row in `privateDocs` on this phone. Its pages are files with `uploaded: 2`, which are never
 *   uploaded. Nothing about it is ever written as an op, because every op syncs to everyone.
 *
 * Each one points to its item by `taskId`. Ones attached before files went on items have '' there.
 */
import { DOC_KINDS, MAX_DOC_FILES, newEntityId, readAll, readDoc, readDocFiles, TYPES, unpackHlc, type DocFile, type DocKind, type TripDoc } from '@trek/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { db, type PrivateDocRow } from '@/lib/db.ts';
import { DEVICE } from '@/lib/device.ts';
import { getFile, keepFilePrivate, putFile, putPrivateFile, shareFile } from '@/lib/files.ts';
import { mb } from '@/lib/storage.ts';
import type { Change } from '@/lib/store.ts';

/** The same limit the server holds every file to. */
export const MAX_PAGE_BYTES = 8_000_000;
/** Big enough to read the small print on a permit or a passport, small enough to send on weak signal. */
const MAX_SIDE = 1800;

export interface DocItem {
  id: string;
  title: string;
  kind: DocKind;
  member: string;
  files: DocFile[];
  note: string;
  /** True for "Only me": on this phone alone. */
  isPrivate: boolean;
  /** When it was attached (ms), for showing them in the order they came. */
  at: number;
  /** The item it is attached to, '' for an older one attached to no item. */
  taskId: string;
}

const fromShared = (d: TripDoc): DocItem => ({ id: d.id, title: d.title, kind: d.kind, member: d.member, files: d.files, note: d.note, isPrivate: false, at: unpackHlc(d.created).ms, taskId: d.taskId });

const fromPrivate = (d: PrivateDocRow): DocItem => ({
  id: d.id,
  title: d.title.trim() || 'Document',
  kind: (DOC_KINDS as readonly string[]).includes(d.kind) ? (d.kind as DocKind) : 'other',
  member: d.member,
  files: readDocFiles(d.files),
  note: d.note,
  isPrivate: true,
  at: d.createdAt,
  taskId: typeof d.taskId === 'string' ? d.taskId : '',
});

const inOrder = (items: DocItem[]) => items.sort((a, b) => a.at - b.at);

/**
 * Every file this phone may show me for the trip: the group's, and my own private ones. A private one
 * kept here by someone else who used this phone before is never shown or counted for me.
 */
export function useDocs(tripId: string, me: string): DocItem[] | undefined {
  const shared = useLiveQuery(async () => readAll(await db.entities.where('[trip+type]').equals([tripId, TYPES.doc]).toArray(), readDoc), [tripId]);
  const own = useLiveQuery(() => db.privateDocs.where('trip').equals(tripId).filter((d) => d.member === me).toArray(), [tripId, me]);
  return useMemo(() => (shared && own ? inOrder([...shared.map(fromShared), ...own.map(fromPrivate)]) : undefined), [shared, own]);
}

/** The files on one item that I may see: the group's ones on it, and my own private ones on it. */
export function useItemDocs(tripId: string, taskId: string, me: string): DocItem[] | undefined {
  const shared = useLiveQuery(
    async () => readAll(await db.entities.where('[trip+type]').equals([tripId, TYPES.doc]).filter((e) => e.fields.taskId === taskId).toArray(), readDoc),
    [tripId, taskId],
  );
  const own = useLiveQuery(() => db.privateDocs.where('[trip+taskId]').equals([tripId, taskId]).filter((d) => d.member === me).toArray(), [tripId, taskId, me]);
  return useMemo(() => (shared && own ? inOrder([...shared.map(fromShared), ...own.map(fromPrivate)]) : undefined), [shared, own]);
}

// ------------------------------------------------------------------ pages

/** One page while a document is being attached or changed: either just chosen (a blob) or already stored (a hash). */
export interface Page {
  key: string;
  name: string;
  type: string;
  size: number;
  blob?: Blob;
  hash?: string;
}

export const isPdf = (type: string, name = '') => type === 'application/pdf' || (!type && /\.pdf$/i.test(name));

async function shrink(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d')!;
  // A white page under the picture: a see-through PNG would otherwise turn black as a JPEG.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This picture could not be read.'))), 'image/jpeg', 0.8));
}

/**
 * Get a chosen file ready to keep: a photo is shrunk (a camera photo is several megabytes), a PDF is kept
 * as it is. Throws a plain message for the person when it cannot be used.
 */
export async function preparePage(file: File): Promise<Page> {
  const name = file.name || 'Page';
  let blob: Blob;
  if (isPdf(file.type, name)) blob = file.type === 'application/pdf' ? file : new Blob([file], { type: 'application/pdf' });
  else if (file.type.startsWith('image/') || !file.type) {
    try {
      blob = await shrink(file);
    } catch {
      throw new Error(`“${name}” could not be read. Choose a photo or a PDF.`);
    }
  } else throw new Error(`“${name}” is not a photo or a PDF.`);
  if (blob.size > MAX_PAGE_BYTES) throw new Error(`“${name}” is ${mb(blob.size)}. The most one page can be is 8 MB.`);
  const shown = blob.type === 'image/jpeg' ? name.replace(/\.[a-z0-9]{2,5}$/i, '') + '.jpg' : name;
  return { key: newEntityId(), name: shown.slice(0, 200), type: blob.type, size: blob.size, blob };
}

/** Pages from what is stored, for changing a document. */
export const pagesOf = (files: DocFile[]): Page[] => files.map((f) => ({ key: f.hash, name: f.name, type: f.type, size: f.size, hash: f.hash }));

/** A page's file: from this phone, or for a shared document fetched when there is a connection. Null when not available. */
export async function loadPage(tripId: string, hash: string, isPrivate: boolean): Promise<Blob | null> {
  // A private page is only ever looked for on this phone: asking the server would give its id away.
  if (isPrivate) return (await db.files.get(hash))?.blob ?? null;
  return getFile(tripId, hash);
}

// ------------------------------------------------------------------ saving

export interface DocDraft {
  /** The item it goes on. */
  taskId: string;
  title: string;
  kind: DocKind;
  pages: Page[];
  isPrivate: boolean;
  note: string;
}

type Save = (changes: Change | Change[]) => Promise<unknown>;

/** Store each page and return what the document records about it. */
async function storePages(tripId: string, pages: Page[], isPrivate: boolean): Promise<DocFile[]> {
  const out: DocFile[] = [];
  for (const page of pages.slice(0, MAX_DOC_FILES)) {
    let hash = page.hash;
    if (page.blob) hash = isPrivate ? await putPrivateFile(tripId, page.blob) : await putFile(tripId, page.blob);
    else if (hash) await (isPrivate ? keepFilePrivate(hash) : shareFile(tripId, hash));
    if (hash && !out.some((f) => f.hash === hash)) out.push({ hash, name: page.name, type: page.type, size: page.size });
  }
  return out;
}

/** Delete private pages nothing else on this phone uses any more. Shared files are left alone. */
async function dropPrivatePages(hashes: string[], keepFor?: string): Promise<void> {
  const others = await db.privateDocs.filter((d) => d.id !== keepFor).toArray();
  const stillUsed = new Set(others.flatMap((d) => d.files.map((f) => f.hash)));
  for (const hash of hashes) {
    if (stillUsed.has(hash)) continue;
    const row = await db.files.get(hash);
    if (row?.uploaded === 2) await db.files.delete(hash);
  }
}

/** Attach a new file to an item. */
export async function addDoc(tripId: string, member: string, save: Save, draft: DocDraft): Promise<void> {
  const files = await storePages(tripId, draft.pages, draft.isPrivate);
  if (files.length === 0) throw new Error('Add at least one page.');
  const fields = { title: draft.title.trim() || 'Document', kind: draft.kind, member, note: draft.note, files, taskId: draft.taskId };
  if (draft.isPrivate) await db.privateDocs.put({ id: newEntityId(), trip: tripId, createdAt: Date.now(), ...fields });
  else await save({ type: TYPES.doc, eid: newEntityId(), fields: { ...fields, files: files.map((f) => ({ ...f })) } });
}

/**
 * Change a document: its name, kind, pages, and who can see it.
 * - Only me to The group: the group's record is written and the pages are queued for upload.
 * - The group to Only me: the pages are made sure of on this phone first, kept privately, and the group's
 *   record is deleted. The server then deletes the pages nothing else uses, and the others' phones drop
 *   their copies when they next connect (see dropUnusedCopies).
 * - A page taken off a shared document goes the same way, from the server and the others' phones.
 */
export async function changeDoc(tripId: string, save: Save, doc: DocItem, draft: DocDraft): Promise<void> {
  if (!doc.isPrivate && draft.isPrivate) {
    // Every page must be on this phone before the shared record goes, or it would be lost.
    for (const page of draft.pages) {
      if (page.blob || !page.hash) continue;
      if (!(await getFile(tripId, page.hash))) throw new Error(`Some pages are not on this ${DEVICE} yet, so it cannot be kept here alone. Try again with a connection.`);
    }
  }
  const files = await storePages(tripId, draft.pages, draft.isPrivate);
  if (files.length === 0) throw new Error('Add at least one page.');
  const fields = { title: draft.title.trim() || 'Document', kind: draft.kind, member: doc.member, note: draft.note, files, taskId: draft.taskId };
  const removed = doc.files.map((f) => f.hash).filter((h) => !files.some((f) => f.hash === h));

  if (draft.isPrivate) {
    const existing = await db.privateDocs.get(doc.id);
    // Written before the shared record is deleted, so a failure in between never loses the document.
    await db.privateDocs.put({ id: doc.id, trip: tripId, createdAt: existing?.createdAt ?? doc.at, ...fields });
    if (!doc.isPrivate) await save({ type: TYPES.doc, eid: doc.id, fields: { deleted: true } });
    await dropPrivatePages(removed, doc.id);
    return;
  }
  // `deleted: false` brings the record back if this document was shared once before and then made private.
  await save({ type: TYPES.doc, eid: doc.id, fields: { ...fields, files: files.map((f) => ({ ...f })), deleted: false } });
  if (doc.isPrivate) {
    await db.privateDocs.delete(doc.id);
    await dropPrivatePages(removed);
  }
}

/**
 * Delete a document: for everyone if it is shared, from this phone if it is private. A shared one's pages
 * are then deleted from the server and dropped from every phone, unless something else still uses them.
 */
export async function deleteDoc(save: Save, doc: DocItem): Promise<void> {
  if (doc.isPrivate) {
    await db.privateDocs.delete(doc.id);
    await dropPrivatePages(doc.files.map((f) => f.hash));
  } else await save({ type: TYPES.doc, eid: doc.id, fields: { deleted: true } });
}

// ------------------------------------------------------------------ showing

export const pagesLabel = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;
export const sizeOf = (files: DocFile[]) => mb(files.reduce((sum, f) => sum + f.size, 0));
