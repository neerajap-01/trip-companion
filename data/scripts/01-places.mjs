// Resolve every itinerary place from OpenStreetMap (Overpass) and attach DEM elevations.
// Output: out/places.json (+ out/places-audit.json listing every candidate the name search found).
import { join } from 'node:path';
import { PLACES, REGIONS, UNRESOLVED } from '../config/places.config.mjs';
import { OUT_DIR, overpass, demElevations, DEMS, writeJson, today } from './lib.mjs';

const OSM_DIFF_FLAG_M = 100;

function matchesFilter(tags, filter) {
  if (!filter) return true;
  return filter.split('|').some((f) => {
    const [k, v] = f.split('=');
    return v === undefined ? tags[k] !== undefined : tags[k] === v;
  });
}

function nameFields(tags) {
  return ['name', 'name:en', 'alt_name', 'old_name', 'name:ne'].map((k) => tags[k]).filter(Boolean);
}

async function searchRegion(region, places) {
  const [s, w, n, e] = REGIONS[region];
  // One Overpass request per region: union of name-regex clauses for all places in it.
  const regexes = [...new Set(places.map((p) => p.names))];
  const clauses = regexes
    .map((re) => `nwr[~"^(name|name:en|alt_name|old_name|name:ne)$"~"${re.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}",i](${s},${w},${n},${e});`)
    .join('\n  ');
  const q = `[out:json][timeout:180];\n(\n  ${clauses}\n);\nout center tags;`;
  const j = await overpass(q);
  return j.elements;
}

const byRegion = {};
for (const p of PLACES) (byRegion[p.region] ??= []).push(p);

const resolved = [];
const audit = [];
const problems = [];
for (const [region, places] of Object.entries(byRegion)) {
  console.log(`Overpass search: ${region} (${places.length} places)`);
  const elements = await searchRegion(region, places);
  for (const p of places) {
    const re = new RegExp(p.names, 'i');
    const cands = elements.filter((el) => el.tags && nameFields(el.tags).some((nm) => re.test(nm)) && matchesFilter(el.tags, p.filter));
    audit.push({ id: p.id, regex: p.names, filter: p.filter || null, pick: p.pick ?? null,
      candidates: cands.map((c) => ({ osm: `${c.type}/${c.id}`, name: c.tags.name ?? c.tags['name:en'], 'name:en': c.tags['name:en'], lat: c.lat ?? c.center?.lat, lon: c.lon ?? c.center?.lon, ele: c.tags.ele })) });
    let chosen;
    if (p.pick) {
      chosen = cands.find((c) => `${c.type}/${c.id}` === p.pick);
      if (!chosen) { problems.push(`${p.id}: pinned ${p.pick} not found by name search /${p.names}/`); continue; }
    } else if (cands.length === 1) chosen = cands[0];
    else { problems.push(`${p.id}: ${cands.length} candidates, none pinned`); continue; }
    const t = chosen.tags;
    const eleTag = t.ele !== undefined && /^-?\d+(\.\d+)?$/.test(String(t.ele).trim()) ? Number(t.ele) : null;
    resolved.push({
      id: p.id,
      name: p.name,
      osm_name: t.name ?? null,
      osm_name_en: t['name:en'] ?? null,
      lat: +(chosen.lat ?? chosen.center.lat).toFixed(6),
      lon: +(chosen.lon ?? chosen.center.lon).toFixed(6),
      kind: p.kind,
      osm: { type: chosen.type, id: chosen.id, coord: chosen.type === 'node' ? 'node' : 'way/relation centre' },
      ele_osm: eleTag,
      ...(p.note ? { note: p.note } : {}),
    });
  }
}

if (problems.length) {
  console.error('PROBLEMS:\n  ' + problems.join('\n  '));
  process.exitCode = 1;
}

console.log('DEM lookups');
const srtm = await demElevations(resolved, 'srtm30m');
const glo = await demElevations(resolved, 'glo90');

const flags = [];
for (const [i, p] of resolved.entries()) {
  p.ele_srtm30m = srtm[i];
  p.ele_glo90 = glo[i];
  const primary = Number.isFinite(srtm[i]) ? srtm[i] : glo[i];
  p.ele_m = Math.round(primary);
  p.ele_source = Number.isFinite(srtm[i]) ? DEMS.srtm30m : DEMS.glo90 + ' (SRTM void at this point)';
  const diffs = [];
  if (p.ele_osm !== null && Math.abs(p.ele_osm - primary) > OSM_DIFF_FLAG_M) diffs.push(`OSM ele ${p.ele_osm} vs DEM ${p.ele_m} (Δ ${Math.round(p.ele_osm - primary)} m)`);
  if (Number.isFinite(glo[i]) && Math.abs(glo[i] - primary) > OSM_DIFF_FLAG_M) diffs.push(`GLO-90 ${glo[i]} vs SRTM30 ${p.ele_m} (Δ ${Math.round(glo[i] - primary)} m)`);
  if (diffs.length) { p.ele_flag = diffs.join('; '); flags.push(`${p.id}: ${p.ele_flag}`); }
}

// Reorder keys for readability.
const places = resolved.map((p) => ({
  id: p.id, name: p.name, lat: p.lat, lon: p.lon, ele_m: p.ele_m, kind: p.kind, osm: p.osm,
  ele_source: p.ele_source, ele_osm: p.ele_osm, ele_glo90: p.ele_glo90,
  osm_name: p.osm_name, osm_name_en: p.osm_name_en,
  ...(p.ele_flag ? { ele_flag: p.ele_flag } : {}), ...(p.note ? { note: p.note } : {}),
}));

await writeJson(join(OUT_DIR, 'places.json'), {
  generated: today(),
  sources: {
    coordinates: 'OpenStreetMap via Overpass API (© OpenStreetMap contributors, ODbL)',
    ele_m: DEMS.srtm30m + '; rounded to 1 m, at the OSM coordinate. A village spans tens of metres of height, so treat as +/- ~30 m.',
    ele_osm: 'OSM ele tag on the same element, when present (contributor-entered, often copied from trekking maps)',
    ele_glo90: DEMS.glo90 + ': second, independent DEM for cross-checking (nearest 90 m cell, no interpolation)',
  },
  flag_threshold_m: OSM_DIFF_FLAG_M,
  places,
  unverified: UNRESOLVED,
});
await writeJson(join(OUT_DIR, 'places-audit.json'), { generated: today(), note: 'Every OSM element matched by each place\'s name regex + filter; `pick` is the one used.', audit });

console.log(`places.json: ${places.length} places, ${flags.length} elevation flags`);
for (const f of flags) console.log('  FLAG ' + f);
