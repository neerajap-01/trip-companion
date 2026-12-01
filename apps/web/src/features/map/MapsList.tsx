import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Download, Mountain, Pause, Trash2 } from 'lucide-react';
import { db } from '@/lib/db.ts';
import { DEVICE } from '@/lib/device.ts';
import { pauseDownload, startDownload, useDownloads } from '@/lib/downloads.ts';
import { deletePack, EXTRA_PACKS, MAP_PACK, type ExtraPack } from '@/lib/mapPack.ts';
import { useTrip } from '@/lib/trip.tsx';

const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/** Every map that can be kept on the phone, the main trek map included, described the same way. */
interface Listed {
  id: string;
  name: string;
  source: string;
  bytes: number;
  title: string;
  detail: string;
  kind: 'vector' | 'terrain';
  group: string;
  needs?: string;
  /** The label on its download button, where it differs from "Download <title>". */
  action?: string;
  pack?: ExtraPack;
}
const TREK: Listed = {
  id: 'trek',
  name: MAP_PACK.name,
  source: MAP_PACK.source,
  bytes: MAP_PACK.bytes,
  title: 'Annapurna trek',
  detail: 'Kathmandu, Pokhara and the whole trail to Base Camp, in full walking detail',
  kind: 'vector',
  group: 'Nepal',
  action: 'Download the map of the Annapurna trek',
};
const ALL: Listed[] = [TREK, ...EXTRA_PACKS.map((p) => ({ ...p, group: (p as ExtraPack & { group?: string }).group ?? 'Other places', pack: p }))];
/** Flat maps before the add-ons that sit on them; the trek first. */
const ORDER = (a: Listed, b: Listed) => Number(a.kind === 'terrain') - Number(b.kind === 'terrain');
const GROUPS = [...new Set(ALL.map((m) => m.group))].map((group) => ({ group, maps: ALL.filter((m) => m.group === group).sort(ORDER) }));

function Row({ map, locked, onGo }: { map: Listed; locked: string; onGo?: (pack: ExtraPack) => void }) {
  const { tripId, row, readOnly } = useTrip();
  const stored = useLiveQuery(() => db.packs.get(map.name), [map.name]);
  const running = useDownloads()[map.name];
  const done = !!stored?.done;
  const kept = stored && !done ? Math.round(((stored.have * stored.chunkSize) / map.bytes) * 100) : 0;
  const percent = running ? Math.round((running.received / running.total) * 100) : kept;
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        {map.kind === 'terrain' && <Mountain className="size-5 shrink-0" aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-snug">{map.title}</p>
          <p className="text-sm text-ink-soft">
            {map.detail} · {mb(map.bytes)}
          </p>
        </div>
        {done ? (
          <span className="flex shrink-0 items-center gap-1">
            {onGo && map.pack && map.kind === 'vector' && (
              <button type="button" onClick={() => onGo(map.pack!)} className="h-10 rounded-full bg-ink px-3.5 text-sm font-semibold text-snow active:opacity-85">
                Show
              </button>
            )}
            <button type="button" onClick={() => void deletePack(map.name)} aria-label={`Remove ${map.title} from this ${DEVICE}`} className="inline-flex size-10 items-center justify-center text-ink-soft active:text-ink">
              <Trash2 className="size-5" aria-hidden />
            </button>
          </span>
        ) : readOnly ? (
          // A saved copy cannot download (that needs the trip's key). Maps already here still show.
          <span className="shrink-0 text-sm text-ink-soft">Not on this {DEVICE}</span>
        ) : running?.active ? (
          <button type="button" onClick={() => pauseDownload(map.name)} aria-label={`Pause the ${map.title} download`} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-wash px-3.5 text-sm font-semibold active:bg-line">
            <Pause className="size-4" aria-hidden /> {percent}%
          </button>
        ) : (
          <button
            type="button"
            disabled={!!locked}
            onClick={() => startDownload(tripId, row.key, { name: map.name, source: map.source, bytes: map.bytes }, map.title)}
            aria-label={map.action ?? `Download ${map.title}`}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-marigold px-3.5 text-sm font-semibold text-on-marigold active:bg-marigold-press disabled:bg-wash disabled:text-ink-soft"
          >
            <Download className="size-4" aria-hidden /> {percent > 0 ? `Carry on, ${percent}%` : 'Download'}
          </button>
        )}
      </div>
      {done && (
        <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-ok">
          <Check className="size-4" aria-hidden /> On this {DEVICE}
        </p>
      )}
      {running?.active && (
        <div className="mt-2 h-2 overflow-hidden rounded-sm bg-wash" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${map.title} download`}>
          <div className="h-full origin-left bg-ink transition-transform duration-300" style={{ transform: `scaleX(${percent / 100})` }} />
        </div>
      )}
      {locked && !done && !readOnly && <p className="mt-1 text-sm text-ink-soft">{locked}</p>}
      {running && !running.active && running.error && <p className="mt-1 text-sm font-semibold text-danger">{running.error}</p>}
    </li>
  );
}

/**
 * The one list of maps, shown the same way wherever maps can be downloaded (the Map tab, the setup
 * guide, Storage): grouped by country, the flat maps first and the 3D add-ons under the map they
 * sit on. Each row downloads, pauses, carries on or removes its map; a download keeps going while
 * the person uses the rest of the app.
 */
export function MapsList({ onGo }: { onGo?: (pack: ExtraPack) => void }) {
  const { readOnly } = useTrip();
  const have = useLiveQuery(async () => (await db.packs.toArray()).filter((p) => p.done).map((p) => p.name), []) ?? [];
  const missing = (map: Listed) => {
    if (!map.needs) return '';
    const base = map.needs === 'trek' ? MAP_PACK.name : (EXTRA_PACKS.find((p) => p.id === map.needs)?.name ?? '');
    return have.includes(base) ? '' : 'Download the map it belongs to first.';
  };
  return (
    <div className="flex flex-col gap-5">
      {GROUPS.map(({ group, maps }) => (
        <section key={group} aria-label={`Maps: ${group}`}>
          <h3 className="display text-lg">{group}</h3>
          <ul className="divide-y divide-line border-y border-line" aria-label={group === 'Nepal' ? 'Maps of Nepal' : 'More places'}>
            {maps.map((map) => (
              <Row key={map.id} map={map} locked={missing(map)} onGo={onGo} />
            ))}
          </ul>
        </section>
      ))}
      {readOnly ? (
        <p className="text-sm text-ink-soft">A saved copy can't download maps. Maps downloaded while in a live trip on this {DEVICE} show here too.</p>
      ) : (
      <p className="text-sm text-ink-soft">Download on Wi-Fi before the trip. A download carries on while you use the rest of the app, and picks up where it stopped if the connection drops. Maps are flat to begin with; a 3D add-on gives one real height in the tilted view.</p>
      )}
    </div>
  );
}
