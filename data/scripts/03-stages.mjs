// Per-day stages computed from route.geojson + places.json.
// Output: out/stages.json
import { join } from 'node:path';
import { DAYS, PREVIOUS_NIGHT } from '../config/stages.config.mjs';
import { OUT_DIR, readJson, writeJson, today } from './lib.mjs';

const route = await readJson(join(OUT_DIR, 'route.geojson'));
const { places } = await readJson(join(OUT_DIR, 'places.json'));
const P = Object.fromEntries(places.map((p) => [p.id, p]));
const legIndex = new Map(route.features.map((f) => [`${f.properties.from}|${f.properties.to}`, f.properties]));

function leg(from, to) {
  const fwd = legIndex.get(`${from}|${to}`);
  if (fwd) return { from, to, reversed: false, distance_m: fwd.distance_m, ascent_m: fwd.ascent_m, descent_m: fwd.descent_m, ascent_range_m: fwd.ascent_range_m, descent_range_m: fwd.descent_range_m, max_ele_m: fwd.max_ele_m, checks: fwd.checks };
  const rev = legIndex.get(`${to}|${from}`);
  if (rev) return { from, to, reversed: true, distance_m: rev.distance_m, ascent_m: rev.descent_m, descent_m: rev.ascent_m, ascent_range_m: rev.descent_range_m, descent_range_m: rev.ascent_range_m, max_ele_m: rev.max_ele_m, checks: rev.checks };
  throw new Error(`no leg ${from} <-> ${to} in route.geojson`);
}

function walk(path) {
  const legs = [];
  for (let i = 0; i < path.length - 1; i++) legs.push(leg(path[i], path[i + 1]));
  const sum = (k) => legs.reduce((s, l) => s + l[k], 0);
  const sumRange = (k) => [legs.reduce((s, l) => s + l[k][0], 0), legs.reduce((s, l) => s + l[k][1], 0)];
  return {
    legs,
    distance_m: sum('distance_m'),
    ascent_m: sum('ascent_m'),
    descent_m: sum('descent_m'),
    ascent_range_m: sumRange('ascent_range_m'),
    descent_range_m: sumRange('descent_range_m'),
    max_ele_m: legs.length ? Math.max(...legs.map((l) => l.max_ele_m)) : P[path[0]].ele_m,
    leg_warnings: legs.flatMap((l) => (l.checks[0] === 'ok' ? [] : l.checks.map((c) => `${l.from}->${l.to}: ${c}`))),
  };
}

function prevSleep(day, idx) {
  if (day.prev) return day.prev;
  const earlier = DAYS.slice(0, idx).filter((d) => d.date < day.date);
  if (!earlier.length) return PREVIOUS_NIGHT.sleep;
  const lastDate = earlier.at(-1).date;
  const cands = earlier.filter((d) => d.date === lastDate);
  const sleeps = [...new Set(cands.map((d) => d.sleep))];
  if (sleeps.length === 1) return sleeps[0];
  const same = cands.find((d) => d.plan === day.plan);
  if (!same) throw new Error(`ambiguous previous night for ${day.date} ${day.plan}`);
  return same.sleep;
}

const stages = DAYS.map((day, idx) => {
  const w = walk(day.path);
  const prev = prevSleep(day, idx);
  const start = P[day.path[0]], end = P[day.path.at(-1)], sleep = P[day.sleep];
  const out = {
    date: day.date,
    plan: day.plan,
    title: day.title,
    path: day.path,
    legs: w.legs.map(({ from, to, reversed, distance_m, ascent_m, descent_m }) => ({ from, to, reversed, distance_m, ascent_m, descent_m })),
    distance_m: w.distance_m,
    distance_km: +(w.distance_m / 1000).toFixed(1),
    ascent_m: w.ascent_m,
    descent_m: w.descent_m,
    ascent_range_m: w.ascent_range_m,
    descent_range_m: w.descent_range_m,
    start: { id: start.id, ele_m: start.ele_m },
    end: { id: end.id, ele_m: end.ele_m },
    max_ele_m: w.max_ele_m,
    sleep: { id: sleep.id, ele_m: sleep.ele_m },
    previous_night: { id: prev, ele_m: P[prev].ele_m },
    sleep_gain_m: sleep.ele_m - P[prev].ele_m,
    ...(w.leg_warnings.length ? { leg_warnings: w.leg_warnings } : {}),
    ...(day.note ? { note: day.note } : {}),
  };
  if (day.side_trip) {
    const s = walk(day.side_trip.path);
    out.side_trip = { title: day.side_trip.title, distance_m: s.distance_m, ascent_m: s.ascent_m, descent_m: s.descent_m };
  }
  return out;
});

await writeJson(join(OUT_DIR, 'stages.json'), {
  generated: today(),
  method: {
    distances: 'sum of route.geojson legs (BRouter over OSM footpaths); a leg walked in reverse swaps ascent/descent',
    ascent: route.properties.ascent_method,
    ascent_range_m: 'sum of the per-leg ranges (min of each leg, max of each leg), so it is a deliberately wide envelope',
    altitudes: 'start/end/sleep altitudes are places.json ele_m (NASA SRTM GL1 30 m at the OSM point, +/- ~30 m); max_ele_m is the highest point of the route profile (median of three elevation sources) along the day\'s legs',
    sleep_gain_m: 'sleeping altitude minus the previous night\'s sleeping altitude (6 Dec night = Ghandruk)',
    road_sections: '14 Dec jeep/bus rides are not included; walking part only',
  },
  stages,
});

console.log('date\tplan\tkm\tasc\tdesc\tstart\tend\tmax\tsleep\tgain');
for (const s of stages) console.log([s.date, s.plan, s.distance_km, s.ascent_m, s.descent_m, s.start.ele_m, s.end.ele_m, s.max_ele_m, `${s.sleep.id}@${s.sleep.ele_m}`, s.sleep_gain_m, s.side_trip ? `side ${s.side_trip.distance_m}m +${s.side_trip.ascent_m}` : ''].join('\t'));
