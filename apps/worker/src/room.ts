import { DurableObject } from 'cloudflare:workers';
import { isPushEndpoint, knock, newPushKeys, type Knock, type PushKeys } from './push.ts';
import { acceptOps, applyOp, closeAfterLastDay, closingDue, FILE_FIELDS, fileHashes, formatMoney, isOp, isVector, liveFileHashes, MAX_OP_BYTES, MAX_OPS_PER_MESSAGE, touchesFiles, unsettledInTrip, unsettledText, type Entity, type Op, type SyncRequest, type SyncResponse, type Vector } from '@trek/core';

/** Ops returned per response. Larger histories are paged with `more`. */
const PAGE_OPS = 2000;
const PAGE_BYTES = 900_000;
/** Ceilings that only a broken or hostile client would reach. */
const MAX_DEVICES = 64;
const MAX_TOTAL_OPS = 400_000;

export type InitResult = 'created' | 'exists' | 'conflict';
type SyncResult = { ok: true; response: SyncResponse } | { ok: false; status: 413 | 400; error: string };

interface SocketState {
  authed: boolean;
  /** Which member this connection belongs to, once it has said hello. */
  member?: string;
  /** Which device it is, and whether the app is on screen there right now (if so, it needs no notification). */
  device?: string;
  active?: boolean;
}

/** What a phone shows when it is knocked awake. */
export interface PushNote {
  title: string;
  body: string;
  /** Notes with the same tag replace each other on the phone instead of piling up. */
  tag: string;
  /** Where tapping it leads. */
  url: string;
  at: number;
}

/** Marks a saved copy of a trip. Eight bytes, then the length of the description that follows, then that, then the files. */
export const ARCHIVE_MAGIC = 'TRIPARC1';
export const archiveKey = (trip: string) => `archives/${trip}.triparchive`;

export interface ArchiveMade {
  bytes: number;
  name: string;
  files: number;
  ops: number;
}

/** At most one "new message" knock per phone in this long; later messages update the same notification when it is next shown. */
const CHAT_QUIET_MS = 2 * 60_000;
/** At most one "someone is on the walkie-talkie" knock per phone in this long. */
const TALK_QUIET_MS = 10 * 60_000;

/**
 * One trip = one Durable Object. It stores the trip's op log and relays new ops to connected phones.
 * It never interprets ops: merging happens on the phones, so old servers keep working with new app versions.
 * The few exceptions read only what they need: notifications, closing a finished trip, and which stored
 * files are still pointed to (so a file nothing uses any more is deleted at once).
 */
// "V2": the storage behind the first name was deleted outright on 25 Nov 2026 to wipe all test data
// before the real trip; a deleted name cannot be reused, hence the new one. Nothing else changed.
export class TripRoomV2 extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // file_holders and file_refs: which records point to which stored files (see trackFiles). Built from the ops when missing.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS push_subs (device TEXT PRIMARY KEY, member TEXT NOT NULL, endpoint TEXT NOT NULL, last_chat INTEGER NOT NULL DEFAULT 0, last_talk INTEGER NOT NULL DEFAULT 0, note TEXT) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS push_alerts (eid TEXT PRIMARY KEY, member TEXT NOT NULL, kind TEXT NOT NULL, notify_at INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS names (member TEXT PRIMARY KEY, name TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS owner_acts (eid TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS ops (
        device TEXT NOT NULL,
        seq INTEGER NOT NULL,
        body TEXT NOT NULL,
        PRIMARY KEY (device, seq)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS file_holders (entity TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS file_refs (hash TEXT NOT NULL, entity TEXT NOT NULL, PRIMARY KEY (hash, entity)) WITHOUT ROWID;
    `);
    // Answered by the runtime without waking the object, so idle connections cost nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // ------------------------------------------------------------ access

  private storedKeyHash(): string | null {
    const row = this.sql.exec<{ v: string }>(`SELECT v FROM meta WHERE k = 'keyHash'`).toArray()[0];
    return row?.v ?? null;
  }

  /** Create the trip, remembering only a hash of its key. Safe to repeat with the same key. */
  init(keyHash: string): InitResult {
    const existing = this.storedKeyHash();
    if (existing === null) {
      this.sql.exec(`INSERT INTO meta (k, v) VALUES ('keyHash', ?), ('createdAt', ?)`, keyHash, new Date().toISOString());
      return 'created';
    }
    return existing === keyHash ? 'exists' : 'conflict';
  }

  /**
   * Erase the trip for good: every stored change and the key. Connected phones are disconnected.
   * Afterwards the trip answers 'missing', exactly as if it had never been created.
   * Refused ('unsettled') while anyone still owes or is owed money, unless `force` (closing, once the
   * saved copy is safe and the money was checked; or the person who runs the app clearing a trip out).
   */
  erase(keyHash: string, force = false): 'erased' | 'missing' | 'denied' | 'unsettled' {
    const access = this.access(keyHash);
    if (access !== 'ok') return access;
    if (!force && this.moneyOpen()) return 'unsettled';
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(4410, 'Trip erased');
      } catch {
        /* already closed */
      }
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(`DELETE FROM ops`);
      this.sql.exec(`DELETE FROM meta`);
      this.sql.exec(`DELETE FROM push_subs`);
      this.sql.exec(`DELETE FROM push_alerts`);
      this.sql.exec(`DELETE FROM names`);
      this.sql.exec(`DELETE FROM owner_acts`);
      this.sql.exec(`DELETE FROM file_holders`);
      this.sql.exec(`DELETE FROM file_refs`);
    });
    return 'erased';
  }

  /** 'ok', or why not. A trip that was never created answers 'missing' whatever key is offered. */
  /**
   * Wipe what every chat message said from the stored history, for good. The trip's history is a log,
   * and each change has a numbered place in it that other phones rely on, so the changes themselves
   * stay where they are; their content is replaced with "this message was deleted". Returns how many
   * were wiped and the voice recordings they pointed to, so those files can be deleted as well.
   */
  redactChat(keyHash: string): { status: 200; redacted: number; audio: string[] } | { status: 401 | 404 } {
    const access = this.access(keyHash);
    if (access !== 'ok') return { status: access === 'missing' ? 404 : 401 };
    const audio = new Set<string>();
    let redacted = 0;
    this.ctx.storage.transactionSync(() => {
      for (const row of this.sql.exec<{ device: string; seq: number; body: string }>(`SELECT device, seq, body FROM ops WHERE body LIKE '%"type":"message"%'`).toArray()) {
        const op = JSON.parse(row.body) as Op;
        if (op.type !== 'message') continue;
        const fields = op.fields as Record<string, unknown>;
        if (typeof fields.audio === 'string' && fields.audio) audio.add(fields.audio);
        if (Object.keys(fields).length === 1 && fields.deleted === true) continue; // already only a deletion
        this.sql.exec(`UPDATE ops SET body = ? WHERE device = ? AND seq = ?`, JSON.stringify({ ...op, fields: { deleted: true } }), row.device, row.seq);
        redacted += 1;
      }
      // A notification waiting to be shown may quote a message.
      this.sql.exec(`UPDATE push_subs SET note = NULL`);
      // The stored history was just rewritten, so the list of which files are in use is built again from it when next needed.
      this.forgetFileRefs();
    });
    return { status: 200, redacted, audio: [...audio] };
  }

  access(keyHash: string): 'ok' | 'missing' | 'denied' {
    const existing = this.storedKeyHash();
    if (existing === null) return 'missing';
    return timingSafeEqual(existing, keyHash) ? 'ok' : 'denied';
  }

  // ------------------------------------------------------------ sync

  vector(): Vector {
    const vector: Vector = {};
    for (const row of this.sql.exec<{ device: string; seq: number }>(`SELECT device, MAX(seq) AS seq FROM ops GROUP BY device`)) {
      vector[row.device] = row.seq;
    }
    return vector;
  }

  /**
   * Sync over HTTP. Takes and returns JSON text rather than objects: op payloads are arbitrary JSON,
   * and passing them as text keeps the RPC boundary simple (and its types finite).
   */
  async sync(keyHash: string, requestJson: string): Promise<{ status: number; body: string }> {
    const access = this.access(keyHash);
    if (access === 'missing') return fail(404, 'No such trip');
    if (access === 'denied') return fail(401, 'Wrong trip key');
    let request: SyncRequest;
    try {
      request = JSON.parse(requestJson) as SyncRequest;
    } catch {
      return fail(400, 'Malformed sync request');
    }
    const result = this.exchange(request, null);
    await this.ownerActs();
    return result.ok ? { status: 200, body: JSON.stringify(result.response) } : fail(result.status, result.error);
  }

  /** Store what the caller sent, then hand back what the caller lacks. */
  private exchange(request: SyncRequest, from: WebSocket | null): SyncResult {
    const checked = checkRequest(request);
    if (checked) return checked;

    const before = this.vector();
    const { accepted, vector } = acceptOps(before, request.ops);
    if (accepted.length > 0) {
      const total = Object.values(vector).reduce((a, b) => a + b, 0);
      if (Object.keys(vector).length > MAX_DEVICES || total > MAX_TOTAL_OPS) {
        return { ok: false, status: 413, error: 'Trip is full' };
      }
      let unused: string[] = [];
      this.ctx.storage.transactionSync(() => {
        // Before the new ops are written: if the list of file references has to be built first, it is
        // built from the history as it was, and these ops are then applied to it one by one.
        try {
          unused = this.trackFiles(accepted);
        } catch {
          // A fault here must never stop changes from being stored: the list is dropped, nothing is
          // deleted this time, and it is built afresh from the history when next needed.
          this.forgetFileRefs();
          unused = [];
        }
        for (const op of accepted) {
          this.sql.exec(`INSERT INTO ops (device, seq, body) VALUES (?, ?, ?)`, op.device, op.seq, JSON.stringify(op));
        }
      });
      // Files nothing points to any more are deleted after the reply, so syncing is never slowed by it.
      if (unused.length > 0) this.ctx.waitUntil(this.deleteUnusedFiles(unused).catch(() => undefined));
      this.broadcast(accepted, from);
      this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('lastOpAt', ?)`, String(Date.now()));
      if (accepted.some((op) => op.type === 'trip') || this.meta('closeAt') === undefined) this.ctx.waitUntil(this.planClosing().catch(() => undefined));
      this.ctx.waitUntil(this.noticeOps(accepted).catch(() => undefined));
      this.waitingActs.push(...accepted.filter((op) => op.type === 'owneract'));
    }

    // What the caller lacks, judged by the vector it sent. Ops it just pushed are covered by that
    // vector already (a client's vector includes its own ops), so nothing is echoed back.
    const ops: Op[] = [];
    let bytes = 0;
    let more = false;
    outer: for (const [device, have] of Object.entries(vector)) {
      const theirs = request.vector[device] ?? 0;
      if (theirs >= have) continue;
      const rows = this.sql.exec<{ body: string }>(`SELECT body FROM ops WHERE device = ? AND seq > ? ORDER BY seq LIMIT ?`, device, theirs, PAGE_OPS + 1);
      for (const row of rows) {
        if (ops.length >= PAGE_OPS || bytes + row.body.length > PAGE_BYTES) {
          more = true;
          break outer;
        }
        ops.push(JSON.parse(row.body) as Op);
        bytes += row.body.length;
      }
    }
    return { ok: true, response: { vector, ops, more } };
  }

  // ------------------------------------------------------------ live connections

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ authed: false } satisfies SocketState);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    // A binary frame is a moment of live walkie-talkie audio. It is passed straight on to the other
    // connected phones, tagged with who sent it, and is never stored.
    if (typeof raw !== 'string') {
      const sender = ws.deserializeAttachment() as SocketState | null;
      if (sender?.authed !== true || !sender.member || raw.byteLength === 0 || raw.byteLength > 16_384) return;
      const id = new TextEncoder().encode(sender.member);
      const frame = new Uint8Array(1 + id.length + raw.byteLength);
      frame[0] = id.length;
      frame.set(id, 1);
      frame.set(new Uint8Array(raw), 1 + id.length);
      for (const other of this.ctx.getWebSockets()) {
        if (other === ws || (other.deserializeAttachment() as SocketState | null)?.authed !== true) continue;
        try {
          other.send(frame);
        } catch {
          /* dead socket */
        }
      }
      return;
    }
    if (raw.length > 4_500_000) return ws.close(1009, 'Message too large');
    let message: { t?: unknown; key?: unknown; vector?: unknown; ops?: unknown; member?: unknown; data?: unknown };
    try {
      message = JSON.parse(raw);
    } catch {
      return ws.close(1007, 'Not JSON');
    }
    const state = (ws.deserializeAttachment() as SocketState | null) ?? { authed: false };

    if (message.t === 'auth') {
      const access = typeof message.key === 'string' ? this.access(await sha256Hex(message.key)) : 'denied';
      if (access !== 'ok') return ws.close(4401, access === 'missing' ? 'No such trip' : 'Wrong trip key');
      ws.serializeAttachment({ authed: true } satisfies SocketState);
      return ws.send(JSON.stringify({ t: 'ready', vector: this.vector() }));
    }
    if (!state.authed) return ws.close(4401, 'Authenticate first');

    // "This connection is member X." Lets everyone see who is connected right now.
    if (message.t === 'hello') {
      const member = typeof message.member === 'string' ? message.member.slice(0, 32) : '';
      const hello = message as { device?: unknown; active?: unknown };
      ws.serializeAttachment({ authed: true, member, device: typeof hello.device === 'string' ? hello.device.slice(0, 16) : state.device, active: hello.active === undefined ? (state.active ?? true) : hello.active === true } satisfies SocketState);
      return this.announcePresence(null);
    }
    // "The app is on screen here" / "it has gone to the background": decides whether this phone needs notifications.
    if (message.t === 'active') {
      ws.serializeAttachment({ ...state, active: (message as { on?: unknown }).on === true } satisfies SocketState);
      return;
    }
    // Short-lived signals between phones (for example "I am talking"). Relayed, never stored.
    if (message.t === 'signal') {
      const data = JSON.stringify(message.data ?? null);
      if (data.length > 8000) return; // room for the short connection descriptions phones swap to link directly
      const payload = JSON.stringify({ t: 'signal', from: state.member ?? '', data: message.data ?? null });
      const signal = message.data as { kind?: unknown; on?: unknown } | null;
      if (signal?.kind === 'talk' && signal.on === true && state.member) {
        const who = this.nameOf(state.member);
        this.ctx.waitUntil(this.notify(state.member, 'talk', { title: `${who} is on the walkie-talkie`, body: 'Open the app to listen and reply.', tag: 'walkie', url: '/walkie' }).catch(() => undefined));
      }
      for (const other of this.ctx.getWebSockets()) {
        if (other === ws || (other.deserializeAttachment() as SocketState | null)?.authed !== true) continue;
        try {
          other.send(payload);
        } catch {
          /* dead socket */
        }
      }
      return;
    }

    if (message.t === 'sync') {
      const result = this.exchange({ vector: message.vector, ops: message.ops } as SyncRequest, ws);
      await this.ownerActs();
      ws.send(JSON.stringify(result.ok ? { t: 'sync', ...result.response } : { t: 'error', status: result.status, error: result.error }));
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      /* already closed */
    }
    this.announcePresence(ws);
  }

  // ------------------------------------------------------------------ what only the owner may do

  /** Owner requests that have just arrived inside ordinary changes, waiting to be checked and carried out. */
  private waitingActs: Op[] = [];

  /**
   * The owner of the app can ask for three things from inside a trip, even with no internet at the
   * time: empty the chat, delete the uploaded files, delete the trip. The request travels as an
   * ordinary change carrying a signature made with the creator key for that one action on this one
   * trip. Here it is checked against the real key, and only then carried out. Each request works
   * once: a copy sent again does nothing.
   */
  private async ownerActs(): Promise<void> {
    const acts = this.waitingActs.splice(0);
    const creatorKey = this.env.CREATOR_KEY;
    const keyHash = this.meta('keyHash');
    if (acts.length === 0 || !creatorKey || !keyHash) return;
    const signer = await crypto.subtle.importKey('raw', new TextEncoder().encode(creatorKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    for (const op of acts) {
      const { action, proof } = op.fields as { action?: unknown; proof?: unknown };
      if (typeof action !== 'string' || typeof proof !== 'string') continue;
      if (this.sql.exec(`SELECT 1 FROM owner_acts WHERE eid = ?`, op.eid).toArray().length > 0) continue;
      const expected = await sha256Hex(await crypto.subtle.sign('HMAC', signer, new TextEncoder().encode(`${keyHash}:${action}:${op.eid}`)));
      const offered = await sha256Hex(/^[0-9a-f]{64}$/.test(proof) ? Uint8Array.from(proof.match(/../g)!.map((b) => parseInt(b, 16))).buffer : new ArrayBuffer(0));
      if (expected !== offered) continue; // not made with the creator key: ignored
      this.sql.exec(`INSERT INTO owner_acts (eid, at) VALUES (?, ?)`, op.eid, Date.now());
      const trip = this.ctx.id.name;
      const deleteFiles = async (keys?: string[]) => {
        if (!trip) return;
        if (keys) return void (keys.length > 0 && (await this.env.FILES.delete(keys)));
        let cursor: string | undefined;
        do {
          const page = await this.env.FILES.list({ prefix: `trips/${trip}/`, cursor });
          if (page.objects.length > 0) await this.env.FILES.delete(page.objects.map((o) => o.key));
          cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
      };
      if (action === 'clear-chat') {
        const done = this.redactChat(keyHash);
        if (done.status === 200) await deleteFiles(done.audio.filter((h) => /^[0-9a-f]{64}$/.test(h)).map((h) => `trips/${trip}/${h}`));
      } else if (action === 'purge-files') {
        await deleteFiles();
      } else if (action === 'erase') {
        if (this.erase(keyHash) !== 'erased') continue; // money still owed: the trip stays
        await deleteFiles();
        return; // the trip is gone; nothing else in the batch matters
      }
    }
  }

  // ------------------------------------------------------------------ files nothing points to any more

  /**
   * Keep the list of which records point to which stored files up to date with ops about to be stored,
   * and return the files that nothing points to any more, so they can be deleted from storage.
   *
   * Why a small table and not a fresh look at the whole history each time: a doc deleted on the trail
   * should cost a few lookups, not a read of every change the trip ever made (up to 400,000). The table
   * holds, for each record that has ever pointed to a file or been deleted, only its file fields and
   * `deleted` (with the time each was last changed, so changes arriving out of order merge exactly as
   * on the phones), plus one row per (file, record) still in use. Ops that touch neither cost nothing.
   *
   * A file is only ever given back here if it was in use before these ops and no record of any kind
   * uses it after them. When in doubt the answer is "still in use": a file kept by mistake only costs
   * space until the trip closes, one deleted by mistake would be lost.
   */
  private trackFiles(ops: Op[]): string[] {
    const relevant = ops.filter(touchesFiles);
    if (relevant.length === 0) return [];
    if (this.meta('fileRefs') !== '1') this.buildFileRefs();
    const dropped = new Set<string>();
    for (const op of relevant) {
      const entity = `${op.type}:${op.eid}`;
      const row = this.sql.exec<{ body: string }>(`SELECT body FROM file_holders WHERE entity = ?`, entity).toArray()[0];
      const before = row ? (JSON.parse(row.body) as Entity) : undefined;
      const after = applyOp(before, fileFieldsOnly(op));
      if (after === before) continue; // older than what is known: changes nothing
      if (row || worthKeeping(after)) this.sql.exec(`INSERT OR REPLACE INTO file_holders (entity, body) VALUES (?, ?)`, entity, JSON.stringify(after));
      const was = liveFileHashes(before);
      const now = liveFileHashes(after);
      for (const hash of was) {
        if (now.includes(hash)) continue;
        this.sql.exec(`DELETE FROM file_refs WHERE hash = ? AND entity = ?`, hash, entity);
        dropped.add(hash);
      }
      for (const hash of now) if (!was.includes(hash)) this.sql.exec(`INSERT OR IGNORE INTO file_refs (hash, entity) VALUES (?, ?)`, hash, entity);
    }
    return [...dropped].filter((hash) => !this.fileInUse(hash));
  }

  /**
   * Build the file list from the whole stored history. Runs once per trip (and again after the chat
   * is emptied, which rewrites history). Only ops that mention a file field or `deleted` are read.
   */
  private buildFileRefs(): void {
    const holders = new Map<string, Entity>();
    const mentions = ['deleted', ...FILE_FIELDS].map((field) => `body LIKE '%"${field}"%'`).join(' OR ');
    for (const row of this.sql.exec<{ body: string }>(`SELECT body FROM ops WHERE ${mentions}`).toArray()) {
      const op = JSON.parse(row.body) as Op;
      if (!touchesFiles(op)) continue;
      const entity = `${op.type}:${op.eid}`;
      holders.set(entity, applyOp(holders.get(entity), fileFieldsOnly(op)));
    }
    this.sql.exec(`DELETE FROM file_holders`);
    this.sql.exec(`DELETE FROM file_refs`);
    for (const [entity, e] of holders) {
      if (!worthKeeping(e)) continue;
      this.sql.exec(`INSERT INTO file_holders (entity, body) VALUES (?, ?)`, entity, JSON.stringify(e));
      for (const hash of liveFileHashes(e)) this.sql.exec(`INSERT OR IGNORE INTO file_refs (hash, entity) VALUES (?, ?)`, hash, entity);
    }
    this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('fileRefs', '1')`);
  }

  private forgetFileRefs(): void {
    this.sql.exec(`DELETE FROM file_holders`);
    this.sql.exec(`DELETE FROM file_refs`);
    this.sql.exec(`DELETE FROM meta WHERE k = 'fileRefs'`);
  }

  private fileInUse(hash: string): boolean {
    return this.sql.exec(`SELECT 1 FROM file_refs WHERE hash = ? LIMIT 1`, hash).toArray().length > 0;
  }

  /** Delete stored files nothing points to. Each is checked once more first: a change that arrived meanwhile may use it again. */
  private async deleteUnusedFiles(hashes: string[]): Promise<void> {
    const trip = this.ctx.id.name;
    if (!trip) return;
    const keys = hashes.filter((hash) => /^[0-9a-f]{64}$/.test(hash) && !this.fileInUse(hash)).map((hash) => `trips/${trip}/${hash}`);
    for (let i = 0; i < keys.length; i += 1000) await this.env.FILES.delete(keys.slice(i, i + 1000));
  }

  // ------------------------------------------------------------------ notifications

  private meta(k: string): string | undefined {
    return this.sql.exec<{ v: string }>(`SELECT v FROM meta WHERE k = ?`, k).toArray()[0]?.v;
  }
  private async pushKeys(): Promise<PushKeys> {
    const kept = this.meta('pushKeys');
    if (kept) return JSON.parse(kept) as PushKeys;
    const fresh = await newPushKeys();
    this.sql.exec(`INSERT OR IGNORE INTO meta (k, v) VALUES ('pushKeys', ?)`, JSON.stringify(fresh));
    return JSON.parse(this.meta('pushKeys')!) as PushKeys;
  }
  /** The key phones subscribe with. */
  async pushKey(keyHash: string): Promise<string | null> {
    return this.access(keyHash) === 'ok' ? (await this.pushKeys()).publicKey : null;
  }
  /** Remember where to knock for one device. `origin` is this site's address, given to the push service as the sender. */
  pushSubscribe(keyHash: string, device: string, member: string, endpoint: unknown, origin: string, allowLocal: boolean): number {
    if (this.access(keyHash) !== 'ok') return 401;
    // On a developer's own machine the "push service" may be a local test server; anywhere else only the real ones.
    const allowed = isPushEndpoint(endpoint) || (allowLocal && typeof endpoint === 'string' && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(endpoint));
    if (!/^[0-9a-z]{4,16}$/.test(device) || !member || member.length > 32 || !allowed) return 400;
    this.sql.exec(`INSERT INTO push_subs (device, member, endpoint) VALUES (?, ?, ?) ON CONFLICT (device) DO UPDATE SET member = excluded.member, endpoint = excluded.endpoint`, device, member, endpoint);
    this.sql.exec(`INSERT INTO meta (k, v) VALUES ('origin', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, origin);
    return 200;
  }
  pushUnsubscribe(keyHash: string, device: string): number {
    if (this.access(keyHash) !== 'ok') return 401;
    this.sql.exec(`DELETE FROM push_subs WHERE device = ?`, device);
    return 200;
  }
  /** What a knocked phone should show. Handed out once, then cleared. */
  pushNote(keyHash: string, device: string): PushNote | null | 401 {
    if (this.access(keyHash) !== 'ok') return 401;
    const row = this.sql.exec<{ note: string | null }>(`SELECT note FROM push_subs WHERE device = ?`, device).toArray()[0];
    if (!row?.note) return null;
    this.sql.exec(`UPDATE push_subs SET note = NULL WHERE device = ?`, device);
    return JSON.parse(row.note) as PushNote;
  }

  private nameOf(member: string): string {
    const known = this.sql.exec<{ name: string }>(`SELECT name FROM names WHERE member = ?`, member).toArray()[0]?.name;
    if (known) return known;
    // Not noted yet (the member joined before names were kept): look it up once in the trip's history.
    let name = '';
    for (const row of this.sql.exec<{ body: string }>(`SELECT body FROM ops WHERE body LIKE '%"type":"member"%' AND body LIKE ?`, `%"eid":"${member.replace(/[%_"]/g, '')}"%`)) {
      const op = JSON.parse(row.body) as Op;
      const candidate = (op.fields as Record<string, unknown>).name;
      if (op.type === 'member' && op.eid === member && typeof candidate === 'string' && candidate.trim()) name = candidate.trim().slice(0, 40);
    }
    if (name) this.sql.exec(`INSERT OR REPLACE INTO names (member, name) VALUES (?, ?)`, member, name);
    return name || 'Someone';
  }

  /** Look at changes that have just arrived for the few things worth a notification: a message, or a call for help. */
  private async noticeOps(ops: Op[]): Promise<void> {
    for (const op of ops) {
      const f = op.fields as Record<string, unknown>;
      if (op.type === 'member' && typeof f.name === 'string' && f.name.trim()) {
        this.sql.exec(`INSERT INTO names (member, name) VALUES (?, ?) ON CONFLICT (member) DO UPDATE SET name = excluded.name`, op.eid, f.name.trim().slice(0, 40));
      }
      // Removed from the trip by the owner: their phones get no more notifications from it. (If they are
      // brought back, their phone signs up again by itself the next time the app opens.)
      if (op.type === 'member' && f.removed === true) this.sql.exec(`DELETE FROM push_subs WHERE member = ?`, op.eid);
      // A new message (not a later edit of one): it carries who said it and when.
      if (op.type === 'message' && typeof f.member === 'string' && typeof f.at === 'number' && Date.now() - f.at < 10 * 60_000) {
        const who = this.nameOf(f.member);
        const body = typeof f.lat === 'number' ? 'Shared a location' : typeof f.audio === 'string' && f.audio ? 'Sent a voice message' : typeof f.text === 'string' ? f.text.slice(0, 120) : 'Sent a message';
        await this.notify(f.member, 'chat', { title: who, body, tag: 'chat', url: '/talk' });
      }
      // A nudge is for one person: only their phones are knocked on, and nothing is said to anyone else.
      if (op.type === 'nudge' && typeof f.from === 'string' && typeof f.to === 'string' && typeof f.at === 'number' && Date.now() - f.at < 10 * 60_000) {
        await this.notify(f.from, 'nudge', { title: `${this.nameOf(f.from)} nudged you`, body: 'They want your attention. Open the app.', tag: 'nudge', url: '/' }, f.to);
      }
      if (op.type === 'alert') {
        // A call for help is announced after its countdown (the sender can cancel during it); other signals at once.
        if (typeof f.member === 'string' && typeof f.kind === 'string' && typeof f.at === 'number' && Date.now() - f.at < 60 * 60_000) {
          const at = typeof f.notifyAt === 'number' ? f.notifyAt : f.at;
          this.sql.exec(`INSERT OR REPLACE INTO push_alerts (eid, member, kind, notify_at) VALUES (?, ?, ?, ?)`, op.eid, f.member, f.kind, at);
        } else if (typeof f.notifyAt === 'number') {
          this.sql.exec(`UPDATE push_alerts SET notify_at = ? WHERE eid = ?`, f.notifyAt, op.eid); // "send now"
        }
        if (f.cancelled === true || typeof f.resolvedAt === 'number') this.sql.exec(`DELETE FROM push_alerts WHERE eid = ?`, op.eid);
        await this.dueAlerts();
      }
    }
  }

  /** Announce calls for help whose countdown has run out; wake up again for the next one still counting. */
  private async dueAlerts(): Promise<void> {
    const now = Date.now();
    for (const row of this.sql.exec<{ eid: string; member: string; kind: string }>(`SELECT eid, member, kind FROM push_alerts WHERE notify_at <= ?`, now).toArray()) {
      this.sql.exec(`DELETE FROM push_alerts WHERE eid = ?`, row.eid);
      const who = this.nameOf(row.member);
      const sos = row.kind === 'sos' || row.kind === 'help' || row.kind === 'distress' || row.kind === 'sos_light';
      await this.notify(row.member, 'alert', { title: sos ? `${who} needs help` : `${who} is signalling`, body: sos ? 'Open the app now to see where they are.' : 'Open the app to see what the signal means.', tag: `alert-${row.eid}`, url: '/' });
    }
    const next = this.sql.exec<{ at: number | null }>(`SELECT MIN(notify_at) AS at FROM push_alerts`).toArray()[0]?.at;
    if (typeof next === 'number') await this.ctx.storage.setAlarm(Math.max(next, now + 500));
  }
  override async alarm(): Promise<void> {
    await this.dueAlerts();
    await this.closeIfOver();
  }

  // ------------------------------------------------------------------ the saved copy, and closing a finished trip

  /**
   * Who still owes or is owed money, in a few words ("Asha still owes 1,200 INR"), or '' when everyone
   * is settled up. Worked out the same way as on the phones. While it is not '', the trip is neither
   * closed nor erased.
   */
  moneyOpen(): string {
    const entities = new Map<string, Entity>();
    const rows = this.sql.exec<{ body: string }>(`SELECT body FROM ops WHERE body LIKE '%"type":"expense"%' OR body LIKE '%"type":"transfer"%' OR body LIKE '%"type":"member"%' OR body LIKE '%"type":"trip"%'`);
    for (const row of rows) {
      const op = JSON.parse(row.body) as Op;
      if (op.type !== 'expense' && op.type !== 'transfer' && op.type !== 'member' && op.type !== 'trip') continue;
      const id = `${op.type}:${op.eid}`;
      entities.set(id, applyOp(entities.get(id), op));
    }
    const { base, open } = unsettledInTrip(entities.values());
    return unsettledText(open, (n) => formatMoney(n, base, { decimals: false }));
  }

  /** Every stored change, in the order each device made them. */
  private allOps(): Op[] {
    return this.sql.exec<{ body: string }>(`SELECT body FROM ops ORDER BY device, seq`).toArray().map((row) => JSON.parse(row.body) as Op);
  }

  /** Work out when this trip should be closed (its last day plus two weeks), and wake up then. A trip with no last day is never closed. */
  private async planClosing(): Promise<void> {
    let trip: Entity | undefined;
    for (const row of this.sql.exec<{ body: string }>(`SELECT body FROM ops WHERE body LIKE '%"type":"trip"%' ORDER BY device, seq`).toArray()) {
      const op = JSON.parse(row.body) as Op;
      if (op.type === 'trip') trip = applyOp(trip, op);
    }
    const closeAt = closeAfterLastDay(trip?.fields.endDate);
    this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('closeAt', ?)`, String(closeAt));
    if (!closeAt) return;
    const pending = await this.ctx.storage.getAlarm();
    const at = Math.max(closeAt, Date.now() + 60_000);
    if (pending === null || pending > at) await this.ctx.storage.setAlarm(at);
  }

  /**
   * A finished trip: once it is two weeks past its last day and nobody has changed anything for a
   * few days, it is saved as one file for the owner and then cleared from the server. Phones that
   * still hold it are told it is gone the next time they sync, and clear it too. The file is
   * checked to be there, whole, before anything is deleted.
   */
  private async closeIfOver(early = false): Promise<ArchiveMade | null | 'unsettled'> {
    const closeAt = Number(this.meta('closeAt') ?? 0);
    const keyHash = this.meta('keyHash');
    const trip = this.ctx.id.name;
    if (!keyHash || !trip) return null;
    const now = Date.now();
    if (!early) {
      const due = closingDue(closeAt, Number(this.meta('lastOpAt') ?? 0));
      if (!due) return null;
      if (now < due) {
        if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(due);
        return null;
      }
    }
    // Never while anyone still owes or is owed money: it stays open, and is looked at again each day.
    if (this.moneyOpen()) {
      if (!early && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + 24 * 60 * 60 * 1000);
      return 'unsettled';
    }
    const made = await this.makeArchive();
    const kept = await this.env.FILES.head(archiveKey(trip));
    if (!made || !kept || kept.size !== made.bytes) {
      if (!early) await this.ctx.storage.setAlarm(now + 6 * 60 * 60 * 1000); // not safely saved: nothing is deleted; try again later
      return null;
    }
    this.erase(keyHash, true); // the money was checked above
    for (const prefix of [`trips/${trip}/`, `logs/${trip}/`]) {
      let cursor: string | undefined;
      do {
        const page = await this.env.FILES.list({ prefix, cursor });
        if (page.objects.length > 0) await this.env.FILES.delete(page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    }
    return made;
  }

  /**
   * Write the whole trip into one file, kept for the owner: every change (the plan, the money, the
   * chat, check-ins, positions) and every picture and voice message they refer to. Left out, because
   * the file may be handed to anyone: plans a person kept to themselves, sign-in codes, and the
   * records of which devices and nudges there were. The trip itself is not touched.
   */
  async makeArchive(): Promise<ArchiveMade | null> {
    const trip = this.ctx.id.name;
    if (!trip || !this.meta('keyHash')) return null;
    const ops = this.allOps();
    const entities = new Map<string, Entity>();
    for (const op of ops) entities.set(`${op.type}:${op.eid}`, applyOp(entities.get(`${op.type}:${op.eid}`), op));
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    // Plans their owner kept to themselves, and the to-dos hanging off them.
    const personal = new Set<string>();
    for (const e of entities.values()) if (e.type === 'stop' && text(e.fields.owner)) personal.add(`stop:${e.eid}`);
    for (const e of entities.values()) if (e.type === 'task' && personal.has(`stop:${text(e.fields.stopId)}`)) personal.add(`task:${e.eid}`);
    // Items on one person's own list (to-dos, packing, documents) are only ever shown to that person, so
    // the file that may be handed to anyone leaves them out too, with every change ever made to them.
    // It goes by whose list the item is on now: one moved to the group is kept, one moved to a person is not.
    const memberIds = new Set([...entities.values()].filter((e) => e.type === 'member').map((e) => e.eid));
    for (const e of entities.values()) if (e.type === 'task' && memberIds.has(text(e.fields.assignee))) personal.add(`task:${e.eid}`);
    // A file attached to such an item goes with it: its record and its pages stay out of the copy too.
    for (const e of entities.values()) if (e.type === 'doc' && personal.has(`task:${text(e.fields.taskId)}`)) personal.add(`doc:${e.eid}`);
    const DROPPED = new Set(['device', 'owneract', 'seen', 'nudge']);
    const kept: Op[] = [];
    for (const op of ops) {
      if (DROPPED.has(op.type) || personal.has(`${op.type}:${op.eid}`)) continue;
      if (op.type === 'member') {
        const { pinSalt: _salt, pinHash: _hash, ...rest } = op.fields as Record<string, unknown>;
        if (Object.keys(rest).length === 0) continue;
        kept.push({ ...op, fields: rest as Op['fields'] });
      } else kept.push(op);
    }
    // The files those changes point to, as far as the server holds them.
    const wantedFiles = new Set<string>();
    for (const e of entities.values()) {
      if (e.deleted || personal.has(`${e.type}:${e.eid}`)) continue;
      // The same reading of file fields (voice messages, receipts, photos, document pages) as the clean-up uses.
      for (const hash of fileHashes(e.fields)) wantedFiles.add(hash);
    }
    const files: { hash: string; type: string; size: number }[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.env.FILES.list({ prefix: `trips/${trip}/`, cursor, include: ['httpMetadata'] });
      for (const object of page.objects) {
        const hash = object.key.split('/').pop() ?? '';
        if (wantedFiles.has(hash)) files.push({ hash, type: object.httpMetadata?.contentType ?? 'application/octet-stream', size: object.size });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);

    const about = entities.get('trip:trip')?.fields ?? {};
    const name = text(about.name) || 'Trip';
    const manifest = new TextEncoder().encode(JSON.stringify({ format: 'trip-archive', version: 1, madeAt: new Date().toISOString(), trip: { id: trip, name, startDate: text(about.startDate), endDate: text(about.endDate) }, ops: kept, files }));
    const head = new Uint8Array(12 + manifest.length);
    head.set(new TextEncoder().encode(ARCHIVE_MAGIC), 0);
    new DataView(head.buffer).setUint32(8, manifest.length);
    head.set(manifest, 12);
    const bytes = head.length + files.reduce((sum, f) => sum + f.size, 0);

    // Written straight through to storage, one file after another, so the whole thing is never held in memory.
    const { readable, writable } = new FixedLengthStream(bytes);
    const saving = this.env.FILES.put(archiveKey(trip), readable, {
      httpMetadata: { contentType: 'application/octet-stream' },
      customMetadata: { name: name.slice(0, 80), startDate: text(about.startDate), endDate: text(about.endDate), madeAt: new Date().toISOString() },
    });
    const writer = writable.getWriter();
    try {
      await writer.write(head);
      for (const file of files) {
        const object = await this.env.FILES.get(`trips/${trip}/${file.hash}`);
        if (!object || object.size !== file.size) throw new Error('A file changed while the copy was being made');
        const reader = object.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          await writer.write(value);
        }
      }
      await writer.close();
      await saving;
    } catch (err) {
      await writer.abort(err).catch(() => undefined);
      await saving.catch(() => undefined);
      return null;
    }
    return { bytes, name, files: files.length, ops: kept.length };
  }

  /** Make the saved copy now, on the owner's request. */
  async archiveNow(keyHash: string): Promise<ArchiveMade | 401 | 404 | 500> {
    const access = this.access(keyHash);
    if (access !== 'ok') return access === 'missing' ? 404 : 401;
    return (await this.makeArchive()) ?? 500;
  }

  /** The owner closes a trip without waiting for the two weeks: the same saving and clearing, now. Nothing is cleared unless the copy is safely stored. */
  async closeNow(keyHash: string): Promise<ArchiveMade | 401 | 404 | 409 | 500> {
    const access = this.access(keyHash);
    if (access !== 'ok') return access === 'missing' ? 404 : 401;
    const made = await this.closeIfOver(true);
    return made === 'unsettled' ? 409 : (made ?? 500);
  }

  /**
   * Knock on the phones that should hear about something, and only those:
   * - never the person who did it, on any of their devices;
   * - never a phone where the app is on screen right now: it can see for itself;
   * - messages and walkie-talkie only once in a while per phone, however much is said. A call for help always.
   */
  private async notify(from: string, kind: 'chat' | 'talk' | 'alert' | 'nudge', note: Omit<PushNote, 'at'>, onlyTo?: string): Promise<void> {
    const everyone = this.sql.exec<{ device: string; member: string; endpoint: string; last_chat: number; last_talk: number; note: string | null }>(`SELECT * FROM push_subs WHERE member != ?`, from).toArray();
    const subs = onlyTo ? everyone.filter((sub) => sub.member === onlyTo) : everyone;
    if (subs.length === 0) return;
    const watching = new Set<string>();
    for (const s of this.ctx.getWebSockets()) {
      const state = s.deserializeAttachment() as SocketState | null;
      if (state?.authed && state.device && state.active !== false) watching.add(state.device);
    }
    const now = Date.now();
    const keys = await this.pushKeys();
    const contact = this.meta('origin') ?? 'https://example.invalid';
    for (const sub of subs) {
      if (watching.has(sub.device)) continue;
      // A message while an earlier one is still unread on that phone: the note says how many, and no new knock is sent.
      const waiting = sub.note ? (JSON.parse(sub.note) as PushNote & { count?: number }) : null;
      const count = kind === 'chat' && waiting?.tag === 'chat' ? (waiting.count ?? 1) + 1 : 1;
      const shown = kind === 'chat' && count > 1 ? { ...note, title: `${count} new messages`, body: `${note.title}: ${note.body}` } : note;
      // A call for help is never replaced by something lesser that arrives after it.
      if (!(waiting?.tag.startsWith('alert-') && kind !== 'alert')) this.sql.exec(`UPDATE push_subs SET note = ? WHERE device = ?`, JSON.stringify({ ...shown, at: now, count }), sub.device);
      const quiet = kind === 'chat' ? now - sub.last_chat < CHAT_QUIET_MS : kind === 'talk' ? now - sub.last_talk < TALK_QUIET_MS : false;
      if (quiet) continue;
      if (kind === 'chat') this.sql.exec(`UPDATE push_subs SET last_chat = ? WHERE device = ?`, now, sub.device);
      if (kind === 'talk') this.sql.exec(`UPDATE push_subs SET last_talk = ? WHERE device = ?`, now, sub.device);
      const how: Knock = kind === 'alert' ? { ttl: 24 * 60 * 60, urgent: true, topic: 'alert' } : kind === 'nudge' ? { ttl: 10 * 60, urgent: true, topic: 'nudge' } : kind === 'talk' ? { ttl: 120, urgent: true, topic: 'walkie' } : { ttl: 6 * 60 * 60, urgent: false, topic: 'chat' };
      if ((await knock(keys, sub.endpoint, contact, how)) === 'gone') this.sql.exec(`DELETE FROM push_subs WHERE device = ?`, sub.device);
    }
  }

  /** Tell every connected phone which members are connected right now. */
  private announcePresence(leaving: WebSocket | null): void {
    const sockets = this.ctx.getWebSockets().filter((s) => s !== leaving);
    const online = new Set<string>();
    for (const s of sockets) {
      const state = s.deserializeAttachment() as SocketState | null;
      if (state?.authed && state.member) online.add(state.member);
    }
    const payload = JSON.stringify({ t: 'presence', online: [...online] });
    for (const s of sockets) {
      if ((s.deserializeAttachment() as SocketState | null)?.authed !== true) continue;
      try {
        s.send(payload);
      } catch {
        /* dead socket */
      }
    }
  }

  /** Push newly stored ops to every other connected, authenticated phone. */
  private broadcast(ops: Op[], except: WebSocket | null): void {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;
    const payload = JSON.stringify({ t: 'ops', ops });
    for (const ws of sockets) {
      if (ws === except) continue;
      if ((ws.deserializeAttachment() as SocketState | null)?.authed !== true) continue;
      try {
        ws.send(payload);
      } catch {
        /* a dead socket; the runtime cleans it up */
      }
    }
  }
}

const fail = (status: number, error: string) => ({ status, body: JSON.stringify({ error }) });

/** The same op with only the fields that matter for file references: the file fields and `deleted`. */
function fileFieldsOnly(op: Op): Op {
  const fields: Op['fields'] = {};
  for (const [k, v] of Object.entries(op.fields)) if (k === 'deleted' || (FILE_FIELDS as readonly string[]).includes(k)) fields[k] = v;
  return { ...op, fields };
}

/**
 * Whether a record needs a row in the file table. One that points to a file does. So does one whose
 * `deleted` was ever set: a delete can arrive before an older change that added a file, and must still
 * win over it. A record with only empty file fields (every text message has `audio: ''`) is left out;
 * forgetting it can only ever make a file look in use, never unused.
 */
const worthKeeping = (e: Entity) => e.stamps.deleted !== undefined || fileHashes(e.fields).length > 0;

function checkRequest(request: SyncRequest): Extract<SyncResult, { ok: false }> | null {
  if (!isVector(request?.vector) || !Array.isArray(request.ops)) return { ok: false, status: 400, error: 'Malformed sync request' };
  if (request.ops.length > MAX_OPS_PER_MESSAGE) return { ok: false, status: 413, error: 'Too many ops in one message' };
  for (const op of request.ops) {
    if (!isOp(op)) return { ok: false, status: 400, error: 'Malformed op' };
    if (JSON.stringify(op).length > MAX_OP_BYTES) return { ok: false, status: 413, error: 'Op too large' };
  }
  return null;
}

export async function sha256Hex(text: string | ArrayBuffer): Promise<string> {
  const data = typeof text === 'string' ? new TextEncoder().encode(text) : text;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compare two strings without leaking, through timing, how many leading characters match. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
