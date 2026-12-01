// Extra downloadable map packs: city / country vector packs (Protomaps basemap v4) and an optional
// terrain (raster-dem) pack for the trek area. Writes everything under data/packs/.
//
//   node packs/build-packs.mjs              (from data/; builds what is missing, re-verifies everything)
//   node packs/build-packs.mjs --only=nepal,trek-terrain
//   PROTOMAPS_BUILD=20261124 node packs/build-packs.mjs   (default: the build used by out/map-pack.json)
//
// Re-runnable: finished .pmtiles files are kept (delete one to rebuild it). Every HTTP response
// (Nominatim lookups, build listing) and every `pmtiles extract --dry-run` log is cached under
// packs/.cache/ and never re-fetched. Needs Node >= 20, the pmtiles CLI at data/.tools/pmtiles
// (made by scripts/05-map-pack.mjs) and, optionally, macOS `sips` to decode one terrain tile.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, inflateSync } from 'node:zlib';

const PACKS_DIR = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(PACKS_DIR, '..');
const OUT = join(PACKS_DIR, 'out');
const CACHE = join(PACKS_DIR, '.cache');
const REGIONS = join(PACKS_DIR, 'regions');
const TMP = join(CACHE, 'tmp');
const PMTILES = join(DATA_DIR, '.tools', 'pmtiles');
const TREK_PACK_JSON = join(DATA_DIR, 'out', 'map-pack.json');
const TREK_PACK_FILE = join(DATA_DIR, 'out', 'trek-z15.pmtiles');
const MAP_REGION = join(DATA_DIR, 'config', 'map-region.geojson');
const USER_AGENT = 'trek-data-pipeline/1.0'; // generic, no personal or project identifiers
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const BUILD_LIST = 'https://build-metadata.protomaps.dev/builds.json';
const MAPTERHORN = 'https://download.mapterhorn.com/planet.pmtiles';

const NEPAL_BUDGET_MB = 150;   // keep the highest zoom whose archive stays under this
const TERRAIN_BUDGET_MB = 60;
const TREK_BBOX = [83.62, 28.10, 84.12, 28.62]; // Pokhara .. Annapurna Base Camp (w,s,e,n)
const CITY_MARGIN_DEG = 0.03; // ~3 km added on every side of the union of the named OSM boundaries

// ---- pack definitions ----------------------------------------------------------------------
// bboxOf: OSM elements (pinned by id, looked up on Nominatim) whose bounding boxes are unioned.
// polygonOf: OSM element whose full boundary polygon is the extract region (Nepal).
// mapRegionPart: index of a box in config/map-region.geojson (same boxes as the trek pack).
// centreOf: OSM element whose Nominatim point is the pack centre (also the probe tile).
const VECTOR_PACKS = [
  {
    id: 'bengaluru', name: 'Bengaluru',
    description: 'Bengaluru city (BBMP boundary) and Kempegowda International Airport, plus ~3 km margin.',
    bboxOf: ['R7902476', 'W252746837'], centreOf: 'R7902476', maxZoom: 15, measure: [15, 14],
  },
  {
    id: 'delhi', name: 'Delhi NCR',
    description: 'NCT of Delhi incl. IGI Airport, with Gurugram, Noida, Ghaziabad and Faridabad tehsils, plus ~3 km margin.',
    bboxOf: ['R1942586', 'R19597141', 'R10398244', 'R18814682', 'R9999582', 'R10398275'], centreOf: 'R1942586', maxZoom: 15, measure: [15, 14],
  },
  {
    id: 'mumbai', name: 'Mumbai',
    description: 'Mumbai City and Mumbai Suburban districts incl. CSMIA airport, with Thane and Navi Mumbai, plus ~3 km margin.',
    bboxOf: ['R7964376', 'R7964375', 'W22826676', 'R7120000', 'R13180880'], centreOf: 'N16173235', maxZoom: 15, measure: [15, 14],
  },
  {
    id: 'nepal', name: 'Nepal',
    description: 'All of Nepal (OSM country boundary polygon); highest zoom that stays under ~150 MB.',
    polygonOf: 'R184633', centreOf: 'R12394677', maxZoom: 'budget', measure: [15, 14, 13, 12, 11],
  },
  {
    id: 'kathmandu-valley', name: 'Kathmandu Valley',
    description: 'Kathmandu, Lalitpur, Bhaktapur, Thamel and Tribhuvan airport (same box as in the trek pack).',
    mapRegionPart: 0, centreOf: 'R12394677', maxZoom: 15, measure: [15, 14],
  },
  {
    id: 'pokhara', name: 'Pokhara',
    description: 'Pokhara, Phewa and Begnas lakes, west to Kande, Nayapul and Kushma (same box as in the trek pack).',
    mapRegionPart: 1, centreOf: 'R6104486', maxZoom: 15, measure: [15, 14],
  },
];

// ---- small utils ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);
const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };
const size = async (p) => (await stat(p)).size;
const mb = (b) => +(b / 1048576).toFixed(1);
const writeJson = async (p, o) => { await mkdir(dirname(p), { recursive: true }); await writeFile(p, JSON.stringify(o, null, 2) + '\n'); };
const sh = (args, opts = {}) => execFileSync(PMTILES, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const wanted = (id) => !only.length || only.includes(id);

let lastReq = 0;
async function cachedFetch(ns, url, { as = 'json' } = {}) {
  const base = join(CACHE, ns, sha(url));
  if (await exists(base + '.body')) {
    const b = await readFile(base + '.body');
    return as === 'json' ? JSON.parse(b) : b;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = lastReq + 1100 - Date.now(); // <= 1 request/second to any public service
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120000) });
    if (res.status === 429 || res.status >= 500) { await sleep(3000 * 2 ** attempt); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    const b = Buffer.from(await res.arrayBuffer());
    if (as === 'json') JSON.parse(b);
    await mkdir(dirname(base), { recursive: true });
    await writeFile(base + '.body', b);
    await writeFile(base + '.meta.json', JSON.stringify({ url, fetched_at: new Date().toISOString() }, null, 2));
    return as === 'json' ? JSON.parse(b) : b;
  }
  throw new Error('gave up on ' + url);
}

function lonLatToTile(lon, lat, z) {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
}

function parseShow(text) {
  const get = (re) => (text.match(re) || [])[1];
  const b = text.match(/bounds: \(long: ([-\d.]+), lat: ([-\d.]+)\) \(long: ([-\d.]+), lat: ([-\d.]+)\)/);
  return {
    tile_type: get(/tile type:\s*(.+)/), tile_compression: get(/tile compression:\s*(.+)/),
    min_zoom: Number(get(/min zoom:\s*(\d+)/)), max_zoom: Number(get(/max zoom:\s*(\d+)/)),
    bounds: b ? b.slice(1, 5).map(Number) : null,
    addressed_tiles: Number(get(/addressed tiles count:\s*(\d+)/)),
    tile_entries: Number(get(/tile entries count:\s*(\d+)/)),
    tile_contents: Number(get(/tile contents count:\s*(\d+)/)),
    version: get(/^version (.+)$/m),
  };
}

// "archive size of 22 MB" (go-humanize SI units) -> bytes
function parseHumanBytes(s) {
  const m = s.match(/([\d.]+)\s*(B|kB|MB|GB|TB)/);
  const k = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[m[2]];
  return Math.round(Number(m[1]) * k);
}

// ---- MVT summary (layer -> feature count) ----
function readVarint(buf, pos) {
  let result = 0, shift = 0, b;
  do { b = buf[pos++]; result += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
  return [result, pos];
}
function* pbfFields(buf) {
  let pos = 0;
  while (pos < buf.length) {
    let key; [key, pos] = readVarint(buf, pos);
    const f = Math.floor(key / 8), wt = key & 7;
    if (wt === 0) { let v; [v, pos] = readVarint(buf, pos); yield [f, wt, v]; }
    else if (wt === 2) { let len; [len, pos] = readVarint(buf, pos); yield [f, wt, buf.subarray(pos, pos + len)]; pos += len; }
    else if (wt === 1) pos += 8; else if (wt === 5) pos += 4; else throw new Error('bad wire type');
  }
}
function mvtSummary(buf) {
  const layers = {};
  for (const [f, wt, v] of pbfFields(buf)) {
    if (f !== 3 || wt !== 2) continue;
    let name = '?', n = 0;
    for (const [lf, lwt, lv] of pbfFields(v)) { if (lf === 1 && lwt === 2) name = Buffer.from(lv).toString(); if (lf === 2 && lwt === 2) n++; }
    layers[name] = n;
  }
  return layers;
}

// ---- WebP size + PNG decode (to read one terrain pixel) ----
function webpSize(b) {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, chunk };
  if (chunk === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1, chunk }; }
  if (chunk === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), chunk };
  return { chunk };
}
function decodePngRGB(buf) {
  let pos = 8, w, h, ct, idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; if (data[8] !== 8) throw new Error('bit depth'); }
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = { 2: 3, 6: 4 }[ct];
  if (!bpp) throw new Error('colour type ' + ct);
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + x] = v & 255;
    }
  }
  return { w, h, bpp, px: (x, y) => [...out.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)] };
}

// ---- 1. which Protomaps build ----
async function chooseBuild() {
  const trek = JSON.parse(await readFile(TREK_PACK_JSON, 'utf8'));
  const wantKey = process.env.PROTOMAPS_BUILD ? `${process.env.PROTOMAPS_BUILD}.pmtiles` : trek.build.key;
  const list = await cachedFetch('protomaps', BUILD_LIST);
  // Is the wanted build still online? One 127-byte range request (not cached: availability changes).
  const probe = await fetch(`https://build.protomaps.com/${wantKey}`, { headers: { 'User-Agent': USER_AGENT, Range: 'bytes=0-126' } });
  await probe.arrayBuffer();
  let entry = list.find((b) => b.key === wantKey);
  let note = `same build as out/map-pack.json (${trek.build.key})`;
  if (probe.status !== 206 || !entry) {
    const fresh = await (await fetch(BUILD_LIST, { headers: { 'User-Agent': USER_AGENT } })).json();
    entry = fresh.at(-1);
    note = `${wantKey} no longer available (HTTP ${probe.status}); used newest build ${entry.key}`;
  }
  return { url: `https://build.protomaps.com/${entry.key}`, key: entry.key, uploaded: entry.uploaded, b3sum: entry.b3sum, planet_bytes: entry.size, basemap_tiles_version: entry.version, note, same_as_trek_pack: entry.key === trek.build.key };
}

// ---- 2. regions from named sources ----
async function lookup(ids, polygon = false) {
  const url = `${NOMINATIM}/lookup?osm_ids=${ids.join(',')}&format=${polygon ? 'geojson&polygon_geojson=1' : 'jsonv2'}`;
  const j = await cachedFetch('nominatim', url);
  return { url, j };
}
const bboxFromNominatim = (r) => { const [s, n, w, e] = r.boundingbox.map(Number); return [w, s, e, n]; };
const union = (bs) => [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
const r4 = (x) => +x.toFixed(4);
const idOf = (r) => `${r.osm_type[0].toUpperCase()}${r.osm_id}`;

async function resolveRegion(p) {
  const centreIds = [p.centreOf];
  let region, bbox, sources = [];
  if (p.bboxOf) {
    const { url, j } = await lookup([...new Set([...p.bboxOf, p.centreOf])]);
    const byId = Object.fromEntries(j.map((r) => [idOf(r), r]));
    for (const id of p.bboxOf) if (!byId[id]) throw new Error(`${p.id}: ${id} missing from Nominatim lookup`);
    const u = union(p.bboxOf.map((id) => bboxFromNominatim(byId[id])));
    bbox = [r4(u[0] - CITY_MARGIN_DEG), r4(u[1] - CITY_MARGIN_DEG), r4(u[2] + CITY_MARGIN_DEG), r4(u[3] + CITY_MARGIN_DEG)];
    sources = p.bboxOf.map((id) => ({ osm: id, name: byId[id].name, boundingbox: byId[id].boundingbox }));
    p._centreRec = byId[p.centreOf];
    p._sourceUrl = url;
  } else if (p.mapRegionPart !== undefined) {
    const g = JSON.parse(await readFile(MAP_REGION, 'utf8'));
    const ring = g.features[0].geometry.coordinates[p.mapRegionPart][0];
    bbox = [Math.min(...ring.map((c) => c[0])), Math.min(...ring.map((c) => c[1])), Math.max(...ring.map((c) => c[0])), Math.max(...ring.map((c) => c[1]))];
    sources = [{ file: 'config/map-region.geojson', part: g.features[0].properties.parts[p.mapRegionPart] }];
    const { url, j } = await lookup(centreIds);
    p._centreRec = j[0]; p._sourceUrl = url;
  } else if (p.polygonOf) {
    const { url, j } = await lookup([p.polygonOf], true);
    const f = j.features[0];
    if (!/Polygon/.test(f.geometry.type)) throw new Error('no polygon for ' + p.polygonOf);
    region = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: p.name, source: url, osm: p.polygonOf, licence: 'Data © OpenStreetMap contributors, ODbL 1.0' }, geometry: f.geometry }] };
    bbox = f.bbox.map(r4);
    sources = [{ osm: p.polygonOf, name: f.properties.name, url }];
    const c = await lookup(centreIds);
    p._centreRec = c.j[0]; p._sourceUrl = url;
  }
  if (!region) region = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: p.name, sources }, geometry: { type: 'Polygon', coordinates: [[[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]] } }] };
  const file = join(REGIONS, `${p.id}.geojson`);
  await writeJson(file, region);
  const centre = [+Number(p._centreRec.lon).toFixed(5), +Number(p._centreRec.lat).toFixed(5)];
  return { file, bbox, centre, centreName: p._centreRec.name, sources };
}

// ---- 3. extract + verify one archive ----
async function extract(input, out, regionArgs, z) {
  if (await exists(out)) return false;
  console.log(`  extract z0-${z} -> ${out}`);
  execFileSync(PMTILES, ['extract', input, out + '.part', ...regionArgs, `--maxzoom=${z}`, '--download-threads=4', '-q'], { stdio: 'inherit' });
  execFileSync('mv', [out + '.part', out]);
  return true;
}

function verify(file, centre, z, kind) {
  const showText = sh(['show', file]);
  const show = parseShow(showText);
  let verifyOk = true, verifyMsg = '';
  try { verifyMsg = execFileSync(PMTILES, ['verify', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch (e) { verifyOk = false; verifyMsg = String(e.stderr || e.message).trim(); }
  const [x, y] = lonLatToTile(centre[0], centre[1], z);
  const raw = execFileSync(PMTILES, ['tile', file, String(z), String(x), String(y)], { maxBuffer: 1 << 26 });
  const probe = { z, x, y, bytes: raw.length };
  if (kind === 'vector' && raw.length) probe.layers = mvtSummary(raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw);
  if (kind === 'terrain' && raw.length) probe.webp = webpSize(raw);
  return { show, show_text: showText.trim().split('\n'), verify_ok: verifyOk, verify: verifyMsg, probe, raw };
}

// Exact size of a lower-zoom cut, made locally from the downloaded file (no network), then deleted.
async function localCut(src, z, regionArgs) {
  await mkdir(TMP, { recursive: true });
  const out = join(TMP, `cut-z${z}.pmtiles`);
  await rm(out, { force: true });
  execFileSync(PMTILES, ['extract', src, out, ...regionArgs, `--maxzoom=${z}`, '-q'], { stdio: 'ignore' });
  const r = { z, bytes: await size(out), ...(({ addressed_tiles, tile_contents }) => ({ addressed_tiles, tile_contents }))(parseShow(sh(['show', out]))) };
  await rm(out, { force: true });
  return r;
}

// Remote dry run: tile count and the archive size pmtiles reports, without downloading tiles. Cached.
async function dryRunCaptured(input, regionArgs, z, cacheTag) {
  const p = join(CACHE, 'dryrun', `${cacheTag}-z${z}.txt`);
  let log;
  if (await exists(p)) log = await readFile(p, 'utf8');
  else {
    await mkdir(TMP, { recursive: true });
    const r = spawnSync(PMTILES, ['extract', input, join(TMP, 'dry.pmtiles'), ...regionArgs, `--maxzoom=${z}`, '--dry-run'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    log = (r.stdout || '') + (r.stderr || '');
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, log);
    await sleep(1100);
  }
  const tiles = Number((log.match(/Region tiles (\d+)/) || [])[1]);
  const sizeStr = (log.match(/archive size of ([\d.]+ \w+)/) || [])[1];
  return { z, region_tiles: tiles, dry_run_archive_size: sizeStr, approx_bytes: sizeStr ? parseHumanBytes(sizeStr) : null };
}

// ---- main ----
await mkdir(OUT, { recursive: true });
await mkdir(TMP, { recursive: true });
const tool = sh(['version']).trim();
const build = await chooseBuild();
console.log('pmtiles', tool, '| build', build.key, '|', build.note);

const report = { generated: new Date().toISOString().slice(0, 10), tool, build, vector: {}, terrain: null };
const catalog = [];

// existing trek pack (described, not copied)
{
  const trek = JSON.parse(await readFile(TREK_PACK_JSON, 'utf8'));
  const v = verify(TREK_PACK_FILE, [83.877845, 28.530748], 15, 'vector');
  catalog.push({
    id: 'trek', name: 'Annapurna trek (Kathmandu, Pokhara, ABC)', kind: 'vector',
    description: 'The main trek pack: Kathmandu valley, Pokhara and the Modi Khola valley up to ABC. Built by scripts/05-map-pack.mjs; lives at data/out/trek-z15.pmtiles (not copied here).',
    file: 'trek-z15.pmtiles', path: 'data/out/trek-z15.pmtiles', bytes: await size(TREK_PACK_FILE),
    minZoom: v.show.min_zoom, maxZoom: v.show.max_zoom, bounds: v.show.bounds, centre: [83.877845, 28.530748],
    build: trek.build.key, tiles: v.show.addressed_tiles,
  });
}

for (const p of VECTOR_PACKS) {
  if (!wanted(p.id)) continue;
  console.log(`\n== ${p.id}`);
  const reg = await resolveRegion(p);
  const regionArgs = [`--region=${reg.file}`];
  const tag = `${build.key.replace('.pmtiles', '')}-${p.id}-${sha(JSON.stringify(reg.bbox) + (p.polygonOf || ''))}`;
  const dry = [];
  for (const z of p.measure) { const d = await dryRunCaptured(build.url, regionArgs, z, tag); dry.push(d); console.log(`  dry-run z${z}: ${d.region_tiles} tiles, ${d.dry_run_archive_size}`); }
  let maxZoom = p.maxZoom;
  if (maxZoom === 'budget') {
    const ok = dry.filter((d) => d.approx_bytes < NEPAL_BUDGET_MB * 1048576).sort((a, b) => b.z - a.z)[0];
    if (!ok) throw new Error(`${p.id}: no measured zoom fits ${NEPAL_BUDGET_MB} MB`);
    maxZoom = ok.z;
  }
  const out = join(OUT, `${p.id}.pmtiles`);
  await extract(build.url, out, regionArgs, maxZoom);
  const v = verify(out, reg.centre, maxZoom, 'vector');
  if (!v.show.addressed_tiles || !v.probe.bytes || !Object.keys(v.probe.layers || {}).length) throw new Error(`${p.id}: verification failed`);
  const bytes = await size(out);
  const sizes = [{ z: maxZoom, bytes, mb: mb(bytes), addressed_tiles: v.show.addressed_tiles, tile_contents: v.show.tile_contents, measured: 'built file' }];
  for (const z of p.measure.filter((z) => z < maxZoom)) { const c = await localCut(out, z, regionArgs); sizes.push({ ...c, mb: mb(c.bytes), measured: 'local cut from built file' }); }
  for (const d of dry.filter((d) => d.z > maxZoom)) sizes.push({ z: d.z, bytes: d.approx_bytes, mb: mb(d.approx_bytes), addressed_tiles: d.region_tiles, measured: `pmtiles --dry-run estimate ("${d.dry_run_archive_size}", SI units, rounded)` });
  sizes.sort((a, b) => b.z - a.z);
  console.log(`  built z0-${maxZoom}: ${mb(bytes)} MB, ${v.show.addressed_tiles} tiles; verify ${v.verify_ok ? 'ok' : 'FAILED'}; probe z${v.probe.z}/${v.probe.x}/${v.probe.y} ${v.probe.bytes} B ${JSON.stringify(v.probe.layers)}`);
  report.vector[p.id] = { region: { file: `packs/regions/${p.id}.geojson`, bbox: reg.bbox, sources: reg.sources, nominatim: p._sourceUrl, margin_deg: p.bboxOf ? CITY_MARGIN_DEG : 0 }, centre: { lonlat: reg.centre, name: reg.centreName, osm: p.centreOf }, dry_run: dry, sizes, pmtiles_show: v.show_text, verify_ok: v.verify_ok, verify: v.verify, probe: v.probe };
  catalog.push({
    id: p.id, name: p.name, kind: 'vector', description: p.description,
    file: `${p.id}.pmtiles`, path: `data/packs/out/${p.id}.pmtiles`, bytes,
    minZoom: v.show.min_zoom, maxZoom: v.show.max_zoom, bounds: v.show.bounds, centre: reg.centre,
    build: build.key, tiles: v.show.addressed_tiles,
  });
}

// ---- terrain (Mapterhorn planet, Terrarium WebP 512 px, Copernicus GLO-30 over Nepal) ----
if (wanted('trek-terrain')) {
  console.log('\n== trek-terrain');
  const regionArgs = [`--bbox=${TREK_BBOX.join(',')}`];
  const remoteShow = parseShow(sh(['show', MAPTERHORN]));
  const dry = [];
  for (const z of [12, 11, 10, 9, 8]) {
    if (z > remoteShow.max_zoom) continue;
    const d = await dryRunCaptured(MAPTERHORN, regionArgs, z, `mapterhorn-trek-${sha(TREK_BBOX.join(','))}`);
    dry.push(d); console.log(`  dry-run z${z}: ${d.region_tiles} tiles, ${d.dry_run_archive_size}`);
  }
  const pick = dry.filter((d) => d.approx_bytes < TERRAIN_BUDGET_MB * 1048576).sort((a, b) => b.z - a.z)[0];
  const out = join(OUT, 'trek-terrain.pmtiles');
  await extract(MAPTERHORN, out, regionArgs, pick.z);
  const abc = [83.877845, 28.530748]; // ABC, out/places.json (ele_m 4116 from SRTM30)
  const v = verify(out, abc, pick.z, 'terrain');
  const bytes = await size(out);
  const sizes = [{ z: pick.z, bytes, mb: mb(bytes), addressed_tiles: v.show.addressed_tiles, measured: 'built file' }];
  for (const d of dry.filter((d) => d.z < pick.z)) { const c = await localCut(out, d.z, regionArgs); sizes.push({ ...c, mb: mb(c.bytes), measured: 'local cut from built file' }); }
  // Decode the ABC pixel (needs macOS sips to turn WebP into PNG) as an end-to-end check of the encoding.
  let abcCheck = null;
  try {
    const webp = join(TMP, 'abc.webp'), png = join(TMP, 'abc.png');
    await writeFile(webp, v.raw);
    execFileSync('sips', ['-s', 'format', 'png', webp, '--out', png], { stdio: 'ignore' });
    const img = decodePngRGB(await readFile(png));
    const n = 2 ** pick.z, r = (abc[1] * Math.PI) / 180;
    const fx = ((abc[0] + 180) / 360) * n, fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
    const px = Math.floor((fx - Math.floor(fx)) * img.w), py = Math.floor((fy - Math.floor(fy)) * img.h);
    const [R, G, B] = img.px(px, py);
    abcCheck = { pixel: [px, py], rgb: [R, G, B], terrarium_m: +(R * 256 + G + B / 256 - 32768).toFixed(1), mapbox_m_if_misread: +(-10000 + (R * 65536 + G * 256 + B) * 0.1).toFixed(1), compare: 'out/places.json ABC ele_m 4116 (SRTM30)', image: `${img.w}x${img.h}` };
    await rm(webp, { force: true }); await rm(png, { force: true });
  } catch (e) { abcCheck = { skipped: String(e.message).slice(0, 200) }; }
  console.log(`  built z0-${pick.z}: ${mb(bytes)} MB, ${v.show.addressed_tiles} tiles; probe ${JSON.stringify(v.probe)}; ABC ${JSON.stringify(abcCheck)}`);
  report.terrain = {
    source: MAPTERHORN, source_header: remoteShow, bbox: TREK_BBOX, dry_run: dry, sizes, pmtiles_show: v.show_text, verify_ok: v.verify_ok, probe: v.probe, abc_check: abcCheck,
    encoding: 'terrarium', tile_format: 'webp', tile_size: v.probe.webp?.w ?? null,
    maplibre_source: { type: 'raster-dem', url: 'pmtiles://<served path>/trek-terrain.pmtiles', encoding: 'terrarium', tileSize: v.probe.webp?.w ?? 512, maxzoom: pick.z, attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>' },
    attribution_sources: 'Mapterhorn (https://mapterhorn.com/attribution); over Nepal: Copernicus GLO-30, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA',
  };
  catalog.push({
    id: 'trek-terrain', name: 'Trek terrain (3D)', kind: 'terrain',
    description: 'Optional elevation add-on (raster-dem, Terrarium WebP) for Pokhara to Annapurna Base Camp. Source: Mapterhorn (Copernicus GLO-30).',
    file: 'trek-terrain.pmtiles', path: 'data/packs/out/trek-terrain.pmtiles', bytes,
    minZoom: v.show.min_zoom, maxZoom: v.show.max_zoom, bounds: v.show.bounds, centre: abc,
    build: `mapterhorn planet.pmtiles (download_urls.json version read at build time: see build-report.json)`, tiles: v.show.addressed_tiles,
    encoding: 'terrarium', tileSize: v.probe.webp?.w ?? 512,
  });
  try { report.terrain.mapterhorn_release = (await cachedFetch('mapterhorn', 'https://download.mapterhorn.com/download_urls.json')).version; } catch {}
  catalog.at(-1).build = `mapterhorn ${report.terrain.mapterhorn_release ?? '?'} planet.pmtiles`;
}

if (!only.length) {
  await writeJson(join(OUT, 'catalog.json'), catalog);
  await writeJson(join(OUT, 'build-report.json'), report);
  console.log(`\nwrote ${join(OUT, 'catalog.json')} (${catalog.length} entries) and build-report.json`);
} else {
  await writeJson(join(TMP, `partial-${only.join('_')}.json`), { catalog, report });
  console.log('\n--only given: catalog.json not rewritten; partial result in .cache/tmp/');
}
console.log('\nid\tmaxZ\tMB\ttiles');
for (const c of catalog) console.log(`${c.id}\t${c.maxZoom}\t${mb(c.bytes)}\t${c.tiles}`);
