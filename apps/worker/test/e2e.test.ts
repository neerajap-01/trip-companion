/**
 * End-to-end sync against a running Worker (default: `wrangler dev` on port 8787).
 * The "phones" are in-memory replicas from @trek/core speaking the real HTTP and WebSocket protocol.
 */
import { MemoryReplica, newDeviceId, newTripId, newTripKey, type Op, type SyncResponse } from '@trek/core';
import { describe, expect, it } from 'vitest';

const BASE = process.env.TREK_URL ?? 'http://127.0.0.1:8787';
const CREATOR_KEY = process.env.CREATOR_KEY ?? 'dev-creator-key';

const auth = (key: string) => ({ Authorization: `Bearer ${key}` });
const createTrip = (trip: string, key: string, creator = CREATOR_KEY) =>
  fetch(`${BASE}/api/trips/${trip}/create`, { method: 'POST', headers: { ...auth(key), 'X-Creator-Key': creator } });

/** One HTTP sync round, exactly as the phone does it. Returns the server's vector. */
async function httpSync(phone: MemoryReplica, trip: string, key: string, serverVector: Record<string, number> = {}) {
  let vector = serverVector;
  for (;;) {
    const res = await fetch(`${BASE}/api/trips/${trip}/sync`, {
      method: 'POST',
      headers: { ...auth(key), 'Content-Type': 'application/json' },
      body: JSON.stringify({ vector: phone.vector(), ops: phone.opsSince(vector) }),
    });
    if (!res.ok) throw new Error(`sync failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as SyncResponse;
    phone.receive(body.ops);
    vector = body.vector;
    if (!body.more) return vector;
  }
}

const state = (r: MemoryReplica) =>
  JSON.stringify([...r.entities.values()].map((e) => [e.type, e.eid, Object.entries(e.fields).sort(), e.deleted]).sort());

describe('trip access', () => {
  it('refuses to create a trip without the creator key', async () => {
    const res = await createTrip(newTripId(), newTripKey(), 'wrong');
    expect(res.status).toBe(403);
  });

  it('creates once, is repeatable with the same key, and rejects a different key', async () => {
    const trip = newTripId();
    const key = newTripKey();
    expect((await createTrip(trip, key)).status).toBe(201);
    expect((await createTrip(trip, key)).status).toBe(200);
    expect((await createTrip(trip, newTripKey())).status).toBe(409);
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status).toBe(200);
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(newTripKey()) })).status).toBe(401);
    expect((await fetch(`${BASE}/api/trips/${newTripId()}/access`, { headers: auth(key) })).status).toBe(404);
    expect((await fetch(`${BASE}/api/trips/${trip}/access`)).status).toBe(401);
    expect((await fetch(`${BASE}/api/trips/not-a-trip/access`, { headers: auth(key) })).status).toBe(404);
  });
});

describe('sync over HTTP', () => {
  it('two phones edit offline, sync in either order, and end up identical', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    let now = Date.UTC(2026, 11, 8, 6);
    const a = new MemoryReplica(newDeviceId(), () => now);
    const b = new MemoryReplica(newDeviceId(), () => now);

    a.commit('expense', 'dalbhat', { title: 'Dal bhat', amount: 90000, currency: 'NPR' });
    await httpSync(a, trip, key);
    await httpSync(b, trip, key);
    expect(b.get('expense', 'dalbhat')?.fields.title).toBe('Dal bhat');

    // Both go offline and change the same expense, plus one new thing each.
    now += 60_000;
    a.commit('expense', 'dalbhat', { title: 'Dal bhat x3' });
    a.commit('stop', 'bamboo', { title: 'Bamboo', date: '2026-12-08' });
    now += 60_000;
    b.commit('expense', 'dalbhat', { amount: 95000 });
    b.commit('checkin', 'c1', { headache: 1 });

    await httpSync(b, trip, key); // b reaches Wi-Fi first
    await httpSync(a, trip, key);
    await httpSync(b, trip, key);
    expect(state(a)).toBe(state(b));
    expect(a.get('expense', 'dalbhat')?.fields).toMatchObject({ title: 'Dal bhat x3', amount: 95000 });
    expect(a.list('stop')).toHaveLength(1);
    expect(a.list('checkin')).toHaveLength(1);
  });

  it('is idempotent: re-sending everything changes nothing', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const a = new MemoryReplica(newDeviceId());
    for (let i = 0; i < 20; i++) a.commit('expense', `e${i}`, { amount: i + 1 });
    const v1 = await httpSync(a, trip, key);
    const v2 = await httpSync(a, trip, key, {}); // resend the lot
    expect(v2).toEqual(v1);
    const fresh = new MemoryReplica(newDeviceId());
    await httpSync(fresh, trip, key);
    expect(fresh.list('expense')).toHaveLength(20);
  });

  it('a new phone downloads a long history in pages', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const a = new MemoryReplica(newDeviceId());
    for (let i = 0; i < 4500; i++) a.commit('note', `n${i % 300}`, { text: `entry ${i}`, pad: 'x'.repeat(200) });
    await httpSync(a, trip, key);
    const fresh = new MemoryReplica(newDeviceId());
    await httpSync(fresh, trip, key);
    expect(fresh.vector()).toEqual(a.vector());
    expect(state(fresh)).toBe(state(a));
  }, 60_000);

  it('rejects malformed ops and wrong keys without storing anything', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const post = (body: unknown, k = key) =>
      fetch(`${BASE}/api/trips/${trip}/sync`, { method: 'POST', headers: { ...auth(k), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post({ vector: {}, ops: [{ nope: true }] })).status).toBe(400);
    expect((await post({ vector: 'x', ops: [] })).status).toBe(400);
    expect((await post({ vector: {}, ops: [] }, newTripKey())).status).toBe(401);
    const good = new MemoryReplica(newDeviceId()).commit('expense', 'e', { a: 1 });
    expect((await post({ vector: {}, ops: [{ ...good, fields: { big: 'x'.repeat(70_000) } }] })).status).toBe(413);
    const res = (await (await post({ vector: {}, ops: [] })).json()) as SyncResponse;
    expect(res.vector).toEqual({});
  });

  it('holds back an op that arrives out of sequence instead of leaving a hole', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const a = new MemoryReplica(newDeviceId());
    const [first, second] = [a.commit('x', '1', {}), a.commit('x', '2', {})];
    const post = async (ops: Op[]) =>
      (await (await fetch(`${BASE}/api/trips/${trip}/sync`, { method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' }, body: JSON.stringify({ vector: a.vector(), ops }) })).json()) as SyncResponse;
    expect((await post([second])).vector).toEqual({});
    expect((await post([first, second])).vector).toEqual({ [a.device]: 2 });
  });
});

describe('live updates over WebSocket', () => {
  const open = (trip: string, key: string | null) =>
    new Promise<{ ws: WebSocket; messages: any[]; next: (t: string) => Promise<any> }>((resolve, reject) => {
      const ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/trips/${trip}/ws`);
      const messages: any[] = [];
      const waiters: { t: string; done: (m: any) => void }[] = [];
      ws.onmessage = (event) => {
        const message = JSON.parse(String(event.data));
        const i = waiters.findIndex((w) => w.t === message.t);
        if (i >= 0) waiters.splice(i, 1)[0]!.done(message);
        else messages.push(message);
      };
      const next = (t: string) =>
        new Promise<any>((done) => {
          const i = messages.findIndex((m) => m.t === t);
          if (i >= 0) done(messages.splice(i, 1)[0]);
          else waiters.push({ t, done });
        });
      ws.onopen = () => {
        if (key) ws.send(JSON.stringify({ t: 'auth', key }));
        resolve({ ws, messages, next });
      };
      ws.onerror = () => reject(new Error('websocket error'));
    });

  it('pushes one phone\'s change to the other within moments', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const a = new MemoryReplica(newDeviceId());
    const b = new MemoryReplica(newDeviceId());
    const sa = await open(trip, key);
    const sb = await open(trip, key);
    await sa.next('ready');
    await sb.next('ready');

    const op = a.commit('message', 'm1', { text: 'Reached Bamboo' });
    sa.ws.send(JSON.stringify({ t: 'sync', vector: a.vector(), ops: [op] }));
    const pushed = await sb.next('ops');
    b.receive(pushed.ops);
    expect(b.get('message', 'm1')?.fields.text).toBe('Reached Bamboo');
    const reply = await sa.next('sync');
    expect(reply.vector).toEqual({ [a.device]: 1 });
    expect(reply.ops).toEqual([]); // the sender is not sent its own op back

    // A change made over HTTP also reaches live sockets.
    const c = new MemoryReplica(newDeviceId());
    c.commit('message', 'm2', { text: 'On my way' });
    await httpSync(c, trip, key);
    expect((await sa.next('ops')).ops[0].eid).toBe('m2');
    expect((await sb.next('ops')).ops[0].eid).toBe('m2');
    sa.ws.close();
    sb.ws.close();
  });

  it('answers ping, and closes sockets that use a wrong key or skip authentication', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const closed = (ws: WebSocket) => new Promise<number>((resolve) => (ws.onclose = (e) => resolve(e.code)));

    const bad = await open(trip, newTripKey());
    expect(await closed(bad.ws)).toBe(4401);

    const silent = await open(trip, null);
    silent.ws.send(JSON.stringify({ t: 'sync', vector: {}, ops: [] }));
    expect(await closed(silent.ws)).toBe(4401);

    const good = await open(trip, key);
    await good.next('ready');
    const pong = new Promise<string>((resolve) => good.ws.addEventListener('message', (e) => String(e.data) === 'pong' && resolve('pong')));
    good.ws.onmessage = null;
    good.ws.send('ping');
    expect(await pong).toBe('pong');
    good.ws.close();
  });
});

describe('files', () => {
  const sha = async (bytes: Uint8Array) =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

  it('stores a file by its hash and serves it only with the trip key', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const bytes = new TextEncoder().encode('pretend this is a voice clip ' + Math.random());
    const hash = await sha(bytes);
    const url = `${BASE}/api/trips/${trip}/files/${hash}`;

    expect((await fetch(url, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'audio/webm;codecs=opus' }, body: bytes })).status).toBe(201);
    expect((await fetch(url, { method: 'HEAD', headers: auth(key) })).status).toBe(200);
    const got = await fetch(url, { headers: auth(key) });
    expect(got.status).toBe(200);
    expect(got.headers.get('Content-Type')).toContain('audio/webm');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);

    expect((await fetch(url, { headers: auth(newTripKey()) })).status).toBe(401);
    expect((await fetch(url)).status).toBe(401);
    const wrongHash = `${BASE}/api/trips/${trip}/files/${'0'.repeat(64)}`;
    expect((await fetch(wrongHash, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'image/jpeg' }, body: bytes })).status).toBe(422);
    expect((await fetch(url, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'text/html' }, body: bytes })).status).toBe(415);
    // A moving picture (a small GIF) is a kind of file the trip may hold.
    const gif = new TextEncoder().encode('GIF89a pretend ' + Math.random());
    expect((await fetch(`${BASE}/api/trips/${trip}/files/${await sha(gif)}`, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'image/gif' }, body: gif })).status).toBe(201);
    expect((await fetch(wrongHash, { headers: auth(key) })).status).toBe(404);
  });

  it('erases a trip for good, but only with the creator key', async () => {
    const trip = newTripId();
    const key = newTripKey();
    expect((await createTrip(trip, key)).status).toBe(201);
    const phone = new MemoryReplica(newDeviceId());
    phone.commit('stop', 's1', { title: 'Tea' });
    await httpSync(phone, trip, key);
    const bytes = new TextEncoder().encode('a photo');
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const file = `${BASE}/api/trips/${trip}/files/${hash}`;
    expect((await fetch(file, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'image/jpeg' }, body: bytes })).status).toBe(201);

    const erase = (creator: string, tripKey = key) => fetch(`${BASE}/api/trips/${trip}/erase`, { method: 'POST', headers: { ...auth(tripKey), 'X-Creator-Key': creator } });
    expect((await erase('wrong')).status).toBe(403);
    expect((await erase(CREATOR_KEY, newTripKey())).status).toBe(401);
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status).toBe(200);

    const done = await erase(CREATOR_KEY);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, files: 1 });
    // Gone: the link no longer opens anything, and nothing is left to download.
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status).toBe(404);
    expect((await erase(CREATOR_KEY)).status).toBe(404);
    // The same id can be created afresh and starts empty.
    expect((await createTrip(trip, key)).status).toBe(201);
    expect((await fetch(file, { headers: auth(key) })).status).toBe(404);
    const fresh = new MemoryReplica(newDeviceId());
    await httpSync(fresh, trip, key);
    expect(fresh.allOps().length).toBe(0);
  });
});

describe('files nothing uses any more', () => {
  const sha = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const fileUrl = (trip: string, hash: string) => `${BASE}/api/trips/${trip}/files/${hash}`;
  /** Upload a made-up file and return its hash. */
  async function upload(trip: string, key: string, label: string, type = 'application/pdf') {
    const bytes = new TextEncoder().encode(`%PDF-1.4 ${label} ${Math.random()}`);
    const hash = await sha(bytes);
    expect((await fetch(fileUrl(trip, hash), { method: 'PUT', headers: { ...auth(key), 'Content-Type': type }, body: bytes })).status).toBe(201);
    return hash;
  }
  /** The clean-up runs just after the sync reply, so this asks a few times for up to about 3 seconds. */
  async function statusSoon(trip: string, key: string, hash: string, want: number) {
    const until = Date.now() + 3000;
    for (;;) {
      const status = (await fetch(fileUrl(trip, hash), { headers: auth(key) })).status;
      if (status === want || Date.now() > until) return status;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const status = async (trip: string, key: string, hash: string) => (await fetch(fileUrl(trip, hash), { headers: auth(key) })).status;
  const page = (hash: string, name: string) => ({ hash, name, type: 'application/pdf', size: 10 });

  it('deleting a shared document deletes its file from the server', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const pass = await upload(trip, key, 'a boarding pass');
    const phone = new MemoryReplica(newDeviceId());
    phone.commit('doc', 'd1', { title: 'Boarding pass', kind: 'boarding', member: 'm1', taskId: 'flights', files: [page(pass, 'pass.pdf')] });
    const v = await httpSync(phone, trip, key);
    expect(await status(trip, key, pass)).toBe(200);

    phone.commit('doc', 'd1', { deleted: true });
    await httpSync(phone, trip, key, v);
    expect(await statusSoon(trip, key, pass, 404)).toBe(404);
  });

  it('a file two records use stays until both are gone', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const shared = await upload(trip, key, 'a hotel booking', 'image/jpeg');
    const other = await upload(trip, key, 'another document');
    const phone = new MemoryReplica(newDeviceId());
    phone.commit('doc', 'd1', { title: 'Hotel', kind: 'booking', member: 'm1', files: [page(shared, 'hotel.jpg')] });
    phone.commit('expense', 'e1', { title: 'Hotel', amount: 500000, currency: 'NPR', receipt: shared });
    phone.commit('doc', 'd2', { title: 'Other', kind: 'other', member: 'm1', files: [page(other, 'other.pdf')] });
    let v = await httpSync(phone, trip, key);

    // Both documents go in one sync. Once the other one's file is gone the clean-up has run, and the
    // file the expense still uses is still there.
    phone.commit('doc', 'd1', { deleted: true });
    phone.commit('doc', 'd2', { deleted: true });
    v = await httpSync(phone, trip, key, v);
    expect(await statusSoon(trip, key, other, 404)).toBe(404);
    expect(await status(trip, key, shared)).toBe(200);

    // Now the expense goes too, and nothing uses the file.
    phone.commit('expense', 'e1', { deleted: true });
    await httpSync(phone, trip, key, v);
    expect(await statusSoon(trip, key, shared, 404)).toBe(404);
  });

  it('taking one page off a document deletes only that page', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const front = await upload(trip, key, 'permit, front');
    const back = await upload(trip, key, 'permit, back');
    const phone = new MemoryReplica(newDeviceId());
    phone.commit('doc', 'd1', { title: 'Permit', kind: 'permit', member: 'm1', files: [page(front, 'front.pdf'), page(back, 'back.pdf')] });
    const v = await httpSync(phone, trip, key);

    phone.commit('doc', 'd1', { files: [page(front, 'front.pdf')] });
    await httpSync(phone, trip, key, v);
    expect(await statusSoon(trip, key, back, 404)).toBe(404);
    expect(await status(trip, key, front)).toBe(200);
    // The document itself is untouched and still points to its first page.
    const fresh = new MemoryReplica(newDeviceId());
    await httpSync(fresh, trip, key);
    expect(fresh.get('doc', 'd1')?.fields.files).toEqual([page(front, 'front.pdf')]);
  });
});

describe('the diary of faults', () => {
  it('takes a device\'s diary with the trip key, and gives it back only to the owner', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const device = newDeviceId();
    const send = (body: unknown, k = key) => fetch(`${BASE}/api/trips/${trip}/diary`, { method: 'POST', headers: { ...auth(k), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const lines = [{ at: Date.now(), area: 'nearby', event: 'qr-link-timed-out', data: { hidden: true } }];
    expect((await send({ device, agent: 'test', lines }, newTripKey())).status).toBe(401);
    expect((await send({ device, lines: [] })).status).toBe(400);
    expect((await send({ device: '../x', lines })).status).toBe(400);
    expect((await send({ device, agent: 'test', lines })).status).toBe(201);

    const read = (creator: string) => fetch(`${BASE}/api/trips/${trip}/diary`, { headers: { ...auth(key), 'X-Creator-Key': creator } });
    expect((await read('wrong')).status).toBe(403);
    const body = (await (await read(CREATOR_KEY)).json()) as { pieces: { device: string; lines: { event: string }[] }[] };
    expect(body.pieces).toHaveLength(1);
    expect(body.pieces[0]!.device).toBe(device);
    expect(body.pieces[0]!.lines[0]!.event).toBe('qr-link-timed-out');

    // Deleting the trip deletes its diaries.
    await fetch(`${BASE}/api/trips/${trip}/erase`, { method: 'POST', headers: { ...auth(key), 'X-Creator-Key': CREATOR_KEY } });
    await createTrip(trip, key);
    expect(((await (await read(CREATOR_KEY)).json()) as { pieces: unknown[] }).pieces).toHaveLength(0);
  });
});

describe('reading a link\'s title for the plan', () => {
  it('needs the trip key, and refuses addresses that are not ordinary public web pages', async () => {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const ask = (url: unknown, k = key) => fetch(`${BASE}/api/trips/${trip}/link-preview`, { method: 'POST', headers: { ...auth(k), 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    expect((await ask('https://example.com', newTripKey())).status).toBe(401);
    expect((await ask('not a link')).status).toBe(400);
    for (const bad of ['http://127.0.0.1/', 'http://localhost/admin', 'http://10.0.0.1/', 'http://router.local/', 'ftp://example.com/', 'https://user:pw@example.com/', 'https://example.com:8443/', 'http://169.254.169.254/latest/meta-data/']) {
      expect((await ask(bad)).status, bad).toBe(422);
    }
  });
});

describe('a saved copy of a trip', () => {
  const sha = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const owner = { 'X-Creator-Key': CREATOR_KEY };

  /** Take a saved copy apart: its description, and the files that follow it. */
  function read(buffer: ArrayBuffer) {
    const bytes = new Uint8Array(buffer);
    expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe('TRIPARC1');
    const length = new DataView(buffer).getUint32(8);
    const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length))) as {
      format: string;
      version: number;
      trip: { id: string; name: string; startDate: string; endDate: string };
      ops: Op[];
      files: { hash: string; type: string; size: number }[];
    };
    let at = 12 + length;
    const files = new Map<string, Uint8Array>();
    for (const file of manifest.files) {
      files.set(file.hash, bytes.subarray(at, at + file.size));
      at += file.size;
    }
    expect(at).toBe(bytes.length); // nothing missing, nothing extra
    return { manifest, files };
  }

  async function tripWithEverything() {
    const trip = newTripId();
    const key = newTripKey();
    await createTrip(trip, key);
    const voice = new TextEncoder().encode('a voice message ' + Math.random());
    const photo = new TextEncoder().encode('a receipt photo ' + Math.random());
    const clip = new TextEncoder().encode('GIF89a a moving picture ' + Math.random());
    const clipHash = await sha(clip);
    expect((await fetch(`${BASE}/api/trips/${trip}/files/${clipHash}`, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'image/gif' }, body: clip })).status).toBe(201);
    const stray = new TextEncoder().encode('a file nothing points to ' + Math.random());
    const [voiceHash, photoHash, strayHash] = [await sha(voice), await sha(photo), await sha(stray)];
    for (const [hash, body, type] of [[voiceHash, voice, 'audio/webm'], [photoHash, photo, 'image/jpeg'], [strayHash, stray, 'image/jpeg']] as const)
      expect((await fetch(`${BASE}/api/trips/${trip}/files/${hash}`, { method: 'PUT', headers: { ...auth(key), 'Content-Type': type }, body })).status).toBe(201);
    // An attached document (a PDF boarding pass), and one that was attached and then deleted.
    const pdf = new TextEncoder().encode('%PDF-1.4 a boarding pass ' + Math.random());
    const oldDoc = new TextEncoder().encode('%PDF-1.4 a deleted document ' + Math.random());
    // And one shared with the group but on an item of Asha's own list (t3 below): it goes where its item goes.
    const ownDoc = new TextEncoder().encode('%PDF-1.4 a file on her own item ' + Math.random());
    const [pdfHash, oldDocHash, ownDocHash] = [await sha(pdf), await sha(oldDoc), await sha(ownDoc)];
    for (const [hash, body] of [[pdfHash, pdf], [oldDocHash, oldDoc], [ownDocHash, ownDoc]] as const)
      expect((await fetch(`${BASE}/api/trips/${trip}/files/${hash}`, { method: 'PUT', headers: { ...auth(key), 'Content-Type': 'application/pdf' }, body })).status).toBe(201);

    const phone = new MemoryReplica(newDeviceId());
    phone.commit('trip', 'trip', { name: 'Goa weekend', startDate: '2026-10-01', endDate: '2026-10-04' });
    phone.commit('member', 'm1', { name: 'Asha', pinSalt: 'abc', pinHash: 'def', clip: clipHash });
    phone.commit('member', 'm1', { pinHash: 'changed' }); // a change that is only about the code
    phone.commit('stop', 's1', { title: 'Beach at four' });
    phone.commit('stop', 's2', { title: 'A surprise for Bala', owner: 'm1' }); // kept to herself
    phone.commit('task', 't1', { title: 'Buy the cake', stopId: 's2' });
    // The group's packing list, and items on Asha's own lists: those are hers alone, so the copy leaves out
    // every change to them. One was the group's at first and was moved to her list later; that counts as hers.
    phone.commit('task', 't2', { title: 'Sun cream', list: 'packing', assignee: '', done: false });
    phone.commit('task', 't2', { done: true });
    phone.commit('task', 't3', { title: 'My own passport copy', list: 'documents', assignee: 'm1', done: false });
    phone.commit('task', 't3', { title: 'Passport copy, Asha' });
    phone.commit('task', 't4', { title: 'Write the trip diary', list: 'todo', assignee: '', done: false });
    phone.commit('task', 't4', { assignee: 'm1' });
    phone.commit('message', 'x1', { text: 'On my way', audio: voiceHash });
    phone.commit('expense', 'e1', { title: 'Lunch', receipt: photoHash });
    // Shared with the group, on the group's "Flight tickets" item (the item is the id it points to).
    phone.commit('doc', 'd1', { title: 'Boarding pass, Asha', kind: 'boarding', member: 'm1', taskId: 'flight-tickets', files: [{ hash: pdfHash, name: 'pass.pdf', type: 'application/pdf', size: pdf.length }] });
    phone.commit('doc', 'd2', { title: 'Old ticket', kind: 'ticket', member: 'm1', files: [{ hash: oldDocHash, name: 'old.pdf', type: 'application/pdf', size: oldDoc.length }] });
    phone.commit('doc', 'd2', { deleted: true });
    phone.commit('doc', 'd3', { title: 'Her own scan', kind: 'other', member: 'm1', taskId: 't3', files: [{ hash: ownDocHash, name: 'own.pdf', type: 'application/pdf', size: ownDoc.length }] });
    phone.commit('seen', 'm1', { at: 1 });
    phone.commit('nudge', 'm1-m2', { at: 1 });
    await httpSync(phone, trip, key);
    return { trip, key, voice, photo, voiceHash, photoHash, strayHash, clip, clipHash, pdf, pdfHash, oldDocHash, ownDocHash };
  }

  it('is made only for the owner, holds the shared trip and its files, and leaves out what was private', async () => {
    const { trip, key, voice, photo, voiceHash, photoHash, strayHash, clip, clipHash, pdf, pdfHash, oldDocHash, ownDocHash } = await tripWithEverything();
    const make = (headers: Record<string, string>) => fetch(`${BASE}/api/trips/${trip}/archive`, { method: 'POST', headers });
    expect((await make(auth(key))).status).toBe(403);
    expect((await make({ ...auth(key), 'X-Creator-Key': 'wrong' })).status).toBe(403);
    expect((await make({ ...auth(newTripKey()), ...owner })).status).toBe(401);
    const made = await make({ ...auth(key), ...owner });
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ ok: true, name: 'Goa weekend', files: 4 });

    // The list and the download are the owner's alone.
    expect((await fetch(`${BASE}/api/admin/archives`)).status).toBe(403);
    expect((await fetch(`${BASE}/api/admin/archives/${trip}`, { headers: auth(key) })).status).toBe(403);
    const list = (await (await fetch(`${BASE}/api/admin/archives`, { headers: owner })).json()) as { copies: { trip: string; name: string; endDate: string; bytes: number }[] };
    const listed = list.copies.find((c) => c.trip === trip);
    expect(listed).toMatchObject({ name: 'Goa weekend', endDate: '2026-10-04' });

    const got = await fetch(`${BASE}/api/admin/archives/${trip}`, { headers: owner });
    expect(got.status).toBe(200);
    expect(got.headers.get('Content-Disposition')).toContain('goa-weekend.triparchive');
    const buffer = await got.arrayBuffer();
    expect(buffer.byteLength).toBe(listed!.bytes);
    const { manifest, files } = read(buffer);
    expect(manifest).toMatchObject({ format: 'trip-archive', version: 1, trip: { id: trip, name: 'Goa weekend', startDate: '2026-10-01', endDate: '2026-10-04' } });

    // What everyone shared is all there...
    const kinds = manifest.ops.map((op) => `${op.type}:${op.eid}`);
    for (const kept of ['trip:trip', 'member:m1', 'stop:s1', 'message:x1', 'expense:e1', 'doc:d1', 'task:t2']) expect(kinds).toContain(kept);
    // ...a private plan and its to-do are not, nor items on someone's own list, nor the app's own bookkeeping, nor anyone's account code.
    for (const dropped of ['stop:s2', 'task:t1', 'task:t3', 'task:t4', 'seen:m1', 'nudge:m1-m2']) expect(kinds).not.toContain(dropped);
    expect(JSON.stringify(manifest.ops)).not.toMatch(/pinHash|pinSalt|A surprise for Bala|Buy the cake|passport copy|Passport copy|trip diary/);
    expect(manifest.ops.filter((op) => op.type === 'member')).toHaveLength(1);
    expect(manifest.ops.filter((op) => op.type === 'task')).toHaveLength(2); // both changes to the group's item
    // The voice message and the photo are inside, byte for byte; the file nothing points to is not.
    expect(files.get(voiceHash)).toEqual(voice);
    expect(files.get(photoHash)).toEqual(photo);
    expect(files.get(clipHash)).toEqual(clip); // someone's moving picture travels with the trip too
    expect(files.has(strayHash)).toBe(false);
    expect(manifest.files.find((f) => f.hash === voiceHash)?.type).toContain('audio/webm');
    // An attached document's PDF goes with the trip; the page of a deleted document does not.
    expect(files.get(pdfHash)).toEqual(pdf);
    expect(manifest.files.find((f) => f.hash === pdfHash)?.type).toBe('application/pdf');
    expect(files.has(oldDocHash)).toBe(false);
    // It still says which item it is on, so it shows under that item in the saved copy.
    expect(manifest.ops.find((op) => op.type === 'doc' && op.eid === 'd1')?.fields.taskId).toBe('flight-tickets');
    // A file on an item of someone's own list is left out with that item: its record and its page.
    expect(kinds).not.toContain('doc:d3');
    expect(files.has(ownDocHash)).toBe(false);

    // Making a copy changes nothing about the trip itself.
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status).toBe(200);
    const fresh = new MemoryReplica(newDeviceId());
    await httpSync(fresh, trip, key);
    expect(fresh.allOps().length).toBe(20);

    // The owner can delete a copy; then it is gone from the list.
    expect((await fetch(`${BASE}/api/admin/archives/${trip}`, { method: 'DELETE', headers: auth(key) })).status).toBe(403);
    expect((await fetch(`${BASE}/api/admin/archives/${trip}`, { method: 'DELETE', headers: owner })).status).toBe(200);
    expect((await fetch(`${BASE}/api/admin/archives/${trip}`, { headers: owner })).status).toBe(404);
  });

  it('closing a trip saves the copy first, then clears everything else about the trip', async () => {
    const { trip, key, voice, voiceHash, strayHash } = await tripWithEverything();
    await fetch(`${BASE}/api/trips/${trip}/diary`, { method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' }, body: JSON.stringify({ device: newDeviceId(), lines: [{ at: Date.now(), area: 'test', event: 'x' }] }) });
    const diary = async () => ((await (await fetch(`${BASE}/api/trips/${trip}/diary`, { headers: { ...auth(key), ...owner } })).json()) as { pieces: unknown[] }).pieces.length;
    expect(await diary()).toBe(1);
    const close = (headers: Record<string, string>) => fetch(`${BASE}/api/trips/${trip}/archive`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ close: true }) });
    expect((await close(auth(key))).status).toBe(403);
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status).toBe(200);

    expect((await close({ ...auth(key), ...owner })).status).toBe(201);
    // The trip is gone from the server: the link opens nothing, its files are deleted.
    expect((await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status).toBe(404);
    expect((await close({ ...auth(key), ...owner })).status).toBe(404);
    await createTrip(trip, key); // the same address made afresh would show any file that was left behind
    for (const hash of [voiceHash, strayHash]) expect((await fetch(`${BASE}/api/trips/${trip}/files/${hash}`, { headers: auth(key) })).status).toBe(404);
    expect(await diary()).toBe(0);
    const empty = new MemoryReplica(newDeviceId());
    await httpSync(empty, trip, key);
    expect(empty.allOps().length).toBe(0);

    // The one file that is kept still has all of it.
    const got = await fetch(`${BASE}/api/admin/archives/${trip}`, { headers: owner });
    expect(got.status).toBe(200);
    const { manifest, files } = read(await got.arrayBuffer());
    expect(manifest.trip.name).toBe('Goa weekend');
    expect(files.get(voiceHash)).toEqual(voice);
    await fetch(`${BASE}/api/admin/archives/${trip}`, { method: 'DELETE', headers: owner });
  });
});

describe('money still owed', () => {
  const owner = { 'X-Creator-Key': CREATOR_KEY };
  /** A finished trip where Asha paid 2,400 INR for lunch for two: Bala owes her 1,200 INR. */
  async function tripWithDebt() {
    const trip = newTripId();
    const key = newTripKey();
    expect((await createTrip(trip, key)).status).toBe(201);
    const phone = new MemoryReplica(newDeviceId());
    phone.commit('trip', 'trip', { name: 'Goa weekend', startDate: '2026-10-01', endDate: '2026-10-04', baseCurrency: 'INR' });
    phone.commit('member', 'a', { name: 'Asha' });
    phone.commit('member', 'b', { name: 'Bala' });
    phone.commit('expense', 'e1', { title: 'Lunch', amount: 240_000, currency: 'INR', toBase: 1, paidBy: 'a', split: { mode: 'equal', among: ['a', 'b'] }, date: '2026-10-02' });
    await httpSync(phone, trip, key);
    return { trip, key, phone };
  }
  const close = (trip: string, key: string) => fetch(`${BASE}/api/trips/${trip}/archive`, { method: 'POST', headers: { ...auth(key), ...owner, 'Content-Type': 'application/json' }, body: JSON.stringify({ close: true }) });
  const erase = (trip: string, key: string, force = false) => fetch(`${BASE}/api/trips/${trip}/erase${force ? '?force=1' : ''}`, { method: 'POST', headers: { ...auth(key), ...owner } });
  const exists = async (trip: string, key: string) => (await fetch(`${BASE}/api/trips/${trip}/access`, { headers: auth(key) })).status === 200;

  it('keeps the trip from closing or being deleted until everyone is settled up', async () => {
    const { trip, key, phone } = await tripWithDebt();
    const closing = await close(trip, key);
    expect(closing.status).toBe(409);
    expect(((await closing.json()) as { error: string }).error).toBe("This trip can't close yet: Bala still owes 1,200 INR. Once everyone is settled up, it can close.");
    const erasing = await erase(trip, key);
    expect(erasing.status).toBe(409);
    expect(((await erasing.json()) as { error: string }).error).toBe("This trip can't be deleted yet: Bala still owes 1,200 INR. Once everyone is settled up, it can be deleted.");
    expect(await exists(trip, key)).toBe(true);

    // Bala pays Asha back (a few paise short: rounding counts as settled). Now it can close.
    phone.commit('transfer', 'p1', { from: 'b', to: 'a', amount: 119_950, currency: 'INR', toBase: 1, kind: 'settle', date: '2026-10-05' });
    await httpSync(phone, trip, key);
    expect((await close(trip, key)).status).toBe(201);
    expect(await exists(trip, key)).toBe(false);
    await fetch(`${BASE}/api/admin/archives/${trip}`, { method: 'DELETE', headers: owner });
  });

  it('lets the person who runs the app clear out a trip by hand, money or not', async () => {
    const { trip, key } = await tripWithDebt();
    expect((await erase(trip, key, true)).status).toBe(200);
    expect(await exists(trip, key)).toBe(false);
  });
});
