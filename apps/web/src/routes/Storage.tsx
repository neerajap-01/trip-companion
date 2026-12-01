import { DEVICE } from '@/lib/device.ts';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { db } from '@/lib/db.ts';
import { deletePack } from '@/lib/mapPack.ts';
import { lastTidy, otherTrips, tidyUp, type OtherTrip } from '@/lib/housekeeping.ts';
import { freeAllMaps, freeMapAssets, freeSpareFiles, mb, measure, type Usage } from '@/lib/storage.ts';
import { forgetTrip } from '@/lib/store.ts';
import { useTrip } from '@/lib/trip.tsx';
import { MapsList } from '@/features/map/MapsList.tsx';
import { Notice, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { toast } from '@/ui/Toast.tsx';

function Line({ title, detail, size, action }: { title: string; detail?: string; size: string; action?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold leading-snug">{title}</p>
        {detail && <p className="text-sm text-ink-soft">{detail}</p>}
      </div>
      <p className="tnum shrink-0 text-sm font-semibold">{size}</p>
      {action}
    </li>
  );
}

const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} aria-label={label} className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center text-ink-soft active:text-ink">
    <Trash2 className="size-5" aria-hidden />
  </button>
);

/** What the app is keeping on this phone, and what can be freed without losing anything. */
export function Storage() {
  const { tripId } = useTrip();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [others, setOthers] = useState<OtherTrip[]>([]);
  const [tidied, setTidied] = useState(lastTidy);
  const [tidying, setTidying] = useState(false);
  // Measure again whenever a map or a file comes or goes.
  const stamp = useLiveQuery(async () => `${(await db.packs.toArray()).map((p) => `${p.name}:${p.have}`).join()}|${await db.files.count()}|${await db.trips.count()}`, []);
  const refresh = useCallback(() => {
    void measure(tripId).then(setUsage);
    void otherTrips(tripId).then(setOthers);
  }, [tripId]);
  useEffect(refresh, [refresh, stamp]);

  if (!usage) return <Screen title="Storage" back="/more">{null}</Screen>;
  const mapsBytes = usage.maps.reduce((sum, m) => sum + m.bytes, 0) + usage.mapAssets;
  const freeable = mapsBytes + usage.spareFiles.bytes;
  const act = async (work: () => Promise<unknown>, done: string) => {
    await work();
    toast(done);
    refresh();
  };

  return (
    <Screen title="Storage" back="/more">
      <p className="text-ink-soft">What this app keeps on this {DEVICE} so it works with no signal.</p>
      {usage.total > 0 && (
        <p className="mt-3">
          <span className="display text-3xl">{mb(usage.total)}</span> <span className="text-ink-soft">used in total{usage.quota > 0 ? `, of ${mb(usage.quota)} the ${DEVICE} allows` : ''}</span>
        </p>
      )}

      <div className="wide-cols">
      <Section title="Maps" aside={usage.maps.length > 0 ? mb(mapsBytes) : undefined}>
        <MapsList />
        {usage.mapAssets > 0 && (
          <ul className="mt-3 divide-y divide-line border-y border-line" aria-label="Map lettering">
            <Line title="Map lettering and symbols" detail="Fetched again the next time a map is opened online" size={mb(usage.mapAssets)} action={<Remove label="Remove map lettering and symbols" onClick={() => void act(freeMapAssets, 'Removed')} />} />
          </ul>
        )}
      </Section>

      <Section title="This trip">
        <ul className="divide-y divide-line border-y border-line" aria-label="Trip data">
          <Line title="Plan, money, messages and history" detail={`${usage.trip.changes.toLocaleString('en-US')} changes. Needed while you are in the trip.`} size={mb(usage.trip.bytes)} />
          {usage.spareFiles.count > 0 && (
            <Line
              title="Voice messages and photos"
              detail={`${usage.spareFiles.count} already on the server. They download again when opened.`}
              size={mb(usage.spareFiles.bytes)}
              action={<Remove label="Remove downloaded voice messages and photos" onClick={() => void act(() => freeSpareFiles(tripId), `Removed from this ${DEVICE}`)} />}
            />
          )}
          {usage.waitingFiles.count > 0 && <Line title="Waiting to upload" detail={`${usage.waitingFiles.count} voice messages or photos not sent yet. Kept until they are.`} size={mb(usage.waitingFiles.bytes)} />}
          {usage.docFiles.count > 0 && <Line title="Shared documents" detail={`${usage.docFiles.count} ${usage.docFiles.count === 1 ? 'page' : 'pages'} of the group's permits, tickets and other papers. Kept so they open with no signal.`} size={mb(usage.docFiles.bytes)} />}
          {usage.privateFiles.count > 0 && <Line title="Your “Only me” documents" detail={`${usage.privateFiles.count} ${usage.privateFiles.count === 1 ? 'page' : 'pages'} kept on this ${DEVICE} alone. Removed only if you leave the trip.`} size={mb(usage.privateFiles.bytes)} />}
        </ul>
        <p className="mt-2 text-sm text-ink-soft">To remove the trip itself from this {DEVICE}, use “Leave this trip” on the More page.</p>
      </Section>

      {others.length > 0 && (
        <Section title={`Other trips on this ${DEVICE}`}>
          <ul className="divide-y divide-line border-y border-line" aria-label="Other trips">
            {others.map((trip) => (
              <Line
                key={trip.id}
                title={trip.name}
                detail={trip.unsent > 0 ? `${trip.unsent} ${trip.unsent === 1 ? 'change was' : 'changes were'} never sent from this ${DEVICE}` : 'Not the trip you are in now'}
                size={mb(trip.bytes)}
                action={<Remove label={`Remove ${trip.name} from this ${DEVICE}`} onClick={() => void act(() => forgetTrip(trip.id), `Removed from this ${DEVICE}`)} />}
              />
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-soft">Kept separately from the trip you have open, and still syncing. A trip is cleared from here by itself if it is deleted, or two weeks after it ended if you have not opened it and nothing is waiting to be sent.</p>
        </Section>
      )}

      <Section title="Daily tidy-up">
        <p className="text-sm text-ink-soft">
          Once a day, after midnight, the app clears what this {DEVICE} no longer needs: trips that have been deleted or that finished over two weeks ago, voice messages and photos over a week old that are safely on the server, and map downloads that were abandoned. Anything not sent yet is never touched.
        </p>
        <p className="mt-2 text-sm font-semibold" role="status">
          {tidied ? `Last run ${new Date(tidied.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}: ${tidied.removed === 0 ? 'nothing needed clearing' : `cleared ${tidied.removed} ${tidied.removed === 1 ? 'thing' : 'things'}, about ${mb(tidied.freed)}`}` : `It has not run on this ${DEVICE} yet.`}
        </p>
        <Button
          className="mt-3"
          disabled={tidying}
          onClick={async () => {
            setTidying(true);
            setTidied(await tidyUp(tripId));
            setTidying(false);
            refresh();
          }}
        >
          {tidying ? 'Tidying…' : 'Tidy up now'}
        </Button>
      </Section>

      <Section title="Free space">
        {freeable > 0 ? (
          <>
            <p className="mb-3 text-sm text-ink-soft">Removes every downloaded map and the spare copies of voice messages and photos. Nothing in the trip is lost, and nothing changes for the others.</p>
            <Button
              block
              variant="ink"
              icon={<Trash2 className="size-5" aria-hidden />}
              onClick={() =>
                void act(async () => {
                  await freeAllMaps();
                  await freeSpareFiles(tripId);
                }, `Freed about ${mb(freeable)}`)
              }
            >
              Free {mb(freeable)}
            </Button>
          </>
        ) : (
          <Notice tone="ok">Nothing here can be freed without leaving the trip.</Notice>
        )}
      </Section>
      </div>
    </Screen>
  );
}
