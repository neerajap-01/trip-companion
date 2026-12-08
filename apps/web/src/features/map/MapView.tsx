import 'maplibre-gl/dist/maplibre-gl.css';
import { layers, namedFlavor } from '@protomaps/basemaps';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LngLatBoundsLike, StyleSpecification } from 'maplibre-gl';
// The map decodes tiles in a background worker. It is a separate file, bundled with the app so it works offline.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { FileSource, PMTiles, Protocol } from 'pmtiles';
import type { MemberColor } from '@trek/core';
import { useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MovingAvatar } from '@/ui/avatars.tsx';
import poisJson from '@/data/pois.json';
import { MAP_PACK } from '@/lib/mapPack.ts';
import { LEGS, type PathLeg } from './geo.ts';

export interface Pin {
  id: string;
  lat: number;
  lon: number;
  /** The one number the pin shows: altitude in metres. */
  label: string;
  title: string;
  /** Tonight's stop is drawn filled. */
  emphasis: boolean;
}

export type MapAction = 'me' | 'all' | 'today' | 'zoomIn' | 'zoomOut' | 'tilt' | 'flat' | 'north' | 'goto' | 'navigate' | 'fit';
export interface MapCommand {
  what: MapAction;
  tick: number;
  /** For 'goto': where to fly. */
  at?: { lat: number; lon: number; zoom?: number };
  /** For 'fit': the area to show, as west, south, east, north. */
  box?: [number, number, number, number];
}

/** One of the small dots: a water point, a clinic, a lodge. */
export interface Poi {
  name: string;
  kind: string;
  lat: number;
  lon: number;
}
/** The map's own drawings (routes, walks, dots): a name written by one of these is not a place's name on the map. */
const OWN_SOURCES = new Set(['route', 'today', 'tracks', 'wayback', 'routes', 'pois']);
export const POI_LAYERS = { health: 'poi-health', water: 'poi-water', lodges: 'poi-lodges' } as const;
export type PoiGroup = keyof typeof POI_LAYERS;

/** A member shown on the map at their last shared position. */
export interface PersonPin {
  id: string;
  name: string;
  lat: number;
  lon: number;
  art: string;
  /** Their own photo, when that is their picture. */
  photo?: string;
  /** Their moving picture, if they recorded one: which trip's file, and its hash. */
  clip?: { trip: string; hash: string };
  /** Not a person: the group's meeting point, drawn as a flag. */
  meet?: boolean;
  color: MemberColor;
  speaking: boolean;
  /** Not connected right now, or the position is old: drawn faded. */
  stale: boolean;
}

/** Another map on the phone (a city), shown on the same map as the main one. */
export interface ExtraMap {
  file: File;
  bounds: [number, number, number, number];
  /** A whole country at lower detail: drawn underneath, and seen wherever the detailed maps have nothing. */
  overview?: boolean;
  maxZoom?: number;
}

/** A route drawn over the map. A preview is dashed, to show it is not part of the trip yet. */
export interface DrawnRoute {
  id: string;
  line: [number, number][];
  stops: { name: string; lat: number; lon: number }[];
  preview?: boolean;
}

interface Props {
  /** The detailed trek map, if it is on the phone. Without it the map still opens, on whichever maps are. */
  pack: File | null;
  /** Other downloaded maps. */
  extras?: ExtraMap[];
  /** Height data for the tilted view, if that add-on is on the phone. */
  terrain?: File | null;
  pins: Pin[];
  /** The other members, where they last shared their position. */
  people?: PersonPin[];
  onPerson?: (id: string) => void;
  /** Legs to highlight: today's walk. */
  today: PathLeg[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  me: { lat: number; lon: number } | null;
  /** Bumped to ask the map to do something. */
  focus: MapCommand;
  /** Reports how the map is turned and tilted, for the compass needle and the 3D button. */
  onView?: (view: { bearing: number; pitch: number }) => void;
  /** Routes to draw boldly: the group's chosen one, and one being previewed before it is imported. */
  routes?: DrawnRoute[];
  /** Line layers to hide: 'trails' (every mapped trail), 'route', 'today', 'walks'. */
  hiddenLines?: string[];
  /** Where to open the map: the phone's last known position, if it has one. */
  start?: { lat: number; lon: number } | null;
  /** Recorded walks to draw. `live` is the one being recorded now. */
  tracks?: { id: string; line: [number, number][]; live?: boolean }[];
  /** While the person is off the route: the way they came, back to where they left it. */
  wayBack?: [number, number][];
  /** Called when the person moves the map with a finger (so the screen can stop re-centring it). */
  onDrag?: () => void;
  /** When set, the map turns so that this compass heading points up the screen. */
  heading?: number | null;
  /** A dot was tapped (or, with null, the tap missed everything). */
  onPoi?: (poi: Poi | null) => void;
  /** Reports the point at the centre of the map whenever it stops moving. */
  onCentre?: (centre: { lat: number; lon: number }) => void;
  /** Kinds of dot switched off in the legend. */
  hidden?: PoiGroup[];
}

const protocol = new Protocol();
let protocolAdded = false;

/**
 * Every map file on the phone, main one first. The map asks for each tile by its position; the answer
 * comes from the first file that covers that spot and holds the tile. This is what lets several
 * separately downloaded maps (the trek, a city) appear as one.
 */
let stack: { tiles: PMTiles; bounds: [number, number, number, number] }[] = [];
function touches(bounds: [number, number, number, number], z: number, x: number, y: number): boolean {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return east >= bounds[0] && west <= bounds[2] && lat(y) >= bounds[1] && lat(y + 1) <= bounds[3];
}
/** The overview map, if one is on the phone: its own source, because it stops at a lower zoom than the detailed maps. */
let wideStack: typeof stack = [];
async function tileFromStack(url: string, from = stack): Promise<{ data: ArrayBuffer }> {
  const match = /(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if (match) {
    const [z, x, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    for (const entry of from) {
      if (!touches(entry.bounds, z, x, y)) continue;
      const tile = await entry.tiles.getZxy(z, x, y).catch(() => undefined);
      if (tile?.data) return { data: tile.data };
    }
  }
  return { data: new ArrayBuffer(0) }; // nothing on the phone for this spot: drawn blank
}

const routeData = (routes: DrawnRoute[]) => ({
  type: 'FeatureCollection' as const,
  features: routes.flatMap((r) => [
    ...(r.line.length > 1 ? [{ type: 'Feature' as const, properties: { id: r.id, preview: !!r.preview }, geometry: { type: 'LineString' as const, coordinates: r.line } }] : []),
    ...r.stops.map((s) => ({ type: 'Feature' as const, properties: { id: r.id, preview: !!r.preview, name: s.name }, geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] } })),
  ]),
});

/** Which line layers belong to each switch in the Layers sheet. A preview is never hidden. */
const LINE_LAYERS: Record<string, string[]> = { trails: ['route-casing', 'route'], route: ['chosen-casing', 'chosen', 'route-stops', 'route-stop-names'], today: ['today-casing', 'today'], walks: ['tracks-casing', 'tracks'] };
function applyLines(map: maplibregl.Map, hidden: string[]): void {
  for (const [key, ids] of Object.entries(LINE_LAYERS)) for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', hidden.includes(key) ? 'none' : 'visible');
  // With the group's route hidden, a preview's stops must still show.
  if (map.getLayer('route-stops')) for (const id of ['route-stops', 'route-stop-names']) map.setFilter(id, hidden.includes('route') ? ['all', ['==', ['geometry-type'], 'Point'], ['get', 'preview']] : ['==', ['geometry-type'], 'Point']);
  if (map.getLayer('route-stops')) for (const id of ['route-stops', 'route-stop-names']) map.setLayoutProperty(id, 'visibility', 'visible');
}

const trackData = (tracks: { id: string; line: [number, number][]; live?: boolean }[]) => ({
  type: 'FeatureCollection' as const,
  features: tracks.filter((t) => t.line.length > 1).map((t) => ({ type: 'Feature' as const, properties: { id: t.id, live: !!t.live }, geometry: { type: 'LineString' as const, coordinates: t.line } })),
});

const NO_LINE: [number, number][] = [];
const wayBackData = (line: [number, number][]) => ({
  type: 'FeatureCollection' as const,
  features: line.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: line } }] : [],
});

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const toFeature = (line: number[][], properties = {}) => ({ type: 'Feature' as const, properties, geometry: { type: 'LineString' as const, coordinates: line.map(([lon, lat]) => [lon!, lat!]) } });
const boundsOf = (lines: number[][][]): LngLatBoundsLike | null => {
  const b = new maplibregl.LngLatBounds();
  for (const line of lines) for (const [lon, lat] of line) b.extend([lon!, lat!]);
  return b.isEmpty() ? null : b;
};

/** The map itself. Everything it draws comes from files on the phone: no tile is ever fetched from the network. */
export function MapView({ pack, extras = [], terrain = null, pins, people = [], onPerson, today, selected, onSelect, me, focus, onView, heading = null, onPoi, onCentre, hidden = [], tracks = [], wayBack = NO_LINE, onDrag, routes = [], hiddenLines = [], start = null }: Props) {
  const startRef = useRef(start);
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const hiddenLinesRef = useRef(hiddenLines);
  hiddenLinesRef.current = hiddenLines;
  const onDragRef = useRef(onDrag);
  onDragRef.current = onDrag;
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const wayBackRef = useRef(wayBack);
  wayBackRef.current = wayBack;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markers = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement }>());
  const meMarker = useRef<maplibregl.Marker | null>(null);
  const personMarkers = useRef(new Map<string, { marker: maplibregl.Marker; root: Root }>());
  const onPersonRef = useRef(onPerson);
  onPersonRef.current = onPerson;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onViewRef = useRef(onView);
  onViewRef.current = onView;
  const onPoiRef = useRef(onPoi);
  onPoiRef.current = onPoi;
  const onCentreRef = useRef(onCentre);
  onCentreRef.current = onCentre;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const latest = useRef({ today, me, focus });
  latest.current = { today, me, focus };

  useEffect(() => {
    if (!container.current) return;
    if (!protocolAdded) {
      maplibregl.setWorkerUrl(workerUrl);
      maplibregl.setWorkerCount(2); // plenty for one small region, and kind to a slow phone
      maplibregl.addProtocol('pmtiles', protocol.tile);
      maplibregl.addProtocol('trekmaps', (request) => tileFromStack(request.url));
      maplibregl.addProtocol('trekwide', (request) => tileFromStack(request.url, wideStack));
      protocolAdded = true;
    }
    const wide = extras.find((e) => e.overview);
    stack = [...(pack ? [{ tiles: new PMTiles(new FileSource(pack)), bounds: MAP_PACK.bounds }] : []), ...extras.filter((e) => !e.overview).map((e) => ({ tiles: new PMTiles(new FileSource(e.file)), bounds: e.bounds }))];
    wideStack = wide ? [{ tiles: new PMTiles(new FileSource(wide.file)), bounds: wide.bounds }] : [];
    const everything = [...stack, ...wideStack];
    // Where the map opens when the trek map is not on the phone: on whatever is.
    const firstBounds = everything[0]?.bounds ?? MAP_PACK.bounds;
    if (terrain) protocol.add(new PMTiles(new FileSource(terrain)));
    // The map may be moved over everything that is on the phone, with a margin.
    const reach = everything.reduce<[number, number, number, number]>((all, e) => [Math.min(all[0], e.bounds[0]), Math.min(all[1], e.bounds[1]), Math.max(all[2], e.bounds[2]), Math.max(all[3], e.bounds[3])], [...firstBounds]);
    const night = document.documentElement.dataset.theme === 'night';
    const ink = cssVar('--ink');
    const snow = cssVar('--snow');
    const style: StyleSpecification = {
      version: 8,
      glyphs: `${location.origin}/map/fonts/{fontstack}/{range}.pbf`,
      sprite: `${location.origin}/map/sprites/${night ? 'dark' : 'light'}`,
      sources: {
        protomaps: { type: 'vector', tiles: ['trekmaps://{z}/{x}/{y}'], minzoom: 0, maxzoom: MAP_PACK.maxZoom, attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>, Protomaps' },
        ...(wide ? { wide: { type: 'vector' as const, tiles: ['trekwide://{z}/{x}/{y}'], minzoom: 0, maxzoom: wide.maxZoom ?? 12 } } : {}),
        // Heights, used only while the view is tilted. "Terrarium" is the way the heights are packed into the tiles.
        // (Two sources from the one file: the map library wants the shading and the raised ground kept apart.)
        ...(terrain
          ? {
              heights: { type: 'raster-dem' as const, url: `pmtiles://${terrain.name}`, encoding: 'terrarium' as const, tileSize: 512, maxzoom: 12 },
              shading: { type: 'raster-dem' as const, url: `pmtiles://${terrain.name}`, encoding: 'terrarium' as const, tileSize: 512, maxzoom: 12 },
            }
          : {}),
      },
      layers: layers('protomaps', namedFlavor(night ? 'dark' : 'light'), { lang: 'en' }),
    };
    if (wide) {
      // The overview is drawn first, as a complete map of its own. The detailed maps go over it, minus
      // their plain backdrop, so the overview shows through wherever they have no tiles.
      const under = layers('wide', namedFlavor(night ? 'dark' : 'light'), { lang: 'en' }).map((layer) => ({ ...layer, id: `wide-${layer.id}` }));
      style.layers = [...under, ...style.layers.filter((layer) => layer.type !== 'background')] as StyleSpecification['layers'];
    }
    {
      // Beyond the edge of a map file there is nothing to draw. Left alone that shows as grey blocks, which
      // read as a fault; the colour of plain land reads as "more land, not mapped".
      type Painted = { id: string; type: string; paint?: Record<string, unknown> };
      const all = style.layers as unknown as Painted[];
      const land = all.find((layer) => layer.id === 'wide-earth' || layer.id === 'earth')?.paint?.['fill-color'];
      const backdrop = all.find((layer) => layer.type === 'background');
      if (backdrop && land) backdrop.paint = { ...backdrop.paint, 'background-color': land };
    }
    if (terrain) {
      // Light and shadow on the slopes, so ridges and valleys can be read. It sits above the land
      // colours and below the first line (rivers, roads, the trail) so those stay crisp.
      const firstLine = style.layers.findIndex((l) => l.type === 'line' || l.type === 'symbol');
      style.layers.splice(firstLine < 0 ? style.layers.length : firstLine, 0, {
        id: 'relief',
        type: 'hillshade',
        source: 'shading',
        paint: { 'hillshade-exaggeration': 0.3, 'hillshade-shadow-color': night ? '#000000' : '#4a6274', 'hillshade-highlight-color': night ? '#5b7bb5' : '#ffffff', 'hillshade-accent-color': night ? '#0b1630' : '#6f8796' },
      });
    }

    const all = pack ? boundsOf(LEGS.map((l) => l.line)) : ([[firstBounds[0], firstBounds[1]], [firstBounds[2], firstBounds[3]]] as [[number, number], [number, number]]);
    const map = new maplibregl.Map({
      container: container.current,
      style,
      bounds: all ?? undefined,
      fitBoundsOptions: { padding: { top: 90, bottom: 190, left: 70, right: 80 } },
      maxBounds: [
        [reach[0] - 0.3, reach[1] - 0.3],
        [reach[2] + 0.3, reach[3] + 0.3],
      ],
      // The pack holds detail to zoom 15; beyond that the same shapes are simply drawn larger, which is
      // still useful for seeing exactly where the trail runs.
      maxZoom: 20,
      // With maps of far-apart places on the phone, the view may pull back far enough to move between them.
      minZoom: extras.length > 0 ? 4 : 7,
      maxPitch: 75,
      attributionControl: { compact: true },
      fadeDuration: document.documentElement.dataset.lite === 'true' ? 0 : 200,
    });
    mapRef.current = map;

    map.on('load', () => {
      map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: LEGS.map((l) => toFeature(l.line)) } });
      map.addSource('today', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('tracks', { type: 'geojson', data: trackData(tracksRef.current) });
      map.addSource('wayback', { type: 'geojson', data: wayBackData(wayBackRef.current) });
      map.addSource('routes', { type: 'geojson', data: routeData(routesRef.current) });
      map.addSource('pois', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: (poisJson as { name: string; kind: string; lon: number; lat: number }[]).map((p) => ({ type: 'Feature', properties: { kind: p.kind, name: p.name }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) },
      });
      const lineLayout = { 'line-cap': 'round', 'line-join': 'round' } as const;
      // Every mapped trail, drawn quietly: these are the ways one could go.
      map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: lineLayout, paint: { 'line-color': snow, 'line-width': 5 } });
      map.addLayer({ id: 'route', type: 'line', source: 'route', layout: lineLayout, paint: { 'line-color': cssVar('--ink-soft'), 'line-width': 2 } });
      // The group's chosen route, drawn boldly; a route being previewed is dashed in red.
      map.addLayer({ id: 'chosen-casing', type: 'line', source: 'routes', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'preview']]], layout: lineLayout, paint: { 'line-color': snow, 'line-width': 9 } });
      map.addLayer({ id: 'chosen', type: 'line', source: 'routes', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'preview']]], layout: lineLayout, paint: { 'line-color': ink, 'line-width': 5 } });
      map.addLayer({ id: 'preview-casing', type: 'line', source: 'routes', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'preview']], layout: lineLayout, paint: { 'line-color': '#ffffff', 'line-width': 9 } });
      map.addLayer({ id: 'preview', type: 'line', source: 'routes', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'preview']], layout: lineLayout, paint: { 'line-color': '#c8102e', 'line-width': 5, 'line-dasharray': [1.2, 1.4] } });
      map.addLayer({ id: 'today-casing', type: 'line', source: 'today', layout: lineLayout, paint: { 'line-color': ink, 'line-width': 9 } });
      map.addLayer({ id: 'today', type: 'line', source: 'today', layout: lineLayout, paint: { 'line-color': cssVar('--marigold'), 'line-width': 5 } });
      // Walks people actually recorded: a white edge and a strong blue, brighter for the one in progress.
      map.addLayer({ id: 'tracks-casing', type: 'line', source: 'tracks', layout: lineLayout, paint: { 'line-color': '#ffffff', 'line-width': 7 } });
      map.addLayer({ id: 'tracks', type: 'line', source: 'tracks', layout: lineLayout, paint: { 'line-color': ['case', ['get', 'live'], '#0b66ff', '#5a3fd6'], 'line-width': 4 } });
      // Off the route: the way back, dashed, over everything else that is a line.
      map.addLayer({ id: 'wayback-casing', type: 'line', source: 'wayback', layout: lineLayout, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
      map.addLayer({ id: 'wayback', type: 'line', source: 'wayback', layout: lineLayout, paint: { 'line-color': '#c8102e', 'line-width': 4, 'line-dasharray': [0.6, 1.6] } });
      // Minor places stay quiet: small dots that only appear once zoomed in.
      map.addLayer({ id: 'poi-lodges', type: 'circle', source: 'pois', minzoom: 14, filter: ['==', ['get', 'kind'], 'lodge'], paint: { 'circle-radius': 3, 'circle-color': cssVar('--ink-soft'), 'circle-stroke-color': snow, 'circle-stroke-width': 1 } });
      map.addLayer({ id: 'poi-water', type: 'circle', source: 'pois', minzoom: 12.5, filter: ['==', ['get', 'kind'], 'drinking-water'], paint: { 'circle-radius': 4.5, 'circle-color': cssVar('--glacier'), 'circle-stroke-color': snow, 'circle-stroke-width': 1.5 } });
      map.addLayer({ id: 'poi-health', type: 'circle', source: 'pois', minzoom: 10, filter: ['in', ['get', 'kind'], ['literal', ['clinic', 'hospital', 'pharmacy']]], paint: { 'circle-radius': 6, 'circle-color': cssVar('--ok'), 'circle-stroke-color': snow, 'circle-stroke-width': 2 } });
      // The stops of a chosen or previewed route: a ring, with its name once zoomed in.
      map.addLayer({ id: 'route-stops', type: 'circle', source: 'routes', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': snow, 'circle-stroke-color': ['case', ['get', 'preview'], '#c8102e', ink], 'circle-stroke-width': 3 } });
      map.addLayer({ id: 'route-stop-names', type: 'symbol', source: 'routes', minzoom: 9, filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-size': 13, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': ink, 'text-halo-color': snow, 'text-halo-width': 2 } });
      for (const [group, id] of Object.entries(POI_LAYERS)) map.setLayoutProperty(id, 'visibility', hiddenRef.current.includes(group as PoiGroup) ? 'none' : 'visible');
      applyLines(map, hiddenLinesRef.current);
      report();
      (map.getSource('today') as GeoJSONSource).setData({ type: 'FeatureCollection', features: latest.current.today.map((l) => toFeature(l.line)) });
      // Where the map opens: a spot asked for (from the chat) first; else where the phone last was, if
      // that is on a map held here; else the group's chosen route; else everything, from above.
      const asked = latest.current.focus;
      const chosen = routesRef.current.find((r) => !r.preview);
      const here = startRef.current;
      if (asked.what === 'goto' && asked.at) map.jumpTo({ center: [asked.at.lon, asked.at.lat], zoom: asked.at.zoom ?? 14.5 });
      else if (asked.what === 'fit' && asked.box) map.fitBounds([[asked.box[0], asked.box[1]], [asked.box[2], asked.box[3]]], { padding: { top: 110, bottom: 260, left: 50, right: 70 }, maxZoom: 15, duration: 0 });
      else if (here && stack.some((e) => here.lon >= e.bounds[0] && here.lon <= e.bounds[2] && here.lat >= e.bounds[1] && here.lat <= e.bounds[3])) map.jumpTo({ center: [here.lon, here.lat], zoom: 13.5 });
      else if (chosen) {
        const box = boundsOf([chosen.line]);
        if (box) map.fitBounds(box, { padding: { top: 90, bottom: 190, left: 70, right: 80 }, maxZoom: 14, duration: 0 });
      }
    });
    // A tap on or near a dot selects it, and so does a tap on a place's name as the map itself writes it.
    // What is right under the finger wins; failing that, the search is generous (a fingertip, not a pixel).
    map.on('click', (event) => {
      const { x, y } = event.point;
      const layers = Object.values(POI_LAYERS).filter((id) => map.getLayer(id));
      const isName = (f: maplibregl.MapGeoJSONFeature) => f.layer.type === 'symbol' && f.geometry.type === 'Point' && !OWN_SOURCES.has(f.source) && !!(f.properties['name:en'] || f.properties.name);
      const dot = (reach: number) => map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]], { layers })[0];
      const name = (reach: number) => map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]]).find(isName);
      const hit = dot(4) ?? name(2) ?? dot(20) ?? name(14);
      onSelectRef.current(null);
      if (hit && hit.geometry.type === 'Point') {
        const [lon, lat] = hit.geometry.coordinates as [number, number];
        const written = isName(hit);
        onPoiRef.current?.({ name: String((written ? hit.properties['name:en'] || hit.properties.name : hit.properties.name) ?? ''), kind: written ? 'place' : String(hit.properties.kind ?? ''), lat, lon });
      } else {
        onPoiRef.current?.(null);
      }
    });
    const report = () => {
      onViewRef.current?.({ bearing: map.getBearing(), pitch: map.getPitch() });
      const c = map.getCenter();
      onCentreRef.current?.({ lat: c.lat, lon: c.lng });
    };
    map.on('moveend', report);
    map.on('dragstart', () => onDragRef.current?.());
    map.on('rotate', () => onViewRef.current?.({ bearing: map.getBearing(), pitch: map.getPitch() }));

    return () => {
      markers.current.clear();
      for (const { root } of personMarkers.current.values()) setTimeout(() => root.unmount());
      personMarkers.current.clear();
      meMarker.current = null;
      mapRef.current = null;
      map.remove();
      if (pack) protocol.tiles.delete(pack.name);
    };
  }, [pack]);

  // Pins: one number each. Kept as real buttons so they are tappable with gloves and readable by assistive tech.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const wanted = new Set(pins.map((p) => p.id));
    for (const [id, { marker }] of markers.current) {
      if (!wanted.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const pin of pins) {
      let entry = markers.current.get(pin.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.addEventListener('click', (event) => {
          event.stopPropagation();
          onSelectRef.current(pin.id);
        });
        entry = { el, marker: new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([pin.lon, pin.lat]).addTo(map) };
        markers.current.set(pin.id, entry);
      }
      const active = pin.id === selected;
      // Toggle our own classes only: the map library keeps its positioning classes on the same element.
      entry.el.classList.add('map-pin');
      entry.el.classList.toggle('map-pin--tonight', pin.emphasis);
      entry.el.classList.toggle('map-pin--selected', active);
      entry.el.textContent = pin.label;
      entry.el.setAttribute('aria-label', /^[\d,]+$/.test(pin.label) ? `${pin.title}, ${pin.label} metres` : pin.title);
      entry.el.style.zIndex = active ? '3' : pin.emphasis ? '2' : '1';
      entry.marker.setLngLat([pin.lon, pin.lat]);
    }
  }, [pins, selected]);

  // People: each is a small React-drawn marker (picture + name), updated in place as they move or talk.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const wanted = new Set(people.map((p) => p.id));
    for (const [id, entry] of personMarkers.current) {
      if (wanted.has(id)) continue;
      entry.marker.remove();
      setTimeout(() => entry.root.unmount());
      personMarkers.current.delete(id);
    }
    for (const person of people) {
      let entry = personMarkers.current.get(person.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'map-person';
        el.addEventListener('click', (event) => {
          event.stopPropagation();
          onPersonRef.current?.(person.id);
        });
        entry = { root: createRoot(el), marker: new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([person.lon, person.lat]).addTo(map) };
        personMarkers.current.set(person.id, entry);
      }
      entry.marker.setLngLat([person.lon, person.lat]);
      entry.marker.getElement().setAttribute('aria-label', person.meet ? 'Meeting point, on the map' : `${person.name}, on the map`);
      entry.marker.getElement().style.zIndex = person.speaking ? '6' : '5';
      entry.root.render(
        <>
          {person.meet ? (
            <span className="map-meet" aria-hidden>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
              </svg>
            </span>
          ) : (
            <MovingAvatar trip={person.clip?.trip ?? ''} clip={person.clip?.hash} art={person.art} photo={person.photo} color={person.color} size="md" speaking={person.speaking} dim={person.stale} className="map-person-pic" />
          )}
          <span className="map-person-name">{person.name}</span>
        </>,
      );
    }
  }, [people]);

  useEffect(() => {
    (mapRef.current?.getSource('tracks') as GeoJSONSource | undefined)?.setData(trackData(tracks));
  }, [tracks]);

  useEffect(() => {
    (mapRef.current?.getSource('wayback') as GeoJSONSource | undefined)?.setData(wayBackData(wayBack));
  }, [wayBack]);

  useEffect(() => {
    (mapRef.current?.getSource('routes') as GeoJSONSource | undefined)?.setData(routeData(routes));
  }, [routes]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.isStyleLoaded() && map.getLayer('route')) applyLines(map, hiddenLines);
  }, [hiddenLines]);

  useEffect(() => {
    const map = mapRef.current;
    const source = map?.getSource('today') as GeoJSONSource | undefined;
    source?.setData({ type: 'FeatureCollection', features: today.map((l) => toFeature(l.line)) });
  }, [today]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!me) {
      meMarker.current?.remove();
      meMarker.current = null;
      return;
    }
    if (!meMarker.current) {
      const el = document.createElement('div');
      el.className = 'map-me';
      el.setAttribute('aria-label', 'You are here');
      meMarker.current = new maplibregl.Marker({ element: el }).setLngLat([me.lon, me.lat]).addTo(map);
    } else {
      meMarker.current.setLngLat([me.lon, me.lat]);
    }
  }, [me]);

  useEffect(() => {
    if (heading === null) return;
    const map = mapRef.current;
    if (!map) return;
    // Turn by the shorter way round from wherever the map is now.
    const current = map.getBearing();
    const delta = ((((heading - current) % 360) + 540) % 360) - 180;
    map.rotateTo(current + delta, { duration: document.documentElement.dataset.lite === 'true' ? 0 : 200 });
  }, [heading]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map?.isStyleLoaded()) return;
    for (const [group, id] of Object.entries(POI_LAYERS)) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', hidden.includes(group as PoiGroup) ? 'none' : 'visible');
  }, [hidden]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || focus.tick === 0) return;
    const lite = document.documentElement.dataset.lite === 'true';
    const padding = { top: 90, bottom: 190, left: 70, right: 80 };
    const duration = lite ? 0 : 400;
    if (focus.what === 'zoomIn') map.zoomIn({ duration });
    else if (focus.what === 'zoomOut') map.zoomOut({ duration });
    // Tilted: looking along the ground, like standing on a ridge. Flat: straight down, north up.
    else if (focus.what === 'tilt') {
      // With the terrain add-on the ground itself rises; without it the flat map is simply seen at an angle.
      map.easeTo({ pitch: 65, zoom: Math.max(map.getZoom(), 13.5), duration: lite ? 0 : 700 });
      // The ground is raised once the view has finished tipping over: switching it on mid-move cancels the move.
      if (map.isStyleLoaded() && map.getSource('heights')) map.once('moveend', () => map.getPitch() > 30 && map.setTerrain({ source: 'heights', exaggeration: 1.3 }));
    } else if (focus.what === 'flat') {
      // (Not while the map is still loading: it has no raised ground yet, and would refuse.)
      if (map.isStyleLoaded() && map.getTerrain()) map.setTerrain(null);
      map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: lite ? 0 : 500 });
    }
    else if (focus.what === 'north') map.easeTo({ bearing: 0, duration: lite ? 0 : 400 });
    else if (focus.what === 'goto' && focus.at) map.easeTo({ center: [focus.at.lon, focus.at.lat], zoom: focus.at.zoom ?? Math.max(map.getZoom(), 14.5), duration: lite ? 0 : 600 });
    else if (focus.what === 'fit' && focus.box) map.fitBounds([[focus.box[0], focus.box[1]], [focus.box[2], focus.box[3]]], { padding: { top: 110, bottom: 260, left: 50, right: 70 }, maxZoom: 15, duration: lite ? 0 : 600 });
    else if (focus.what === 'navigate') {
      // Like a sat-nav: close in, tipped forward, with the phone's position kept clear of the panel at the bottom.
      const at = focus.at ?? latest.current.me;
      if (at) map.easeTo({ center: [at.lon, at.lat], zoom: Math.max(map.getZoom(), 16.5), pitch: 55, padding: { top: 120, bottom: 300, left: 0, right: 0 }, duration: lite ? 0 : 600 });
    } else if (focus.what === 'me') {
      if (latest.current.me) map.easeTo({ center: [latest.current.me.lon, latest.current.me.lat], zoom: Math.max(map.getZoom(), 15), duration: lite ? 0 : 500 });
    } else {
      const lines = focus.what === 'today' && latest.current.today.length ? latest.current.today.map((l) => l.line) : LEGS.map((l) => l.line);
      const b = boundsOf(lines);
      if (b) map.fitBounds(b, { padding, maxZoom: 14, duration: lite ? 0 : 500 });
    }
  }, [focus]);

  // Sized explicitly: the map library sets its own `position` on this element, which would cancel `inset-0`.
  return <div ref={container} className="h-full w-full" />;
}
