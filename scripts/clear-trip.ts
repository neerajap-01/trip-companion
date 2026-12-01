/**
 * Empties a trip: every stop, task, number, expense, message and so on is marked deleted.
 * The trip itself (name, dates, rates) and its members are kept, so people who joined stay joined.
 *
 *   node scripts/clear-trip.ts <server-url> <state-file> [--dry]
 */
import { readFileSync } from 'node:fs';
import { MemoryReplica, newDeviceId, type SyncResponse } from '../packages/core/src/index.ts';

const [server, stateFile, flag] = process.argv.slice(2);
if (!server || !stateFile) throw new Error('Usage: node scripts/clear-trip.ts <server-url> <state-file> [--dry]');
const state: { trip: string; key: string } = JSON.parse(readFileSync(stateFile, 'utf8'));
const headers = { Authorization: `Bearer ${state.key}`, 'Content-Type': 'application/json' };
const KEEP = new Set(['trip', 'member']);

const replica = new MemoryReplica(newDeviceId());
const sync = async (ops = replica.opsSince(serverVector)) => {
  const res = await fetch(`${server}/api/trips/${state.trip}/sync`, { method: 'POST', headers, body: JSON.stringify({ vector: replica.vector(), ops }) });
  if (!res.ok) throw new Error(`Sync failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as SyncResponse;
  replica.receive(body.ops);
  serverVector = body.vector;
  return body;
};
let serverVector: Record<string, number> = {};
while ((await sync([])).more);

const live = [...replica.entities.values()].filter((e) => !e.deleted && !KEEP.has(e.type));
const counts: Record<string, number> = {};
for (const e of live) counts[e.type] = (counts[e.type] ?? 0) + 1;
console.log('Kept:', replica.list('trip').length, 'trip,', replica.list('member').map((m) => m.fields.name));
console.log('To clear:', counts);
if (flag === '--dry') process.exit(0);

for (const e of live) replica.commit(e.type, e.eid, { deleted: true });
await sync();
while ((await sync([])).more);
const left = [...replica.entities.values()].filter((e) => !e.deleted && !KEEP.has(e.type)).length;
console.log(`Cleared ${live.length}. Still live: ${left}.`);
