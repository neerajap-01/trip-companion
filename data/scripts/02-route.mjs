// Route every leg with BRouter (OSM footpaths), resample elevation from the same DEM
// as places.json, compute distance/ascent/descent and sanity-check each leg.
// Output: out/route.geojson
import { join } from 'node:path';
import { LEGS } from '../config/legs.config.mjs';
import { OUT_DIR, readJson, writeJson, cachedFetch, demElevations, DEMS, haversine, pointLineDist, lineLength, ascentDescent, today } from './lib.mjs';

export const ELE_THRESHOLD_M = 10; // hysteresis for ascent/descent (see README)
const DENSIFY_M = 30; // SRTM GL1 cells are ~30 m; sample at least every 30 m
const GLO_WINDOW_M = 180; // GLO-90 is a 90 m grid read as nearest cell: average it over +/-90 m before use
const ALT_SMOOTH_M = 100; // alternative estimate only: moving average of the final profile over 100 m
const ENDPOINT_TOL_M = 300;
const DETOUR_FLAG = 3;
const PROFILES = ['hiking-mountain', 'hiking-beta', 'trekking'];

const { places } = await readJson(join(OUT_DIR, 'places.json'));
const P = Object.fromEntries(places.map((p) => [p.id, p]));

async function brouter(points, params = {}) {
  const lonlats = points.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join('|');
  const extra = Object.entries(params).map(([k, v]) => `&profile:${k}=${v}`).join('');
  let lastErr;
  for (const profile of PROFILES) {
    const url = `https://brouter.de/brouter?lonlats=${lonlats}&profile=${profile}&alternativeidx=0&format=geojson${extra}`;
    try {
      const j = await cachedFetch('brouter', [url], { timeoutMs: 120000 });
      return { profile, url, feature: j.features[0] };
    } catch (e) { lastErr = e; console.warn(`  BRouter ${profile} failed: ${e.message}`); }
  }
  throw lastErr;
}

function median(vals) {
  const v = vals.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return NaN;
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

// Centred moving average over a distance window (metres along the line).
function smoothAlong(dist, vals, windowM) {
  const out = [];
  let lo = 0, hi = 0, sum = 0;
  for (let i = 0; i < vals.length; i++) {
    while (hi < vals.length && dist[hi] <= dist[i] + windowM / 2) { sum += vals[hi]; hi++; }
    while (dist[lo] < dist[i] - windowM / 2) { sum -= vals[lo]; lo++; }
    out.push(sum / (hi - lo));
  }
  return out;
}

function densify(coords, maxStep) {
  const out = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i];
    const d = haversine(a, b);
    const n = Math.ceil(d / maxStep);
    for (let k = 1; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n]);
    out.push(b);
  }
  return out;
}

const features = [];
const warnings = [];
for (const leg of LEGS) {
  const a = P[leg.from], b = P[leg.to];
  if (!a || !b) { warnings.push(`${leg.from}->${leg.to}: unknown place id`); continue; }
  const pts = [[a.lon, a.lat], ...(leg.via ?? []), [b.lon, b.lat]];
  console.log(`route ${leg.from} -> ${leg.to}`);
  const { profile, url, feature } = await brouter(pts, leg.profileParams);
  const raw = feature.geometry.coordinates; // [lon, lat, ele(SRTM-derived, BRouter)]
  const dense = densify(raw.map((c) => [c[0], c[1], c[2]]), DENSIFY_M);
  const pts2 = dense.map(([lon, lat]) => ({ lon, lat }));
  const srtm = await demElevations(pts2, 'srtm30m');
  const glo = await demElevations(pts2, 'glo90');
  const brI = dense.map((c) => c[2]); // BRouter elevation, linearly interpolated onto densified points
  const along = [0];
  for (let i = 1; i < dense.length; i++) along.push(along[i - 1] + haversine(dense[i - 1], dense[i]));
  // GLO-90 via Open-Meteo is the nearest 90 m cell, so on a steep slope it jumps by tens of metres
  // between neighbouring cells; averaging over its own resolution (+/-90 m) removes the steps.
  const gloS = smoothAlong(along, glo, GLO_WINDOW_M);
  // Median of three sources per point: removes single-source spikes (e.g. the SRTM void-fill
  // artefact of up to +500 m in the Modi Khola gorge between Deurali and MBC).
  const coords = dense.map(([lon, lat], i) => [+lon.toFixed(6), +lat.toFixed(6), Math.round(median([srtm[i], gloS[i], brI[i]]))]);
  const perSource = {
    srtm30m: ascentDescent(srtm, ELE_THRESHOLD_M),
    glo90_smoothed: ascentDescent(gloS, ELE_THRESHOLD_M),
    brouter: ascentDescent(brI, ELE_THRESHOLD_M),
    glo90_raw: ascentDescent(glo, ELE_THRESHOLD_M),
  };
  // Alternatives kept for comparison (the app uses ascent_m/descent_m only):
  const medianRawGlo = ascentDescent(dense.map((_, i) => median([srtm[i], glo[i], brI[i]])), ELE_THRESHOLD_M); // previous method
  const smoothed100 = ascentDescent(smoothAlong(along, coords.map((c) => c[2]), ALT_SMOOTH_M), ELE_THRESHOLD_M);

  const distance = lineLength(coords);
  const straight = haversine([a.lon, a.lat], [b.lon, b.lat]);
  const dStart = pointLineDist([a.lon, a.lat], coords);
  const dEnd = pointLineDist([b.lon, b.lat], coords);
  const { ascent, descent } = ascentDescent(coords.map((c) => c[2]), ELE_THRESHOLD_M);
  const ad5 = ascentDescent(coords.map((c) => c[2]), 5);
  const eles = coords.map((c) => c[2]);

  const checks = [];
  if (dStart > ENDPOINT_TOL_M) checks.push(`start ${Math.round(dStart)} m from ${leg.from}`);
  if (dEnd > ENDPOINT_TOL_M) checks.push(`end ${Math.round(dEnd)} m from ${leg.to}`);
  if (straight > 0 && distance / straight > DETOUR_FLAG) checks.push(`route ${(distance / straight).toFixed(1)}x straight-line distance`);
  const core = ['srtm30m', 'glo90_smoothed', 'brouter']; // raw GLO-90 is noisy everywhere; not part of the check
  const ascs = core.map((k) => perSource[k].ascent);
  if (Math.max(...ascs) - Math.min(...ascs) > 150) checks.push(`elevation sources disagree on ascent: ${JSON.stringify(Object.fromEntries(core.map((k) => [k, perSource[k].ascent])))}`);
  // Uncertainty range = spread of three defensible estimates that fail in different ways.
  const est = [{ ascent, descent }, perSource.brouter, smoothed100];
  if (checks.length) warnings.push(`${leg.from}->${leg.to}: ${checks.join('; ')}`);

  features.push({
    type: 'Feature',
    properties: {
      from: leg.from,
      to: leg.to,
      distance_m: Math.round(distance),
      ascent_m: ascent,
      descent_m: descent,
      min_ele_m: Math.min(...eles),
      max_ele_m: Math.max(...eles),
      straight_m: Math.round(straight),
      endpoint_offset_m: [Math.round(dStart), Math.round(dEnd)],
      ascent_range_m: [Math.min(...est.map((x) => x.ascent)), Math.max(...est.map((x) => x.ascent))],
      descent_range_m: [Math.min(...est.map((x) => x.descent)), Math.max(...est.map((x) => x.descent))],
      ascent_m_thr5: ad5.ascent,
      descent_m_thr5: ad5.descent,
      ascent_m_smoothed100: smoothed100.ascent,
      descent_m_smoothed100: smoothed100.descent,
      ascent_m_median_raw_glo: medianRawGlo.ascent,
      descent_m_median_raw_glo: medianRawGlo.descent,
      ascent_by_source: Object.fromEntries(Object.entries(perSource).map(([k, v]) => [k, v.ascent])),
      descent_by_source: Object.fromEntries(Object.entries(perSource).map(([k, v]) => [k, v.descent])),
      brouter_track_length_m: Number(feature.properties['track-length']),
      router: `${feature.properties.creator ?? 'BRouter'} profile=${profile}${leg.profileParams ? ' ' + JSON.stringify(leg.profileParams) : ''}`,
      ...(leg.note ? { note: leg.note } : {}),
      checks: checks.length ? checks : ['ok'],
    },
    geometry: { type: 'LineString', coordinates: coords },
  });
}

await writeJson(join(OUT_DIR, 'route.geojson'), {
  type: 'FeatureCollection',
  properties: {
    generated: today(),
    geometry_source: 'BRouter public API (brouter.de) routing over OpenStreetMap footpaths; © OpenStreetMap contributors, ODbL',
    elevation_source: `per-vertex MEDIAN of three sources after densifying to <= ${DENSIFY_M} m: ${DEMS.srtm30m}; ${DEMS.glo90}, averaged over a ${GLO_WINDOW_M} m window along the line (a 90 m grid read as nearest cell); BRouter's own elevation (interpolated). Single-source spikes in the gorge are removed by the median. places.json ele_m uses SRTM30 alone, so leg endpoints can differ from it by a few tens of metres.`,
    ascent_method: `ascent_m/descent_m (recommended): ${ELE_THRESHOLD_M} m hysteresis on the median profile (a climb/drop is only counted once elevation moves >= ${ELE_THRESHOLD_M} m from the last counted level). ascent_range_m/descent_range_m = min..max of three estimates: recommended, BRouter elevation alone, and the median profile after a ${ALT_SMOOTH_M} m moving average. Alternatives: *_thr5 = 5 m hysteresis; *_smoothed100 = ${ALT_SMOOTH_M} m moving average first; *_median_raw_glo = median with unsmoothed GLO-90 (previous method); *_by_source = the ${ELE_THRESHOLD_M} m rule on each source alone. Cross-checked against published per-day figures (see data/README.md).`,
    checks: `endpoint within ${ENDPOINT_TOL_M} m of the place; route length <= ${DETOUR_FLAG}x straight line`,
    warnings,
  },
  features,
});

console.log('\nleg\tdist_km\tstraight_km\tasc\tdesc\tasc_range\tdesc_range\tasc_by_source\toffsets\tchecks');
for (const f of features) {
  const p = f.properties;
  console.log(`${p.from}->${p.to}\t${(p.distance_m / 1000).toFixed(2)}\t${(p.straight_m / 1000).toFixed(2)}\t${p.ascent_m}\t${p.descent_m}\t${p.ascent_range_m.join('-')}\t${p.descent_range_m.join('-')}\t${JSON.stringify(p.ascent_by_source)}\t${p.endpoint_offset_m}\t${p.checks.join('; ')}`);
}
if (warnings.length) console.log('\nWARNINGS:\n  ' + warnings.join('\n  '));
