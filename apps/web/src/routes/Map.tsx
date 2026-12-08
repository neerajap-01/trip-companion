import { DEVICE } from '@/lib/device.ts';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { describeDate } from '@trek/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { Flag, Moon, Pause, Check, ChevronDown, ChevronUp, Download, Ellipsis, FileUp, Footprints, Link2, Play, Radio, Square, Trash2, Layers, LocateFixed, Volume2, VolumeX, MapPinPlus, Maximize2, MessageSquare, Milestone, Minimize2, Minus, Mountain, Plus, Route, Search, UserRound, Users, X } from 'lucide-react';
import { pocketMode } from '@/features/Pocket.tsx';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { km, pathBetween, pathStats, PLACE_BY_ID, haversine, type PathLeg } from '@/features/map/geo.ts';
import { openEditor } from '@/features/editors.ts';
import { clearMeet, setMeet, setSharingLocation, sharingLocation, talking, useGroup, useMeet, useSeenLine } from '@/features/group/state.ts';
import type { DrawnRoute, ExtraMap, MapAction, MapCommand, PersonPin, Pin, Poi, PoiGroup } from '@/features/map/MapView.tsx';
import { chooseRoute, deleteRoute, routeFromFile, routeFromLink, routePreview, saveRoute, simplify, useRoutes, type RouteOption } from '@/features/map/routes.ts';
import { lastFix } from '@/lib/position.ts';
import { MapsList } from '@/features/map/MapsList.tsx';
import { duration, pauseTrack, recordedMs, recording, recordingSmall, startTrack, stopTrack, unpauseTrack, useTracks } from '@/features/map/tracking.ts';
import { offRoute, quietOffRoute, reportFix, roughly, showWayBack, wayWord } from '@/features/map/offroute.ts';
import { toast } from '@/ui/Toast.tsx';
import { onlineMembers } from '@/lib/sync.ts';
import { avatarOf, MemberAvatar } from '@/ui/avatars.tsx';
import { canBeGoal, clearGoal, GOAL_REACH_M, placeAt, setGoal, useDayWalk } from '@/features/map/goal.ts';
import { PLACES } from '@/features/map/places.ts';
import poisJson from '@/data/pois.json';
import { cardinal, requestCompass, useContinuousAngle, useHeading } from '@/lib/heading.ts';
import { getPref, INSECURE_REASON, insecureAddress, setSoundMuted, soundMuted } from '@/lib/prefs.ts';
import { SosContent } from './Sos.tsx';
import { List, Row } from '@/ui/bits.tsx';
import { TextInput } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { mapCardShown, mapFullscreen, mapSpot, setMapCardShown, showMeet } from '@/features/map/state.ts';
import { nameOf } from '@/lib/position.ts';
import { OtherApps } from '@/ui/OtherApps.tsx';
import { metres, stopTitle, useItinerary } from '@/features/itinerary/data.ts';
import { StopTitle } from '@/features/itinerary/StopCard.tsx';
import { WalkProgress } from '@/features/itinerary/WalkProgress.tsx';
import { arrivalFor, clockIn, trailBetween, walkOf, walkTime } from '@/features/map/walktime.ts';
import { destination, directionsOn, directionsVoice, guidance, primeVoice, sayAgain, setDestination, setDirectionsOn, setDirectionsVoice } from '@/features/map/directions.ts';
import { db } from '@/lib/db.ts';
import { deletePack, downloadPack, EXTRA_PACKS, MAP_PACK, openPack, type PackProgress } from '@/lib/mapPack.ts';
import { setPref } from '@/lib/prefs.ts';
import { ago, nowLocal, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Screen } from '@/ui/Screen.tsx';

const MapView = lazy(() => import('@/features/map/MapView.tsx').then((m) => ({ default: m.MapView })));
const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/** Shown until some map is on the phone: every map there is, to choose from. */
function GetTheMap() {
  const { readOnly } = useTrip();
  return (
    <Screen title="Map">
      <h2 className="display mt-3 text-2xl">{readOnly ? `No map on this ${DEVICE}` : `Put a map on this ${DEVICE}`}</h2>
      <p className="mt-2 text-ink-soft">{readOnly ? `A saved copy can't download maps. A map downloaded while in a live trip on this ${DEVICE} shows here too, with the plan's places on it.` : 'Once a map is downloaded, it, your position and the route work with no signal at all. The Annapurna trek map is the one for the walk; the others are for getting there and back.'}</p>
      <div className="mt-5">
        <MapsList />
      </div>
    </Screen>
  );
}

const POI_LABEL: Record<string, string> = {
  'drinking-water': 'Drinking water',
  clinic: 'Clinic or health post',
  hospital: 'Hospital',
  pharmacy: 'Pharmacy',
  lodge: 'Lodge or teahouse',
  viewpoint: 'Viewpoint',
  checkpost: 'Check post',
  bridge: 'Bridge',
};
const PLACE_KIND: Record<string, string> = { city: 'City', village: 'Village', 'lodge-cluster': 'Lodges', 'base-camp': 'Base camp', airport: 'Airport', 'bus-station': 'Bus station', 'hot-spring': 'Hot spring', activity: 'Activity', trailhead: 'Trailhead' };
const GROUPS: { id: PoiGroup; label: string; swatch: string }[] = [
  { id: 'water', label: 'Drinking water', swatch: 'bg-glacier' },
  { id: 'health', label: 'Clinics, hospitals and pharmacies', swatch: 'bg-ok' },
  { id: 'lodges', label: 'Lodges and teahouses (when zoomed in)', swatch: 'bg-ink-soft' },
];

interface Found {
  name: string;
  detail: string;
  lat: number;
  lon: number;
  ele?: number;
}
/** Everything in the offline map that has a name: the trip's places first, then lodges and the rest. */
const SEARCHABLE: Found[] = [
  ...PLACES.map((p) => ({ name: p.name, detail: `${PLACE_KIND[p.kind] ?? 'Place'}, ${p.ele.toLocaleString('en-US')} m`, lat: p.lat, lon: p.lon, ele: p.ele })),
  ...(poisJson as Poi[]).filter((p) => p.name).map((p) => ({ name: p.name, detail: POI_LABEL[p.kind] ?? 'Place', lat: p.lat, lon: p.lon })),
];

function SearchSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (found: Found) => void }) {
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);
  const q = query.trim().toLowerCase();
  const results = (q ? SEARCHABLE.filter((f) => f.name.toLowerCase().includes(q)) : SEARCHABLE.slice(0, PLACES.length)).slice(0, 40);
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title="Find a place" description="Searches the villages, lodges and landmarks in the offline map. It works with no signal.">
      <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chhomrong, a lodge name, Thamel…" aria-label="Place name" autoFocus enterKeyHint="search" />
      {results.length === 0 ? (
        <p className="mt-4 text-sm text-ink-soft">Nothing in the offline map is called that. Check the spelling, or move the map there and use "Add a stop here".</p>
      ) : (
        <List className="mt-3">
          {results.map((f, i) => (
            <Row key={`${f.name}-${i}`} title={f.name} detail={f.detail} onClick={() => onPick(f)} />
          ))}
        </List>
      )}
    </Sheet>
  );
}

const LINES: { id: string; label: string; swatch: string }[] = [
  { id: 'route', label: "The group's route", swatch: 'h-1.5 bg-ink' },
  { id: 'trails', label: 'Every mapped trail (the ways you could go)', swatch: 'h-0.5 bg-ink-soft' },
  { id: 'today', label: "Today's walk, from the plan", swatch: 'h-1.5 bg-marigold ring-2 ring-ink' },
  { id: 'walks', label: 'Recorded walks', swatch: 'h-1 bg-[#5a3fd6]' },
  { id: 'people', label: 'People in the group', swatch: 'h-3 !w-3 rounded-full bg-glacier ring-2 ring-ink' },
];

function LegendSheet({ open, onClose, hidden, onToggle, hiddenLines, onToggleLine }: { open: boolean; onClose: () => void; hidden: PoiGroup[]; onToggle: (group: PoiGroup) => void; hiddenLines: string[]; onToggleLine: (id: string) => void }) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title="Layers" description="Choose what is drawn on the map.">
      <ul className="mb-5 divide-y divide-line border-y border-line" aria-label="Lines and people">
        {LINES.map((line) => (
          <li key={line.id}>
            <button type="button" role="switch" aria-checked={!hiddenLines.includes(line.id)} onClick={() => onToggleLine(line.id)} className="flex min-h-14 w-full items-center gap-3 text-left">
              <span className="flex w-11 shrink-0 justify-center">
                <span className={cx('w-9 rounded-full', line.swatch)} />
              </span>
              <span className="min-w-0 flex-1 text-sm font-semibold">{line.label}</span>
              <span className={cx('relative h-7 w-12 shrink-0 rounded-full border-2', !hiddenLines.includes(line.id) ? 'border-ink bg-ink' : 'border-line bg-wash')} aria-hidden>
                <span className={cx('absolute top-0.5 size-5 rounded-full', !hiddenLines.includes(line.id) ? 'left-[1.375rem] bg-snow' : 'left-0.5 bg-ink-soft')} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      <h3 className="display mb-1 text-lg">What the marks mean</h3>
      <ul className="divide-y divide-line border-y border-line">
        <li className="flex items-center gap-3 py-3">
          <span className="inline-flex h-7 min-w-11 items-center justify-center rounded-sm border-2 border-ink bg-paper px-1.5 display text-base">2,313</span>
          <span className="text-sm">A stop in your plan, with its altitude in metres. Tap it for details.</span>
        </li>
        <li className="flex items-center gap-3 py-3">
          <span className="inline-flex h-7 min-w-11 items-center justify-center rounded-sm border-2 border-ink bg-ink px-1.5 display text-base text-snow">2,313</span>
          <span className="text-sm">Where you sleep tonight.</span>
        </li>
        <li className="flex items-center gap-3 py-3">
          <span className="flex w-11 shrink-0 justify-center">
            <span className="size-4 rounded-full border-[3px] border-white bg-glacier ring-2 ring-ink" />
          </span>
          <span className="text-sm">You. GPS works without signal.</span>
        </li>
      </ul>
      <h3 className="display mt-5 text-lg">Dots</h3>
      <p className="text-sm text-ink-soft">Tap a dot to see what it is. Switch off the kinds you do not need.</p>
      <ul className="mt-1 divide-y divide-line border-y border-line">
        {GROUPS.map((g) => (
          <li key={g.id}>
            <label className="flex min-h-14 cursor-pointer items-center gap-3">
              <span className="flex w-11 shrink-0 justify-center">
                <span className={cx('size-3.5 rounded-full ring-2 ring-white', g.swatch)} />
              </span>
              <span className="min-w-0 flex-1 text-sm">{g.label}</span>
              <input type="checkbox" className="size-6 accent-[var(--ink)]" checked={!hidden.includes(g.id)} onChange={() => onToggle(g.id)} />
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-ink-soft">Map data © OpenStreetMap contributors. Places and dots come from volunteers' mapping, so a lodge or tap may have closed or moved.</p>
    </Sheet>
  );
}

/** The routes on offer, the group's choice among them, and the two ways to bring one in from outside. */
function RoutesSheet({ open, onClose, options, chosen, onShow }: { open: boolean; onClose: () => void; options: RouteOption[]; chosen: string; onShow: (route: RouteOption) => void }) {
  const { tripId, row, readOnly } = useTrip();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const expand = async (url: string) => {
    const res = await fetch(`/api/trips/${tripId}/expand-link`, { method: 'POST', headers: { Authorization: `Bearer ${row.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }).catch(() => null);
    if (!res?.ok) throw new Error(res ? 'That short link does not lead to Google Maps directions.' : 'Opening a short link needs the internet. Try again when connected, or paste the full link.');
    return ((await res.json()) as { url: string }).url;
  };
  async function bring(make: () => Promise<Parameters<typeof routePreview.set>[0]>) {
    setError('');
    setBusy(true);
    try {
      routePreview.set(await make());
      setLink('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be read.');
    }
    setBusy(false);
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title="Routes" description={readOnly ? 'The routes the group had, and the one it walked.' : 'Anyone can choose the route the group walks. Everyone then sees it on their map. The day-by-day plan is not changed.'}>
      <ul className="divide-y divide-line border-y border-line" aria-label="Routes to choose from">
        {options.map((route) => (
          <li key={route.id} className="flex items-center gap-2 py-2.5">
            <button type="button" onClick={() => onShow(route)} className="min-w-0 flex-1 text-left">
              <span className="flex items-center gap-1.5 font-bold leading-snug">
                {route.id === chosen && <Check className="size-4 shrink-0 text-ok" aria-hidden />}
                <span className="truncate">{route.name}</span>
              </span>
              <span className="tnum block text-sm text-ink-soft">
                {route.id === chosen ? "The group's route · " : ''}
                {route.detail} · {km(route.distanceM)}
              </span>
            </button>
            {readOnly ? null : route.id === chosen ? (
              <button type="button" onClick={() => void chooseRoute(tripId, '')} className="h-10 shrink-0 rounded-full bg-wash px-3.5 text-sm font-semibold active:bg-line" aria-label={`Stop using ${route.name}`}>
                Clear
              </button>
            ) : (
              <button type="button" onClick={() => void chooseRoute(tripId, route.id)} className="h-10 shrink-0 rounded-full bg-ink px-3.5 text-sm font-semibold text-snow active:opacity-85" aria-label={`Use ${route.name} for the group`}>
                Use
              </button>
            )}
            {!readOnly && route.kind === 'saved' && route.id !== chosen && (
              <button type="button" onClick={() => void deleteRoute(tripId, route.id)} className="inline-flex size-10 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label={`Delete ${route.name}`}>
                <Trash2 className="size-5" aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-ink-soft">Tap a route's name to see it on the map{readOnly ? '' : ' first'}.</p>

      {/* A saved copy brings nothing in. */}
      {!readOnly && (
      <>
      <h3 className="display mt-6 text-lg">Bring in a route</h3>
      <p className="mb-3 text-sm text-ink-soft">You see it on the map first, and choose whether to keep it.</p>
      <input
        ref={file}
        type="file"
        accept=".gpx,.kml,.geojson,.json,application/gpx+xml,application/vnd.google-earth.kml+xml,application/geo+json"
        className="sr-only"
        aria-label="Route file"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          if (picked) void bring(async () => routeFromFile(await picked.text(), picked.name));
        }}
      />
      <Button block disabled={busy} icon={<FileUp className="size-5" aria-hidden />} onClick={() => file.current?.click()}>
        Choose a GPX or KML file
      </Button>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) void bring(() => routeFromLink(link, expand));
        }}
      >
        <TextInput value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a Google Maps directions link" aria-label="Google Maps link" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <button type="submit" disabled={busy || !link.trim()} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-ink text-snow disabled:opacity-40" aria-label="Read the link">
          <Link2 className="size-5" aria-hidden />
        </button>
      </form>
      {error && <p className="mt-2 text-sm font-semibold text-danger">{error}</p>}
      <p className="mt-3 text-xs text-ink-soft">A file carries the exact path. A map link carries only the stops, so the path between them is the mapped trail where there is one and a straight line elsewhere.</p>
      </>
      )}
    </Sheet>
  );
}

/** A pin with no altitude shows a few letters of its name instead. */
const shortLabel = (text: string) => (text.length > 10 ? `${text.slice(0, 9).trimEnd()}…` : text);
const isNumberLabel = (label: string) => /^[\d,]+$/.test(label);

/** A name tapped on the map that is one of the trek's mapped villages is that village: its own name and its spot on the trail. */
function asMappedPlace(poi: Poi): Poi {
  if (poi.kind !== 'place') return poi;
  let best: (typeof PLACES)[number] | null = null;
  for (const place of PLACES) if (haversine(poi, place) < (best ? haversine(poi, best) : 400)) best = place;
  return best ? { name: best.name.replace(/\s*\([^)]*\)/g, ''), kind: 'place', lat: best.lat, lon: best.lon } : poi;
}

const NOBODY: PersonPin[] = [];
/** Two things closer together than this on the map are the same place. */
const SAME_SPOT_M = 60;
const ISLAND = 'pointer-events-auto inline-flex size-12 items-center justify-center rounded-full border-2 border-ink bg-paper text-ink active:bg-wash';
const ISLAND_ON = 'pointer-events-auto inline-flex size-12 items-center justify-center rounded-full border-2 border-ink bg-ink text-snow active:opacity-85';

export function MapScreen() {
  const { trip } = useTrip();
  const itinerary = useItinerary();
  const stored = useLiveQuery(async () => (await db.packs.get(MAP_PACK.name)) ?? null, []);
  const fullscreen = useSyncExternalStore(mapFullscreen.subscribe, mapFullscreen.get);
  const cardShown = useSyncExternalStore(mapCardShown.subscribe, mapCardShown.get);
  const [pack, setPack] = useState<File | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [me, setMe] = useState<{ lat: number; lon: number; altitude: number | null; accuracy: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState('');
  const [view, setView] = useState({ bearing: 0, pitch: 0 });
  const tilted = view.pitch > 1;
  const [toolsOpen, setToolsOpen] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  /** Compass mode: the map turns with the phone so that "up" on screen is the way you are facing. */
  const [following, setFollowing] = useState(false);
  const heading = useHeading(following);
  // The map reports its bearing as -180…180, which flips sign at due south. Unwrapped, the needle turns the short way.
  const needle = useContinuousAngle(view.bearing);
  const [poi, setPoi] = useState<Poi | null>(null);
  const group = useGroup();
  const { members, allMembers, me: myself, tripId, save, memberName, readOnly } = useTrip();
  const online = useSyncExternalStore(onlineMembers.subscribe, onlineMembers.get);
  const speaking = useSyncExternalStore(talking.subscribe, talking.get);
  const sharing = useSyncExternalStore(sharingLocation.subscribe, sharingLocation.get);
  const [person, setPerson] = useState<string | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const navigate = useNavigate();
  const clock = useNow(30_000);
  // Everyone else who has shared a position. A fix older than 20 minutes, or from someone not connected, is drawn faded.
  const people: PersonPin[] = members
    .filter((m) => m.id !== myself?.id && group?.presence.has(m.id))
    .map((m) => {
      const at = group!.presence.get(m.id)!;
      return { id: m.id, name: m.name, lat: at.lat, lon: at.lon, art: avatarOf(m), photo: m.photo, clip: m.clip ? { trip: tripId, hash: m.clip } : undefined, color: m.color, speaking: speaking.includes(m.id), stale: !online.includes(m.id) || clock - at.at > 20 * 60_000 };
    });
  // A position opened from the chat: drawn as its own pin (it may differ from where they are now).
  const spot = useSyncExternalStore(mapSpot.subscribe, mapSpot.get);
  const spotMember = spot ? allMembers.find((m) => m.id === spot.member) : undefined;
  if (spot && spotMember) people.push({ id: `spot:${spot.member}`, name: `${spotMember.id === myself?.id ? 'You' : spotMember.name}${spot.at ? `, ${ago(spot.at, Date.now())}` : ''}`, lat: spot.lat, lon: spot.lon, art: avatarOf(spotMember), photo: spotMember.photo, color: spotMember.color, speaking: false, stale: false });
  // The group's meeting point, if one is set: a flag anyone can tap.
  const meet = useMeet(Date.now());
  const seenLine = useSeenLine();
  if (meet) people.push({ id: 'meet', name: 'Meet here', lat: meet.lat, lon: meet.lon, art: '', color: 'gold', speaking: false, stale: false, meet: true });
  const [hidden, setHidden] = useState<PoiGroup[]>(() => (getPref('mapHidden') ?? '').split(',').filter(Boolean) as PoiGroup[]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  /** While true, a pin is fixed at the centre and the map is moved under it to choose a spot. */
  const [picking, setPicking] = useState(false);
  /** What the spot being picked is for: a new stop in the plan, or the group's meeting point. */
  const [pickFor, setPickFor] = useState<'stop' | 'meet'>('stop');
  const [centre, setCentre] = useState<{ lat: number; lon: number } | null>(null);
  const [command, setCommand] = useState<MapCommand>({ what: 'today', tick: 0 });
  const send = (what: MapAction) => setCommand((c) => ({ what, tick: c.tick + 1 }));
  const goTo = (at: { lat: number; lon: number; zoom?: number }) => setCommand((c) => ({ what: 'goto', tick: c.tick + 1, at }));
  // Move to a position opened from the chat. If the map is still loading, it goes there as it appears.
  const hasPack = !!pack;
  useEffect(() => {
    if (!spot || !hasPack) return;
    goTo({ lat: spot.lat, lon: spot.lon, zoom: 15 });
  }, [spot, hasPack]);
  const toggleGroup = (group: PoiGroup) =>
    setHidden((list) => {
      const next = list.includes(group) ? list.filter((g) => g !== group) : [...list, group];
      setPref('mapHidden', next.join(',') || null);
      return next;
    });
  /** Open the stop editor for a spot on the map. */
  const addStopAt = (spot: { lat: number; lon: number; name?: string; ele?: number; kind?: string }) => {
    const lodge = spot.kind === 'lodge';
    openEditor({ kind: 'stop', prefill: { lat: spot.lat, lon: spot.lon, ele: spot.ele, stopKind: lodge ? 'stay' : 'other', ...(lodge ? { title: spot.name ?? '', to: spot.name ?? '' } : { title: spot.name ?? '' }) } });
  };
  const watch = useRef<number | null>(null);
  const centredOnce = useRef(false);
  const today = nowLocal(useNow()).date;
  const day = trip.startDate && today < trip.startDate ? trip.startDate : today;

  useEffect(() => {
    if (stored?.done) void openPack().then(setPack);
    else setPack(null);
  }, [stored?.done]);

  // The other maps on this phone (cities), and the 3D terrain add-on if it is here.
  const haveExtras = useLiveQuery(async () => (await db.packs.toArray()).filter((p) => p.done).map((p) => p.name).sort().join(','), []) ?? '';
  const [extraMaps, setExtraMaps] = useState<{ key: string; maps: ExtraMap[]; terrain: File | null }>({ key: '', maps: [], terrain: null });
  useEffect(() => {
    let stale = false;
    void (async () => {
      const maps: ExtraMap[] = [];
      let terrain: File | null = null;
      for (const extra of EXTRA_PACKS) {
        if (!haveExtras.split(',').includes(extra.name)) continue;
        const file = await openPack(extra.name);
        if (!file) continue;
        if (extra.kind === 'terrain') terrain = file;
        else maps.push({ file, bounds: extra.bounds, overview: extra.role === 'overview', maxZoom: extra.maxZoom });
      }
      if (!stale) setExtraMaps({ key: haveExtras, maps, terrain });
    })();
    return () => {
      stale = true;
    };
  }, [haveExtras]);
  const [mapsOpen, setMapsOpen] = useState(false);

  // Routes: the group's chosen one is drawn boldly. One more may be on show: a route being looked at
  // from the list, or one just read from a file or link and waiting for a yes or no.
  const routes = useRoutes();
  const preview = useSyncExternalStore(routePreview.subscribe, routePreview.get);
  const [peek, setPeek] = useState<RouteOption | null>(null);
  const [routesOpen, setRoutesOpen] = useState(false);
  const [hiddenLines, setHiddenLines] = useState<string[]>(() => (getPref('mapLines') ?? '').split(',').filter(Boolean));
  const toggleLine = (id: string) =>
    setHiddenLines((list) => {
      const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      setPref('mapLines', next.join(',') || null);
      return next;
    });
  const drawn = useMemo<DrawnRoute[]>(
    () => [
      ...(routes.chosen ? [{ id: routes.chosen.id, line: routes.chosen.line, stops: routes.chosen.stops }] : []),
      ...(preview ? [{ id: 'preview', line: preview.line, stops: preview.stops, preview: true }] : peek && peek.id !== routes.chosen?.id ? [{ id: `peek:${peek.id}`, line: peek.line, stops: peek.stops, preview: true }] : []),
    ],
    [routes.chosen, preview, peek],
  );
  const fitLine = (line: [number, number][]) => {
    if (line.length === 0) return;
    const box: [number, number, number, number] = [Math.min(...line.map((p) => p[0])), Math.min(...line.map((p) => p[1])), Math.max(...line.map((p) => p[0])), Math.max(...line.map((p) => p[1]))];
    setCommand((c) => ({ what: 'fit', tick: c.tick + 1, box }));
  };
  // A route waiting for a yes or no is brought into view as soon as it appears.
  useEffect(() => {
    if (preview) fitLine(preview.line.length > 1 ? preview.line : preview.stops.map((s) => [s.lon, s.lat]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);
  const startAt = useMemo(() => lastFix(), []);

  // Off the route: the way back is drawn, and a card says how far the route is. Opened from the bar
  // on another screen, the map goes straight to the way back.
  const off = useSyncExternalStore(offRoute.subscribe, offRoute.get);
  const muted = useSyncExternalStore(soundMuted.subscribe, soundMuted.get);
  const wantWayBack = useSyncExternalStore(showWayBack.subscribe, showWayBack.get);
  // Directions along the route: switched on and off from the menu, shown as a card, spoken if wanted.
  const dirOn = useSyncExternalStore(directionsOn.subscribe, directionsOn.get);
  const dest = useSyncExternalStore(destination.subscribe, destination.get);
  const dirVoice = useSyncExternalStore(directionsVoice.subscribe, directionsVoice.get);
  const guide = useSyncExternalStore(guidance.subscribe, guidance.get);
  const isOff = !!off;
  useEffect(() => {
    if (!wantWayBack || !pack) return;
    showWayBack.set(false);
    const line = offRoute.get()?.wayBack ?? [];
    if (line.length > 0) {
      setSteering(false);
      fitLine(line);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantWayBack, isOff, pack]);

  // Recording a walk (Start to Stop). While it runs the map behaves like a sat-nav: close in, tipped
  // forward, turning with the phone and staying on the phone's position until the map is dragged.
  const rec = useSyncExternalStore(recording.subscribe, recording.get);
  const recSmall = useSyncExternalStore(recordingSmall.subscribe, recordingSmall.get);
  const saved = useTracks();
  const [steering, setSteering] = useState(false);
  const [walksOpen, setWalksOpen] = useState(false);
  // The real clock, ticking each second while recording (never the app's "preview another day" clock).
  const [recTick, setRecTick] = useState(Date.now);
  const recording_ = !!rec;
  useEffect(() => {
    if (!recording_) return;
    setRecTick(Date.now());
    const id = setInterval(() => setRecTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [recording_]);
  const tracks = useMemo(() => [...saved.filter((t) => t.id !== rec?.id).map((t) => ({ id: t.id, line: t.line })), ...(rec ? [{ id: rec.id, line: rec.line, live: true }] : [])], [saved, rec]);
  const recAt = rec?.at;
  useEffect(() => {
    if (!recAt) return;
    // The recorder's fixes also drive the "you are here" dot, and clear any earlier "no GPS" notice.
    setMe((now) => ({ lat: recAt.lat, lon: recAt.lon, altitude: now?.altitude ?? null, accuracy: now?.accuracy ?? 0 }));
    setLocError('');
    if (steering) setCommand((c) => ({ what: 'navigate', tick: c.tick + 1, at: recAt }));
  }, [recAt?.lat, recAt?.lon, steering]);

  async function startWalk() {
    setLocError('');
    if (insecureAddress()) return setLocError(`Your location is unavailable here. ${INSECURE_REASON}`);
    const problem = startTrack(tripId, myself?.id ?? '');
    if (problem) return setLocError(problem);
    startWatching(false);
    setSteering(true);
    setSelected(null);
    setPoi(null);
    setPerson(null);
    send('navigate');
    await requestCompass(); // where the phone has no usable compass, the direction of travel is used instead
    setFollowing(true);
    recordingSmall.set(false);
  }
  async function stopWalk() {
    const done = await stopTrack();
    setSteering(false);
    setFollowing(false);
    send('flat');
    if (done) toast(`Walk saved: ${km(done.distanceM)} in ${duration(done.ms)}`);
  }

  /** Start following the phone's position. `centre` moves the map to it on the first fix. */
  function startWatching(centre: boolean) {
    if (!navigator.geolocation || watch.current !== null) return;
    setLocating(true);
    centredOnce.current = !centre;
    watch.current = navigator.geolocation.watchPosition(
      (pos) => {
        setMe({ lat: pos.coords.latitude, lon: pos.coords.longitude, altitude: pos.coords.altitude, accuracy: pos.coords.accuracy });
        reportFix(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        setPref('position', `${pos.coords.latitude},${pos.coords.longitude}`);
        setLocating(false);
        setLocError('');
        if (!centredOnce.current) {
          centredOnce.current = true;
          send('me');
        }
      },
      (err) => {
        setLocating(false);
        // Only a refusal ends it. A fix that is slow or lost for a moment (a gorge, thick forest) is waited for:
        // the phone keeps looking, and the dot moves again as soon as it has one.
        const refused = insecureAddress() || err.code === err.PERMISSION_DENIED;
        if (refused) {
          if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
          watch.current = null;
        }
        setLocError(insecureAddress() ? `Your location is unavailable here. ${INSECURE_REASON}` : err.code === err.PERMISSION_DENIED ? `Location is switched off for this app. Allow it in the ${DEVICE} settings, then tap the target button again.` : 'No GPS fix yet. It can take a minute outdoors, longer between walls. Still looking.');
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 60_000 },
    );
  }

  // If location is already allowed, show the dot straight away, without moving the map.
  useEffect(() => {
    if (!pack) return;
    void navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((p) => p.state === 'granted' && startWatching(false))
      .catch(() => undefined);
    return () => {
      if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
      watch.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack]);

  // Leaving the map always restores the tab bar.
  useEffect(() => () => mapFullscreen.set(false), []);

  /** The compass button: turned map → north up; north up → turn with the phone; following → stop and face north. */
  async function onCompass() {
    if (following) {
      setFollowing(false);
      return send('north');
    }
    if (Math.abs(view.bearing) > 1) return send('north');
    if (await requestCompass()) setFollowing(true);
    else setLocError(`This ${DEVICE} is not sharing its compass with the browser, so the map cannot turn with you.`);
  }

  function locate() {
    setLocError('');
    if (!navigator.geolocation) return setLocError(`This ${DEVICE} does not share its location with the browser.`);
    if (watch.current !== null && me) return send('me');
    // Already looking, with nothing found yet: keep looking, and go to the position when it comes.
    if (watch.current !== null) return void ((centredOnce.current = false), setLocating(true));
    startWatching(true);
  }

  // One pin per place the plan stops at. Tonight's is filled.
  const { pins: planPins, pinStops, walk, trek } = useMemo(() => {
    const byPlace = new Map<string, Pin>();
    const pinStops = new Map<string, string[]>();
    const tonight = itinerary?.byDate.get(day)?.findLast((s) => s.overnight);
    for (const stop of itinerary?.active ?? []) {
      if (stop.lat === undefined || stop.lon === undefined) continue;
      const id = stop.toPlace || `${stop.lat.toFixed(3)},${stop.lon.toFixed(3)}`;
      const place = PLACE_BY_ID.get(stop.toPlace);
      const existing = byPlace.get(id);
      pinStops.set(id, [...(pinStops.get(id) ?? []), stop.id]);
      if (existing) {
        if (stop.id === tonight?.id) existing.emphasis = true;
        continue;
      }
      byPlace.set(id, { id, lat: stop.lat, lon: stop.lon, label: stop.ele !== undefined ? Math.round(stop.ele).toLocaleString('en-US') : shortLabel(stop.title || stop.to || 'Stop'), title: place?.name ?? stop.to ?? stopTitle(stop), emphasis: stop.id === tonight?.id });
    }
    const trek = itinerary?.byDate.get(day)?.find((s) => s.kind === 'trek' && s.fromPlace && s.toPlace);
    const walk: PathLeg[] = (trek && pathBetween(trek.fromPlace, trek.toPlace)) || [];
    return { pins: [...byPlace.values()], pinStops, walk, trek: walk.length ? trek : undefined };
  }, [itinerary, day]);

  // The group's goal for today, when one is set: its walk is the one drawn and counted, in place of the plan's.
  const dayWalk = useDayWalk(clock);
  const goal = dayWalk?.kind === 'goal' ? dayWalk : null;
  const { pins, todayLine } = useMemo(() => {
    if (!goal) return { pins: planPins, todayLine: walk };
    const line: PathLeg[] = goal.points.length > 1 ? [{ from: '', to: '', distance: goal.whole?.distance ?? 0, ascent: goal.whole?.ascent ?? 0, descent: goal.whole?.descent ?? 0, line: goal.points, reversed: false }] : [];
    // The goal gets a pin of its own unless the plan already has one there.
    const pinned = planPins.some((p) => haversine(p, goal.to) < SAME_SPOT_M);
    return { pins: pinned ? planPins : [...planPins, { id: 'goal', lat: goal.to.lat, lon: goal.to.lon, label: 'Goal', title: goal.to.name, emphasis: true }], todayLine: line };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planPins, walk, goal?.key]);

  // Walking times: what is left of today's walk from where the phone is, and the way on foot to whatever is tapped.
  const meKey = me ? `${me.lat.toFixed(4)},${me.lon.toFixed(4)}` : '';
  const walkEnd = goal ? goal.to : trek && day === today ? PLACE_BY_ID.get(trek.toPlace) : undefined;
  const toGo = useMemo(() => (me && walkEnd ? trailBetween(me, walkEnd, 120 + me.accuracy, goal ? GOAL_REACH_M : undefined) : null), [meKey, walkEnd]); // eslint-disable-line react-hooks/exhaustive-deps
  const tapped = pins.find((p) => p.id === selected) ?? poi;
  const onFoot = useMemo(() => (me && tapped ? trailBetween(me, tapped, 120 + me.accuracy, GOAL_REACH_M) : null), [meKey, tapped?.lat, tapped?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whether the place being looked at is today's goal, or could be made it.
  const tappedIsGoal = !!tapped && !!goal && haversine(tapped, goal.to) < SAME_SPOT_M;
  const tappedCanBeGoal = useMemo(() => !!tapped && canBeGoal(tapped), [tapped?.lat, tapped?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const makeGoal = (spot: { lat: number; lon: number }, name: string) => {
    if (!myself) return;
    const from = trek && day === today ? PLACE_BY_ID.get(trek.fromPlace) : undefined;
    const slept = itinerary?.active.filter((s) => s.date < today && s.overnight && s.lat !== undefined && s.lon !== undefined).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
    void setGoal(tripId, myself.id, { name: name || placeAt(spot) || 'Goal', lat: spot.lat, lon: spot.lon }, {
      planned: from ? { name: from.name.replace(/\s*\([^)]*\)/g, ''), lat: from.lat, lon: from.lon } : null,
      here: me && me.accuracy <= 100 ? { lat: me.lat, lon: me.lon } : null,
      slept: slept ? { name: slept.to || placeAt({ lat: slept.lat!, lon: slept.lon! }), lat: slept.lat!, lon: slept.lon! } : null,
    }).then((start) => toast(start ? `Today's goal: ${name}, for everyone. Counted from ${start.name || 'where today began'}.` : `Today's goal: ${name}, for everyone.`));
  };
  // Directions to the place being looked at, for this phone only.
  const tappedIsDest = !!tapped && !!dest && haversine(tapped, dest) < SAME_SPOT_M;
  const directTo = (spot: { lat: number; lon: number }, name: string) => {
    if (!me) return void toast('Directions start from where you are. Tap the position button first.');
    const result = setDestination({ name, lat: spot.lat, lon: spot.lon }, me);
    if (result === 'far') return void toast('No mapped trail joins where you are to this place.');
    if (result === 'there') return void toast('You are already there.');
    if (!dirOn) setDirectionsOn(true);
    // Said from this tap, because a phone only lets a page speak once a tap has started it.
    primeVoice(`Directions to ${name}.`);
    if (watch.current === null && navigator.geolocation) startWatching(false);
    // The place's card steps aside for the directions.
    setSelected(null);
    setPoi(null);
    toast(`Directions to ${name}, on this phone only`);
  };
  const directionsButton = (spot: { lat: number; lon: number }, name: string) =>
    readOnly ? null : tappedIsDest ? (
      <Button className="mt-2" onClick={() => (setDestination(null), toast(`Directions to ${name} stopped`))}>
        Stop directions to here
      </Button>
    ) : tappedCanBeGoal ? (
      <Button className="mt-2" icon={<Milestone className="size-5" aria-hidden />} onClick={() => directTo(spot, name)}>
        Directions to here
      </Button>
    ) : null;
  const goalButton = (spot: { lat: number; lon: number }, name: string) =>
    readOnly || day !== today ? null : tappedIsGoal ? (
      <Button className="mt-2" onClick={() => void clearGoal(tripId).then(() => toast("Today's goal removed, for everyone"))}>
        Remove today's goal
      </Button>
    ) : tappedCanBeGoal ? (
      <Button className="mt-2" variant={goal ? 'quiet' : 'primary'} icon={<Flag className="size-5" aria-hidden />} onClick={() => makeGoal(spot, name)}>
        {goal ? "Make this today's goal instead" : "Make this today's goal"}
      </Button>
    ) : null;

  const wantMeet = useSyncExternalStore(showMeet.subscribe, showMeet.get);
  useEffect(() => {
    if (!wantMeet || !meet) return;
    showMeet.set(false);
    setPerson('meet');
    setSelected(null);
    setPoi(null);
    goTo({ lat: meet.lat, lon: meet.lon, zoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantMeet, meet?.at]);

  // Without the trek map, a position opened from elsewhere is gone to once the other maps are open.
  useEffect(() => {
    if (spot && !pack && extraMaps.maps.length > 0) goTo({ lat: spot.lat, lon: spot.lon, zoom: 12 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot, extraMaps.key]);
  if (stored === undefined) return <Screen title="Map">{null}</Screen>;
  // Any flat map will do to open the map, not only the trek one.
  const otherMaps = EXTRA_PACKS.some((p) => p.kind === 'vector' && haveExtras.split(',').includes(p.name));
  if (!stored?.done && !otherMaps) return <GetTheMap />;
  if (stored?.done ? !pack : extraMaps.maps.length === 0) return <Screen title="Map">{null}</Screen>; // being opened

  const pin = pins.find((p) => p.id === selected);
  const stops = pin ? (itinerary?.active.filter((s) => pinStops.get(pin.id)?.includes(s.id)) ?? []) : [];
  const stats = goal ? goal.whole : walk.length ? pathStats(walk) : null;
  const main = itinerary?.byDate.get(day)?.find((s) => s.kind === 'trek') ?? itinerary?.byDate.get(day)?.[0];
  const { weekday, day: dayNo, month } = describeDate(day);
  const away = pin && me ? haversine(me, pin) : null;
  // The directions take the place of the day's card: one card about the walk is enough.
  const dirCard = dirOn && !!guide && !off && !picking && !preview && !toolsOpen;
  // The day's card also steps aside while the menu is open, so that the menu fits a short phone.
  const showCard = !!pin || (cardShown && !fullscreen && !dirCard && !toolsOpen);
  const poiAway = poi && me ? haversine(me, poi) : null;
  // By the trail when both ends are on a mapped one, else as the crow flies.
  const fromYou = (straightM: number) => (onFoot && onFoot.distance >= 100 ? `${km(onFoot.distance)} from you on the trail, about ${walkTime(onFoot.minutes)} of walking` : `${km(straightM)} from you in a straight line`);
  const wholeWalk = goal ? goal.whole : walk.length ? walkOf(walk) : null;
  // The day and the clock today's walk is on: the goal's, else the plan's.
  const walkDay = goal ? { date: goal.date, zone: goal.zone } : trek ? { date: trek.date, zone: trek.zone } : null;
  const left = toGo && toGo.distance >= 150 && walkDay && walkEnd ? { ...toGo, arrival: arrivalFor(clock, toGo.minutes, walkDay.date, walkDay.zone, walkEnd.lat, walkEnd.lon) } : null;
  const selectedPerson = person ? members.find((m) => m.id === person) : undefined;
  const personAt = person ? group?.presence.get(person) : undefined;
  // True when no card is shown along the bottom, so the buttons can sit right down at the bottom edge.
  const noCard = !picking && !preview && !peek && !(rec && !recSmall) && !selectedPerson && !(person === 'meet' && meet) && !(spot && spotMember && !pin) && !(poi && !pin) && !showCard;

  return (
    <div className={cx('fixed right-0 top-0 left-[var(--nav-w)] overflow-hidden bg-wash', fullscreen ? 'bottom-0 z-40' : 'bottom-[calc(var(--tabbar-h)+var(--safe-bottom))]')}>
      <Suspense fallback={null}>
        <MapView key={extraMaps.key} pack={pack} extras={extraMaps.maps} terrain={extraMaps.terrain} pins={pins} today={todayLine} selected={selected} onSelect={setSelected} me={me} focus={command} routes={drawn} hiddenLines={hiddenLines} start={startAt} tracks={tracks} wayBack={off?.wayBack} onDrag={() => setSteering(false)} onView={setView} heading={following ? (heading ?? rec?.course ?? null) : null} onPoi={(p) => (setPoi(p && asMappedPlace(p)), setPerson(null))} onCentre={setCentre} hidden={hidden} people={hiddenLines.includes('people') ? NOBODY : people} onPerson={(id) => (setPerson(id), setSelected(null), setPoi(null))} />
      </Suspense>

      {/* The three-dots menu closes when the map behind it is clicked. */}
      {toolsOpen && <button type="button" aria-label="Close the menu" className="absolute inset-0 z-[9] cursor-default" onClick={() => setToolsOpen(false)} />}

      {picking && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" aria-hidden>
          {/* The pin stays put; the map moves under it. Its tip marks the exact spot. */}
          <div className="-translate-y-1/2">
            <div className="mx-auto size-7 rounded-full border-[3px] border-ink bg-marigold" />
            <div className="mx-auto h-5 w-[3px] bg-ink" />
          </div>
        </div>
      )}

      {/* Always in view, and kept few: where am I, which way is north, and SOS. Everything else is behind "Tools". */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 px-3 pt-[calc(var(--safe-top)+12px)]">
        <div className="flex flex-col items-start gap-2">
          <button type="button" className={me ? ISLAND_ON : ISLAND} onClick={() => (rec ? (setSteering(true), send('navigate')) : locate())} aria-label={me ? 'Centre on my position' : 'Show my position'}>
            <LocateFixed className={locating ? 'size-6 animate-pulse' : 'size-6'} aria-hidden />
          </button>
          <button type="button" className={ISLAND} onClick={() => setLegendOpen(true)} aria-label="Layers: choose what is drawn on the map">
            <Layers className="size-6" aria-hidden />
          </button>
          {/* Only once the 3D terrain add-on is on the phone. One button: it names the view a tap switches to. */}
          {extraMaps.terrain && (
            <button type="button" onClick={() => send(tilted ? 'flat' : 'tilt')} className={cx(tilted ? ISLAND_ON : ISLAND, 'display text-lg')} aria-label={tilted ? 'Switch to the flat 2D map' : 'Switch to the 3D terrain view'} aria-pressed={tilted}>
              {tilted ? '2D' : '3D'}
            </button>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          {!readOnly && (
            <button type="button" onClick={() => setSosOpen(true)} className="pointer-events-auto inline-flex h-12 items-center justify-center rounded-full bg-[#c8102e] px-4 text-sm font-bold text-white active:opacity-85">
              SOS
            </button>
          )}
          <button
            type="button"
            onClick={() => void onCompass()}
            className={cx('pointer-events-auto relative inline-flex size-12 items-center justify-center rounded-full border-2 border-ink', following ? 'bg-ink' : 'bg-paper')}
            aria-label={following ? `Map is turning with the phone, facing ${cardinal(view.bearing)}. Tap for north up.` : Math.abs(view.bearing) > 1 ? 'Turn the map north up' : 'Turn the map with the phone'}
            aria-pressed={following}
          >
            {/* A compass rose that turns against the map, so its red point and "N" always sit towards true north. */}
            <svg viewBox="0 0 44 44" className="size-full transition-transform duration-200 ease-out" style={{ transform: `rotate(${-needle}deg)` }} aria-hidden>
              <path d="M22 7 L27 22 L17 22 Z" fill="#c8102e" />
              <path d="M22 37 L27 22 L17 22 Z" fill={following ? 'var(--snow)' : 'var(--ink)'} opacity={following ? 0.9 : 0.35} />
              <circle cx="22" cy="22" r="2.2" fill={following ? 'var(--ink)' : 'var(--paper)'} stroke={following ? 'var(--snow)' : 'var(--ink)'} strokeWidth="1.5" />
              {[90, 180, 270].map((a) => (
                <line key={a} x1="22" y1="3.5" x2="22" y2="6.5" stroke={following ? 'var(--snow)' : 'var(--ink)'} strokeWidth="1.5" strokeLinecap="round" transform={`rotate(${a} 22 22)`} opacity="0.6" />
              ))}
            </svg>
          </button>
          {(following || Math.abs(view.bearing) > 1) && (
            <span className="pointer-events-none rounded-sm bg-paper px-1.5 text-xs font-bold tnum">
              {cardinal(view.bearing)} {Math.round((view.bearing + 360) % 360)}°
            </span>
          )}
        </div>
      </div>

      <div className={cx('pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3', fullscreen ? 'pb-[max(12px,var(--safe-bottom))]' : 'pb-3')}>
        {!picking && (
          <div className={cx('flex items-end justify-end gap-2', (!noCard || (off && !toolsOpen) || dirCard) && 'mb-2')}>
            {/* Left of the buttons, on the same bottom line, so nothing sits underneath pushing them up. */}
            {!toolsOpen && (
              <div className="mr-auto flex flex-col items-start gap-2">
              {rec && recSmall && !toolsOpen && (
                <button type="button" onClick={() => recordingSmall.set(false)} className="pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full border-2 border-ink bg-paper px-3.5 text-sm font-bold active:bg-wash" aria-label={`${rec.pausedAt !== null ? 'Recording paused' : 'Recording your walk'}: ${km(rec.distanceM)}, ${duration(recordedMs(rec, recTick))}. Show details`}>
                  <span className={rec.pausedAt !== null ? 'size-2.5 rounded-full bg-ink-soft' : 'size-2.5 animate-pulse rounded-full bg-[#c8102e]'} aria-hidden />
                  <span className="tnum">
                    {rec.pausedAt !== null && 'Paused · '}
                    {km(rec.distanceM)} · {duration(recordedMs(rec, recTick))}
                  </span>
                  <ChevronUp className="size-4" aria-hidden />
                </button>
              )}
                {noCard && !fullscreen && (
                  <button type="button" onClick={() => setMapCardShown(true)} className="pointer-events-auto inline-flex h-11 items-center rounded-full border-2 border-ink bg-paper px-4 text-sm font-bold active:bg-wash">
                    Show today's plan
                  </button>
                )}
              </div>
            )}
            {toolsOpen && (
              // Rows sit close together so that the whole list fits a phone screen above the day's card.
              <ul className="pointer-events-auto flex max-h-[calc(100dvh-13rem)] flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-lg border-2 border-ink bg-paper p-1">
                {[
                  { icon: Users, label: 'People', run: () => setPeopleOpen(true) },
                  { icon: Search, label: 'Find a place', run: () => setSearchOpen(true) },
                  // A saved copy adds no stops and sets no meeting point.
                  ...(readOnly
                    ? []
                    : [
                        { icon: MapPinPlus, label: 'Add a stop here', run: () => (setPickFor('stop'), setPicking(true), setSelected(null), setPoi(null)) },
                        { icon: Flag, label: meet ? 'Move the meeting point' : 'Set a meeting point', run: () => (setPickFor('meet'), setPicking(true), setSelected(null), setPoi(null), setPerson(null)) },
                      ]),
                  { icon: Maximize2, label: walk.length && command.what !== 'today' ? "Show today's walk" : 'Show the whole trail area', run: () => send(walk.length && command.what !== 'today' ? 'today' : 'all') },
                  { icon: Route, label: 'Routes', run: () => setRoutesOpen(true) },
                  { icon: Download, label: readOnly ? 'Maps on this phone' : 'More maps and 3D terrain', run: () => setMapsOpen(true) },
                  { icon: Footprints, label: 'Recorded walks', run: () => setWalksOpen(true) },
                  { icon: Mountain, label: tilted ? 'Flat view' : extraMaps.terrain ? '3D terrain view' : 'Tilted 3D view', run: () => send(tilted ? 'flat' : 'tilt') },
                  { icon: fullscreen ? Minimize2 : Maximize2, label: fullscreen ? 'Leave full screen' : 'Full screen', run: () => mapFullscreen.set(!fullscreen) },
                  // The same switch as in Settings, within reach while walking.
                  // A saved copy has no walk to follow.
                  ...(readOnly
                    ? []
                    : [
                        {
                          icon: Milestone,
                          label: dirOn ? 'Turn directions off' : 'Turn directions on',
                          run: () => {
                            setDirectionsOn(!dirOn);
                            if (dirOn) return toast('Directions off');
                            // Said from this tap, because a phone only lets a page speak once a tap has started it.
                            primeVoice('Directions on.');
                            if (watch.current === null && navigator.geolocation) startWatching(false);
                          },
                        },
                      ]),
                  { icon: muted ? Volume2 : VolumeX, label: muted ? 'Turn sounds on' : 'Mute sounds', run: () => (setSoundMuted(!muted), toast(muted ? 'Sounds are on' : 'Sounds muted. A call for help is still heard.')) },
                ].map(({ icon: Icon, label, run }) => (
                  <li key={label}>
                    <button type="button" onClick={() => (run(), setToolsOpen(false))} className="flex h-11 w-full items-center gap-3 rounded-md px-2.5 text-left text-sm font-semibold active:bg-wash">
                      <Icon className="size-5 shrink-0" aria-hidden />
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-col items-center gap-2">
              {!rec && !toolsOpen && !readOnly && (
                <button type="button" onClick={() => void startWalk()} className="pointer-events-auto inline-flex size-11 items-center justify-center rounded-full border-2 border-ink bg-marigold text-on-marigold active:bg-marigold-press" aria-label="Start recording my walk">
                  <Play className="size-5 fill-current" aria-hidden />
                </button>
              )}
            <div className="pointer-events-auto flex w-11 flex-col overflow-hidden rounded-lg border-2 border-ink bg-paper">
              <button type="button" onClick={() => setToolsOpen(!toolsOpen)} className={cx('flex h-11 items-center justify-center border-b-2 border-ink', toolsOpen ? 'bg-ink text-snow' : 'active:bg-wash')} aria-label="Map tools" aria-expanded={toolsOpen}>
                {toolsOpen ? <X className="size-5" aria-hidden /> : <Ellipsis className="size-5" aria-hidden />}
              </button>
              <button type="button" onClick={() => send('zoomIn')} className="flex h-10 items-center justify-center border-b border-line active:bg-wash" aria-label="Zoom in">
                <Plus className="size-5" aria-hidden />
              </button>
              <button type="button" onClick={() => send('zoomOut')} className="flex h-10 items-center justify-center active:bg-wash" aria-label="Zoom out">
                <Minus className="size-5" aria-hidden />
              </button>
            </div>
            </div>
          </div>
        )}
        {/* On a wide map the cards stay a readable width, against the right edge under the buttons. */}
        <div className="min-[700px]:ml-auto min-[700px]:max-w-[28rem]">
        {locError && (
          <div className="pointer-events-auto mb-2">
            <Notice tone="warn">{locError}</Notice>
          </div>
        )}
        {/* Out of the way while the menu is open, so the menu has the room it needs. */}
        {off && !picking && !preview && !toolsOpen && (
          <div className="pointer-events-auto mb-2 rounded-lg border-2 border-ink bg-amber-wash p-3" role="region" aria-label="Off the route">
            <p className="font-bold">You are off the route</p>
            <p className="text-sm">
              It is about {roughly(off.distanceM)} to the {wayWord(off.bearing)}. The dashed red line is the way you came: going back along it is the surest way.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={() => (setSteering(false), fitLine(off.wayBack))}>Show the way back</Button>
              {!off.quiet && <Button onClick={() => (quietOffRoute(), toast('No more warnings until you are back on the route'))}>Stop warning me</Button>}
            </div>
          </div>
        )}
        {dirCard && guide && (
          <div className="pointer-events-auto mb-2 rounded-lg border-2 border-ink bg-paper pb-3 pl-3 pr-1" role="region" aria-label="Directions">
            {/* The name and the two buttons share a line, so the directions below have the card's full width. */}
            <div className="flex items-center gap-1">
              <p className="min-w-0 flex-1 truncate text-sm text-ink-soft">Directions{guide.name && `: ${guide.name}`}</p>
              <button
                type="button"
                aria-pressed={dirVoice && !muted}
                aria-label={dirVoice && !muted ? 'Turn the voice off' : 'Turn the voice on'}
                className="inline-flex size-12 shrink-0 items-center justify-center text-ink active:text-ink-soft"
                onClick={() => {
                  if (muted) return toast("The app's sounds are muted. Turn sounds on in the three-dots menu first.");
                  setDirectionsVoice(!dirVoice);
                  if (dirVoice) return toast('Directions are shown, not spoken');
                  toast('Directions are spoken');
                  sayAgain();
                }}
              >
                {dirVoice && !muted ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5" aria-hidden />}
              </button>
              <button type="button" onClick={() => (setDirectionsOn(false), toast('Directions off'))} className="inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label="Turn directions off">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="pr-2">
              {guide.state === 'on' ? (
                <>
                  <p className="display text-lg leading-tight">{guide.next ? `${guide.next.inM > 30 ? `In ${roughly(guide.next.inM)}: ` : ''}${guide.next.title}` : 'Nothing more on this route'}</p>
                  {guide.next?.detail && <p className="tnum text-sm">{guide.next.detail}</p>}
                  {guide.now && <p className="tnum mt-0.5 text-sm font-semibold">{guide.now}</p>}
                  {guide.then && guide.then.title !== guide.toGo?.name && (
                    <p className="tnum mt-0.5 text-sm text-ink-soft">
                      Then, in {roughly(guide.then.inM)}: {guide.then.title}
                    </p>
                  )}
                  {guide.toGo && (
                    <p className="tnum mt-0.5 text-sm text-ink-soft">
                      {guide.toGo.name}: {km(guide.toGo.distanceM)} to go{guide.toGo.minutes !== null && `, about ${walkTime(guide.toGo.minutes)}`}
                    </p>
                  )}
                  <WalkProgress now={clock} compact />
                </>
              ) : (
                <>
                  <p className="display text-lg leading-tight">{guide.state === 'waiting' ? 'Finding your position…' : guide.state === 'away' ? 'You are not on the route' : 'No route to follow yet'}</p>
                  <p className="text-sm">{guide.state === 'waiting' ? 'Directions start as soon as the GPS knows where you are.' : guide.state === 'away' ? 'Directions start once you are on it.' : "Choose the group's route (three dots, then Routes), or add today's walk to the plan."}</p>
                </>
              )}
            </div>
          </div>
        )}
        {picking ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3">
            <p className="font-bold">{pickFor === 'meet' ? 'Move the map until the pin sits where to meet' : 'Move the map until the pin sits on the spot'}</p>
            {pickFor === 'meet' && <p className="text-sm text-ink-soft">Everyone sees it on their map, and it is announced in the chat.</p>}
            <p className="tnum text-sm text-ink-soft">{centre ? `${centre.lat.toFixed(5)}, ${centre.lon.toFixed(5)}` : 'Finding the centre…'}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button onClick={() => setPicking(false)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={!centre}
                onClick={() => {
                  if (!centre) return;
                  setPicking(false);
                  if (pickFor === 'meet') {
                    void setMeet(tripId, myself?.id ?? '', centre).then(() => (toast('Meeting point set for the group'), setPerson('meet')));
                    return;
                  }
                  addStopAt(centre);
                }}
              >
                {pickFor === 'meet' ? 'Meet here' : 'Pin it here'}
              </Button>
            </div>
          </div>
        ) : preview ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3" role="region" aria-label="Route preview">
            <p className="text-xs font-bold uppercase tracking-wide text-danger">Preview, not added yet</p>
            <label className="mt-1 block">
              <span className="sr-only">Route name</span>
              <input value={preview.name} onChange={(e) => routePreview.set({ ...preview, name: e.target.value })} className="display w-full rounded-sm border-b-2 border-line bg-transparent text-xl leading-tight outline-none focus:border-ink" />
            </label>
            <p className="tnum mt-1 text-sm">
              {km(preview.distanceM)}
              {preview.stops.length > 0 && `, ${preview.stops.length} ${preview.stops.length === 1 ? 'stop' : 'stops'}`}
            </p>
            {preview.note && <p className="mt-1 text-sm text-ink-soft">{preview.note}</p>}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button onClick={() => routePreview.set(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={!preview.name.trim()}
                onClick={async () => {
                  await saveRoute(tripId, myself?.id ?? '', preview);
                  routePreview.set(null);
                  toast('Route added');
                  setRoutesOpen(true);
                }}
              >
                Import
              </Button>
            </div>
          </div>
        ) : peek ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3" role="region" aria-label="Route on show">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="display truncate text-xl leading-tight">{peek.name}</p>
                <p className="tnum text-sm text-ink-soft">
                  {peek.detail} · {km(peek.distanceM)}
                </p>
              </div>
              <button type="button" onClick={() => setPeek(null)} className="-mr-2 -mt-2 inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label="Close this route">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            {peek.id === routes.chosen?.id ? (
              <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-ok">
                <Check className="size-4" aria-hidden /> This is the group's route
              </p>
            ) : readOnly ? null : (
              <Button
                variant="primary"
                block
                className="mt-3"
                onClick={async () => {
                  await chooseRoute(tripId, peek.id);
                  setPeek(null);
                  toast("Set as the group's route");
                }}
              >
                Use this route for the group
              </Button>
            )}
          </div>
        ) : rec && !recSmall ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3" role="status" aria-label={rec.pausedAt !== null ? 'Recording paused' : 'Recording your walk'}>
            <div className="flex items-center gap-3">
              <span className={rec.pausedAt !== null ? 'size-3 shrink-0 rounded-full bg-ink-soft' : 'size-3 shrink-0 animate-pulse rounded-full bg-[#c8102e]'} aria-hidden />
              <dl className="grid min-w-0 flex-1 grid-cols-3 gap-1 text-center">
                {[
                  { label: 'Distance', value: km(rec.distanceM) },
                  { label: 'Time', value: duration(recordedMs(rec, recTick)) },
                  { label: 'Climbed', value: `${Math.round(rec.ascentM)} m` },
                ].map((item) => (
                  <div key={item.label}>
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-ink-soft">{item.label}</dt>
                    <dd className="display tnum whitespace-nowrap text-lg leading-tight">{item.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {rec.pausedAt !== null ? (
                <button type="button" onClick={() => unpauseTrack()} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ink px-4 font-bold text-snow active:opacity-85" aria-label="Resume recording">
                  <Play className="size-4 fill-current" aria-hidden /> Resume
                </button>
              ) : (
                <button type="button" onClick={() => pauseTrack()} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-wash px-4 font-bold active:bg-line" aria-label="Pause recording">
                  <Pause className="size-4 fill-current" aria-hidden /> Pause
                </button>
              )}
              <button type="button" onClick={() => void stopWalk()} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#c8102e] px-4 font-bold text-white active:opacity-85" aria-label="Stop recording">
                <Square className="size-4 fill-current" aria-hidden /> Stop
              </button>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <p className="min-w-0 flex-1 text-xs text-ink-soft">{rec.problem || (rec.pausedAt !== null ? 'Paused: nothing is added. It carries on by itself once you walk on.' : steering ? 'Keep the app open while you walk, or use pocket mode.' : 'Map moved. Tap the target button to follow yourself again.')}</p>
              <button type="button" onClick={() => pocketMode.set(true)} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-wash px-3 text-sm font-semibold active:bg-line">
                <Moon className="size-4" aria-hidden /> Pocket mode
              </button>
              <button type="button" onClick={() => recordingSmall.set(true)} className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-wash active:bg-line" aria-label="Make this smaller">
                <ChevronDown className="size-5" aria-hidden />
              </button>
            </div>
          </div>
        ) : person === 'meet' && meet ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3" role="region" aria-label="Meeting point">
            <div className="flex items-start gap-3">
              <span className="map-meet shrink-0" aria-hidden>
                <Flag className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="display truncate text-lg">Meeting point</p>
                <p className="text-sm text-ink-soft">
                  Set by {meet.member === myself?.id ? 'you' : memberName(meet.member)}, {ago(meet.at, Date.now())}
                </p>
                {me && <p className="tnum text-sm">{km(haversine(me, meet))} from you in a straight line</p>}
              </div>
              <button type="button" onClick={() => setPerson(null)} className="-mr-2 -mt-2 inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label="Close">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button onClick={() => goTo({ lat: meet.lat, lon: meet.lon, zoom: 15 })} icon={<LocateFixed className="size-5" aria-hidden />}>
                Centre on it
              </Button>
              <OtherApps lat={meet.lat} lon={meet.lon} label="Meeting point" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-ink px-4 font-semibold text-snow active:opacity-85" />
            </div>
            {!readOnly && <button type="button" className="mt-2 min-h-11 font-semibold underline decoration-line decoration-2 underline-offset-4" onClick={() => void clearMeet(tripId, myself?.id ?? '').then(() => (setPerson(null), toast('Meeting point removed for everyone')))}>
              Remove the meeting point
            </button>}
          </div>
        ) : selectedPerson ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3">
            <div className="flex items-start gap-3">
              <PersonButton member={selectedPerson} size="lg" speaking={speaking.includes(selectedPerson.id)} />
              <div className="min-w-0 flex-1">
                <p className="display truncate text-lg">{selectedPerson.name}</p>
                <p className="text-sm text-ink-soft">
                  {readOnly ? (personAt ? `Here ${ago(personAt.at, clock)}` : '') : online.includes(selectedPerson.id) ? 'Connected now' : 'Not connected'}
                  {!readOnly && personAt && `, here ${ago(personAt.at, clock)}`}
                </p>
                {personAt && me && <p className="tnum text-sm">{km(haversine(me, personAt))} from you in a straight line</p>}
              </div>
              <button type="button" onClick={() => setPerson(null)} className="-mr-2 -mt-2 inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label="Close">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            {readOnly ? (
              <Button className="mt-3" onClick={() => openEditor({ kind: 'profile', memberId: selectedPerson.id })} icon={<UserRound className="size-5" aria-hidden />}>
                Profile
              </Button>
            ) : (
              <>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <Button className="!px-2 [&_svg]:shrink-0" onClick={() => openEditor({ kind: 'profile', memberId: selectedPerson.id })} icon={<UserRound className="size-5" aria-hidden />}>
                    Profile
                  </Button>
                  <Button className="!px-2 [&_svg]:shrink-0" onClick={() => void navigate({ to: '/talk' })} icon={<MessageSquare className="size-5" aria-hidden />}>
                    Message
                  </Button>
                  <Button className="!px-2 [&_svg]:shrink-0" variant="primary" onClick={() => void navigate({ to: '/walkie' })} icon={<Radio className="size-5" aria-hidden />}>
                    Walkie
                  </Button>
                </div>
                <p className="mt-2 text-xs text-ink-soft">Voice and messages go to the whole group.</p>
              </>
            )}
          </div>
        ) : spot && spotMember && !pin ? (
          <div className="pointer-events-auto rounded-lg border-2 border-ink bg-paper p-3">
            <div className="flex items-start gap-3">
              <PersonButton member={spotMember} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="display truncate text-lg">{spotMember.id === myself?.id ? 'Your' : `${spotMember.name}'s`} position</p>
                <p className="text-sm text-ink-soft">
                  {nameOf(spot)}
                  {spot.at ? `, ${ago(spot.at, Date.now())}` : ''}
                </p>
                {me && spotMember.id !== myself?.id && <p className="tnum text-sm">{km(haversine(me, spot))} from you in a straight line</p>}
              </div>
              <button type="button" onClick={() => mapSpot.set(null)} className="-mr-2 -mt-2 inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label="Close this position">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button onClick={() => goTo({ lat: spot.lat, lon: spot.lon, zoom: 15 })} icon={<LocateFixed className="size-5" aria-hidden />}>
                Centre on it
              </Button>
              <OtherApps lat={spot.lat} lon={spot.lon} label={`${spotMember.name}'s position`} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-ink px-4 font-semibold text-snow active:opacity-85" />
            </div>
            <p className="tnum mt-2 text-xs text-ink-soft">
              {spot.lat.toFixed(5)}, {spot.lon.toFixed(5)}. Open it again from the group chat any time.
            </p>
          </div>
        ) : poi && !pin ? (
          <div className="pointer-events-auto flex items-start gap-1 rounded-lg border-2 border-ink bg-paper py-2 pl-3">
            <div className="min-w-0 flex-1 py-1">
              <p className="display truncate text-lg">{poi.name || POI_LABEL[poi.kind] || 'Place'}</p>
              <p className="text-sm">
                {poi.name && <span>{POI_LABEL[poi.kind] ?? 'Place'}</span>}
                {poiAway !== null && <span className="text-ink-soft">{poi.name ? ', ' : ''}{fromYou(poiAway)}</span>}
              </p>
              {tappedIsGoal && <p className="text-sm font-semibold">Today's goal</p>}
              <div className="flex flex-wrap gap-x-2">
                {goalButton(poi, poi.name || placeAt(poi) || POI_LABEL[poi.kind] || 'Goal')}
                {directionsButton(poi, poi.name || placeAt(poi) || POI_LABEL[poi.kind] || 'this place')}
                {!readOnly && (
                  <Button className="mt-2" onClick={() => addStopAt({ lat: poi.lat, lon: poi.lon, name: poi.name || POI_LABEL[poi.kind], kind: poi.kind })}>
                    Add to plan
                  </Button>
                )}
              </div>
            </div>
            <button type="button" onClick={() => setPoi(null)} className="inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label="Close">
              <X className="size-5" aria-hidden />
            </button>
          </div>
        ) : showCard ? (
          <div className="pointer-events-auto flex items-start gap-1 rounded-lg border-2 border-ink bg-paper py-2 pl-3">
            {pin ? (
              <div className="min-w-0 flex-1 py-1">
                <p className="display truncate text-lg">{pin.title}</p>
                <p className="tnum text-sm">
                  {isNumberLabel(pin.label) && <span className="font-semibold">{pin.label} m</span>}
                  {away !== null && <span className="text-ink-soft">{isNumberLabel(pin.label) && ', '}{fromYou(away)}</span>}
                </p>
                {tappedIsGoal && <p className="text-sm font-semibold">Today's goal{goal?.whole ? `: ${km(goal.whole.distance)} from ${goal.from?.name || 'where today began'}, about ${walkTime(goal.whole.minutes)} of walking` : ''}</p>}
                <ul className="mt-1 text-sm text-ink-soft">
                  {stops.slice(0, 3).map((s) => {
                    const d = describeDate(s.date);
                    return (
                      <li key={s.id} className="truncate">
                        {d.weekday} {d.day} {d.month}: {s.overnight ? 'sleeping here' : stopTitle(s)}
                      </li>
                    );
                  })}
                </ul>
                <div className="flex flex-wrap gap-x-2">
                  {goalButton(pin, pin.title)}
                  {directionsButton(pin, pin.title)}
                </div>
              </div>
            ) : (
              <div className="min-w-0 flex-1 py-1">
                <p className="text-sm text-ink-soft">
                  {goal ? "Today's goal" : day === today ? 'Today' : 'First day of the trip'}, {weekday} {dayNo} {month}
                </p>
                <p className="display truncate text-lg">{goal ? goal.name : main ? <StopTitle stop={main} /> : 'Nothing planned'}</p>
                {stats && (
                  <p className="tnum text-sm">
                    <span className="font-semibold">{km(stats.distance)}</span> on the trail, about <span className="font-semibold">{metres(Math.round(stats.ascent / 10) * 10)}</span> up and {metres(Math.round(stats.descent / 10) * 10)} down
                    {wholeWalk && <>: about <span className="font-semibold">{walkTime(wholeWalk.minutes)}</span> of walking</>}
                  </p>
                )}
                {left && walkDay && (
                  <p className={cx('tnum text-sm', left.arrival && left.arrival.spare < 0 && 'font-semibold text-danger')}>
                    From you: <span className="font-semibold">{km(left.distance)}</span> to go, about <span className="font-semibold">{walkTime(left.minutes)}</span>
                    {left.arrival && <>. There by about {clockIn(left.arrival.at, walkDay.zone)}; {left.arrival.spare < 0 ? `the valley is dark from about ${clockIn(left.arrival.dusk, walkDay.zone)}` : `light until about ${clockIn(left.arrival.dusk, walkDay.zone)}`}</>}.
                  </p>
                )}
                {day === today && <WalkProgress now={clock} compact />}
                {me && (
                  <p className="tnum text-sm text-ink-soft">
                    You are {me.altitude != null ? `at about ${metres(me.altitude)}` : 'on the map'}, give or take {Math.round(me.accuracy)} m.
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => (pin ? setSelected(null) : setMapCardShown(false))}
              className="inline-flex size-12 shrink-0 items-center justify-center text-ink-soft active:text-ink"
              aria-label={pin ? 'Close' : 'Hide this card'}
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
        ) : null}
        </div>
      </div>
      <SearchSheet
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onPick={(found) => {
          setSearchOpen(false);
          setSelected(null);
          setPoi({ name: found.name, kind: found.ele !== undefined ? 'place' : 'lodge', lat: found.lat, lon: found.lon });
          goTo({ lat: found.lat, lon: found.lon, zoom: 15 });
        }}
      />
      <Sheet open={sosOpen} onOpenChange={setSosOpen} title="Emergency">
        <SosContent />
      </Sheet>
      <Sheet open={peopleOpen} onOpenChange={setPeopleOpen} title="People" description={readOnly ? 'Where everyone last shared their position.' : 'Where everyone last shared their position, and who has the app open right now.'}>
        {!readOnly && <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-md bg-wash px-3">
          <span>
            <span className="block font-semibold">Share my location with the group</span>
            <span className="block text-sm text-ink-soft">While the app is open. Uses more battery.</span>
          </span>
          <input type="checkbox" className="size-6 accent-[var(--ink)]" checked={sharing} onChange={(e) => setSharingLocation(e.target.checked)} />
        </label>}
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {members.map((m) => {
            const at = group?.presence.get(m.id);
            const isMe = m.id === myself?.id;
            // A saved copy has no "connected now": nobody is drawn as away either.
            const here = readOnly || isMe || online.includes(m.id);
            return (
              <li key={m.id} className="flex items-center gap-3">
                {/* The picture opens the person; the rest of the row finds them on the map. */}
                <span className="relative inline-flex shrink-0">
                  <PersonButton member={m} speaking={speaking.includes(m.id)} dim={!here} before={() => setPeopleOpen(false)} />
                  {!readOnly && <span className={cx('pointer-events-none absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-snow', here ? 'bg-ok' : 'bg-line')} aria-hidden />}
                </span>
                <button
                  type="button"
                  disabled={!at}
                  onClick={() => {
                    if (!at) return;
                    setPeopleOpen(false);
                    if (!isMe) setPerson(m.id);
                    goTo({ lat: at.lat, lon: at.lon, zoom: 15 });
                  }}
                  className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 text-left active:bg-wash disabled:opacity-100"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{isMe ? `${m.name} (you)` : m.name}</span>
                    <span className="block truncate text-sm text-ink-soft">
                      {readOnly ? (at ? `On the map ${ago(at.at, clock)}` : 'No position shared') : (
                        <>
                          {isMe ? 'Connected now' : seenLine(m, clock).text}
                          {at ? `, on the map ${ago(at.at, clock)}` : ', no position shared yet'}
                        </>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {!readOnly && (
          <Button className="mt-4" onClick={() => void navigate({ to: '/talk' })} icon={<MessageSquare className="size-5" aria-hidden />}>
            Open the group chat
          </Button>
        )}
      </Sheet>
      <LegendSheet open={legendOpen} onClose={() => setLegendOpen(false)} hidden={hidden} onToggle={toggleGroup} hiddenLines={hiddenLines} onToggleLine={toggleLine} />
      <RoutesSheet
        open={routesOpen}
        onClose={() => setRoutesOpen(false)}
        options={routes.options}
        chosen={routes.chosen?.id ?? ''}
        onShow={(route) => {
          setRoutesOpen(false);
          setSelected(null);
          setPoi(null);
          setPerson(null);
          setPeek(route);
          fitLine(route.line);
        }}
      />
      <Sheet open={walksOpen} onOpenChange={setWalksOpen} title="Recorded walks" description="Paths recorded with Start and Stop, by anyone in the group. They are drawn on the map in violet.">
        {saved.length === 0 ? (
          <p className="py-4 text-ink-soft">{readOnly ? 'No walks were recorded on this trip.' : 'None yet. Tap Start on the map when you set off, and Stop when you arrive.'}</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {saved.map((t) => {
              const when = describeDate(nowLocal(t.startedAt).date);
              const first = t.line[0];
              return (
                <li key={t.id} className="flex items-center gap-2 py-2.5">
                  <button
                    type="button"
                    disabled={!first}
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      setWalksOpen(false);
                      if (first) goTo({ lat: first[1], lon: first[0], zoom: 14 });
                    }}
                  >
                    <span className="block font-bold">
                      {t.member === myself?.id ? 'You' : memberName(t.member)}, {when.weekday} {when.day} {when.month}
                    </span>
                    <span className="tnum block text-sm text-ink-soft">
                      {km(t.distanceM)} · {t.endedAt ? duration(t.endedAt - t.startedAt - t.pausedMs) : t.id === rec?.id ? 'recording now' : 'not finished'} · {Math.round(t.ascentM)} m climbed
                    </span>
                  </button>
                  {!readOnly && t.id !== rec?.id && t.line.length > 1 && (
                    <button
                      type="button"
                      className="h-10 shrink-0 rounded-full bg-wash px-3 text-sm font-semibold active:bg-line"
                      aria-label="Offer this walk as a route"
                      onClick={() => {
                        setWalksOpen(false);
                        routePreview.set({ name: `${t.member === myself?.id ? 'My' : `${memberName(t.member)}'s`} walk, ${when.day} ${when.month}`, source: 'walk', line: simplify(t.line), stops: [], distanceM: t.distanceM, note: '' });
                      }}
                    >
                      As route
                    </button>
                  )}
                  {!readOnly && t.id !== rec?.id && (
                    <button type="button" onClick={() => void save({ type: 'track', eid: t.id, fields: { deleted: true } })} aria-label="Delete this walk" className="inline-flex size-11 shrink-0 items-center justify-center text-ink-soft active:text-ink">
                      <Trash2 className="size-5" aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Sheet>
      <Sheet open={mapsOpen} onOpenChange={setMapsOpen} title="Maps" description="Every map that can be kept on this phone. Each then works with no signal.">
        <MapsList
          onGo={(extra) => {
            setMapsOpen(false);
            // Give the map a moment to take in a map that has only just been downloaded.
            setTimeout(() => goTo({ lat: extra.centre[1], lon: extra.centre[0], zoom: 11 }), 400);
          }}
        />
      </Sheet>
    </div>
  );
}

/** For the settings screen: free the space the map takes. */
export const removeMap = () => deletePack();
