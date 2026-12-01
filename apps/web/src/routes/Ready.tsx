import { DEVICE } from '@/lib/device.ts';
import { Check, CircleAlert } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { openEditor } from '@/features/editors.ts';
import { pendingCount } from '@/lib/store.ts';
import { syncNow, syncState } from '@/lib/sync.ts';
import { ago, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Screen } from '@/ui/Screen.tsx';

interface Facts {
  offlineReady: boolean;
  installed: boolean;
  persisted: boolean;
  usage?: number;
  quota?: number;
  location: PermissionState | 'unknown';
  ios: boolean;
}

async function readFacts(): Promise<Facts> {
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  const location = await navigator.permissions
    ?.query({ name: 'geolocation' })
    .then((p) => p.state)
    .catch(() => 'unknown' as const);
  return {
    offlineReady: !!registration?.active,
    installed: matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    persisted: (await navigator.storage?.persisted?.().catch(() => false)) ?? false,
    usage: estimate?.usage,
    quota: estimate?.quota,
    location: location ?? 'unknown',
    ios: /iPhone|iPad|iPod/.test(navigator.userAgent),
  };
}

function Check_({ ok, title, children, action }: { ok: boolean; title: string; children: ReactNode; action?: ReactNode }) {
  const Icon = ok ? Check : CircleAlert;
  return (
    <li className="flex gap-3 py-4">
      <span className={cx('mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full', ok ? 'bg-ok-wash text-ok' : 'bg-amber-wash text-ink')}>
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-bold">
          <span className="sr-only">{ok ? 'Ready: ' : 'Needs attention: '}</span>
          {title}
        </p>
        <div className="mt-0.5 text-sm text-ink-soft">{children}</div>
        {action && <div className="mt-2">{action}</div>}
      </div>
    </li>
  );
}

const mb = (bytes?: number) => (bytes === undefined ? '?' : bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

/** The pre-flight check: run through this on Wi-Fi before walking out of signal. */
export function Ready() {
  const { row, me } = useTrip();
  const state = useSyncExternalStore(syncState.subscribe, syncState.get);
  const now = useNow(30_000);
  const [facts, setFacts] = useState<Facts | null>(null);
  const refresh = () => void readFacts().then(setFacts);
  useEffect(refresh, []);

  const pending = pendingCount(row);
  const synced = pending === 0 && row.lastSyncAt > 0;
  const profileDone = !!me?.bloodGroup && !!me.emergencyPhone;
  const all = facts ? [facts.offlineReady, facts.installed, facts.persisted, synced, profileDone, facts.location === 'granted'] : [];
  const readyCount = all.filter(Boolean).length;

  return (
    <Screen title="Ready for no signal?" back="/more">
<div className="more-pane">
      <p className="mt-1 text-ink-soft">Go through this while you still have Wi-Fi. Once everything is ticked, this {DEVICE} needs nothing from the internet.</p>
      {facts && (
        <p className="display mt-4 text-2xl">
          {readyCount} of {all.length} ready
        </p>
      )}
      {facts && (
        <ul className="mt-2 divide-y divide-line border-y border-line">
          <Check_ ok={facts.offlineReady} title={`App saved on this ${DEVICE}`}>
            {facts.offlineReady ? 'It opens with no connection at all.' : 'Not saved yet. Stay online for a minute with the app open, then check again.'}
          </Check_>

          <Check_ ok={facts.installed} title="Added to the Home Screen">
            {facts.installed
              ? 'Opened as an app, which keeps its data safe.'
              : facts.ios
                ? 'In Safari, tap the Share button, then "Add to Home Screen". Then open the app from the new icon and join again with the invite link: the icon keeps its own separate data, and Safari can clear a website it has not seen for a week.'
                : 'Open the browser menu (three dots) and choose "Install app" or "Add to Home screen". Then open it from the new icon.'}
          </Check_>

          <Check_
            ok={facts.persisted}
            title="Storage protected"
            action={!facts.persisted && <Button onClick={() => void navigator.storage?.persist?.().then(refresh)}>Protect storage</Button>}
          >
            {facts.persisted ? `The ${DEVICE} will not clear the trip to free up space.` : `The ${DEVICE} may clear the trip if it runs short of space. Adding the app to the Home Screen usually fixes this.`}
            {facts.quota !== undefined && ` Using ${mb(facts.usage)} of ${mb(facts.quota)} available.`}
          </Check_>

          <Check_
            ok={synced}
            title={synced ? 'Everything synced' : pending > 0 ? `${pending} ${pending === 1 ? 'change' : 'changes'} not sent yet` : 'Not synced yet'}
            action={!synced && <Button onClick={() => void syncNow()} disabled={state.phase === 'syncing' || state.phase === 'offline'}>{state.phase === 'syncing' ? 'Syncing…' : 'Sync now'}</Button>}
          >
            {row.lastSyncAt ? `Last synced ${ago(row.lastSyncAt, now)}.` : `This ${DEVICE} has not reached the server yet.`}
            {state.phase === 'offline' && ' No connection right now.'}
          </Check_>

          <Check_ ok={profileDone} title="Your emergency details" action={!profileDone && me && <Button onClick={() => openEditor({ kind: 'profile', memberId: me.id })}>Add details</Button>}>
            {profileDone ? 'Blood group and a contact at home are saved.' : 'Add your blood group and someone to call at home, so the others can read them out if you cannot.'}
          </Check_>

          <Check_
            ok={facts.location === 'granted'}
            title="Location allowed"
            action={facts.location !== 'granted' && facts.location !== 'denied' && <Button onClick={() => navigator.geolocation?.getCurrentPosition(refresh, refresh, { timeout: 20_000 })}>Allow location</Button>}
          >
            {facts.location === 'granted'
              ? 'GPS works without signal, for the map and the emergency card.'
              : facts.location === 'denied'
                ? `Location is blocked for this app. Turn it on in the ${DEVICE} settings for this site, then come back.`
                : 'Needed for your position on the map and on the emergency card. GPS itself needs no signal.'}
          </Check_>
        </ul>
      )}
      <Button className="mt-4" onClick={refresh}>
        Check again
      </Button>
</div>
    </Screen>
  );
}
