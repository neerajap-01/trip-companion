import { isId } from '@trek/core';
import { Hono } from 'hono';
import { archiveKey, sha256Hex, timingSafeEqual, TripRoomV2 } from './room.ts';

export { TripRoomV2 };

const MAX_SYNC_BYTES = 4_000_000;
const MAX_FILE_BYTES = 8_000_000;
// PDFs are attached documents (boarding passes, permits).
const FILE_TYPES = /^(image\/(jpeg|png|webp|gif)|application\/pdf|audio\/(webm|mp4|ogg|mpeg|aac)(;.*)?)$/;

type Vars = { keyHash: string; room: DurableObjectStub<TripRoomV2>; trip: string };
const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});

app.get('/api/health', (c) => c.json({ ok: true }));

/** Every trip route needs a well-formed trip id and the trip key as a bearer token. */
app.use('/api/trips/:trip/*', async (c, next) => {
  const trip = c.req.param('trip');
  if (!isId(trip, 22)) return c.json({ error: 'No such trip' }, 404);
  c.set('trip', trip);
  c.set('room', c.env.TRIP.get(c.env.TRIP.idFromName(trip)));
  if (c.req.path.endsWith('/ws')) return next(); // browsers cannot set headers on WebSockets; the key is the first message
  const key = bearer(c.req.header('Authorization'));
  if (!key) return c.json({ error: 'Missing trip key' }, 401);
  c.set('keyHash', await sha256Hex(key));
  return next();
});

/** Create a trip. Needs the creator key so strangers cannot use the free tier. Repeating it is harmless. */
app.post('/api/trips/:trip/create', async (c) => {
  const offered = c.req.header('X-Creator-Key') ?? '';
  if (!c.env.CREATOR_KEY || !timingSafeEqual(await sha256Hex(offered), await sha256Hex(c.env.CREATOR_KEY))) {
    return c.json({ error: 'Wrong creator key' }, 403);
  }
  const result = await c.var.room.init(c.var.keyHash);
  if (result === 'conflict') return c.json({ error: 'That trip already exists' }, 409);
  return c.json({ ok: true, created: result === 'created' }, result === 'created' ? 201 : 200);
});

/**
 * Erase a trip for good: its history, its key and its stored files. Needs both the trip key and the
 * creator key, so a member with the invite link alone cannot do it. Cannot be undone.
 * Refused (409) while anyone in the trip still owes or is owed money. `?force=1` skips that check, for
 * the person who runs the app clearing out a trip by hand (a test trip, say).
 */
app.post('/api/trips/:trip/erase', async (c) => {
  const offered = c.req.header('X-Creator-Key') ?? '';
  if (!c.env.CREATOR_KEY || !timingSafeEqual(await sha256Hex(offered), await sha256Hex(c.env.CREATOR_KEY))) {
    return c.json({ error: 'Wrong creator key' }, 403);
  }
  const result = await c.var.room.erase(c.var.keyHash, c.req.query('force') === '1');
  if (result === 'missing') return c.json({ error: 'No such trip' }, 404);
  if (result === 'denied') return c.json({ error: 'Wrong trip key' }, 401);
  if (result === 'unsettled') return c.json({ error: `This trip can't be deleted yet: ${await c.var.room.moneyOpen()}. Once everyone is settled up, it can be deleted.` }, 409);
  let files = 0;
  let cursor: string | undefined;
  do {
    const page = await c.env.FILES.list({ prefix: `trips/${c.var.trip}/`, cursor });
    if (page.objects.length > 0) await c.env.FILES.delete(page.objects.map((o) => o.key));
    files += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  // Its diaries of faults go too.
  do {
    const page = await c.env.FILES.list({ prefix: `logs/${c.var.trip}/`, cursor });
    if (page.objects.length > 0) await c.env.FILES.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return c.json({ ok: true, files });
});

/**
 * Empty a trip's group chat for good: what the messages said is wiped from the stored history and
 * their voice recordings are deleted. For the owner only: needs the creator key. Cannot be undone.
 * (Phones hide the messages once they are marked deleted in the usual way; scripts/clear-chat.ts does both.)
 */
app.post('/api/trips/:trip/redact-chat', async (c) => {
  const offered = c.req.header('X-Creator-Key') ?? '';
  if (!c.env.CREATOR_KEY || !timingSafeEqual(await sha256Hex(offered), await sha256Hex(c.env.CREATOR_KEY))) {
    return c.json({ error: 'Wrong creator key' }, 403);
  }
  const result = await c.var.room.redactChat(c.var.keyHash);
  if (result.status !== 200) return c.json({ error: result.status === 404 ? 'No such trip' : 'Wrong trip key' }, result.status);
  const keys = result.audio.filter((hash) => /^[0-9a-f]{64}$/.test(hash)).map((hash) => `trips/${c.var.trip}/${hash}`);
  if (keys.length > 0) await c.env.FILES.delete(keys);
  return c.json({ ok: true, messages: result.redacted, recordings: keys.length });
});

/**
 * Turn a short Google Maps share link (maps.app.goo.gl/…) into the full link it points to, so the app
 * can read the stops out of it. A browser cannot follow that redirect itself. Only those short-link
 * hosts are fetched, and only Google Maps addresses are followed or returned.
 */
app.post('/api/trips/:trip/expand-link', async (c) => {
  if ((await c.var.room.access(c.var.keyHash)) !== 'ok') return c.json({ error: 'Wrong trip key' }, 401);
  const body = (await c.req.json().catch(() => null)) as { url?: unknown } | null;
  const isShort = (u: URL) => u.protocol === 'https:' && (u.hostname === 'maps.app.goo.gl' || u.hostname === 'goo.gl');
  const isMaps = (u: URL) => u.protocol === 'https:' && /(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname.includes('/maps');
  let url: URL;
  try {
    url = new URL(typeof body?.url === 'string' ? body.url : '');
  } catch {
    return c.json({ error: 'Not a link' }, 400);
  }
  for (let hop = 0; hop < 5; hop++) {
    if (isMaps(url)) return c.json({ url: url.href });
    if (!isShort(url)) break;
    const res = await fetch(url.href, { redirect: 'manual' });
    const next = res.headers.get('Location');
    if (!next) break;
    url = new URL(next, url);
  }
  return c.json({ error: 'That link does not lead to Google Maps directions' }, 422);
});

/**
 * Read a web page's title and site name, so a link kept in the plan can show what it is. The page is
 * fetched once, when the link is added; the app saves the answer with the plan. Only ordinary public
 * web addresses are fetched: no bare numbers, no private or local names, and only a little of the page.
 */
app.post('/api/trips/:trip/link-preview', async (c) => {
  if ((await c.var.room.access(c.var.keyHash)) !== 'ok') return c.json({ error: 'Wrong trip key' }, 401);
  const body = (await c.req.json().catch(() => null)) as { url?: unknown } | null;
  const allowed = (u: URL) =>
    (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && (u.port === '' || u.port === '443' || u.port === '80') && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) && !/^\d+(\.\d+){3}$/.test(u.hostname) && !/(^|\.)(localhost|local|internal|lan|home|test|invalid)$/i.test(u.hostname);
  let url: URL;
  try {
    url = new URL(typeof body?.url === 'string' ? body.url : '');
  } catch {
    return c.json({ error: 'Not a link' }, 400);
  }
  const decode = (text: string) =>
    text
      .replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, code: string) => {
        const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
        const lower = code.toLowerCase();
        if (lower in named) return named[lower]!;
        const n = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
        return Number.isFinite(n) && n > 31 && n < 0x10ffff ? String.fromCodePoint(n) : whole;
      })
      .replace(/\s+/g, ' ')
      .trim();
  try {
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      if (!allowed(url)) return c.json({ error: 'That address cannot be read' }, 422);
      res = await fetch(url.href, { redirect: 'manual', headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': 'Mozilla/5.0 (compatible; link-title-reader)' }, signal: AbortSignal.timeout(6000) });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null;
      if (!next) break;
      url = new URL(next, url);
      res = null;
    }
    if (!res || !res.ok || !/html/i.test(res.headers.get('Content-Type') ?? '') || !res.body) return c.json({ title: '', site: url.hostname.replace(/^www\./, '') });
    // The title is near the top: read at most the first 150 KB and stop.
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < 150_000) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.length;
    }
    void reader.cancel().catch(() => undefined);
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) (bytes.set(chunk, at), (at += chunk.length));
    const html = new TextDecoder().decode(bytes);
    const meta = (name: string) => {
      const tag = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, 'i').exec(html)?.[0] ?? '';
      return /content=["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
    };
    const title = decode(meta('og:title') || /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] || '').slice(0, 200);
    const site = decode(meta('og:site_name')).slice(0, 80) || url.hostname.replace(/^www\./, '');
    return c.json({ title, site });
  } catch {
    return c.json({ title: '', site: url.hostname.replace(/^www\./, '') });
  }
});

// Notifications. A push carries nothing: the phone is knocked awake and then asks what happened.
app.get('/api/trips/:trip/push/key', async (c) => {
  const key = await c.var.room.pushKey(c.var.keyHash);
  return key ? c.json({ key }) : c.json({ error: 'Wrong trip key' }, 401);
});
app.post('/api/trips/:trip/push/subscribe', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { device?: unknown; member?: unknown; endpoint?: unknown } | null;
  const status = await c.var.room.pushSubscribe(c.var.keyHash, String(body?.device ?? ''), String(body?.member ?? ''), body?.endpoint, new URL(c.req.url).origin, (c.env as unknown as { ALLOW_LOCAL_PUSH?: string }).ALLOW_LOCAL_PUSH === '1');
  return c.json(status === 200 ? { ok: true } : { error: status === 401 ? 'Wrong trip key' : 'Not a usable subscription' }, status as 200 | 400 | 401);
});
app.post('/api/trips/:trip/push/unsubscribe', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { device?: unknown } | null;
  const status = await c.var.room.pushUnsubscribe(c.var.keyHash, String(body?.device ?? ''));
  return c.json(status === 200 ? { ok: true } : { error: 'Wrong trip key' }, status as 200 | 401);
});
app.get('/api/trips/:trip/push/note', async (c) => {
  const note = await c.var.room.pushNote(c.var.keyHash, c.req.query('device') ?? '');
  return note === 401 ? c.json({ error: 'Wrong trip key' }, 401) : c.json({ note });
});

/** Is this the creator key? Lets the app's owner prove it is them, for things only they may do (such as resetting someone's sign-in code). */
app.post('/api/admin/check', async (c) => {
  const offered = c.req.header('X-Creator-Key') ?? '';
  const ok = !!c.env.CREATOR_KEY && timingSafeEqual(await sha256Hex(offered), await sha256Hex(c.env.CREATOR_KEY));
  return ok ? c.json({ ok: true }) : c.json({ error: 'Wrong creator key' }, 403);
});

/**
 * Delete every file that trips have uploaded (voice messages, receipt photos). The downloadable map
 * files are kept. For the owner only: needs the creator key. Cannot be undone.
 */
app.post('/api/admin/purge-files', async (c) => {
  const offered = c.req.header('X-Creator-Key') ?? '';
  if (!c.env.CREATOR_KEY || !timingSafeEqual(await sha256Hex(offered), await sha256Hex(c.env.CREATOR_KEY))) {
    return c.json({ error: 'Wrong creator key' }, 403);
  }
  let files = 0;
  let cursor: string | undefined;
  do {
    const page = await c.env.FILES.list({ prefix: 'trips/', cursor });
    if (page.objects.length > 0) await c.env.FILES.delete(page.objects.map((o) => o.key));
    files += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return c.json({ ok: true, files });
});

// ---------------------------------------------------------------- the diary of faults
// Each device keeps a diary of things that went wrong (a link that failed, a microphone refused, an
// error) and sends it here in small pieces when it has nothing better to send. A line says what
// happened, never what anyone wrote or said. Kept for 30 days, for the owner to read when a fault
// is reported (scripts/diary.ts).

const MAX_DIARY_BYTES = 200_000;
const DIARY_DAYS = 30;

app.post('/api/trips/:trip/diary', async (c) => {
  if ((await c.var.room.access(c.var.keyHash)) !== 'ok') return c.json({ error: 'Wrong trip key' }, 401);
  const text = await c.req.text();
  if (text.length > MAX_DIARY_BYTES) return c.json({ error: 'Too large' }, 413);
  let body: { device?: unknown; agent?: unknown; lines?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return c.json({ error: 'Not a diary' }, 400);
  }
  const device = String(body.device ?? '');
  if (!/^[0-9a-zA-Z_-]{6,40}$/.test(device) || !Array.isArray(body.lines) || body.lines.length === 0 || body.lines.length > 1000) return c.json({ error: 'Not a diary' }, 400);
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  await c.env.FILES.put(`logs/${c.var.trip}/${day}/${device}-${now.getTime()}.json`, JSON.stringify({ device, agent: String(body.agent ?? '').slice(0, 200), received: now.getTime(), lines: body.lines }), {
    httpMetadata: { contentType: 'application/json' },
  });
  // Now and then, clear out days older than the keeping time.
  if (Math.random() < 0.05) {
    const cutoff = new Date(now.getTime() - DIARY_DAYS * 86_400_000).toISOString().slice(0, 10);
    const page = await c.env.FILES.list({ prefix: `logs/${c.var.trip}/`, limit: 1000 });
    const old = page.objects.filter((o) => (o.key.split('/')[2] ?? '9999') < cutoff).map((o) => o.key);
    if (old.length > 0) await c.env.FILES.delete(old);
  }
  return c.json({ ok: true }, 201);
});

/** Read a trip's diaries back. For the owner only: needs the creator key. `since` is a day, YYYY-MM-DD. */
app.get('/api/trips/:trip/diary', async (c) => {
  const offered = c.req.header('X-Creator-Key') ?? '';
  if (!c.env.CREATOR_KEY || !timingSafeEqual(await sha256Hex(offered), await sha256Hex(c.env.CREATOR_KEY))) {
    return c.json({ error: 'Wrong creator key' }, 403);
  }
  if ((await c.var.room.access(c.var.keyHash)) !== 'ok') return c.json({ error: 'Wrong trip key' }, 401);
  const since = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query('since') ?? '') ? c.req.query('since')! : '0000-00-00';
  const pieces: unknown[] = [];
  let cursor: string | undefined = c.req.query('cursor') || undefined;
  const page = await c.env.FILES.list({ prefix: `logs/${c.var.trip}/`, cursor, limit: 200 });
  for (const object of page.objects) {
    if ((object.key.split('/')[2] ?? '') < since) continue;
    const stored = await c.env.FILES.get(object.key);
    if (stored) pieces.push(await stored.json());
  }
  cursor = page.truncated ? page.cursor : undefined;
  return c.json({ pieces, cursor: cursor ?? null });
});

// ---------------------------------------------------------------- saved copies of trips
// A finished trip is saved as one file and cleared from the server (the trip's own object does that,
// two weeks after its last day). These are for the owner: make a copy of a trip now, see which
// copies exist, and download one. All need the creator key.

const isOwner = async (c: { req: { header: (name: string) => string | undefined }; env: Env }) =>
  !!c.env.CREATOR_KEY && timingSafeEqual(await sha256Hex(c.req.header('X-Creator-Key') ?? ''), await sha256Hex(c.env.CREATOR_KEY));

app.post('/api/trips/:trip/archive', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Wrong creator key' }, 403);
  // { close: true } also clears the trip from the server once the copy is safely stored: what happens by itself two weeks after the last day.
  const body = (await c.req.json().catch(() => null)) as { close?: unknown } | null;
  const made = body?.close === true ? await c.var.room.closeNow(c.var.keyHash) : await c.var.room.archiveNow(c.var.keyHash);
  if (made === 409) return c.json({ error: `This trip can't close yet: ${await c.var.room.moneyOpen()}. Once everyone is settled up, it can close.` }, 409);
  if (typeof made === 'number') return c.json({ error: made === 404 ? 'No such trip' : made === 401 ? 'Wrong trip key' : 'The copy could not be made. Try again.' }, made);
  return c.json({ ok: true, ...made }, 201);
});

app.get('/api/admin/archives', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Wrong creator key' }, 403);
  const copies: { trip: string; name: string; startDate: string; endDate: string; madeAt: string; bytes: number }[] = [];
  let cursor: string | undefined;
  do {
    const page = await c.env.FILES.list({ prefix: 'archives/', cursor, include: ['customMetadata'] });
    for (const object of page.objects) {
      const meta = object.customMetadata ?? {};
      copies.push({ trip: object.key.slice('archives/'.length).replace(/\.triparchive$/, ''), name: meta.name ?? 'Trip', startDate: meta.startDate ?? '', endDate: meta.endDate ?? '', madeAt: meta.madeAt ?? object.uploaded.toISOString(), bytes: object.size });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return c.json({ copies: copies.sort((a, b) => (a.madeAt < b.madeAt ? 1 : -1)) });
});

app.get('/api/admin/archives/:id', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Wrong creator key' }, 403);
  const id = c.req.param('id');
  if (!isId(id, 22)) return c.json({ error: 'No such copy' }, 404);
  const object = await c.env.FILES.get(archiveKey(id));
  if (!object) return c.json({ error: 'No such copy' }, 404);
  const name = (object.customMetadata?.name ?? 'trip').replace(/[^\w-]+/g, '-').toLowerCase() || 'trip';
  return new Response(object.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(object.size), 'Content-Disposition': `attachment; filename="${name}.triparchive"`, 'Cache-Control': 'private, no-store' } });
});

app.delete('/api/admin/archives/:id', async (c) => {
  if (!(await isOwner(c))) return c.json({ error: 'Wrong creator key' }, 403);
  const id = c.req.param('id');
  if (!isId(id, 22)) return c.json({ error: 'No such copy' }, 404);
  await c.env.FILES.delete(archiveKey(id));
  return c.json({ ok: true });
});

/** Check an invite link before joining. */
app.get('/api/trips/:trip/access', async (c) => {
  const access = await c.var.room.access(c.var.keyHash);
  if (access === 'missing') return c.json({ error: 'No such trip' }, 404);
  if (access === 'denied') return c.json({ error: 'Wrong trip key' }, 401);
  return c.json({ ok: true });
});

app.post('/api/trips/:trip/sync', async (c) => {
  const length = Number(c.req.header('Content-Length') ?? 0);
  if (length > MAX_SYNC_BYTES) return c.json({ error: 'Sync request too large' }, 413);
  const text = await c.req.text();
  if (text.length > MAX_SYNC_BYTES) return c.json({ error: 'Sync request too large' }, 413);
  const { status, body } = await c.var.room.sync(c.var.keyHash, text);
  return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
});

app.get('/api/trips/:trip/ws', async (c) => {
  if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'Expected a WebSocket' }, 426);
  return c.var.room.fetch(c.req.raw);
});

// ---------------------------------------------------------------- files (photos, voice clips)
// Stored by the SHA-256 of their content, so uploads are idempotent and can be verified.

app.use('/api/trips/:trip/files/:hash', async (c, next) => {
  if (!/^[0-9a-f]{64}$/.test(c.req.param('hash'))) return c.json({ error: 'Bad file id' }, 400);
  const access = await c.var.room.access(c.var.keyHash);
  if (access !== 'ok') return c.json({ error: access === 'missing' ? 'No such trip' : 'Wrong trip key' }, access === 'missing' ? 404 : 401);
  return next();
});

const fileKey = (trip: string, hash: string) => `trips/${trip}/${hash}`;

app.put('/api/trips/:trip/files/:hash', async (c) => {
  const type = c.req.header('Content-Type') ?? '';
  if (!FILE_TYPES.test(type)) return c.json({ error: 'Unsupported file type' }, 415);
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_FILE_BYTES) return c.json({ error: 'File too large' }, 413);
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) return c.json({ error: 'File too large' }, 413);
  if ((await sha256Hex(bytes)) !== c.req.param('hash')) return c.json({ error: 'File does not match its id' }, 422);
  await c.env.FILES.put(fileKey(c.var.trip, c.req.param('hash')), bytes, { httpMetadata: { contentType: type } });
  return c.json({ ok: true }, 201);
});

app.on('HEAD', '/api/trips/:trip/files/:hash', async (c) => {
  const head = await c.env.FILES.head(fileKey(c.var.trip, c.req.param('hash')));
  return new Response(null, { status: head ? 200 : 404 });
});

app.get('/api/trips/:trip/files/:hash', async (c) => {
  const object = await c.env.FILES.get(fileKey(c.var.trip, c.req.param('hash')));
  if (!object) return c.json({ error: 'No such file' }, 404);
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'Content-Length': String(object.size),
      // Content never changes for a given hash, but it is private to the trip.
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
});

// ---------------------------------------------------------------- offline map packs
// Large read-only files in R2, fetched in ranges so a download can resume after a dropped connection.

app.get('/api/trips/:trip/packs/:name', async (c) => {
  const name = c.req.param('name');
  if (!/^[a-z0-9-]{1,64}\.pmtiles$/.test(name)) return c.json({ error: 'No such map pack' }, 404);
  const access = await c.var.room.access(c.var.keyHash);
  if (access !== 'ok') return c.json({ error: access === 'missing' ? 'No such trip' : 'Wrong trip key' }, access === 'missing' ? 404 : 401);

  const range = c.req.header('Range');
  let object: R2ObjectBody | null;
  try {
    object = await c.env.FILES.get(`packs/${name}`, range ? { range: c.req.raw.headers } : undefined);
  } catch {
    return c.json({ error: 'Bad range' }, 416);
  }
  if (!object) return c.json({ error: 'No such map pack' }, 404);
  const headers = new Headers({ 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', ETag: object.httpEtag, 'Cache-Control': 'private, no-store' });
  if (object.range && 'offset' in object.range && object.range.offset !== undefined) {
    const offset = object.range.offset;
    const length = object.range.length ?? object.size - offset;
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('Content-Length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(object.body, { headers });
});

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

function bearer(header: string | undefined): string | null {
  const match = /^Bearer ([0-9a-z]{32})$/.exec(header ?? '');
  return match ? match[1]! : null;
}

export default app;
