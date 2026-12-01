/**
 * Creates the Annapurna Base Camp trip on a server and fills in the group's plan
 * (transcribed in seed/itinerary-draft.md). Safe to run again: it sends the same ops, which the server ignores.
 *
 *   node scripts/seed-abc.ts <server-url> <creator-key> [state-file]
 *
 * Prints the invite link. The trip id and key are kept in the state file (default .seed-abc.json, git-ignored)
 * so a re-run targets the same trip.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_RATES, MemoryReplica, newTripId, newTripKey, orderSeries, TRIP_EID, type Json, type SyncResponse } from '../packages/core/src/index.ts';

const [server = 'http://127.0.0.1:8787', creatorKey = 'dev-creator-key', stateFile = '.seed-abc.json'] = process.argv.slice(2);
const state: { trip: string; key: string } = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { trip: newTripId(), key: newTripKey() };
writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });

// Verified altitudes and coordinates from the data pipeline, when it has run. Without it, stops simply have none.
type Place = { id: string; name: string; lat: number; lon: number; ele_m: number };
const places = new Map<string, Place>();
if (existsSync('data/out/places.json')) {
  const raw = JSON.parse(readFileSync('data/out/places.json', 'utf8'));
  for (const p of (Array.isArray(raw) ? raw : raw.places) as Place[]) places.set(p.id, p);
}
const at = (id: string): Record<string, Json> => {
  const p = places.get(id);
  return p ? { toPlace: id, lat: p.lat, lon: p.lon, ele: Math.round(p.ele_m) } : { toPlace: id };
};

const NPT = 'Asia/Kathmandu';
const IST = 'Asia/Kolkata';
// A fixed device id and clock make every run produce identical ops.
let tick = Date.UTC(2026, 10, 25, 6, 0, 0);
const seed = new MemoryReplica('seed0abc', () => (tick += 1000));

seed.commit('trip', TRIP_EID, { name: 'Annapurna Base Camp', startDate: '2026-12-04', endDate: '2026-12-20', baseCurrency: 'INR', rates: DEFAULT_RATES });

type StopSeed = Record<string, Json> & { id: string; tasks?: string[] };
const days: Record<string, StopSeed[]> = {
  '2026-12-04': [
    {
      // Example only: add your own flights in the app.
      id: 'fly-in', kind: 'transport', mode: 'flight', from: 'Home', to: 'Kathmandu', zone: IST, status: 'idea',
      tasks: ['Book flights to Kathmandu'],
    },
    { id: 'stay-ktm-1', kind: 'stay', title: 'Night in Thamel', to: 'Thamel, Kathmandu', zone: NPT, status: 'tentative', overnight: true, ...at('kathmandu-thamel'), tasks: ['Book a room in Thamel'] },
  ],
  '2026-12-05': [
    { id: 'bus-pokhara', kind: 'transport', mode: 'bus', from: 'Kathmandu', to: 'Pokhara', start: '07:00', end: '16:00', zone: NPT, status: 'tentative', ...at('pokhara'), tasks: ['Book bus tickets to Pokhara'] },
    { id: 'pokhara-errands', kind: 'activity', title: 'Get ready in Pokhara', to: 'Lakeside, Pokhara', start: '17:30', end: '21:00', zone: NPT, status: 'idea', ...at('pokhara-lakeside'), tasks: ['Rent trekking gear', 'Buy snacks and food for the trail', 'Find lockers for the luggage we leave behind', 'Arrange the jeep to Ghandruk for tomorrow'] },
    { id: 'stay-pokhara-1', kind: 'stay', title: 'Night in Pokhara', to: 'Pokhara', zone: NPT, status: 'tentative', overnight: true, ...at('pokhara-lakeside'), tasks: ['Book a private room in Pokhara'] },
  ],
  '2026-12-06': [
    { id: 'jeep-ghandruk', kind: 'transport', mode: 'jeep', from: 'Pokhara', to: 'Ghandruk', start: '12:00', end: '16:00', zone: NPT, status: 'tentative', ...at('ghandruk') },
    { id: 'stay-ghandruk', kind: 'stay', title: 'Night in Ghandruk', to: 'Ghandruk', zone: NPT, status: 'tentative', overnight: true, notes: 'A rest night, so the trek starts fresh.', ...at('ghandruk') },
  ],
  '2026-12-07': [{ id: 'trek-chhomrong', kind: 'trek', from: 'Ghandruk', to: 'Chhomrong', fromPlace: 'ghandruk', start: '05:30', end: '17:00', zone: NPT, status: 'idea', overnight: true, ...at('chhomrong') }],
  '2026-12-08': [{ id: 'trek-bamboo', kind: 'trek', from: 'Chhomrong', to: 'Bamboo', fromPlace: 'chhomrong', start: '05:30', end: '17:00', zone: NPT, status: 'idea', overnight: true, ...at('bamboo') }],
  '2026-12-09': [{ id: 'trek-himalaya', kind: 'trek', from: 'Bamboo', to: 'Himalaya', fromPlace: 'bamboo', start: '05:30', end: '17:00', zone: NPT, status: 'idea', overnight: true, ...at('himalaya') }],
  '2026-12-10': [
    { id: 'push-abc', kind: 'trek', from: 'Himalaya', to: 'Annapurna Base Camp', fromPlace: 'himalaya', zone: NPT, status: 'idea', overnight: true, altGroup: 'summit', altLabel: 'A', decision: 'At MBC, decide together: carry on to ABC only if everyone feels fine and there is daylight left. Otherwise sleep at MBC.', ...at('abc') },
    { id: 'to-mbc', kind: 'trek', from: 'Himalaya', to: 'Machhapuchhre Base Camp', fromPlace: 'himalaya', zone: NPT, status: 'idea', overnight: true, altGroup: 'summit', altLabel: 'B', ...at('mbc') },
  ],
  '2026-12-11': [
    { id: 'rest-abc', kind: 'rest', title: 'Day at Annapurna Base Camp', to: 'Annapurna Base Camp', zone: NPT, status: 'idea', overnight: true, altGroup: 'summit', altLabel: 'A', notes: 'Tent or teahouse.', ...at('abc') },
    { id: 'sunrise-abc', kind: 'trek', from: 'Machhapuchhre Base Camp', to: 'Annapurna Base Camp', fromPlace: 'mbc', start: '04:00', end: '06:45', zone: NPT, status: 'idea', overnight: true, altGroup: 'summit', altLabel: 'B', notes: 'Up before dawn for sunrise at ABC. Very cold: headlamps and every warm layer. Tent or teahouse tonight.', ...at('abc') },
  ],
  '2026-12-12': [{ id: 'down-bamboo', kind: 'trek', from: 'Annapurna Base Camp', to: 'Bamboo', fromPlace: 'abc', start: '08:00', end: '20:00', zone: NPT, status: 'idea', overnight: true, ...at('bamboo') }],
  '2026-12-13': [
    { id: 'down-jhinu', kind: 'trek', from: 'Bamboo', to: 'Jhinu Danda', fromPlace: 'bamboo', zone: NPT, status: 'idea', overnight: true, ...at('jhinu-danda') },
    { id: 'hot-springs', kind: 'activity', title: 'Hot springs', to: 'Jhinu hot springs', zone: NPT, status: 'idea', ...at('jhinu-hot-springs') },
  ],
  '2026-12-14': [
    { id: 'walk-out', kind: 'trek', from: 'Jhinu Danda', to: 'Jeep point', fromPlace: 'jhinu-danda', zone: NPT, status: 'tentative', notes: 'Decide the jeep point on the trail: Ghandruk, Siwai or wherever a jeep can be found.' },
    { id: 'jeep-pokhara', kind: 'transport', mode: 'jeep', from: 'Jeep point', to: 'Pokhara', zone: NPT, status: 'tentative', ...at('pokhara-lakeside') },
    { id: 'stay-pokhara-2', kind: 'stay', title: 'Night in Pokhara', to: 'Pokhara', zone: NPT, status: 'idea', overnight: true, ...at('pokhara-lakeside') },
  ],
  '2026-12-15': [{ id: 'free-pokhara', kind: 'rest', title: 'Free day in Pokhara', to: 'Pokhara', zone: NPT, status: 'idea', overnight: true, ...at('pokhara-lakeside') }],
  '2026-12-16': [
    { id: 'bungee', kind: 'activity', title: 'Bungee jump at The Cliff', to: 'Kushma', zone: NPT, status: 'idea', notes: 'Day trip from Pokhara and back the same evening.', ...at('the-cliff-bungee'), tasks: ['Book the bungee jump', 'Arrange transport to Kushma and back'] },
    { id: 'stay-pokhara-3', kind: 'stay', title: 'Night in Pokhara', to: 'Pokhara', zone: NPT, status: 'idea', overnight: true, ...at('pokhara-lakeside') },
  ],
  '2026-12-17': [
    { id: 'return-bus', kind: 'transport', mode: 'bus', from: 'Pokhara', to: 'Kathmandu', zone: NPT, status: 'idea', altGroup: 'return', altLabel: 'A', ...at('kathmandu-thamel') },
    { id: 'return-flight', kind: 'transport', mode: 'flight', from: 'Pokhara', to: 'Kathmandu', zone: NPT, status: 'idea', altGroup: 'return', altLabel: 'B', ...at('kathmandu-thamel') },
    { id: 'stay-ktm-2', kind: 'stay', title: 'Night in Kathmandu', to: 'Kathmandu', zone: NPT, status: 'tentative', overnight: true, ...at('kathmandu-thamel') },
  ],
  '2026-12-18': [{ id: 'ktm-day-1', kind: 'rest', title: 'Kathmandu', to: 'Kathmandu', zone: NPT, status: 'idea', overnight: true, ...at('kathmandu-thamel') }],
  '2026-12-19': [{ id: 'ktm-day-2', kind: 'rest', title: 'Kathmandu', to: 'Kathmandu', zone: NPT, status: 'idea', overnight: true, ...at('kathmandu-thamel') }],
  '2026-12-20': [
    { id: 'checkout', kind: 'other', title: 'Check out', to: 'Kathmandu', start: '11:00', zone: NPT, status: 'idea' },
    {
      id: 'fly-home', kind: 'transport', mode: 'flight', from: 'Kathmandu', to: 'Home', zone: NPT, status: 'idea',
      tasks: ['Book flights home'],
    },
  ],
};

let taskCount = 0;
const taskOrder = orderSeries(40);
for (const [date, stops] of Object.entries(days)) {
  const order = orderSeries(stops.length);
  stops.forEach(({ id, tasks, ...fields }, i) => {
    seed.commit('stop', id, { date, order: order[i]!, ...fields });
    for (const title of tasks ?? []) {
      seed.commit('task', `${id}-t${tasks!.indexOf(title)}`, { title, list: 'todo', stopId: id, done: false, order: taskOrder[taskCount++]! });
    }
  });
}

const lists: Record<string, string[]> = {
  documents: ['Passport or voter ID for each of us', 'Travel insurance that covers trekking to 4,200 m and helicopter rescue', 'Check the current permit rules and fees (ACAP, TIMS)', 'Passport photos for permits', 'Enough Nepali rupees in cash for the trek (do not count on ATMs after Pokhara)'],
  packing: ['Headlamp and spare batteries, one each', 'Power banks', 'Two large memory cards for the camera', 'Whistle, one each', 'First-aid kit and personal medicines', 'Water purification'],
};
for (const [list, titles] of Object.entries(lists)) {
  titles.forEach((title, i) => seed.commit('task', `${list}-${i}`, { title, list, done: false, order: taskOrder[taskCount++]! }));
}

// Emergency numbers, each checked against its source page by the data pipeline (data/scripts/06-emergency.mjs).
if (existsSync('data/out/emergency.json')) {
  type Entry = { name: string; phone: string; phone_e164?: string | string[]; what_for?: string; source_url?: string; checked?: string };
  const { entries } = JSON.parse(readFileSync('data/out/emergency.json', 'utf8')) as { entries: Entry[] };
  const kindOf = (name: string): string =>
    /embassy/i.test(name) ? 'embassy'
    : /hospital|ambulance|himalayan rescue|health/i.test(name) ? 'medical'
    : /acap|search & rescue|rescue/i.test(name) ? 'rescue'
    : /police|fire|tourism board/i.test(name) ? 'emergency'
    : 'other';
  const order = orderSeries(entries.length);
  entries.forEach((entry, i) => {
    const dial = Array.isArray(entry.phone_e164) ? entry.phone_e164.join('/') : (entry.phone_e164 ?? '');
    seed.commit('contact', `sos-${i}`, { name: entry.name, phone: entry.phone, dial, kind: kindOf(entry.name), note: entry.what_for ?? '', source: entry.source_url ?? '', checked: entry.checked ?? '', order: order[i]! });
  });
}

const headers = { Authorization: `Bearer ${state.key}`, 'Content-Type': 'application/json' };
const created = await fetch(`${server}/api/trips/${state.trip}/create`, { method: 'POST', headers: { ...headers, 'X-Creator-Key': creatorKey } });
if (!created.ok) throw new Error(`Could not create the trip: ${created.status} ${await created.text()}`);
const synced = await fetch(`${server}/api/trips/${state.trip}/sync`, { method: 'POST', headers, body: JSON.stringify({ vector: seed.vector(), ops: seed.allOps() }) });
if (!synced.ok) throw new Error(`Could not upload the plan: ${synced.status} ${await synced.text()}`);
const { vector } = (await synced.json()) as SyncResponse;

console.log(`Seeded ${seed.allOps().length} changes (${places.size ? 'with' : 'WITHOUT'} verified place data). Server holds:`, vector);
console.log(`Invite link: ${server.replace('127.0.0.1:8787', '127.0.0.1:5173')}/join#t=${state.trip}&k=${state.key}`);
