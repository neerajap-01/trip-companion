/**
 * Adds two pretend friends with some expenses and check-ins to the seeded trip, for local testing only.
 *   node scripts/seed-demo.ts [server-url] [state-file]
 */
import { readFileSync } from 'node:fs';
import { DEFAULT_RATES, MemoryReplica } from '../packages/core/src/index.ts';

const [server = 'http://127.0.0.1:8787', stateFile = '.seed-abc.json'] = process.argv.slice(2);
const state: { trip: string; key: string } = JSON.parse(readFileSync(stateFile, 'utf8'));
let tick = Date.UTC(2026, 11, 7, 3, 0, 0);
const demo = new MemoryReplica('dem00abc', () => (tick += 1000));
const NPR = DEFAULT_RATES.NPR;

demo.commit('member', 'aarav', { name: 'Aarav', color: 'glacier', bloodGroup: 'B+', emergencyName: 'Meera', emergencyPhone: '+91 98765 00001', emergencyRelation: 'Sister' });
demo.commit('member', 'kabir', { name: 'Kabir', color: 'moss' });
const everyone = ['aarav', 'kabir'];
const expense = (id: string, fields: Record<string, unknown>) =>
  demo.commit('expense', id, { currency: 'NPR', toBase: NPR, split: { mode: 'equal', among: everyone, parts: {} }, zone: 'Asia/Kathmandu', time: '13:00', note: '', stopId: '', ...fields } as never);
expense('e1', { title: 'Jeep to Ghandruk', amount: 600000, paidBy: 'aarav', category: 'transport', date: '2026-12-06', time: '12:10' });
expense('e2', { title: 'Lodge in Ghandruk', amount: 240000, paidBy: 'kabir', category: 'stay', date: '2026-12-06', time: '19:30' });
expense('e3', { title: 'Permits', amount: 300000, currency: 'INR', toBase: 1, paidBy: 'aarav', category: 'permits', date: '2026-12-06', time: '10:00' });
expense('e4', { title: 'Breakfast', amount: 135000, paidBy: 'kabir', category: 'food', date: '2026-12-07', time: '05:10' });
expense('e5', { title: 'Phone charging', amount: 60000, paidBy: 'aarav', category: 'utilities', date: '2026-12-07', time: '08:00', split: { mode: 'equal', among: ['aarav'], parts: {} } });
demo.commit('checkin', 'c-aarav', { member: 'aarav', date: '2026-12-07', time: '08:30', zone: 'Asia/Kathmandu', headache: 1, gi: 0, fatigue: 1, dizzy: 0, flags: [], place: 'Ghandruk' });

// Where the pretend friends last were, and a little conversation.
const now = Date.now();
demo.commit('presence', 'aarav', { lat: 28.4622, lon: 83.8609, accuracy: 12, altitude: 2390, at: now - 4 * 60_000 });
demo.commit('presence', 'kabir', { lat: 28.4495, lon: 83.8532, accuracy: 20, altitude: 2260, at: now - 38 * 60_000 });
demo.commit('message', 'm1', { member: 'aarav', text: 'Tea stop at the next lodge?', audio: '', mime: '', durationMs: 0, at: now - 9 * 60_000 });
demo.commit('message', 'm2', { member: 'kabir', text: 'Yes. Ten minutes behind you, knee is fine.', audio: '', mime: '', durationMs: 0, at: now - 7 * 60_000 });

const res = await fetch(`${server}/api/trips/${state.trip}/sync`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${state.key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ vector: demo.vector(), ops: demo.allOps() }),
});
console.log(res.ok ? `Demo data added (${demo.allOps().length} changes)` : `Failed: ${res.status} ${await res.text()}`);
