/**
 * Empty a trip's group chat for good.
 *
 *   node scripts/clear-chat.ts <invite-link> [--dry]
 *   (the creator key is read from the CREATOR_KEY environment variable)
 *
 * Two steps, because the trip's history is a log that every phone holds a copy of:
 * 1. Each message is marked deleted with an ordinary change, so it disappears from every phone's chat
 *    the next time that phone syncs.
 * 2. The server is asked to wipe what the messages said from its own stored history, and to delete
 *    their voice recordings. After that the text exists nowhere on the server.
 * With --dry it only reports what is there.
 */
import { MemoryReplica, newDeviceId, type SyncResponse } from '../packages/core/src/index.ts';

const [link, flag] = process.argv.slice(2);
const match = /^(https?:\/\/[^/]+)\/join#t=([^&]+)&k=(.+)$/.exec(link ?? '');
if (!match) throw new Error('Usage: node scripts/clear-chat.ts <invite-link> [--dry]');
const [, server, trip, key] = match;
const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

const replica = new MemoryReplica(newDeviceId());
let serverVector: Record<string, number> = {};
async function sync(): Promise<void> {
  for (;;) {
    const res = await fetch(`${server}/api/trips/${trip}/sync`, { method: 'POST', headers, body: JSON.stringify({ vector: replica.vector(), ops: replica.opsSince(serverVector) }) });
    if (!res.ok) throw new Error(`Sync failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as SyncResponse;
    replica.receive(body.ops);
    serverVector = body.vector;
    if (!body.more) return;
  }
}
await sync();

const all = replica.list('message');
const live = all.filter((m) => !m.deleted);
console.log('Trip:', replica.list('trip')[0]?.fields.name);
console.log(`Messages: ${live.length} showing (${live.filter((m) => m.fields.audio).length} voice, ${live.filter((m) => typeof m.fields.lat === 'number').length} locations), ${all.length - live.length} already deleted`);
console.log(`Other things in the chat timeline, left alone: ${replica.list('alert').filter((a) => !a.deleted).length} signals, ${replica.list('checkin').filter((c) => !c.deleted).length} check-ins`);
if (flag === '--dry') process.exit(0);

for (const message of live) replica.commit('message', message.eid, { deleted: true });
await sync();
console.log(`Marked ${live.length} messages deleted.`);

const res = await fetch(`${server}/api/trips/${trip}/redact-chat`, { method: 'POST', headers: { ...headers, 'X-Creator-Key': process.env.CREATOR_KEY ?? '' } });
console.log('Server wipe:', res.status, await res.text());
