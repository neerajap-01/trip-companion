// Shared helpers: cached + rate-limited HTTP, geo maths, file IO.
// Every network response is cached under data/.cache/ keyed by a hash of the
// request, and is never re-fetched once cached (delete the file to refresh).
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CACHE_DIR = join(DATA_DIR, '.cache');
export const OUT_DIR = join(DATA_DIR, 'out');
export const CONFIG_DIR = join(DATA_DIR, 'config');
export const TOOLS_DIR = join(DATA_DIR, '.tools');

// Generic UA: no personal or project identifiers in outbound requests.
export const USER_AGENT = 'trek-data-pipeline/1.0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequestAt = 0;
async function rateLimit(minGapMs = 1100) {
  const wait = lastRequestAt + minGapMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

export async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

export async function readJson(p) { return JSON.parse(await readFile(p, 'utf8')); }
export async function writeJson(p, obj) {
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, JSON.stringify(obj, null, 2) + '\n');
}

function cacheKey(ns, key) {
  return join(CACHE_DIR, ns, createHash('sha256').update(key).digest('hex').slice(0, 32));
}

/**
 * Fetch with disk cache, rate limit, retries with backoff on 429/5xx and mirror fallback.
 * @param {string} ns cache namespace (subfolder)
 * @param {string[]} urls candidate URLs (mirrors) for the same logical request
 * @param {object} opts { method, body, headers, as: 'json'|'text'|'buffer', cacheKey }
 */
export async function cachedFetch(ns, urls, opts = {}) {
  const { method = 'GET', body, headers = {}, as = 'json', retries = 4 } = opts;
  const logical = opts.cacheKey ?? `${method} ${urls[0]} ${body ?? ''}`;
  const base = cacheKey(ns, logical);
  const dataPath = base + '.body';
  if (await exists(dataPath)) {
    const buf = await readFile(dataPath);
    return decode(buf, as);
  }
  let lastErr;
  for (const url of urls) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      await rateLimit(opts.minGapMs);
      try {
        const res = await fetch(url, {
          method, body,
          headers: { 'User-Agent': USER_AGENT, ...headers },
          signal: AbortSignal.timeout(opts.timeoutMs ?? 180000),
        });
        if (res.status === 429 || res.status === 504 || res.status === 502 || res.status === 503) {
          lastErr = new Error(`HTTP ${res.status} from ${url}`);
          const retryAfter = Number(res.headers.get('retry-after'));
          // Honour Retry-After (e.g. Open-Meteo's hourly quota) up to 50 minutes; else exponential backoff.
          const backoff = retryAfter > 0 && retryAfter <= 3000 ? retryAfter * 1000 + 2000 : Math.min(60000, 3000 * 2 ** attempt);
          console.warn(`  ${lastErr.message}; retry in ${backoff / 1000}s`);
          await sleep(backoff);
          continue;
        }
        if (!res.ok) {
          const t = await res.text();
          lastErr = new Error(`HTTP ${res.status} from ${url}: ${t.slice(0, 300)}`);
          break; // non-retryable for this mirror; try next mirror
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (as === 'json') JSON.parse(buf.toString('utf8')); // validate before caching
        await mkdir(dirname(dataPath), { recursive: true });
        await writeFile(dataPath, buf);
        await writeFile(base + '.meta.json', JSON.stringify({ url, method, body: body ?? null, fetched_at: new Date().toISOString() }, null, 2));
        return decode(buf, as);
      } catch (e) {
        lastErr = e;
        if (e instanceof SyntaxError) break;
        const backoff = Math.min(60000, 3000 * 2 ** attempt);
        console.warn(`  ${e.message}; retry in ${backoff / 1000}s`);
        await sleep(backoff);
      }
    }
  }
  throw lastErr ?? new Error('fetch failed');
}

function decode(buf, as) {
  if (as === 'buffer') return buf;
  const s = buf.toString('utf8');
  return as === 'json' ? JSON.parse(s) : s;
}

export const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

export async function overpass(query) {
  const q = query.trim();
  return cachedFetch('overpass', OVERPASS_MIRRORS, {
    method: 'POST',
    body: 'data=' + encodeURIComponent(q),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    cacheKey: 'overpass ' + q,
  });
}

// ---- DEMs ----
// srtm30m: NASA SRTM GL1 (1 arc-second, ~30 m) via Open Topo Data public API, bilinear interpolation
//          (limits: 100 locations/request, 1 request/s, 1000 requests/day).
// glo90:   Copernicus DEM GLO-90 via Open-Meteo Elevation API. Returns the nearest 90 m cell (no
//          interpolation), so it is blocky in steep valleys; kept as a cross-check only.
export const DEMS = {
  srtm30m: 'NASA SRTM GL1 30 m (via Open Topo Data, bilinear)',
  glo90: 'Copernicus DEM GLO-90 (via Open-Meteo Elevation API)',
};

export async function demElevations(points, dem = 'srtm30m') {
  const out = [];
  for (let i = 0; i < points.length; i += 100) {
    const chunk = points.slice(i, i + 100);
    if (dem === 'srtm30m') {
      const locs = chunk.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('|');
      const j = await cachedFetch('opentopodata', [`https://api.opentopodata.org/v1/srtm30m?locations=${locs}&interpolation=bilinear`], { minGapMs: 1200 });
      if (j.status !== 'OK') throw new Error('opentopodata: ' + JSON.stringify(j).slice(0, 200));
      out.push(...j.results.map((r) => r.elevation));
    } else if (dem === 'glo90') {
      const lat = chunk.map((p) => p.lat.toFixed(6)).join(',');
      const lon = chunk.map((p) => p.lon.toFixed(6)).join(',');
      // Open-Meteo bills one unit per location (600/min): pace big batches.
      const j = await cachedFetch('open-meteo-elevation', [`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`], { minGapMs: Math.max(1100, chunk.length * 110) });
      out.push(...j.elevation);
    } else throw new Error('unknown DEM ' + dem);
  }
  return out;
}

// ---- geo maths ----
const R = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;
export function haversine(a, b) {
  const [lon1, lat1] = a, [lon2, lat2] = b;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** distance (m) from point p to segment ab, all [lon,lat]; local equirectangular approx */
export function pointSegDist(p, a, b) {
  const k = Math.cos(toRad(p[1]));
  const ax = (a[0] - p[0]) * k, ay = a[1] - p[1];
  const bx = (b[0] - p[0]) * k, by = b[1] - p[1];
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.sqrt(x * x + y * y) * (Math.PI / 180) * R;
}

export function pointLineDist(p, coords) {
  let best = Infinity;
  for (let i = 0; i < coords.length - 1; i++) best = Math.min(best, pointSegDist(p, coords[i], coords[i + 1]));
  if (coords.length === 1) best = haversine(p, coords[0]);
  return best;
}

export function lineLength(coords) {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}

/**
 * Ascent/descent with hysteresis: a change is only counted once the elevation
 * has moved more than `threshold` metres from the last accepted level.
 */
export function ascentDescent(elevs, threshold = 5) {
  let up = 0, down = 0;
  let ref = elevs.find((e) => Number.isFinite(e));
  for (const e of elevs) {
    if (!Number.isFinite(e)) continue;
    const d = e - ref;
    if (d >= threshold) { up += d; ref = e; }
    else if (d <= -threshold) { down += -d; ref = e; }
  }
  return { ascent: Math.round(up), descent: Math.round(down) };
}

export const today = () => new Date().toISOString().slice(0, 10);
