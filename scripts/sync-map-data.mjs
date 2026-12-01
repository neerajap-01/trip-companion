/**
 * Copies what the app needs from the data pipeline's output (data/out) into the web app:
 *  - public/map/…        map fonts and icons, fetched at runtime and kept for offline use
 *  - src/data/*.json     slimmed route, places and points of interest, bundled with the map screen
 * Run after the data pipeline:  node scripts/sync-map-data.mjs
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'data/out';
const PUBLIC = 'apps/web/public/map';
const DATA = 'apps/web/src/data';
// Latin, Latin extended, Devanagari and general punctuation, plus the private-use block (62720-63743) where
// this map style keeps its pre-shaped Nepali/Hindi glyphs. Without that block those labels show as empty boxes.
const RANGES = ['0-255', '256-511', '2304-2559', '8192-8447', '62720-62975', '62976-63231', '63232-63487', '63488-63743'];
const SPRITES = ['light', 'dark'];

rmSync(PUBLIC, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
const files = [];
for (const stack of readdirSync(join(OUT, 'map-assets/fonts'), { withFileTypes: true }).filter((d) => d.isDirectory())) {
  mkdirSync(join(PUBLIC, 'fonts', stack.name), { recursive: true });
  for (const range of RANGES) {
    const from = join(OUT, 'map-assets/fonts', stack.name, `${range}.pbf`);
    if (!existsSync(from)) continue;
    cpSync(from, join(PUBLIC, 'fonts', stack.name, `${range}.pbf`));
    files.push(`/map/fonts/${encodeURIComponent(stack.name)}/${range}.pbf`);
  }
}
mkdirSync(join(PUBLIC, 'sprites'), { recursive: true });
for (const name of SPRITES) {
  for (const suffix of ['.json', '.png', '@2x.json', '@2x.png']) {
    cpSync(join(OUT, 'map-assets/sprites/v4', name + suffix), join(PUBLIC, 'sprites', name + suffix));
    files.push(`/map/sprites/${name}${suffix}`);
  }
}
writeFileSync(join(PUBLIC, 'manifest.json'), JSON.stringify({ files }));

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const route = JSON.parse(readFileSync(join(OUT, 'route.geojson'), 'utf8'));
writeFileSync(
  join(DATA, 'route.json'),
  JSON.stringify(
    route.features.map((f) => ({
      from: f.properties.from,
      to: f.properties.to,
      distance: Math.round(f.properties.distance_m),
      ascent: Math.round(f.properties.ascent_m),
      descent: Math.round(f.properties.descent_m),
      // [lon, lat, elevation]
      line: f.geometry.coordinates.map(([lon, lat, ele]) => [round(lon, 5), round(lat, 5), Math.round(ele ?? 0)]),
    })),
  ),
);

const rawPlaces = JSON.parse(readFileSync(join(OUT, 'places.json'), 'utf8'));
const places = (Array.isArray(rawPlaces) ? rawPlaces : rawPlaces.places).map((p) => ({ id: p.id, name: p.name, kind: p.kind, lat: round(p.lat, 5), lon: round(p.lon, 5), ele: Math.round(p.ele_m) }));
writeFileSync(join(DATA, 'places.json'), JSON.stringify(places));

const pois = JSON.parse(readFileSync(join(OUT, 'pois.geojson'), 'utf8'));
writeFileSync(
  join(DATA, 'pois.json'),
  JSON.stringify(pois.features.map((f) => ({ name: f.properties.name ?? '', kind: f.properties.kind, lon: round(f.geometry.coordinates[0], 5), lat: round(f.geometry.coordinates[1], 5) }))),
);

const pack = JSON.parse(readFileSync(join(OUT, 'map-pack.json'), 'utf8'));
const chosen = process.argv[2] ?? 'z15';
const extract = pack.extracts[chosen];
writeFileSync(
  join(DATA, 'mapPack.json'),
  JSON.stringify({ name: `trek-${chosen}-${pack.build.key.replace('.pmtiles', '')}.pmtiles`, source: `trek-${chosen}.pmtiles`, bytes: extract.bytes, maxZoom: extract.max_zoom, build: pack.build.key, bounds: [83.62, 27.57, 85.52, 28.62] }),
);
console.log(`map assets: ${files.length} files; route legs: ${route.features.length}; places: ${places.length}; pois: ${pois.features.length}; pack: ${chosen} ${(extract.bytes / 1e6).toFixed(1)} MB`);
