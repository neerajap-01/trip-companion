// Points of interest from OSM within ~1 km of the routed legs and around trek villages.
// Output: out/pois.geojson (properties kept minimal: name, kind, osm)
import { join } from 'node:path';
import { OUT_DIR, readJson, writeJson, overpass, haversine, pointLineDist, today } from './lib.mjs';

const ROUTE_BUFFER_M = 1000;
const VILLAGE_BUFFER_M = 800;
const BRIDGE_BUFFER_M = 150; // bridges only count if the trail actually crosses/uses them

const route = await readJson(join(OUT_DIR, 'route.geojson'));
const { places } = await readJson(join(OUT_DIR, 'places.json'));
const trekPlaces = places.filter((p) => p.lat > 28.25 && p.lon < 83.95 && p.lon > 83.7);

// Simplify the route to one vertex every ~150 m for the Overpass "around" polyline.
function thin(coords, step) {
  const out = [coords[0]];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += haversine(coords[i - 1], coords[i]);
    if (acc >= step || i === coords.length - 1) { out.push(coords[i]); acc = 0; }
  }
  return out;
}
const lines = route.features.map((f) => thin(f.geometry.coordinates, 150));

const filters = [
  'nwr["amenity"~"^(drinking_water|water_point)$"]',
  'nwr["man_made"="water_tap"]',
  'nwr["natural"="spring"]["drinking_water"="yes"]',
  'nwr["drinking_water"="yes"]["amenity"!~"."]["tourism"!~"."]',
  'nwr["amenity"~"^(clinic|hospital|doctors|pharmacy|health_post)$"]',
  'nwr["healthcare"]',
  'nwr["tourism"~"^(guest_house|hotel|hostel|alpine_hut|chalet|camp_site|wilderness_hut)$"]',
  'nwr["tourism"="viewpoint"]',
  'nwr["amenity"~"^(police|ranger_station)$"]',
  'nwr["barrier"~"^(checkpoint|border_control)$"]',
  'nwr[~"^(name|name:en|description)$"~"acap|tims|check ?post|checkpoint|permit",i]',
  'way["bridge"]["highway"~"^(path|footway|track|steps)$"]',
  'way["bridge:structure"~"suspension"]',
];
// One bbox query around everything (route + villages, padded ~1.5 km), then filter by distance locally:
// lighter on the Overpass server than hundreds of "around" clauses.
const lons = [...allPoints().map((c) => c[0])], lats = [...allPoints().map((c) => c[1])];
function allPoints() { return [...lines.flat(), ...trekPlaces.map((p) => [p.lon, p.lat])]; }
const pad = 0.015;
const bbox = `${(Math.min(...lats) - pad).toFixed(4)},${(Math.min(...lons) - pad).toFixed(4)},${(Math.max(...lats) + pad).toFixed(4)},${(Math.max(...lons) + pad).toFixed(4)}`;
const q = `[out:json][timeout:180];\n(\n${filters.map((f) => `  ${f}(${bbox});`).join('\n')}\n);\nout center tags;`;
const j = await overpass(q);
const elements = new Map(j.elements.map((e) => [`${e.type}/${e.id}`, e]));
console.log(`${elements.size} raw elements in bbox ${bbox}`);

function kindOf(t) {
  if (['drinking_water', 'water_point'].includes(t.amenity) || t.man_made === 'water_tap' || t.drinking_water === 'yes') return 'drinking-water';
  if (/acap|tims|check ?post|checkpoint|permit/i.test(`${t.name ?? ''} ${t['name:en'] ?? ''} ${t.description ?? ''}`) || t.barrier === 'checkpoint') return 'checkpost';
  if (t.amenity === 'police') return 'police';
  if (t.amenity === 'ranger_station') return 'checkpost';
  if (['hospital'].includes(t.amenity) || t.healthcare === 'hospital') return 'hospital';
  if (['clinic', 'doctors', 'health_post'].includes(t.amenity) || ['clinic', 'centre', 'doctor', 'health_post'].includes(t.healthcare)) return 'clinic';
  if (t.amenity === 'pharmacy' || t.healthcare === 'pharmacy') return 'pharmacy';
  if (t.healthcare) return 'clinic';
  if (['drinking_water', 'water_point'].includes(t.amenity) || t.man_made === 'water_tap' || t.drinking_water === 'yes') return 'drinking-water';
  if (t.tourism === 'viewpoint') return 'viewpoint';
  if (['guest_house', 'hotel', 'hostel', 'alpine_hut', 'chalet', 'wilderness_hut'].includes(t.tourism)) return 'lodge';
  if (t.bridge || t['bridge:structure']) return 'bridge';
  return null;
}

const allLegCoords = route.features.map((f) => f.geometry.coordinates);
const distToRoute = (pt) => Math.min(...allLegCoords.map((c) => pointLineDist(pt, c)));
const nearVillage = (pt) => trekPlaces.some((p) => haversine(pt, [p.lon, p.lat]) <= VILLAGE_BUFFER_M);

const features = [];
const counts = {};
let droppedUnnamedViewpoints = 0;
for (const [key, e] of elements) {
  const t = e.tags ?? {};
  const kind = kindOf(t);
  if (!kind) continue;
  const lon = e.lon ?? e.center?.lon, lat = e.lat ?? e.center?.lat;
  if (lon === undefined) continue;
  const d = distToRoute([lon, lat]);
  if (kind === 'bridge') {
    // keep only bridges on/at the trail that are named or suspension bridges
    if (d > BRIDGE_BUFFER_M) continue;
    if (!t.name && !t['name:en'] && !/suspension/.test(t['bridge:structure'] ?? '') && t.bridge !== 'suspension') continue;
  } else if (d > ROUTE_BUFFER_M && !nearVillage([lon, lat])) continue;
  const FALLBACK = { bridge: 'Suspension bridge', 'drinking-water': 'Water tap/point', clinic: 'Clinic', pharmacy: 'Pharmacy', viewpoint: 'Viewpoint', police: 'Police', checkpost: 'Check post' };
  const name = t['name:en'] ?? t.name ?? FALLBACK[kind] ?? null;
  if (kind === 'lodge' && !name) continue; // lodges: name + coords only, unnamed ones are not useful
  if (kind === 'viewpoint' && !t.name && !t['name:en']) { droppedUnnamedViewpoints++; continue; } // ~70 unnamed viewpoint nodes along the trail are noise
  features.push({
    type: 'Feature',
    properties: { name, kind, osm: key },
    geometry: { type: 'Point', coordinates: [+lon.toFixed(6), +lat.toFixed(6)] },
  });
  counts[kind] = (counts[kind] ?? 0) + 1;
}
features.sort((a, b) => a.properties.kind.localeCompare(b.properties.kind) || b.geometry.coordinates[1] - a.geometry.coordinates[1]);

await writeJson(join(OUT_DIR, 'pois.geojson'), {
  type: 'FeatureCollection',
  properties: {
    generated: today(),
    source: 'OpenStreetMap via Overpass API (© OpenStreetMap contributors, ODbL)',
    selection: `within ${ROUTE_BUFFER_M} m of any leg in route.geojson or ${VILLAGE_BUFFER_M} m of a trek place; bridges only within ${BRIDGE_BUFFER_M} m of the route and only if named or suspension`,
    water_caveat: 'drinking-water = a mapped tap/spring/water point; it does NOT mean the water is safe untreated. Treat or filter all water.',
    caveat: 'OSM coverage is volunteer-made: absence of a POI does not mean it does not exist; lodge names/existence change every season.',
    counts,
    dropped_unnamed_viewpoints: droppedUnnamedViewpoints,
  },
  features,
});
console.log('pois.geojson', counts);
