import { DEVICE } from '@/lib/device.ts';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { describeDate, formatTime, toInternational, utcToZoned, type ContactKind } from '@trek/core';
import { Flashlight, LocateFixed, Pencil, Phone, Plus, Siren, Square, Volume2, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { setSharingLocation, sharingLocation } from '@/features/group/state.ts';
import { openEditor } from '@/features/editors.ts';
import { CONTACT_KIND_LABEL } from '@/features/health/ContactEditor.tsx';
import { homeContacts } from '@/features/health/card.ts';
import { assess, LEVEL_LABEL, useHealth } from '@/features/health/data.ts';
import { raiseAlert, raiseSos } from '@/features/group/alerts.ts';
import { getPref, INSECURE_REASON, insecureAddress, setPref } from '@/lib/prefs.ts';
import { Segmented } from '@/ui/fields.tsx';
import { applyTheme } from '@/lib/theme.ts';
import { saveFix } from '@/lib/position.ts';
import { ago, deviceZone } from '@/lib/time.ts';
import { BLINK_PATTERN, FLICKER_PATTERN, SOS_PATTERN, startLight, type LightSignal } from '@/lib/torch.ts';
import { playWhistle, stopWhistle } from '@/lib/whistle.ts';
import { cx } from '@/ui/cx.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Avatar, Empty, Notice, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { NumberActions } from '@/ui/NumberActions.tsx';
import { QrCode } from '@/ui/QrCode.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { TabPanel, Tabs } from '@/ui/Tabs.tsx';

const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
/** Most urgent first. */
const CONTACT_ORDER: ContactKind[] = ['personal', 'emergency', 'embassy', 'medical', 'rescue', 'insurance', 'stay', 'transport', 'other'];

interface Fix {
  lat: number;
  lon: number;
  accuracy: number;
  altitude: number | null;
  at: number;
}

/** GPS works without any signal, so this is the one thing that still answers "where are we?" deep in the valley. */
function Location() {
  const [fix, setFix] = useState<Fix | null>(() => {
    try {
      return JSON.parse(getPref('lastFix') ?? 'null') as Fix | null;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const sharing = useSyncExternalStore(sharingLocation.subscribe, sharingLocation.get);
  const [live, setLive] = useState(false);
  const [tick, setTick] = useState(Date.now);

  const take = (pos: GeolocationPosition) => {
    const next: Fix = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy, altitude: pos.coords.altitude, at: Date.now() };
    setFix(next);
    setPref('lastFix', JSON.stringify(next));
    saveFix(next.lat, next.lon); // also what a signal sends, and what the theme and weather use
  };

  // While this tab is open and location is allowed, keep the position current instead of showing one old reading.
  useEffect(() => {
    if (!navigator.geolocation) return;
    let id: number | null = null;
    let cancelled = false;
    const start = () => {
      if (cancelled || id !== null) return;
      id = navigator.geolocation.watchPosition(
        (pos) => (take(pos), setLive(true), setBusy(false), setError('')),
        () => setLive(false),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 60_000 },
      );
    };
    // Start by itself only if already allowed; otherwise wait for the button, so nobody is asked unprompted.
    void navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'granted' && start()).catch(() => undefined);
    if (busy || sharing) start();
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => {
      cancelled = true;
      if (id !== null) navigator.geolocation.clearWatch(id);
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, sharing]);

  function locate() {
    if (!navigator.geolocation) return setError(`This ${DEVICE} or browser does not share its location.`);
    setBusy(true);
    setError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        take(pos);
        setBusy(false);
        applyTheme();
      },
      (err) => {
        setBusy(false);
        setError(insecureAddress() ? `Your location is unavailable here. ${INSECURE_REASON}` : err.code === err.PERMISSION_DENIED ? `Location is switched off for this app. Allow it in the ${DEVICE} settings, then try again.` : 'No GPS fix yet. Step outside or away from walls and try again; the first fix can take a minute.');
      },
      { enableHighAccuracy: true, timeout: 45_000, maximumAge: 0 },
    );
  }

  const text = fix ? `${fix.lat.toFixed(5)}, ${fix.lon.toFixed(5)}` : '';
  const taken = fix ? utcToZoned(fix.at, deviceZone()) : null;
  const message = fix ? `We are at ${text}${fix.altitude !== null ? `, about ${Math.round(fix.altitude)} m` : ''}. https://maps.google.com/?q=${fix.lat.toFixed(5)},${fix.lon.toFixed(5)}` : '';

  return (
    <Section title="Where we are">
      {fix ? (
        <div>
          <p className="display tnum select-all text-xl">{text}</p>
          <p className="text-sm text-ink-soft">
            {fix.altitude !== null && `About ${Math.round(fix.altitude).toLocaleString('en-US')} m up. `}
            Accurate to {Math.round(fix.accuracy)} m.{' '}
            {live ? <span className="font-semibold text-ok">Updating live, {ago(fix.at, tick)}.</span> : <>Taken at {formatTime(taken!.time)} on {describeDate(taken!.date).day} {describeDate(taken!.date).month}, not updating.</>}
          </p>
          <div className="mt-3 flex items-start gap-3">
            <div className="w-28 shrink-0">
              <QrCode value={`geo:${fix.lat.toFixed(5)},${fix.lon.toFixed(5)}`} label="This location as a QR code" />
            </div>
            <p className="text-sm text-ink-soft">Read the two numbers out over the phone, or let someone with signal scan this to open the spot on their map.</p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink-soft">GPS works without signal. Get your position here to read out to a rescuer, or to send from a phone that has a connection.</p>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="warn">{error}</Notice>
        </div>
      )}
      <label className="mt-3 flex min-h-14 cursor-pointer items-center justify-between gap-4 rounded-md bg-wash px-3">
        <span>
          <span className="block font-semibold">Share my live location with the group</span>
          <span className="block text-sm text-ink-soft">The others see you on their map while your app is open. Your last position stays visible if you lose signal.</span>
        </span>
        <input type="checkbox" className="size-6 shrink-0 accent-[var(--ink)]" checked={sharing} onChange={(e) => setSharingLocation(e.target.checked)} />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="ink" onClick={locate} disabled={busy} icon={<LocateFixed className="size-5" aria-hidden />}>
          {busy ? 'Finding you…' : fix ? 'Update position' : 'Get my position'}
        </Button>
        {fix && (
          <Button onClick={() => void navigator.clipboard?.writeText(message).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy as a message'}</Button>
        )}
      </div>
    </Section>
  );
}

const SIGNALS = [
  { id: 'one', signal: 'One blast', meaning: 'Where are you?' },
  { id: 'two', signal: 'Two blasts', meaning: 'Come to me' },
  { id: 'three', signal: 'Three blasts', meaning: 'I need help' },
  { id: 'distress', signal: 'Six blasts in a minute, then a minute of silence', meaning: 'The international distress call. Repeats until you stop it.' },
  { id: 'continuous', signal: 'Keep blasting', meaning: 'One blast after another, about a second apart, until you stop it.' },
] as const;

/** The whistle code, with a button to sound each signal from the phone. */
function Whistles() {
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => stopWhistle, []);

  function toggle(id: (typeof SIGNALS)[number]['id']) {
    if (playing === id) {
      stopWhistle();
      return setPlaying(null);
    }
    setPlaying(id);
    // Tell the others, whether or not anyone is in earshot. It is saved now and delivered when the phones next connect.
    void raiseAlert(({ one: 'where', two: 'come', three: 'help', distress: 'distress', continuous: 'continuous' } as const)[id]);
    const done = { onEnd: () => setPlaying(null) };
    if (id === 'one') playWhistle(1, done);
    else if (id === 'two') playWhistle(2, done);
    else if (id === 'three') playWhistle(3, done);
    // Distress: six blasts spread over a minute, a minute's pause, then again.
    else if (id === 'distress') playWhistle(6, { spacingMs: 10_000, repeatEveryMs: 120_000, ...done });
    // Continuous: separate blasts with a short gap, not one long tone, so they stay recognisable as a whistle.
    else playWhistle(1, { repeatEveryMs: 1300, ...done });
  }

  return (
    <Section title="Whistle signals">
      <ul className="divide-y divide-line border-y border-line">
        {SIGNALS.map((s) => {
          const on = playing === s.id;
          return (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{s.signal}</p>
                <p className="text-sm text-ink-soft">{s.meaning}</p>
              </div>
              <button
                type="button"
                onClick={() => toggle(s.id)}
                aria-label={on ? `Stop ${s.signal}` : `Sound ${s.signal}`}
                aria-pressed={on}
                className={cx('relative inline-flex size-12 shrink-0 items-center justify-center rounded-full', on ? 'bg-[#c8102e] text-white' : 'bg-ink text-snow active:opacity-85')}
              >
                {on ? <Square className="relative size-4" aria-hidden /> : <Volume2 className="relative size-5" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-ink-soft">Turn the volume right up and take the phone out of its case. A phone is much quieter than a real whistle and reaches a few tens of metres at best, so carry a real one too.</p>
    </Section>
  );
}

type LightColour = 'white' | 'red' | 'blue' | 'redblue';
/** Colours for the screen signal. White is brightest; red keeps your night vision; red and blue alternate like an emergency vehicle. */
const LIGHT_COLOURS: { value: LightColour; label: string; on: string; off: string }[] = [
  { value: 'white', label: 'White', on: '#ffffff', off: '#000000' },
  { value: 'red', label: 'Red', on: '#ff0000', off: '#000000' },
  { value: 'blue', label: 'Blue', on: '#0040ff', off: '#000000' },
  { value: 'redblue', label: 'Red + blue', on: '#ff0000', off: '#0040ff' },
];

const LIGHTS = [
  { id: 'sos', signal: 'SOS', meaning: 'Three short, three long, three short, then a pause. Repeats.', pattern: SOS_PATTERN },
  { id: 'blink', signal: 'Steady blink', meaning: 'On and off once a second, to show where you are.', pattern: BLINK_PATTERN },
  { id: 'flicker', signal: 'Flicker', meaning: 'Three quick flashes a second, to catch attention. Do not use near anyone with epilepsy.', pattern: FLICKER_PATTERN },
] as const;

/** Signalling with light: the camera flash if the phone lets a web page use it, and always the screen. */
function Lights() {
  const [active, setActive] = useState<string | null>(null);
  const [lit, setLit] = useState(false);
  const [usingFlash, setUsingFlash] = useState<boolean | null>(null);
  const [colour, setColourState] = useState<LightColour>(() => (LIGHT_COLOURS.find((c) => c.value === getPref('lightColour'))?.value ?? 'white'));
  const setColour = (c: LightColour) => (setPref('lightColour', c), setColourState(c));
  const [flash, setFlash] = useState(true);
  const paint = LIGHT_COLOURS.find((c) => c.value === colour)!;
  const signal = useRef<LightSignal | null>(null);
  const stop = () => {
    signal.current?.stop();
    signal.current = null;
    setActive(null);
    setLit(false);
  };
  useEffect(() => stop, []);

  async function toggle(light: (typeof LIGHTS)[number]) {
    const wasActive = active === light.id;
    stop();
    if (wasActive) return;
    setActive(light.id);
    void raiseAlert(light.id === 'sos' ? 'sos_light' : 'blink');
    const started = await startLight(light.pattern, setLit, flash);
    signal.current = started;
    setUsingFlash(started.usingFlash);
  }

  return (
    <Section title="Light signals">
      <div className="mb-2">
        <p className="mb-1.5 text-sm font-semibold">Screen colour</p>
        <Segmented<LightColour> label="Screen colour" value={colour} onChange={setColour} options={LIGHT_COLOURS.map((c) => ({ value: c.value, label: c.label }))} />
        <label className="mt-2 flex min-h-12 cursor-pointer items-center justify-between gap-4">
          <span>
            <span className="block font-semibold">Use the camera flash as well</span>
            <span className="block text-sm text-ink-soft">Where the {DEVICE} allows it. Switch off to signal with the screen only.</span>
          </span>
          <input type="checkbox" className="size-6 shrink-0 accent-[var(--ink)]" checked={flash} onChange={(e) => setFlash(e.target.checked)} />
        </label>
      </div>
      <ul className="divide-y divide-line border-y border-line">
        {LIGHTS.map((l) => {
          const on = active === l.id;
          return (
            <li key={l.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{l.signal}</p>
                <p className="text-sm text-ink-soft">{l.meaning}</p>
              </div>
              <button
                type="button"
                onClick={() => void toggle(l)}
                aria-label={on ? `Stop ${l.signal} light` : `Flash ${l.signal}`}
                aria-pressed={on}
                className={cx('inline-flex size-12 shrink-0 items-center justify-center rounded-full', on ? 'bg-[#c8102e] text-white' : 'bg-ink text-snow active:opacity-85')}
              >
                {on ? <Square className="size-4" aria-hidden /> : <Flashlight className="size-5" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-ink-soft">
        {usingFlash === true ? 'Using the camera flash and the screen. ' : usingFlash === false && flash ? `This ${DEVICE} does not let a web page use the camera flash, so only the screen is flashing. ` : ''}
        A web page cannot change the screen's brightness, on iPhone or Android, so turn it right up yourself first (on iPhone, swipe down from the top-right corner). The screen is kept awake while a signal runs. At night a light is seen much further than a whistle is heard.
      </p>
      {/* While a signal runs, the whole screen flashes with it. Tap anywhere to stop. */}
      {active && (
        <button type="button" onClick={stop} className="fixed inset-0 z-[70] flex flex-col items-center justify-end pb-[max(40px,var(--safe-bottom))] font-bold" style={{ background: lit ? paint.on : paint.off, color: lit && colour === 'white' ? '#000' : '#fff' }} aria-label="Stop the light signal">
          <span className="rounded-full border-2 border-current px-5 py-3">Tap anywhere to stop</span>
        </button>
      )}
    </Section>
  );
}

/** Emergency numbers, most urgent kind first. Each kind folds away so the list stays short. */
function Numbers() {
  const health = useHealth();
  const { members, me } = useTrip();
  const contacts = health?.contacts ?? [];
  const saved = (c: (typeof contacts)[number]) => {
    const shown = c.phone.split('/').map((n) => n.trim()).filter(Boolean);
    const dial = c.dial.split('/').map((n) => n.trim());
    return (
      <li key={c.id} className="py-2.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="font-bold leading-snug">{c.name}</p>
            {c.note && <p className="text-sm text-ink-soft">{c.note}</p>}
          </div>
          <button type="button" onClick={() => openEditor({ kind: 'contact', id: c.id })} className="-my-1 -mr-2 inline-flex size-11 shrink-0 items-center justify-center text-ink-soft active:text-ink" aria-label={`Edit ${c.name}`}>
            <Pencil className="size-4" aria-hidden />
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {shown.map((number, i) => (
            <NumberActions key={number} shown={number} dial={dial[i] || toInternational(number, 'NP')} />
          ))}
        </div>
      </li>
    );
  };
  // People from the group's own details: the others on the trip, and your people at home.
  const person = (key: string, name: string, note: string, phone: string) => (
    <li key={key} className="py-2.5">
      <p className="font-bold leading-snug">{name}</p>
      <p className="text-sm text-ink-soft">{note}</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <NumberActions shown={phone} dial={phone.replace(/[^\d+]/g, '')} />
      </div>
    </li>
  );
  const mates = members.filter((m) => m.id !== me?.id && m.phone);
  const home = me ? homeContacts(me) : [];
  const personal = contacts.filter((c) => c.kind === 'personal');
  const official = CONTACT_ORDER.filter((kind) => kind !== 'personal' && contacts.some((c) => c.kind === kind));

  return (
    <>
      <Section
        title="Your people"
        className="!mt-4"
        aside={
          <button type="button" onClick={() => openEditor({ kind: 'contact' })} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-3.5 text-sm font-semibold text-snow active:opacity-85">
            <Plus className="size-4" aria-hidden /> Add a number
          </button>
        }
      >
        {mates.length + home.length + personal.length === 0 ? (
          <p className="py-2 text-sm text-ink-soft">Nobody here yet. Add family, friends or anyone you would want to reach. Your friends' numbers appear once they fill in their details.</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {home.map((c) => person(`home-${c.phone}`, c.name || 'Emergency contact', c.relation ? `${c.relation}, at home` : 'At home', c.phone))}
            {personal.map(saved)}
            {mates.map((m) => person(m.id, m.name, 'On this trip', m.phone))}
          </ul>
        )}
      </Section>

      <Section title="Police, rescue and others">
        {official.length === 0 ? (
          <p className="py-2 text-sm text-ink-soft">No numbers saved yet. Save the police, your embassy, the lodges and your insurer here before you leave signal.</p>
        ) : (
          <>
            {official.map((kind) => (
              <details key={kind} open={kind === 'emergency'} className="border-b border-line">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-bold">
                  {CONTACT_KIND_LABEL[kind]}
                  <span className="tnum text-sm font-normal text-ink-soft">{contacts.filter((c) => c.kind === kind).length}</span>
                </summary>
                <ul className="mb-2 divide-y divide-line border-t border-line">{contacts.filter((c) => c.kind === kind).map(saved)}</ul>
              </details>
            ))}
            {contacts.some((c) => c.checked) && (
              <p className="mt-3 text-xs text-ink-soft">
                Each listed number was checked against its official page on {contacts.find((c) => c.checked)!.checked}. Numbers in Nepal change; if one fails, try the next. The phone button makes an ordinary call (with +977 added, so it works from an Indian SIM). WhatsApp opens a chat with that number, where you can call over Wi-Fi or data if they use WhatsApp.
              </p>
            )}
          </>
        )}
      </Section>
    </>
  );
}

/** Everyone's details for a doctor or a rescue team. */
function GroupDetails() {
  const { members, me } = useTrip();
  const health = useHealth();
  return (
    <>
      <Section title="The group" className="!mt-4">
        <ul className="space-y-4">
          {members.map((m) => {
            const last = health?.latest.get(m.id);
            return (
              <li key={m.id} className="border-l-[3px] border-ink pl-3">
                <div className="flex items-center gap-2">
                  <PersonButton member={m} size="sm" />
                  <p className="display min-w-0 flex-1 truncate text-lg">{m.name}</p>
                  <span className="rounded-sm bg-[#c8102e] px-2 py-0.5 text-sm font-bold text-white">{m.bloodGroup || 'Blood group ?'}</span>
                  <button type="button" onClick={() => openEditor({ kind: 'profile', memberId: m.id })} className="-my-2 -mr-2 inline-flex size-12 items-center justify-center text-ink-soft active:text-ink" aria-label={m.id === me?.id ? 'Edit my details' : `See ${m.name}'s details and ways to reach them`}>
                    {m.id === me?.id ? <Pencil className="size-5" aria-hidden /> : <ChevronRight className="size-5" aria-hidden />}
                  </button>
                </div>
                {m.medical && <p className="mt-1 text-sm">{m.medical}</p>}
                <dl className="mt-1 space-y-0.5 text-sm">
                  {m.emergencyPhone && (
                    <div>
                      <dt className="inline text-ink-soft">At home: </dt>
                      <dd className="inline">
                        {m.emergencyName || 'Contact'}
                        {m.emergencyRelation && ` (${m.emergencyRelation})`}
                        <span className="mt-1 block">
                          <NumberActions shown={m.emergencyPhone} dial={toInternational(m.emergencyPhone, 'IN')} />
                        </span>
                      </dd>
                    </div>
                  )}
                  {(m.insurer || m.policyNo || m.insurerPhone) && (
                    <div>
                      <dt className="inline text-ink-soft">Insurance: </dt>
                      <dd className="inline">
                        {[m.insurer, m.policyNo && `policy ${m.policyNo}`].filter(Boolean).join(', ')}
                        {m.insurerPhone && (
                          <span className="mt-1 block">
                            <NumberActions shown={m.insurerPhone} dial={toInternational(m.insurerPhone, 'IN')} />
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {last && (
                    <div>
                      <dt className="inline text-ink-soft">Last check-in: </dt>
                      <dd className="inline">
                        <button type="button" className="font-semibold underline decoration-line decoration-2 underline-offset-4" onClick={() => openEditor({ kind: 'checkinDetail', id: last.id })}>
                          {LEVEL_LABEL[assess(last).level]}, {describeDate(last.date).day} {describeDate(last.date).month}
                          {last.time && ` at ${formatTime(last.time)}`}
                        </button>
                      </dd>
                    </div>
                  )}
                </dl>
                {!m.bloodGroup && !m.emergencyPhone && m.id === me?.id && (
                  <Button className="mt-2" variant="primary" onClick={() => openEditor({ kind: 'profile', memberId: m.id })}>
                    Add your emergency details
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

    </>
  );
}

type Tab = 'signal' | 'call' | 'where' | 'group';
const TABS: { value: Tab; label: string }[] = [
  { value: 'signal', label: 'Signal' },
  { value: 'call', label: 'Call' },
  { value: 'where', label: 'Location' },
  { value: 'group', label: 'Group' },
];

/**
 * The emergency card. Shown as its own screen, and as a sheet over the map so the map is not lost.
 * Four short sections behind tabs, so nothing needs scrolling to reach: make a signal, call someone,
 * say where you are, read out the group's details.
 */
export function SosContent() {
  const [tab, setTabState] = useState<Tab>(() => (TABS.find((t) => t.value === getPref('sosTab'))?.value ?? 'signal'));
  const setTab = (next: Tab) => (setPref('sosTab', next), setTabState(next));
  return (
    <>
<div className="sos-top">
<div>
      <button type="button" onClick={() => void raiseSos()} className="mt-1 flex h-14 w-full items-center justify-center gap-2.5 rounded-md bg-[#c8102e] text-lg font-bold text-white active:opacity-85">
        <Siren className="size-5" aria-hidden />
        Send SOS
      </button>
      <p className="mt-1.5 text-center text-sm text-ink-soft">Your group is told after 1 minute, unless you cancel.</p>

</div>
<div>
      <details className="sos-altitude mt-3 rounded-md bg-wash">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-sm font-semibold">
          <span>Altitude: when to go down now</span>
          <span className="font-normal underline">Show</span>
        </summary>
        <div className="px-3 pb-3 text-sm">
          <ul className="list-disc space-y-0.5 pl-5 font-semibold">
            <li>confused, very drowsy or stumbling</li>
            <li>out of breath while resting</li>
            <li>coughing wet, or blue around the lips</li>
          </ul>
          <p className="mt-2 text-sm">Any one of these: go down now. Do not wait for morning or for a helicopter. Every 300 m down helps. Never send them down alone.</p>
        </div>
      </details>

</div>
</div>
<div>
      <div className="sticky top-[calc(var(--safe-top)+3.5rem)] z-10 -mx-4 mt-2 bg-snow px-4">
        <Tabs id="sos" label="Emergency sections" value={tab} onChange={setTab} options={TABS} />
      </div>

      <TabPanel id="sos" value="signal" active={tab === 'signal'} className="wide-cols">
          <p className="mt-2 text-sm text-ink-soft">Using any signal here also tells the others in the app, with your last known position. If there is no connection, they are told as soon as your phones next sync.</p>
          <Whistles />
          <Lights />
      </TabPanel>
      <TabPanel id="sos" value="call" active={tab === 'call'} className="wide-cols">
        <Numbers />
      </TabPanel>
      <TabPanel id="sos" value="where" active={tab === 'where'} className="wide-cols">
        <Location />
      </TabPanel>
      <TabPanel id="sos" value="group" active={tab === 'group'} className="wide-cols">
        <GroupDetails />
      </TabPanel>
</div>
    </>
  );
}

export function Sos() {
  return (
    <Screen title="Emergency" back="/" right={<span />}>
      <SosContent />
    </Screen>
  );
}
