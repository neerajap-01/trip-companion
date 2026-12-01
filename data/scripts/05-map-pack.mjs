// Offline map pack: Protomaps planet extract (PMTiles) + glyphs + sprites.
// Re-runnable: existing outputs are kept; delete a file to rebuild it.
//   PROTOMAPS_BUILD=20261124 node scripts/05-map-pack.mjs   (pin a build; default = newest in the cached build list)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile, readdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CONFIG_DIR, OUT_DIR, TOOLS_DIR, cachedFetch, exists, writeJson, today } from './lib.mjs';

const PMTILES_VERSION = '1.31.2';
const PMTILES_ZIP = `go-pmtiles-${PMTILES_VERSION}_Darwin_arm64.zip`;
const PMTILES_URL = `https://github.com/protomaps/go-pmtiles/releases/download/v${PMTILES_VERSION}/${PMTILES_ZIP}`;
const PMTILES = join(TOOLS_DIR, 'pmtiles');
const REGION = join(CONFIG_DIR, 'map-region.geojson');
const ZOOMS = [15, 14, 13];
const KEEP_SMALLER = 14; // recommended lighter pack kept next to z15 (see README / map-pack.json)
const BASEMAPS_NPM = '@protomaps/basemaps';

// Probe tiles: [label, lon, lat]
const PROBES = [
  ['ABC (Annapurna Base Camp)', 83.877845, 28.530748],
  ['Thamel, Kathmandu', 85.312702, 27.716658],
];

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const fileSize = async (p) => (await stat(p)).size;

// ---- 1. pmtiles CLI ----
async function ensurePmtiles() {
  await mkdir(TOOLS_DIR, { recursive: true });
  const zipPath = join(TOOLS_DIR, PMTILES_ZIP);
  if (!(await exists(zipPath))) {
    console.log('download ' + PMTILES_URL);
    const buf = await cachedFetch('github-releases', [PMTILES_URL], { as: 'buffer', timeoutMs: 600000 });
    await writeFile(zipPath, buf);
  }
  if (!(await exists(PMTILES))) {
    const dir = join(TOOLS_DIR, 'pmtiles-unzip');
    await mkdir(dir, { recursive: true });
    sh('unzip', ['-o', zipPath, '-d', dir]);
    sh('cp', [join(dir, 'pmtiles'), PMTILES]);
    await chmod(PMTILES, 0o755);
  }
  return { version: sh(PMTILES, ['version']).trim(), zip_sha256: sha256(await readFile(zipPath)), url: PMTILES_URL };
}

// ---- 2. choose build ----
async function chooseBuild() {
  // Cached on first run, so re-runs keep using the same build unless PROTOMAPS_BUILD is set.
  const builds = await cachedFetch('protomaps-builds', ['https://build-metadata.protomaps.dev/builds.json']);
  const wanted = process.env.PROTOMAPS_BUILD;
  const b = wanted ? builds.find((x) => x.key === `${wanted}.pmtiles`) : builds.at(-1);
  if (!b) throw new Error(`build ${wanted} not in build list`);
  return { ...b, url: `https://build.protomaps.com/${b.key}`, listing: 'https://build-metadata.protomaps.dev/builds.json' };
}

// ---- 3. tiny MVT reader (layer names + feature counts) to prove a tile has data ----
function readVarint(buf, pos) {
  let result = 0, shift = 0, b;
  do { b = buf[pos++]; result += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
  return [result, pos];
}
function* fields(buf) {
  let pos = 0;
  while (pos < buf.length) {
    let key; [key, pos] = readVarint(buf, pos);
    const field = Math.floor(key / 8), wt = key & 7;
    if (wt === 0) { let v; [v, pos] = readVarint(buf, pos); yield [field, wt, v]; }
    else if (wt === 2) { let len; [len, pos] = readVarint(buf, pos); yield [field, wt, buf.subarray(pos, pos + len)]; pos += len; }
    else if (wt === 1) { pos += 8; } else if (wt === 5) { pos += 4; } else throw new Error('bad wire type ' + wt);
  }
}
function mvtSummary(buf) {
  const layers = {};
  for (const [f, wt, v] of fields(buf)) {
    if (f !== 3 || wt !== 2) continue;
    let name = '?', features = 0;
    for (const [lf, lwt, lv] of fields(v)) {
      if (lf === 1 && lwt === 2) name = Buffer.from(lv).toString('utf8');
      if (lf === 2 && lwt === 2) features++;
    }
    layers[name] = features;
  }
  return layers;
}
function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [x, y];
}

function parseShow(text) {
  const get = (re) => (text.match(re) || [])[1];
  return {
    tile_type: get(/tile type:\s*(.+)/i),
    min_zoom: Number(get(/min zoom:\s*(\d+)/i)),
    max_zoom: Number(get(/max zoom:\s*(\d+)/i)),
    bounds: get(/bounds:\s*(.+)/i),
    addressed_tiles: Number(get(/addressed tiles count:\s*(\d+)/i)),
    tile_entries: Number(get(/tile entries count:\s*(\d+)/i)),
    tile_contents: Number(get(/tile contents count:\s*(\d+)/i)),
    tile_compression: get(/tile compression:\s*(.+)/i),
  };
}

// ---- 4. glyphs + sprites ----
const LATIN_DEVANAGARI_RANGES = ['0-255', '256-511', '2304-2559', '8192-8447'];
const SMALL_RANGE_BYTES = 1024; // also bundle any range file this small (mostly empty stubs) so MapLibre never 404s on them
async function fetchAssets(fontStacks) {
  const repo = 'protomaps/basemaps-assets';
  const head = await cachedFetch('github-api', [`https://api.github.com/repos/${repo}/commits/main`]);
  const sha = head.sha;
  const assetsDir = join(OUT_DIR, 'map-assets');
  const files = [];
  for (const stack of fontStacks) {
    const listing = await cachedFetch('github-api', [`https://api.github.com/repos/${repo}/contents/fonts/${encodeURIComponent(stack)}?ref=${sha}`]);
    const wanted = listing.filter((f) => f.name.endsWith('.pbf') && (LATIN_DEVANAGARI_RANGES.includes(f.name.replace('.pbf', '')) || f.size <= SMALL_RANGE_BYTES
      // the Devanagari "v1" stack holds pre-shaped glyphs in the Private Use Area; bundle all its non-empty ranges
      || stack.includes('Devanagari')));
    for (const f of wanted) files.push({ rel: `fonts/${stack}/${f.name}`, src: `fonts/${stack}/${f.name}`, size: f.size });
  }
  const sprites = await cachedFetch('github-api', [`https://api.github.com/repos/${repo}/contents/sprites/v4?ref=${sha}`]);
  for (const f of sprites) files.push({ rel: `sprites/v4/${f.name}`, src: `sprites/v4/${f.name}`, size: f.size });
  const ofl = 'fonts/OFL.txt';
  files.push({ rel: ofl, src: ofl });
  let total = 0;
  for (const f of files) {
    const dest = join(assetsDir, f.rel);
    if (!(await exists(dest))) {
      const url = `https://raw.githubusercontent.com/${repo}/${sha}/${f.src.split('/').map(encodeURIComponent).join('/')}`;
      const buf = await cachedFetch('basemaps-assets', [url], { as: 'buffer', minGapMs: 250 });
      await mkdir(join(dest, '..'), { recursive: true });
      await writeFile(dest, buf);
    }
    total += await fileSize(dest);
  }
  return { repo: `https://github.com/${repo}`, commit: sha, files: files.length, total_bytes: total };
}

async function basemapsStyleInfo() {
  const meta = await cachedFetch('npm', [`https://registry.npmjs.org/${BASEMAPS_NPM}`]);
  const latest = meta['dist-tags'].latest;
  const tgzUrl = meta.versions[latest].dist.tarball;
  const dir = join(TOOLS_DIR, `basemaps-${latest}`);
  if (!(await exists(dir))) {
    const tgz = await cachedFetch('npm', [tgzUrl], { as: 'buffer' });
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'pkg.tgz'), tgz);
    sh('tar', ['xzf', join(dir, 'pkg.tgz'), '-C', dir]);
  }
  const js = await readFile(join(dir, 'package', 'dist', 'basemaps.js'), 'utf8');
  const fonts = [...new Set([...js.matchAll(/"(Noto Sans[^"]*)"/g)].map((m) => m[1]))].sort();
  const src = await readFile(join(dir, 'package', 'src', 'generate_style.ts'), 'utf8');
  const spriteBase = (src.match(/basemaps-assets\/sprites\/(v\d+)/) || [])[1];
  return { npm_package: BASEMAPS_NPM, version: latest, tarball: tgzUrl, font_stacks: fonts, sprite_set: spriteBase };
}

// ---- main ----
const tool = await ensurePmtiles();
console.log('pmtiles', tool.version);
const build = await chooseBuild();
console.log('build', build.key, 'tiles version', build.version);

const extracts = {};
const z15 = join(OUT_DIR, 'trek-z15.pmtiles');
for (const z of ZOOMS) {
  const out = join(OUT_DIR, `trek-z${z}.pmtiles`);
  if (!(await exists(out))) {
    // z15 comes from the remote planet; lower zooms are cut from the local z15 file (no extra load on the server).
    const input = z === 15 ? build.url : z15;
    console.log(`extract z${z} from ${input}`);
    sh(PMTILES, ['extract', input, out, `--region=${REGION}`, `--maxzoom=${z}`, '--download-threads=4'], { stdio: 'inherit' });
  }
  const show = sh(PMTILES, ['show', out]);
  extracts[z] = { file: `out/trek-z${z}.pmtiles`, bytes: await fileSize(out), ...parseShow(show) };
  if (z === 15) {
    extracts[z].pmtiles_show = show.trim().split('\n');
    extracts[z].probes = [];
    for (const [label, lon, lat] of PROBES) {
      for (const pz of [15, 14]) {
        const [x, y] = lonLatToTile(lon, lat, pz);
        const raw = execFileSync(PMTILES, ['tile', out, String(pz), String(x), String(y)], { maxBuffer: 1 << 26 });
        let mvt = raw;
        if (raw[0] === 0x1f && raw[1] === 0x8b) mvt = gunzipSync(raw);
        const layers = raw.length ? mvtSummary(mvt) : {};
        extracts[z].probes.push({ label, z: pz, x, y, bytes: raw.length, layers });
      }
    }
  }
}

const keep = new Set([15, KEEP_SMALLER]);
for (const z of ZOOMS) {
  if (!keep.has(z)) { await rm(join(OUT_DIR, `trek-z${z}.pmtiles`), { force: true }); extracts[z].kept = false; }
  else extracts[z].kept = true;
}

const style = await basemapsStyleInfo();
console.log('style', style.version, style.font_stacks);
const assets = await fetchAssets(style.font_stacks);

const mb = (b) => +(b / 1048576).toFixed(1);
await writeJson(join(OUT_DIR, 'map-pack.json'), {
  generated: today(),
  build: {
    url: build.url,
    key: build.key,
    uploaded: build.uploaded,
    planet_bytes: build.size,
    b3sum: build.b3sum,
    listing: build.listing,
    basemap_tiles_version: build.version,
  },
  style: {
    note: `Tiles are Protomaps basemap schema v${build.version}. Use ${BASEMAPS_NPM} ${style.version} (latest at generation time) with sprite set ${style.sprite_set}; check the basemaps CHANGELOG that the style major you pin supports tiles v${String(build.version).split('.')[0]}.x.`,
    ...style,
  },
  region: 'config/map-region.geojson',
  tool,
  extracts: Object.fromEntries(Object.entries(extracts).map(([z, e]) => [`z${z}`, { ...e, mb: mb(e.bytes) }])),
  recommended: { primary: 'z15', lighter_alternative: `z${KEEP_SMALLER}` },
  assets: { dir: 'out/map-assets', ...assets, mb: mb(assets.total_bytes),
    glyphs_url_template: 'map-assets/fonts/{fontstack}/{range}.pbf', sprite_url: 'map-assets/sprites/v4/light (or dark)',
    ranges_bundled: `${LATIN_DEVANAGARI_RANGES.join(', ')} for Latin stacks; every non-empty range of the Devanagari v1 stack; plus every range file <= ${SMALL_RANGE_BYTES} bytes (empty stubs)`,
    app_note: 'MapLibre requests a glyph range per character block; serve an empty PBF for any range not bundled so labels never fail offline.' },
  attribution: 'Protomaps © OpenStreetMap contributors (ODbL). Fonts: Noto Sans, SIL Open Font License (OFL.txt bundled).',
});

console.log('\nzoom\tMB\taddressed\tentries\tcontents');
for (const z of ZOOMS) { const e = extracts[z]; console.log(`z${z}\t${mb(e.bytes)}\t${e.addressed_tiles}\t${e.tile_entries}\t${e.tile_contents}\t${e.kept ? 'kept' : 'deleted'}`); }
for (const p of extracts[15].probes) console.log(`probe ${p.label} z${p.z}/${p.x}/${p.y}: ${p.bytes} B, layers ${JSON.stringify(p.layers)}`);
console.log(`assets: ${assets.files} files, ${mb(assets.total_bytes)} MB`);
