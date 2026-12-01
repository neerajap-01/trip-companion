import { DEVICE } from '@/lib/device.ts';
import { CloudCheck, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { pendingByHand, pendingCount } from '@/lib/store.ts';
import { syncNow, syncState } from '@/lib/sync.ts';
import { ago, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from './Button.tsx';
import { cx } from './cx.ts';
import { Sheet } from './Sheet.tsx';

/**
 * The always-visible answer to "is my stuff safe?". Everything is saved on the phone the moment
 * it is entered; this only reports whether the others have it yet.
 */
export function SyncPill() {
  const { row } = useTrip();
  const state = useSyncExternalStore(syncState.subscribe, syncState.get);
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  // What the person did that has not been sent yet. (What the app wrote by itself is sent too, but not counted here.)
  const raw = pendingCount(row);
  const pending = useLiveQuery(() => pendingByHand(row.id), [row.id, raw]) ?? raw;
  const online = state.phase !== 'offline';

  const Icon = state.phase === 'syncing' ? RefreshCw : state.phase === 'denied' ? TriangleAlert : !online || state.phase === 'error' ? CloudOff : CloudCheck;
  const short =
    state.phase === 'syncing' ? 'Syncing' : state.phase === 'denied' ? 'Link problem' : pending > 0 ? `${pending} waiting` : online && state.phase !== 'error' ? 'Synced' : 'Offline';

  const waiting = pending === 1 ? '1 change is' : `${pending} changes are`;
  const headline =
    state.phase === 'denied'
      ? `This ${DEVICE} can no longer reach the trip`
      : pending > 0
        ? `${waiting} waiting for a connection`
        : row.lastSyncAt
          ? 'Everyone has your changes'
          : 'Not synced yet';

  return (
    <>
      {/* A small icon that changes with the state; a number appears only when changes are waiting. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cx('relative inline-flex size-10 shrink-0 items-center justify-center rounded-full border-2', pending > 0 || state.phase === 'denied' ? 'border-marigold bg-amber-wash' : 'border-line bg-paper')}
        aria-label={`Sync status: ${short}`}
      >
        <Icon className={cx('size-5', state.phase === 'syncing' && 'animate-spin')} aria-hidden />
        {pending > 0 && <span className="tnum absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1 text-[11px] font-bold text-snow">{pending > 99 ? '99+' : pending}</span>}
      </button>
      <Sheet open={open} onOpenChange={setOpen} title={headline} description={`Everything you enter is saved on this ${DEVICE} straight away, with or without signal.`}>
        <dl className="divide-y divide-line border-y border-line text-sm">
          <div className="flex justify-between gap-4 py-3">
            <dt className="text-ink-soft">Last synced</dt>
            <dd className="font-semibold">{row.lastSyncAt ? ago(row.lastSyncAt, now) : 'Never'}</dd>
          </div>
          <div className="flex justify-between gap-4 py-3">
            <dt className="text-ink-soft">Waiting to send</dt>
            <dd className="font-semibold tnum">{pending}</dd>
          </div>
          <div className="flex justify-between gap-4 py-3">
            <dt className="text-ink-soft">Connection</dt>
            <dd className="font-semibold">{!online ? 'No signal' : state.live ? 'Live' : state.phase === 'error' ? 'Weak or blocked' : 'Online'}</dd>
          </div>
        </dl>
        {state.phase === 'denied' && <p className="mt-3 text-sm text-danger">The invite link this {DEVICE} joined with was refused. Ask for a fresh link and join again; nothing on this {DEVICE} is lost.</p>}
        <Button variant="primary" size="lg" block className="mt-5" onClick={() => void syncNow()} disabled={!online || state.phase === 'syncing'} icon={<RefreshCw className="size-5" aria-hidden />}>
          {state.phase === 'syncing' ? 'Syncing…' : 'Sync now'}
        </Button>
        {!online && <p className="mt-3 text-sm text-ink-soft">It will sync by itself as soon as there is signal or Wi-Fi.</p>}
      </Sheet>
    </>
  );
}
