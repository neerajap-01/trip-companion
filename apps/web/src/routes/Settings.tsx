import { Download, Upload } from 'lucide-react';
import { useRef, useState, useSyncExternalStore } from 'react';
import { InstallRow } from '@/features/Install.tsx';
import { directionsOn, directionsVoice, primeVoice, setDirectionsOn, setDirectionsVoice } from '@/features/map/directions.ts';
import { offRouteOn, setOffRouteOn } from '@/features/map/offroute.ts';
import { DEVICE } from '@/lib/device.ts';
import { setSoundMuted, soundMuted } from '@/lib/prefs.ts';
import { disablePush, enablePush, pushState } from '@/lib/push.ts';
import { exportTrip, importBackup, type Backup } from '@/lib/store.ts';
import { liteMode, setLiteMode, setThemePref, themePref, type ThemePref } from '@/lib/theme.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { Segmented, Toggle } from '@/ui/fields.tsx';
import { Screen } from '@/ui/Screen.tsx';

/** How the app looks and sounds on this device, notifications, and the backup file. */
export function Settings() {
  const { trip, me, tripId, readOnly } = useTrip();
  const theme = useSyncExternalStore(themePref.subscribe, themePref.get);
  const lite = useSyncExternalStore(liteMode.subscribe, liteMode.get);
  const muted = useSyncExternalStore(soundMuted.subscribe, soundMuted.get);
  const push = useSyncExternalStore(pushState.subscribe, pushState.get);
  const offRouteWarning = useSyncExternalStore(offRouteOn.subscribe, offRouteOn.get);
  const directions = useSyncExternalStore(directionsOn.subscribe, directionsOn.get);
  const directionsSpoken = useSyncExternalStore(directionsVoice.subscribe, directionsVoice.get);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger' | 'warn'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function onExport() {
    const backup = await exportTrip(tripId);
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${trip.name.replace(/[^\w-]+/g, '-').toLowerCase()}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setMessage({ tone: 'ok', text: `Backup saved with ${backup.ops.length} changes. Keep the file private: it contains the invite key.` });
  }
  async function onImport(file: File | undefined) {
    if (!file) return;
    try {
      const { added } = await importBackup(JSON.parse(await file.text()) as Backup);
      setMessage({ tone: 'ok', text: added > 0 ? `Restored ${added} changes from the backup.` : `Nothing new in that backup; this ${DEVICE} already had it all.` });
    } catch (err) {
      setMessage({ tone: 'danger', text: err instanceof Error ? err.message : 'That file could not be read.' });
    }
  }

  return (
    <Screen title="Settings" back="/more">
      {message && (
        <div className="mt-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
      <div className="more-pane">
        <Section title="Appearance">
          <p className="mb-2 text-sm text-ink-soft">Auto switches to the bright theme at sunrise and the dark one at sunset.</p>
          <Segmented<ThemePref>
            label="Theme"
            value={theme}
            onChange={setThemePref}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'day', label: 'Day' },
              { value: 'night', label: 'Night' },
            ]}
          />
          <div className="mt-4">
            <Toggle label="Lite mode" detail="No animations. Easier on slow phones and battery." on={lite} onChange={setLiteMode} />
          </div>
        </Section>

        <Section title="Sounds and notifications">
          <Toggle label="Mute sounds" detail="No walkie-talkie, alert or off-route sounds from the app. A call for help is still heard." on={muted} onChange={setSoundMuted} />
          {/* A saved copy has no walk to follow. */}
          {!readOnly && <Toggle label="Warn me when I leave the route" detail="A short soft sound when you walk away from the group's route or today's walk, with the way back on the map. Works while the app is open; pocket mode keeps it open." on={offRouteWarning} onChange={setOffRouteOn} />}
          {!readOnly && <Toggle label="Directions on the trail" detail="On the map: the next climb, descent, fork or village on your route, and how far it is. Works while the app is open, and keeps the GPS running." on={directions} onChange={(on) => (setDirectionsOn(on), on && primeVoice('Directions on.'))} />}
          {!readOnly && directions && <Toggle label="Speak the directions" detail="A voice says each one shortly before you reach it, and every half hour how far is left to go. Mute silences it too." on={directionsSpoken} onChange={setDirectionsVoice} />}
          {/* A saved copy is never sent anything, so there is nothing to be notified of. */}
          {!readOnly && <Toggle
            label="Notifications"
            detail={push === 'blocked' ? 'Blocked for this app. Allow them in the settings for this site first.' : 'When the app is closed or in the background: a new message, someone on the walkie-talkie, a call for help. Needs internet.'}
            on={push === 'on'}
            onChange={(on) => void (on ? enablePush(tripId, me?.id ?? '').then((problem) => problem && setMessage({ tone: 'warn', text: problem })) : disablePush(tripId))}
          />}
        </Section>

        {/* A saved copy is its own backup: the file it was opened from. */}
        {!readOnly && <Section title="Backup">
          <p className="mb-3 text-sm text-ink-soft">Save the whole trip as one file on this {DEVICE}. It can be restored on any phone without a connection.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void onExport()} icon={<Download className="size-5" aria-hidden />}>
              Export trip
            </Button>
            <Button onClick={() => fileInput.current?.click()} icon={<Upload className="size-5" aria-hidden />}>
              Restore from file
            </Button>
            <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void onImport(e.target.files?.[0])} />
          </div>
        </Section>}

        <Section title={`This ${DEVICE}`}>
          <InstallRow />
        </Section>
      </div>
    </Screen>
  );
}
