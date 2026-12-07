/**
 * Routes the group can choose between. Three kinds:
 * - built in: the mapped trails of the Annapurna area, joined into the usual ways up and down;
 * - imported: from a GPX or KML file, or a Google Maps directions link;
 * - a recorded walk, saved as a route.
 * Anyone picks one as "the group's route"; that choice is saved in the trip, so every phone shows it.
 * The day-by-day plan is separate and is never changed by choosing a route.
 */
import { newEntityId, readRoute, TRIP_EID, TYPES, type RouteStop } from '@trek/core';
import { useMemo } from 'react';
import { createStore } from '@/lib/prefs.ts';
import { commit } from '@/lib/store.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';
import { haversine, pathBetween, PLACE_BY_ID, type PathLeg } from './geo.ts';
import { PLACES } from './places.ts';

export interface RouteOption {
  id: string;
  name: string;
  detail: string;
  kind: 'builtin' | 'saved';
  line: [number, number][];
  stops: RouteStop[];
  distanceM: number;
  /** For a built-in route: the mapped trails it is made of, which carry heights and junctions. */
  legs?: PathLeg[];
}

/** A route read from a file or link, shown on the map for a yes or no before it is added. */
export interface RouteDraft {
  name: string;
  source: 'file' | 'link' | 'walk';
  line: [number, number][];
  stops: RouteStop[];
  distanceM: number;
  /** Something the person should know before accepting, such as "straight lines between the stops". */
  note: string;
}
export const routePreview = createStore<RouteDraft | null>(null);

export const lineLength = (line: [number, number][]) => line.reduce((sum, p, i) => (i === 0 ? 0 : sum + haversine({ lat: line[i - 1]![1], lon: line[i - 1]![0] }, { lat: p[1], lon: p[0] })), 0);

/** The mapped trail through a list of places, in order. Null if two of them are not joined by a mapped trail. */
function trailThrough(ids: string[]): { line: [number, number][]; distanceM: number; legs: PathLeg[] } | null {
  const line: [number, number][] = [];
  const legs: PathLeg[] = [];
  let distanceM = 0;
  for (let i = 1; i < ids.length; i++) {
    const path = pathBetween(ids[i - 1]!, ids[i]!);
    if (!path) return null;
    for (const leg of path) {
      legs.push(leg);
      const points = leg.reversed ? [...leg.line].reverse() : leg.line;
      for (const [lon, lat] of points) line.push([lon, lat]);
      distanceM += leg.distance;
    }
  }
  return { line, distanceM, legs };
}

const BUILT_IN: { id: string; name: string; detail: string; via: string[] }[] = [
  { id: 'up-jhinu', name: 'Jhinu Danda to Base Camp', detail: 'The usual way up: Chhomrong, Bamboo, Deurali', via: ['jhinu-danda', 'chhomrong', 'bamboo', 'deurali', 'mbc', 'abc'] },
  { id: 'up-ghandruk', name: 'Ghandruk to Base Camp', detail: 'Up through Chhomrong, Bamboo and Deurali', via: ['ghandruk', 'chhomrong', 'abc'] },
  { id: 'up-siwai', name: 'Siwai to Base Camp', detail: 'Up past Jhinu Danda and its hot springs', via: ['siwai', 'jhinu-danda', 'chhomrong', 'abc'] },
  { id: 'up-kande', name: 'Kande to Base Camp', detail: 'The longer way, by Pothana and Landruk', via: ['kande', 'landruk', 'jhinu-danda', 'chhomrong', 'abc'] },
  { id: 'down-jhinu', name: 'Base Camp down to Jhinu Danda', detail: 'The same trail back, to the hot springs', via: ['abc', 'mbc', 'deurali', 'bamboo', 'chhomrong', 'jhinu-danda'] },
  { id: 'down-siwai', name: 'Base Camp down to Siwai', detail: 'By Jhinu Danda, to the jeep road', via: ['abc', 'chhomrong', 'jhinu-danda', 'siwai'] },
  { id: 'down-ghandruk', name: 'Base Camp down to Ghandruk', detail: 'By Jhinu Danda, to the jeeps at Ghandruk', via: ['abc', 'chhomrong', 'jhinu-danda', 'ghandruk'] },
  { id: 'down-kande', name: 'Base Camp down to Kande', detail: 'By Landruk, Tolka and Australian Camp', via: ['abc', 'chhomrong', 'jhinu-danda', 'landruk', 'kande'] },
];
export const BUILT_IN_ROUTES: RouteOption[] = BUILT_IN.flatMap((r) => {
  const trail = trailThrough(r.via);
  if (!trail) return [];
  const stops = r.via.map((id) => PLACE_BY_ID.get(id)!).map((p) => ({ name: p.name, lat: p.lat, lon: p.lon }));
  return [{ id: `builtin:${r.id}`, name: r.name, detail: r.detail, kind: 'builtin' as const, line: trail.line, stops, distanceM: trail.distanceM, legs: trail.legs }];
});

/** Every route on offer, and which one the group has chosen. */
export function useRoutes(): { options: RouteOption[]; chosen: RouteOption | null } {
  const { tripId, trip } = useTrip();
  const saved = useEntities(tripId, TYPES.route, readRoute);
  return useMemo(() => {
    const options: RouteOption[] = [
      ...(saved ?? []).map((r) => ({ id: r.id, name: r.name, detail: r.source === 'walk' ? 'A recorded walk' : r.source === 'link' ? 'From a map link' : 'From a file', kind: 'saved' as const, line: r.line, stops: r.stops, distanceM: r.distanceM })),
      ...BUILT_IN_ROUTES,
    ];
    return { options, chosen: options.find((o) => o.id === trip.route) ?? null };
  }, [saved, trip.route]);
}

/** Make a route the group's route ('' for none). Everyone sees the change. */
export const chooseRoute = (trip: string, id: string) => commit(trip, { type: TYPES.trip, eid: TRIP_EID, fields: { route: id } });
export const deleteRoute = (trip: string, id: string) => commit(trip, { type: TYPES.route, eid: id, fields: { deleted: true } });
/** Add a previewed route to the trip. Returns its id. */
export async function saveRoute(trip: string, member: string, draft: RouteDraft): Promise<string> {
  const id = newEntityId();
  await commit(trip, {
    type: TYPES.route,
    eid: id,
    fields: { name: draft.name, source: draft.source, member, line: draft.line.map(([lon, lat]) => [+lon.toFixed(5), +lat.toFixed(5)]), stops: draft.stops.map((s) => ({ name: s.name, lat: +s.lat.toFixed(5), lon: +s.lon.toFixed(5) })), distanceM: Math.round(draft.distanceM) },
  });
  return id;
}

// ------------------------------------------------------------------ making a long line shorter

/** Drop points that barely change the shape, until the line is short enough to store and draw quickly. */
export function simplify(line: [number, number][], maxPoints = 1500): [number, number][] {
  if (line.length <= maxPoints) return line;
  let tolerance = 0.00003; // about 3 m
  let out = line;
  while (out.length > maxPoints) {
    out = douglasPeucker(line, tolerance);
    tolerance *= 1.8;
  }
  return out;
}
function douglasPeucker(points: [number, number][], tolerance: number): [number, number][] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = -1;
    const [ax, ay] = points[first]!;
    const [bx, by] = points[last]!;
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy) || 1e-12;
    for (let i = first + 1; i < last; i++) {
      const distance = Math.abs(dy * points[i]![0] - dx * points[i]![1] + bx * ay - by * ax) / length;
      if (distance > worst) {
        worst = distance;
        index = i;
      }
    }
    if (index >= 0 && worst > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// ------------------------------------------------------------------ reading files

const okPoint = (lon: number, lat: number) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

function draft(name: string, source: RouteDraft['source'], line: [number, number][], stops: RouteStop[], note = ''): RouteDraft {
  const short = simplify(line);
  return { name: name.trim().slice(0, 80) || 'Imported route', source, line: short, stops: stops.slice(0, 60), distanceM: lineLength(short), note };
}

/** Read a route out of a GPX, KML or GeoJSON file's text. Throws a message meant for the person if there is none. */
export function routeFromFile(text: string, fileName: string): RouteDraft {
  const fallbackName = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ');
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) return fromGeoJson(trimmed, fallbackName);
  const doc = new DOMParser().parseFromString(trimmed, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('That file could not be read. Use a GPX or KML file.');
  const all = (tag: string, within: Element | Document = doc) => [...within.getElementsByTagName(tag)];
  const text1 = (el: Element | Document, tag: string) => all(tag, el)[0]?.textContent?.trim() ?? '';
  const line: [number, number][] = [];
  const stops: RouteStop[] = [];
  if (all('gpx').length > 0) {
    // A recorded track first; failing that, a planned route's turn points.
    for (const pt of all('trkpt').length > 0 ? all('trkpt') : all('rtept')) {
      const lat = Number(pt.getAttribute('lat'));
      const lon = Number(pt.getAttribute('lon'));
      if (okPoint(lon, lat)) line.push([lon, lat]);
    }
    for (const pt of all('wpt')) {
      const lat = Number(pt.getAttribute('lat'));
      const lon = Number(pt.getAttribute('lon'));
      if (okPoint(lon, lat)) stops.push({ name: text1(pt, 'name'), lat, lon });
    }
    const name = text1(all('trk')[0] ?? all('rte')[0] ?? doc, 'name') || text1(all('metadata')[0] ?? doc, 'name');
    if (line.length < 2 && stops.length < 2) throw new Error('That GPX file has no track, route or places in it.');
    return draft(name || fallbackName, 'file', line.length >= 2 ? line : stops.map((s) => [s.lon, s.lat]), stops, line.length >= 2 ? '' : 'This file holds places only, so they are joined by straight lines.');
  }
  if (all('kml').length > 0 || all('Placemark').length > 0) {
    for (const mark of all('Placemark')) {
      const name = text1(mark, 'name');
      for (const coords of all('coordinates', mark)) {
        const points = (coords.textContent ?? '').trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter((c) => okPoint(c[0]!, c[1]!));
        if (coords.parentElement?.tagName === 'Point' && points[0]) stops.push({ name, lat: points[0][1]!, lon: points[0][0]! });
        else for (const c of points) line.push([c[0]!, c[1]!]);
      }
    }
    if (line.length < 2 && stops.length < 2) throw new Error('That KML file has no line or places in it.');
    return draft(text1(all('Document')[0] ?? doc, 'name') || fallbackName, 'file', line.length >= 2 ? line : stops.map((s) => [s.lon, s.lat]), stops, line.length >= 2 ? '' : 'This file holds places only, so they are joined by straight lines.');
  }
  throw new Error('That is not a GPX or KML file.');
}

function fromGeoJson(text: string, name: string): RouteDraft {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('That file could not be read.');
  }
  const line: [number, number][] = [];
  const stops: RouteStop[] = [];
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const g = node as { type?: string; features?: unknown[]; geometry?: unknown; geometries?: unknown[]; coordinates?: unknown; properties?: { name?: unknown } };
    if (g.type === 'FeatureCollection') return void g.features?.forEach(walk);
    if (g.type === 'Feature') {
      const geometry = g.geometry as { type?: string; coordinates?: number[] } | undefined;
      if (geometry?.type === 'Point' && Array.isArray(geometry.coordinates) && okPoint(geometry.coordinates[0]!, geometry.coordinates[1]!)) stops.push({ name: typeof g.properties?.name === 'string' ? g.properties.name : '', lon: geometry.coordinates[0]!, lat: geometry.coordinates[1]! });
      else walk(g.geometry);
      return;
    }
    if (g.type === 'GeometryCollection') return void g.geometries?.forEach(walk);
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? (g.coordinates as unknown[]) : [];
    for (const l of lines as number[][][]) for (const c of l ?? []) if (okPoint(c[0]!, c[1]!)) line.push([c[0]!, c[1]!]);
  };
  walk(json);
  if (line.length < 2 && stops.length < 2) throw new Error('That file has no line or places in it.');
  return draft(name, 'file', line.length >= 2 ? line : stops.map((s) => [s.lon, s.lat]), stops);
}

// ------------------------------------------------------------------ reading a Google Maps link

const isShortLink = (url: URL) => url.hostname === 'maps.app.goo.gl' || url.hostname === 'goo.gl';

/** Find a place of the offline map by a name typed in a link. */
function knownPlace(name: string): { name: string; lat: number; lon: number; id: string } | null {
  const wanted = name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!wanted) return null;
  const first = wanted.split(',')[0]!.trim();
  const hit = PLACES.find((p) => p.name.toLowerCase() === first) ?? PLACES.find((p) => first.length >= 4 && (p.name.toLowerCase().includes(first) || first.includes(p.name.toLowerCase().replace(/ \(.*$/, ''))));
  return hit ? { name: hit.name, lat: hit.lat, lon: hit.lon, id: hit.id } : null;
}

/**
 * Read the stops out of a Google Maps directions link. A link names the stops but does not hold the
 * drawn road or path (only Google's paid service gives that), so: between two stops that are both on
 * the mapped trail, the trail is followed; otherwise they are joined by a straight line.
 * `expand` turns a short "maps.app.goo.gl" link into the full one (it needs the internet).
 */
export async function routeFromLink(link: string, expand: (url: string) => Promise<string>): Promise<RouteDraft> {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw new Error('That is not a link. Copy the whole link from Google Maps (Share, then Copy link).');
  }
  if (isShortLink(url)) url = new URL(await expand(url.href));
  if (!/(^|\.)google\.[a-z.]+$/.test(url.hostname) || !url.pathname.includes('/maps')) throw new Error('That is not a Google Maps link.');

  let names: string[] = [];
  const dir = url.pathname.split('/dir/')[1];
  if (dir !== undefined) names = dir.split('/').filter((part) => part && !part.startsWith('@') && !part.startsWith('data=')).map((part) => decodeURIComponent(part.replace(/\+/g, ' ')));
  else if (url.searchParams.get('destination')) names = [url.searchParams.get('origin') ?? '', ...(url.searchParams.get('waypoints') ?? '').split('|'), url.searchParams.get('destination') ?? ''].filter(Boolean);
  if (names.length < 2) throw new Error('That link is not a set of directions. In Google Maps, set up the directions with all the stops, then share that.');

  // The positions of the stops, where the link carries them (in a packed "data" part, as longitude then latitude).
  const packed = [...url.href.matchAll(/!1d(-?\d+\.\d+)!2d(-?\d+\.\d+)/g)].map((m) => ({ lon: Number(m[1]), lat: Number(m[2]) }));
  const stops: (RouteStop & { id?: string })[] = [];
  let next = 0;
  for (const name of names) {
    const typed = /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/.exec(name);
    const known = knownPlace(name);
    if (typed && okPoint(Number(typed[2]), Number(typed[1]))) stops.push({ name: 'Pinned place', lat: Number(typed[1]), lon: Number(typed[2]) });
    else if (packed.length === names.filter((n) => !/^\s*-?\d+\.\d+\s*,/.test(n)).length && packed[next]) stops.push({ name: name.split(',')[0]!, ...packed[next++]! });
    else if (known) stops.push(known);
    else throw new Error(`The link does not say where “${name.split(',')[0]}” is, and it is not a place in the offline map. Open the link in Google Maps on a computer and copy it from the address bar, or use a GPX or KML file.`);
  }
  // Tie stops to the mapped trail where they sit on it, so the trail can be followed between them.
  for (const stop of stops) if (!stop.id) stop.id = PLACES.find((p) => haversine(p, stop) < 250)?.id;

  const line: [number, number][] = [];
  let straight = false;
  for (let i = 0; i < stops.length; i++) {
    const from = stops[i - 1];
    const to = stops[i]!;
    const trail = from?.id && to.id ? trailThrough([from.id, to.id]) : null;
    if (trail) line.push(...trail.line);
    else {
      if (from) straight = true;
      line.push([to.lon, to.lat]);
    }
  }
  return draft(`${stops[0]!.name} to ${stops[stops.length - 1]!.name}`, 'link', line, stops.map(({ name, lat, lon }) => ({ name, lat, lon })), straight ? 'A map link names the stops but not the path between them, so stretches off the mapped trail are drawn as straight lines.' : '');
}
