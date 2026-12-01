/**
 * Notifications, against a running Worker (`wrangler dev` on port 8787). The "push service" is a
 * small server started here, so every knock the Worker sends can be counted and inspected.
 */
import { MemoryReplica, newDeviceId, newEntityId, newTripId, newTripKey, type Json, type SyncResponse } from '@trek/core';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BASE = process.env.TREK_URL ?? 'http://127.0.0.1:8787';
const CREATOR_KEY = process.env.CREATOR_KEY ?? 'dev-creator-key';
const json = (key: string) => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' });

interface Knocked {
  path: string;
  authorization: string;
  ttl: string;
  topic: string;
  urgency: string;
  bytes: number;
}
const knocks: Knocked[] = [];
let service: Server;
let port = 0;
beforeAll(async () => {
  service = createServer((req, res) => {
    let bytes = 0;
    req.on('data', (chunk: Buffer) => (bytes += chunk.length));
    req.on('end', () => {
      knocks.push({ path: req.url ?? '', authorization: String(req.headers.authorization), ttl: String(req.headers.ttl), topic: String(req.headers.topic), urgency: String(req.headers.urgency), bytes });
      res.writeHead(req.url?.includes('gone') ? 410 : 201).end();
    });
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  port = (service.address() as { port: number }).port;
});
afterAll(() => service.close());

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const knocksFor = (who: string) => knocks.filter((k) => k.path.endsWith(`/${who}`));

/** A trip with two people, Asha and Bala, each on one phone. */
async function setUp() {
  const trip = newTripId();
  const key = newTripKey();
  await fetch(`${BASE}/api/trips/${trip}/create`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'X-Creator-Key': CREATOR_KEY } });
  const tag = trip.slice(0, 6);
  const person = (name: string) => {
    const device = newDeviceId();
    const replica = new MemoryReplica(device);
    const member = newEntityId();
    let vector: Record<string, number> = {};
    const send = async (type: string, eid: string, fields: Record<string, Json>) => {
      replica.commit(type, eid, fields);
      const res = await fetch(`${BASE}/api/trips/${trip}/sync`, { method: 'POST', headers: json(key), body: JSON.stringify({ vector: replica.vector(), ops: replica.opsSince(vector) }) });
      const body = (await res.json()) as SyncResponse;
      replica.receive(body.ops);
      vector = body.vector;
    };
    const who = `${tag}-${name}`;
    const subscribe = (endpoint = `http://127.0.0.1:${port}/push/${who}`) => fetch(`${BASE}/api/trips/${trip}/push/subscribe`, { method: 'POST', headers: json(key), body: JSON.stringify({ device, member, endpoint }) });
    const note = async () => ((await (await fetch(`${BASE}/api/trips/${trip}/push/note?device=${device}`, { headers: json(key) })).json()) as { note: { title: string; body: string; tag: string; url: string } | null }).note;
    return { name, device, member, send, subscribe, note, who };
  };
  const asha = person('asha');
  const bala = person('bala');
  await asha.send('member', asha.member, { name: 'Asha' });
  await bala.send('member', bala.member, { name: 'Bala' });
  const say = (from: typeof asha, text: string) => from.send('message', newEntityId(), { member: from.member, at: Date.now(), text });
  return { trip, key, asha, bala, say, person };
}

describe('notifications', () => {
  it('needs the trip key, and only accepts real push services', async () => {
    const { trip, key, bala } = await setUp();
    expect((await fetch(`${BASE}/api/trips/${trip}/push/key`, { headers: json(newTripKey()) })).status).toBe(401);
    const publicKey = ((await (await fetch(`${BASE}/api/trips/${trip}/push/key`, { headers: json(key) })).json()) as { key: string }).key;
    expect(publicKey).toMatch(/^[A-Za-z0-9_-]{86,88}$/);
    expect((await bala.subscribe('https://somewhere-else.example/collect')).status).toBe(400);
    expect((await bala.subscribe()).status).toBe(200);
  });

  it('knocks on the others for a message, says who and what, and never on the sender', async () => {
    const { asha, bala, say } = await setUp();
    await asha.subscribe();
    await bala.subscribe();
    await say(asha, 'Reached the tea house');
    await wait(400);
    expect(knocksFor(asha.who)).toHaveLength(0);
    const got = knocksFor(bala.who);
    expect(got).toHaveLength(1);
    // The knock itself carries nothing; it is signed, and marked so repeats replace each other.
    expect(got[0]).toMatchObject({ bytes: 0, topic: 'chat' });
    expect(got[0]!.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    expect(await bala.note()).toMatchObject({ title: 'Asha', body: 'Reached the tea house', tag: 'chat', url: '/talk' });
    expect(await bala.note()).toBeNull(); // handed out once
  });

  it('a nudge knocks on the one person it is for, and nobody else', async () => {
    const { asha, bala, person } = await setUp();
    const chitra = person('chitra');
    await chitra.send('member', chitra.member, { name: 'Chitra' });
    await asha.subscribe();
    await bala.subscribe();
    await chitra.subscribe();
    await asha.send('nudge', `${asha.member}-${bala.member}`, { from: asha.member, to: bala.member, at: Date.now() });
    await wait(400);
    expect(knocksFor(asha.who)).toHaveLength(0);
    expect(knocksFor(chitra.who)).toHaveLength(0);
    expect(knocksFor(bala.who)).toHaveLength(1);
    expect(knocksFor(bala.who)[0]).toMatchObject({ bytes: 0, topic: 'nudge', urgency: 'high' });
    expect(await bala.note()).toMatchObject({ title: 'Asha nudged you', tag: 'nudge' });
    expect(await chitra.note()).toBeNull();
  });

  it('stops knocking on someone the owner removed from the trip', async () => {
    const { asha, bala, say } = await setUp();
    await bala.subscribe();
    await asha.send('member', bala.member, { removed: true });
    await say(asha, 'Bala is not with us any more');
    await wait(400);
    expect(knocksFor(bala.who)).toHaveLength(0);
    expect(await bala.note()).toBeNull();
  });

  it('does not bombard: a burst of messages is one knock, and the note counts them', async () => {
    const { asha, bala, say } = await setUp();
    await bala.subscribe();
    await say(asha, 'One');
    await say(asha, 'Two');
    await say(asha, 'Three');
    await wait(400);
    expect(knocksFor(bala.who)).toHaveLength(1);
    expect(await bala.note()).toMatchObject({ title: '3 new messages', body: 'Asha: Three' });
  });

  it('leaves a phone alone while the app is on screen there, and knocks once it is not', async () => {
    const { trip, key, asha, bala, say } = await setUp();
    await bala.subscribe();
    const ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/trips/${trip}/ws`);
    await new Promise((resolve) => (ws.onopen = resolve));
    ws.send(JSON.stringify({ t: 'auth', key }));
    ws.send(JSON.stringify({ t: 'hello', member: bala.member, device: bala.device, active: true }));
    await wait(300);
    await say(asha, 'You can see this yourself');
    await wait(400);
    expect(knocksFor(bala.who)).toHaveLength(0);

    ws.send(JSON.stringify({ t: 'active', on: false })); // the app went to the background
    await wait(200);
    await say(asha, 'Now you cannot');
    await wait(400);
    expect(knocksFor(bala.who)).toHaveLength(1);
    ws.close();
  });

  it('announces a call for help after its countdown, always, and not at all if it was cancelled', async () => {
    const { asha, bala, say } = await setUp();
    await bala.subscribe();
    await say(asha, 'Earlier chatter'); // uses up the "one message knock" allowance
    await wait(300);
    expect(knocksFor(bala.who)).toHaveLength(1);

    // Cancelled during the countdown: nobody is told.
    const falseAlarm = newEntityId();
    await asha.send('alert', falseAlarm, { member: asha.member, kind: 'sos', at: Date.now(), notifyAt: Date.now() + 1500 });
    await asha.send('alert', falseAlarm, { cancelled: true, resolvedAt: Date.now() });
    await wait(2500);
    expect(knocksFor(bala.who)).toHaveLength(1);

    // Left to run: announced when the countdown ends, whatever was sent recently.
    await asha.send('alert', newEntityId(), { member: asha.member, kind: 'sos', at: Date.now(), notifyAt: Date.now() + 1500 });
    await wait(400);
    expect(knocksFor(bala.who)).toHaveLength(1); // still counting down
    await wait(2500);
    const got = knocksFor(bala.who);
    expect(got).toHaveLength(2);
    expect(got[1]).toMatchObject({ topic: 'alert', urgency: 'high' });
    expect(await bala.note()).toMatchObject({ title: 'Asha needs help', url: '/' });
  }, 20_000);

  it('forgets a phone that has unsubscribed at its push service', async () => {
    const { asha, bala, say } = await setUp();
    await bala.subscribe(`http://127.0.0.1:${port}/gone/${bala.who}`);
    await say(asha, 'First');
    await wait(400);
    expect(knocksFor(bala.who)).toHaveLength(1);
    await wait(100);
    // Its subscription was dropped, so nothing more is sent, even for a call for help.
    await asha.send('alert', newEntityId(), { member: asha.member, kind: 'help', at: Date.now() });
    await wait(500);
    expect(knocksFor(bala.who)).toHaveLength(1);
  });
});

describe('clearing the chat for good', () => {
  it('needs the creator key, then leaves no message text in what the server hands out', async () => {
    const { trip, key, asha, bala, say } = await setUp();
    await say(asha, 'A secret plan for the summit');
    await say(bala, 'And a reply to it');
    const redact = (creator: string) => fetch(`${BASE}/api/trips/${trip}/redact-chat`, { method: 'POST', headers: { ...json(key), 'X-Creator-Key': creator } });
    expect((await redact('not-the-key')).status).toBe(403);
    const done = await redact(CREATOR_KEY);
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ ok: true, messages: 2 });

    // A phone joining afterwards gets the whole history, with the same number of changes as before...
    const fresh = new MemoryReplica(newDeviceId());
    const res = await fetch(`${BASE}/api/trips/${trip}/sync`, { method: 'POST', headers: json(key), body: JSON.stringify({ vector: {}, ops: [] }) });
    const body = (await res.json()) as SyncResponse;
    fresh.receive(body.ops);
    expect(body.ops).toHaveLength(4); // two members, two messages
    // ...but nothing of what was said, and both messages read as deleted.
    expect(JSON.stringify(body.ops)).not.toContain('summit');
    expect(JSON.stringify(body.ops)).not.toContain('reply');
    expect(fresh.list('message').every((m) => m.deleted)).toBe(true);
    expect(fresh.list('member')).toHaveLength(2);
  });
});

describe('owner requests that travel inside the trip (so they also work offline)', () => {
  const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
  /** The one-off signature the app makes with the creator key for one action on one trip. */
  async function proofFor(creatorKey: string, tripKey: string, action: string, eid: string) {
    const mark = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tripKey)));
    const signer = await crypto.subtle.importKey('raw', new TextEncoder().encode(creatorKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return hex(await crypto.subtle.sign('HMAC', signer, new TextEncoder().encode(`${mark}:${action}:${eid}`)));
  }
  const history = async (trip: string, key: string) => {
    const res = await fetch(`${BASE}/api/trips/${trip}/sync`, { method: 'POST', headers: json(key), body: JSON.stringify({ vector: {}, ops: [] }) });
    return { status: res.status, text: res.ok ? JSON.stringify(((await res.json()) as SyncResponse).ops) : '' };
  };

  it('does nothing for a request not made with the creator key, or made for another action', async () => {
    const { trip, key, asha, say } = await setUp();
    await say(asha, 'Still here after a forged request');
    const forged = newEntityId();
    await asha.send('owneract', forged, { action: 'clear-chat', proof: await proofFor('a-guess', key, 'clear-chat', forged), at: Date.now() });
    // A real signature for deleting files cannot be turned into one for clearing the chat.
    const swapped = newEntityId();
    await asha.send('owneract', swapped, { action: 'clear-chat', proof: await proofFor(CREATOR_KEY, key, 'purge-files', swapped), at: Date.now() });
    expect((await history(trip, key)).text).toContain('Still here after a forged request');
  });

  it('clears the chat when the request is genuine, once, and deletes the trip on request', async () => {
    const { trip, key, asha, say } = await setUp();
    await say(asha, 'Wipe me');
    const act = newEntityId();
    const proof = await proofFor(CREATOR_KEY, key, 'clear-chat', act);
    await asha.send('owneract', act, { action: 'clear-chat', proof, at: Date.now() });
    expect((await history(trip, key)).text).not.toContain('Wipe me');

    // The same request sent again later (a copy) does not wipe what was said after it.
    await say(asha, 'Said afterwards');
    await asha.send('owneract', act, { action: 'clear-chat', proof, at: Date.now() + 1 });
    expect((await history(trip, key)).text).toContain('Said afterwards');

    const erase = newEntityId();
    await asha.send('owneract', erase, { action: 'erase', proof: await proofFor(CREATOR_KEY, key, 'erase', erase), at: Date.now() });
    expect((await history(trip, key)).status).toBe(404);
  });

  it('does not delete the trip while anyone still owes money', async () => {
    const { trip, key, asha, bala } = await setUp();
    await asha.send('expense', 'lunch', { title: 'Lunch', amount: 240_000, currency: 'INR', toBase: 1, paidBy: asha.member, split: { mode: 'equal', among: [asha.member, bala.member] }, date: '2026-10-02' });
    const erase = newEntityId();
    await asha.send('owneract', erase, { action: 'erase', proof: await proofFor(CREATOR_KEY, key, 'erase', erase), at: Date.now() });
    expect((await history(trip, key)).status).toBe(200);
    // Settled up: a new request goes through.
    await bala.send('transfer', 'payback', { from: bala.member, to: asha.member, amount: 120_000, currency: 'INR', toBase: 1, kind: 'settle', date: '2026-10-03' });
    const again = newEntityId();
    await asha.send('owneract', again, { action: 'erase', proof: await proofFor(CREATOR_KEY, key, 'erase', again), at: Date.now() });
    expect((await history(trip, key)).status).toBe(404);
  });
});
