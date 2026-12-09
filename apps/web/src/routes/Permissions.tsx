import { Bell, Camera, MapPin, Mic, Volume2 } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { radioSound } from '@/features/group/radio.ts';
import { audioContext } from '@/features/group/voice.ts';
import { DEVICE } from '@/lib/device.ts';
import { note } from '@/lib/diary.ts';
import { saveFix } from '@/lib/position.ts';
import { INSECURE_REASON, insecureAddress } from '@/lib/prefs.ts';
import { disablePush, enablePush, pushState } from '@/lib/push.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Screen } from '@/ui/Screen.tsx';

/** What the phone says about one permission. `unknown`: the phone will not say until it is tried (iPhones, mostly). */
type State = 'allowed' | 'ask' | 'blocked' | 'unknown' | 'missing';

const WORD: Record<State, string> = { allowed: 'Allowed', ask: 'Not asked yet', blocked: 'Blocked', unknown: 'Not checked', missing: 'Not available here' };
const TONE: Record<State, string> = { allowed: 'bg-ok/15 text-ok', ask: 'bg-wash text-ink-soft', blocked: 'bg-danger/15 text-danger', unknown: 'bg-wash text-ink-soft', missing: 'bg-wash text-ink-soft' };

async function ask(name: 'microphone' | 'camera' | 'geolocation'): Promise<State> {
  try {
    const result = await navigator.permissions.query({ name: name as PermissionName });
    return result.state === 'granted' ? 'allowed' : result.state === 'denied' ? 'blocked' : 'ask';
  } catch {
    return 'unknown';
  }
}

/** Open the microphone or camera for a moment. This is what makes the phone put its "allow?" question. */
async function tryMedia(kind: 'audio' | 'video'): Promise<{ state: State; why: string }> {
  if (!navigator.mediaDevices?.getUserMedia) return { state: 'missing', why: '' };
  try {
    const stream = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: true } : { video: { facingMode: 'environment' } });
    stream.getTracks().forEach((t) => t.stop());
    return { state: 'allowed', why: '' };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    note('permission', `${kind}-failed`, { why: String(err) });
    if (name === 'NotAllowedError' || name === 'SecurityError') return { state: 'blocked', why: '' };
    if (name === 'NotFoundError') return { state: 'missing', why: kind === 'audio' ? 'No microphone was found.' : 'No camera was found.' };
    return { state: 'unknown', why: `The ${DEVICE} could not open it just now. Close other apps that may be using it, then check again.` };
  }
}

function tryLocation(): Promise<{ state: State; why: string }> {
  if (!navigator.geolocation) return Promise.resolve({ state: 'missing', why: '' });
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        saveFix(pos.coords.latitude, pos.coords.longitude);
        resolve({ state: 'allowed', why: `Found you, to within about ${Math.round(pos.coords.accuracy)} m.` });
      },
      (err) => resolve(err.code === err.PERMISSION_DENIED ? { state: 'blocked', why: '' } : { state: 'allowed', why: 'Allowed, but no position could be found just now. Try again outdoors.' }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    ),
  );
}

/** iPhones and iPads: every browser and every Home Screen app there runs on Safari's engine, so Safari's switches are the ones that count. */
const APPLE = typeof navigator !== 'undefined' && (/iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
/** Opened from the Home Screen, not in a browser tab. */
const INSTALLED = typeof window !== 'undefined' && ((navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true);

/** Where an iPhone keeps the location switch for an app on the Home Screen. Not where anyone would look: it is filed under Safari, whichever browser added the app. */
function IphoneLocationSteps() {
  return (
    <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
      <li>
        Open the Settings app, then Privacy &amp; Security, then Location Services, then <span className="font-semibold">Safari Websites</span>. Choose “While Using the App” and switch Precise Location on. (The Chrome entry does not count for this app.)
      </li>
      <li>
        Settings, then Apps, then Safari, then Location: choose “Ask” or “Allow”, not “Deny”.
      </li>
      <li>Close this app completely (swipe it away), open it again, and tap “Ask for it now” here. Answer “Allow”.</li>
      <li>
        Still blocked? Some newer iPhones refuse a Home Screen app by mistake. Settings, then General, then Transfer or Reset iPhone, then Reset, then <span className="font-semibold">Reset Location &amp; Privacy</span>. Nothing is deleted: every app on the phone just asks again. Then do step 3.
      </li>
    </ol>
  );
}

function Item({ icon, title, use, state, why, busy, onCheck, checkLabel, extra, blockedHelp }: { icon: ReactNode; title: string; use: string; state: State; why?: string; busy?: boolean; onCheck?: () => void; checkLabel?: string; extra?: ReactNode; blockedHelp?: ReactNode }) {
  return (
    <li className="py-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
            {title}
            <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-bold', TONE[state])}>{busy ? 'Checking…' : WORD[state]}</span>
          </p>
          <p className="mt-0.5 text-sm text-ink-soft">{use}</p>
          {why && <p className="mt-1 text-sm font-semibold">{why}</p>}
          {state === 'blocked' && <p className="mt-1 text-sm font-semibold text-danger">The {DEVICE} is refusing this, so the app cannot ask again. {blockedHelp ? 'Turn it back on like this, then check here again:' : 'Turn it back on as described under “Blocked?” below, then check here again.'}</p>}
          {state === 'blocked' && blockedHelp}
          <div className="mt-2 flex flex-wrap gap-2">
            {onCheck && state !== 'missing' && (
              <Button onClick={onCheck} disabled={busy}>
                {checkLabel ?? (state === 'allowed' ? 'Check again' : 'Ask for it now')}
              </Button>
            )}
            {extra}
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * One place to see what this device lets the app use, to make it ask (when the usual question never
 * came up), and to learn how to switch something off again. A web app cannot switch a permission
 * off itself: only the phone's settings can. This page says where.
 */
export function Permissions() {
  const { tripId, me } = useTrip();
  const push = useSyncExternalStore(pushState.subscribe, pushState.get);
  const [mic, setMic] = useState<{ state: State; why: string }>({ state: 'unknown', why: '' });
  const [camera, setCamera] = useState<{ state: State; why: string }>({ state: 'unknown', why: '' });
  const [place, setPlace] = useState<{ state: State; why: string }>({ state: 'unknown', why: '' });
  const [sound, setSound] = useState<{ state: State; why: string }>({ state: 'unknown', why: '' });
  const [busy, setBusy] = useState('');
  const [pushProblem, setPushProblem] = useState('');

  // What the phone will say without being asked. (Never opens the microphone or camera by itself.)
  useEffect(() => {
    void ask('microphone').then((state) => setMic((now) => (now.state === 'unknown' ? { state, why: '' } : now)));
    void ask('camera').then((state) => setCamera((now) => (now.state === 'unknown' ? { state, why: '' } : now)));
    void ask('geolocation').then((state) => setPlace((now) => (now.state === 'unknown' ? { state, why: '' } : now)));
    setSound({ state: audioContext()?.state === 'running' ? 'allowed' : 'ask', why: '' });
  }, []);

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    await action().catch(() => undefined);
    setBusy('');
  };
  const pushState_: State = push === 'on' ? 'allowed' : push === 'blocked' ? 'blocked' : push === 'unsupported' || push === 'needs-install' ? 'missing' : 'ask';

  return (
    <Screen title="Permissions" back="/more">
      <div className="more-pane">
        <p className="mt-1 text-ink-soft">What this {DEVICE} lets the app use. If a question to allow something never appeared, ask for it here.</p>
        {insecureAddress() && (
          <div className="mt-3">
            <Notice tone="warn">{INSECURE_REASON}</Notice>
          </div>
        )}

        <ul className="mt-2 divide-y divide-line border-y border-line">
          <Item
            icon={<Mic className="size-6" aria-hidden />}
            title="Microphone"
            use="For the walkie-talkie and voice messages. It also lets phones find each other when linking nearby. Used only while you hold the talk button or record."
            state={mic.state}
            why={mic.why}
            busy={busy === 'mic'}
            onCheck={() => void run('mic', async () => setMic(await tryMedia('audio')))}
          />
          <Item
            icon={<Camera className="size-6" aria-hidden />}
            title="Camera"
            use="For scanning an invite or a nearby-link QR code. Used only while the scanner is on screen."
            state={camera.state}
            why={camera.why}
            busy={busy === 'camera'}
            onCheck={() => void run('camera', async () => setCamera(await tryMedia('video')))}
          />
          <Item
            icon={<MapPin className="size-6" aria-hidden />}
            title="Location"
            use="For your dot on the map, recording a walk, and telling the group where you are in an emergency. The others only see it if you switch sharing on."
            state={place.state}
            why={place.why}
            busy={busy === 'place'}
            onCheck={() => void run('place', async () => setPlace(await tryLocation()))}
            blockedHelp={APPLE && INSTALLED ? <IphoneLocationSteps /> : undefined}
          />
          <Item
            icon={<Bell className="size-6" aria-hidden />}
            title="Notifications"
            use={push === 'needs-install' ? 'On an iPhone these only work once the app is on the Home Screen and opened from there.' : 'A new message, someone on the walkie-talkie or a call for help, while the app is closed. Needs internet.'}
            state={pushState_}
            why={pushProblem}
            busy={busy === 'push'}
            onCheck={push === 'on' || pushState_ === 'missing' ? undefined : () => void run('push', async () => setPushProblem(await enablePush(tripId, me?.id ?? '')))}
            checkLabel="Turn on"
            extra={push === 'on' && <Button onClick={() => void disablePush(tripId)}>Turn off</Button>}
          />
          <Item
            icon={<Volume2 className="size-6" aria-hidden />}
            title="Sound"
            use={`A ${DEVICE} lets an app make sound only after its screen has been touched since it was opened. Tap to play the walkie-talkie beep.`}
            state={sound.state}
            why={sound.why}
            onCheck={() => {
              void radioSound('close');
              setSound({ state: audioContext()?.state === 'running' ? 'allowed' : 'ask', why: 'Did you hear a beep? If not, check the volume, and that “Mute sounds” is off under Settings.' });
            }}
            checkLabel="Play a test beep"
          />
        </ul>

        <Section title="Blocked? Or want to switch one off?">
          <p className="text-sm text-ink-soft">
            Only the {DEVICE} itself can block or unblock these; an app is not allowed to. Where to find it:
          </p>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-sm">
            <li>
              <span className="font-semibold">iPhone, app on the Home Screen:</span> the app runs on Safari, whichever browser added it, so Safari's switches count and Chrome's do not. Location: Settings, then Privacy &amp; Security, then Location Services, then Safari Websites. Microphone, camera and location: Settings, then Apps, then Safari. After changing one, close the app completely and open it again. To stop notifications: Settings, then Notifications, then Trip Companion.
            </li>
            <li>
              <span className="font-semibold">iPhone, in Safari:</span> tap the button at the left of the address bar, then Website Settings. Or in the Settings app: Apps, then Safari, then Camera, Microphone or Location.
            </li>
            <li>
              <span className="font-semibold">Android, in Chrome:</span> tap the icon at the left of the address bar, then Permissions.
            </li>
            <li>
              <span className="font-semibold">Android, installed app:</span> press and hold the app's icon, then App info, then Site settings (or Permissions).
            </li>
          </ul>
          <p className="mt-3 text-sm text-ink-soft">Inside the app you can stop two things at any time: notifications (the button above) and sharing your location with the group (under SOS, then Location).</p>
        </Section>
      </div>
    </Screen>
  );
}
