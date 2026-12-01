import { mapSpot } from '@/features/map/state.ts';
import { formatPhone, telLink, toInternational, type Alert } from '@trek/core';
import { Link } from '@tanstack/react-router';
import { Check, ChevronDown, ListCollapse, MapPin, MessageSquare, Phone, Siren, Volume2, X } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { soundMuted } from '@/lib/prefs.ts';
import { ago } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { cx } from '@/ui/cx.ts';
import { FitLine } from '@/ui/FitLine.tsx';
import { homeContacts } from '@/features/health/card.ts';
import { HomeContactRow, SosScreen, useSosText } from './SosScreen.tsx';
import { useGroup } from './state.ts';
import { sharedAudioContext } from './voice.ts';
import { acknowledgeAlert, ALERT_TEXT, cancelAlert, GRACE_MS, isUrgent, resolveAlert, sendAlertNow, useAlerts, resolveMine } from './alerts.ts';

/** Three short beeps when an alert arrives. Browsers may refuse sound before the first tap; that is fine. */
function beep(): void {
  try {
    const ctx = sharedAudioContext;
    if (!ctx) return; // the app has not been touched yet, so the phone will not allow sound
    void ctx.resume();
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.4;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.28);
      osc.stop(ctx.currentTime + i * 0.28 + 0.16);
    }
  } catch {
    /* no sound */
  }
}

function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function myFix(): { lat: number; lon: number } | null {
  try {
    return JSON.parse(localStorage.getItem('trek.fix') ?? 'null') as { lat: number; lon: number } | null;
  } catch {
    return null;
  }
}

/** The real time, ticking. Alerts never use the app's "preview another day" clock: an emergency is always now. */
function useRealNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const BAR = 'over-page bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+8px)] z-[55] max-w-[30rem] px-3';
const ACTION = 'inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-bold';

/**
 * Mounted once. For the person who signalled: a short countdown in which to call it off, then a
 * reminder that the others have been told. For everyone else: a notice of who signalled and what it means.
 * Alerts are ordinary synced data, so one raised with no signal still appears whenever the phones next exchange changes.
 */
export function AlertInbox() {
  const { tripId, me, allMembers: members } = useTrip();
  const alerts = useAlerts();
  const group = useGroup();
  const myOpen = alerts.find((a) => me && a.member === me.id && !a.resolvedAt && !a.cancelled);
  // Tick every second while a countdown is running; otherwise a slow tick is enough.
  const now = useRealNow(myOpen && Date.now() < myOpen.notifyAt ? 1000 : 5000);
  const announced = useRef(new Set<string>());
  const [closedSos, setClosedSos] = useState('');

  const told = (a: Alert) => !a.cancelled && now >= a.notifyAt;
  // Every signal from the others that this person has not answered yet, newest first.
  const waiting = alerts.filter((a) => me && a.member !== me.id && told(a) && !a.seen[me.id]);
  const incoming = waiting[0];
  const counting = myOpen && now < myOpen.notifyAt ? myOpen : undefined;
  const sent = myOpen && !counting && isUrgent(myOpen.kind) ? myOpen : undefined;

  useEffect(() => {
    if (!incoming || announced.current.has(incoming.id)) return;
    announced.current.add(incoming.id);
    if (!incoming.resolvedAt) {
      // Muted phones stay quiet for ordinary signals, but a call for help is always sounded.
      if (!soundMuted.get() || isUrgent(incoming.kind)) beep();
      navigator.vibrate?.([200, 100, 200, 100, 400]);
    }
  }, [incoming]);

  if (!me) return null;

  if (incoming) return <IncomingStack alerts={waiting} now={now} />;
  if (myOpen?.kind === 'sos' && (counting || closedSos !== myOpen.id)) return <SosScreen alert={myOpen} now={now} onClose={() => setClosedSos(myOpen.id)} />;

  if (counting) {
    const left = Math.max(0, Math.ceil((counting.notifyAt - now) / 1000));
    const text = ALERT_TEXT[counting.kind];
    return (
      <div className={BAR}>
        <div role="alert" className="overflow-hidden rounded-lg border-2 border-ink bg-snow">
          <div className="flex items-center gap-3 p-3">
            <span className="display tnum inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-ink text-xl text-snow" aria-hidden>
              {left}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">Telling the others in {left} s</p>
              <p className="truncate text-sm text-ink-soft">“{text.meaning}”, with your last position</p>
            </div>
          </div>
          {/* The bar empties as the countdown runs. */}
          <div className="h-1.5 bg-wash" aria-hidden>
            <div className="h-full origin-left bg-marigold transition-transform duration-1000 ease-linear" style={{ transform: `scaleX(${Math.min(1, (counting.notifyAt - now) / GRACE_MS)})` }} />
          </div>
          <div className="grid grid-cols-2 gap-2 p-3">
            <button type="button" onClick={() => void cancelAlert(tripId, counting.id)} className={cx(ACTION, 'bg-wash active:bg-line')}>
              I am OK, do not send
            </button>
            <button type="button" onClick={() => void sendAlertNow(tripId, counting.id)} className={cx(ACTION, 'bg-[#c8102e] text-white active:opacity-85')}>
              Tell them now
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (sent) {
    const seenBy = Object.keys(sent.seen).map((id) => members.find((m) => m.id === id)?.name ?? 'someone');
    return (
      <div className={BAR}>
        <div role="status" className="flex items-center gap-3 rounded-lg border-2 border-ink bg-amber-wash p-3">
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-bold">The others have been told you need help</p>
            <p className="text-ink-soft">{seenBy.length > 0 ? `Seen by ${seenBy.join(', ')}.` : 'Nobody has seen it yet. It reaches them as soon as your phones connect.'}</p>
          </div>
          {sent.kind === 'sos' && (
            <button type="button" onClick={() => setClosedSos('')} className={cx(ACTION, 'shrink-0 bg-wash px-3 active:bg-line')}>
              Open
            </button>
          )}
          <button type="button" onClick={() => void resolveMine(tripId, me.id)} className={cx(ACTION, 'shrink-0 bg-ink px-4 text-snow active:opacity-85')}>
            I am OK
          </button>
        </div>
      </div>
    );
  }
  return null;
}

/** What everyone else sees: who signalled, what it means, where they were, and what to do next. */
function useSpot(alert: Alert): { lat: number; lon: number; at: number } | null {
  const group = useGroup();
  // Whichever is newer: the position sent with the signal, or the one they are sharing live since.
  const live = group?.presence.get(alert.member);
  return live && live.at > alert.posAt ? { lat: live.lat, lon: live.lon, at: live.at } : alert.lat !== undefined && alert.lon !== undefined ? { lat: alert.lat, lon: alert.lon, at: alert.posAt } : null;
}

/**
 * Several signals can be waiting at once: from different people, or the same person again and again.
 * They are kept as a stack, newest on top. The top one is shown in full; swiping it aside (or
 * "I have seen this") answers it and brings up the next. "View all" lists them, each with its quick
 * buttons. "Minimise" tucks the whole stack into a small bar, unanswered, so the app can be used.
 */
function IncomingStack({ alerts, now }: { alerts: Alert[]; now: number }) {
  const { tripId, me, allMembers: members } = useTrip();
  const [view, setView] = useState<'card' | 'list' | 'bar'>('card');
  const top = alerts[0]!;
  // A new signal always comes up in full, whatever was on screen.
  useEffect(() => setView('card'), [top.id]);
  if (!me) return null;
  const name = (a: Alert) => members.find((m) => m.id === a.member)?.name ?? 'Someone';
  const urgentCount = alerts.filter((a) => isUrgent(a.kind) && !a.resolvedAt).length;

  if (view === 'bar') {
    return (
      <div className={BAR}>
        <button type="button" onClick={() => setView(alerts.length > 1 ? 'list' : 'card')} className={cx('flex w-full items-center gap-3 rounded-lg border-2 border-ink p-3 text-left', urgentCount > 0 ? 'bg-[#c8102e] text-white' : 'bg-amber-wash')} aria-label={`${alerts.length} ${alerts.length === 1 ? 'signal' : 'signals'} waiting. Open`}>
          <Siren className="size-6 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{alerts.length === 1 ? `${name(top)}: “${ALERT_TEXT[top.kind].meaning}”` : `${alerts.length} signals waiting`}</span>
            <span className="block truncate text-sm opacity-90">{alerts.length === 1 ? ago(top.at, now) : `Latest: ${name(top)}, ${ago(top.at, now)}`}</span>
          </span>
          <span className="shrink-0 font-bold underline underline-offset-4">Open</span>
        </button>
      </div>
    );
  }
  if (view === 'list') {
    return (
      <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[var(--scrim)] px-3 pb-[max(12px,var(--safe-bottom))]" role="alertdialog" aria-modal="true" aria-label={`${alerts.length} signals waiting`}>
        <div className="flex max-h-[calc(100dvh-24px-var(--safe-top))] w-full max-w-[28.5rem] flex-col rounded-lg border-2 border-ink bg-snow">
          <div className="flex shrink-0 items-center gap-2 border-b border-line py-2 pl-4 pr-2">
            <p className="display min-w-0 flex-1 truncate text-xl">{alerts.length} signals waiting</p>
            <button type="button" onClick={() => setView('card')} aria-label="Back to the latest signal" className="inline-flex size-11 items-center justify-center rounded-full active:bg-wash">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain px-4">
            {alerts.map((a) => (
              <StackRow key={a.id} alert={a} now={now} onDone={() => void acknowledgeAlert(tripId, a.id, me.id)} />
            ))}
          </ul>
          <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-line p-3">
            <button type="button" onClick={() => setView('bar')} className={cx(ACTION, 'bg-wash active:bg-line')}>
              <ChevronDown className="size-5" aria-hidden />
              Minimise
            </button>
            <button type="button" onClick={() => void Promise.all(alerts.map((a) => acknowledgeAlert(tripId, a.id, me.id)))} className={cx(ACTION, 'bg-ink text-snow active:opacity-85')}>
              <Check className="size-5" aria-hidden />
              Seen all of them
            </button>
          </div>
        </div>
      </div>
    );
  }
  return <Incoming alert={top} now={now} count={alerts.length} onViewAll={() => setView('list')} onMinimise={() => setView('bar')} />;
}

/** One waiting signal in the list: who, what, how long ago, how far; and its quick buttons, one under another. */
function StackRow({ alert, now, onDone }: { alert: Alert; now: number; onDone: () => void }) {
  const { allMembers: members } = useTrip();
  const navigate = useNavigate();
  const who = members.find((m) => m.id === alert.member);
  const spot = useSpot(alert);
  const fix = myFix();
  const away = fix && spot ? distanceKm(fix, spot) : null;
  const urgent = isUrgent(alert.kind) && !alert.resolvedAt;
  const quick = 'inline-flex size-11 items-center justify-center rounded-md bg-wash active:bg-line';
  return (
    <li className="flex items-center gap-3 py-3">
      {who && <MemberAvatar member={who} />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink-soft">{who?.name ?? 'Someone'}</p>
        <p className={cx('font-bold leading-tight', urgent && 'text-danger')}>“{ALERT_TEXT[alert.kind].meaning}”</p>
        <p className="tnum text-sm text-ink-soft">
          {ago(alert.at, now)}
          {away !== null && `, ${away < 1 ? `${Math.round(away * 100) * 10} m` : away < 10 ? `${away.toFixed(1)} km` : `${Math.round(away)} km`} from you`}
          {alert.resolvedAt > 0 && '. Now says they are OK'}
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5">
        <button
          type="button"
          className={quick}
          aria-label={spot ? `Show ${who?.name ?? 'them'} on the map` : 'Open the map'}
          onClick={() => {
            if (spot) mapSpot.set({ lat: spot.lat, lon: spot.lon, member: alert.member, at: spot.at });
            onDone();
            void navigate({ to: '/map' });
          }}
        >
          <MapPin className="size-5" aria-hidden />
        </button>
        <button type="button" className={quick} aria-label="Open the group chat" onClick={() => (onDone(), void navigate({ to: '/talk' }))}>
          <MessageSquare className="size-5" aria-hidden />
        </button>
        <button type="button" className={cx(quick, '!bg-ink text-snow')} aria-label={`I have seen this signal from ${who?.name ?? 'them'}`} onClick={onDone}>
          <Check className="size-5" aria-hidden />
        </button>
      </div>
    </li>
  );
}

function Incoming({ alert: incoming, now, count, onViewAll, onMinimise }: { alert: Alert; now: number; count: number; onViewAll: () => void; onMinimise: () => void }) {
  const { tripId, me, allMembers: members } = useTrip();
  const sender = members.find((m) => m.id === incoming.member);
  const relay = useSosText(incoming, sender, me ?? undefined);
  const spot = useSpot(incoming);
  // Swiping the card aside answers it, the same as "I have seen this".
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  // A different signal on top starts where it should: in the middle, not where the last one was dragged to.
  useEffect(() => setDrag(0), [incoming.id]);
  if (!me) return null;
  const who = members.find((m) => m.id === incoming.member);
  const name = who?.name ?? 'Someone';
  const resolved = incoming.resolvedAt > 0;
  const urgent = isUrgent(incoming.kind) && !resolved;
  const text = ALERT_TEXT[incoming.kind];
  const phone = who?.phone ? toInternational(who.phone, 'IN') : '';
  const fix = myFix();
  const away = fix && spot ? distanceKm(fix, spot) : null;
  const stale = spot ? now - spot.at > 5 * 60_000 : false;
  const seen = () => void acknowledgeAlert(tripId, incoming.id, me.id);
  const Icon = urgent ? Siren : resolved ? Check : Volume2;

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[var(--scrim)] px-3 pb-[max(12px,var(--safe-bottom))]" role="alertdialog" aria-modal="true" aria-label={`${name}: ${text.meaning}`}>
      <div className="relative w-full max-w-[28.5rem]">
        {/* The edges of the signals underneath, so it is plain there are more. */}
        {count > 1 && <div className="absolute inset-x-3 -top-2 h-6 rounded-t-lg border-2 border-ink bg-wash" aria-hidden />}
        {count > 2 && <div className="absolute inset-x-6 -top-4 h-6 rounded-t-lg border-2 border-ink bg-line" aria-hidden />}
      <div
        className="relative max-h-[calc(100dvh-40px-var(--safe-top))] w-full touch-pan-y overflow-y-auto overscroll-contain rounded-lg border-2 border-ink bg-snow [animation:toast-in_260ms_var(--ease-out-quint)_both]"
        style={drag ? { transform: `translateX(${drag}px) rotate(${drag / 40}deg)`, opacity: Math.max(0.3, 1 - Math.abs(drag) / 320), animation: 'none' } : undefined}
        onPointerDown={(e) => (start.current = { x: e.clientX, y: e.clientY, id: e.pointerId })}
        onPointerMove={(e) => {
          const from = start.current;
          if (!from || from.id !== e.pointerId) return;
          const dx = e.clientX - from.x;
          // Only a mostly sideways move counts: up and down is reading the card.
          if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(e.clientY - from.y) * 1.5) setDrag(dx);
        }}
        onPointerUp={() => {
          start.current = null;
          if (Math.abs(drag) > 110) seen();
          else setDrag(0);
        }}
        onPointerCancel={() => ((start.current = null), setDrag(0))}
      >
        {/* A coloured band says how serious it is before a word is read. */}
        <div className={cx('flex items-center gap-2 px-4 py-2.5 text-sm font-bold', urgent ? 'bg-[#c8102e] text-white' : resolved ? 'bg-ok-wash text-ink' : 'bg-ink text-snow')}>
          <Icon className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{urgent ? 'Needs help' : resolved ? 'Now says they are OK' : 'Signal from your group'}</span>
          <span className="shrink-0 font-normal opacity-90">{ago(incoming.at, now)}</span>
          <button type="button" onClick={onMinimise} aria-label="Minimise. It stays waiting" className="-my-1 -mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full active:bg-white/20">
            <ChevronDown className="size-5" aria-hidden />
          </button>
        </div>
        {count > 1 && (
          <div className="flex items-center justify-between gap-3 border-b border-line bg-wash px-4 py-1.5 text-sm">
            <span className="font-semibold">Latest of {count} waiting</span>
            <button type="button" onClick={onViewAll} className="inline-flex min-h-9 items-center gap-1.5 font-bold underline decoration-2 underline-offset-4">
              <ListCollapse className="size-4" aria-hidden />
              View all
            </button>
          </div>
        )}

        <div className="p-4">
          <div className="flex items-center gap-3">
            {who && <MemberAvatar member={who} size="lg" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink-soft">{name}</p>
              <p className={cx('display', urgent && 'text-danger')}>
                <FitLine max={34} min={22}>
                  “{text.meaning}”
                </FitLine>
              </p>
            </div>
          </div>

          <dl className="mt-3 divide-y divide-line border-y border-line text-sm">
            {incoming.note && (
              <div className="flex justify-between gap-4 py-2">
                <dt className="shrink-0 text-ink-soft">What happened</dt>
                <dd className="text-right font-bold">{incoming.note}</dd>
              </div>
            )}
            <div className="flex justify-between gap-4 py-2">
              <dt className="shrink-0 text-ink-soft">What they did</dt>
              <dd className="text-right font-semibold">{text.did}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="shrink-0 text-ink-soft">Last position</dt>
              <dd className="tnum text-right font-semibold">
                {spot ? (
                  <>
                    {away !== null && <span className="block">{away < 1 ? `${Math.round(away * 100) * 10} m` : away < 10 ? `${away.toFixed(1)} km` : `${Math.round(away)} km`} from you</span>}
                    <span className={away !== null ? 'block font-normal text-ink-soft' : 'block'}>
                      {spot.lat.toFixed(5)}, {spot.lon.toFixed(5)}
                    </span>
                    <span className={cx('block font-normal', stale ? 'text-danger' : 'text-ink-soft')}>{spot.at ? `as of ${ago(spot.at, now)}` : 'age not known'}</span>
                  </>
                ) : (
                  'Not known'
                )}
              </dd>
            </div>
            {resolved && (
              <div className="flex justify-between gap-4 py-2">
                <dt className="shrink-0 text-ink-soft">Said “I am OK”</dt>
                <dd className="text-right font-semibold">{ago(incoming.resolvedAt, now)}</dd>
              </div>
            )}
          </dl>

          <div className="mt-3 grid grid-cols-2 gap-2">
            {phone && (
              <a href={telLink(phone)} className={cx(ACTION, 'col-span-2 h-14 bg-[#c8102e] text-base text-white active:opacity-85')}>
                <Phone className="size-5" aria-hidden />
                Call {formatPhone(phone)}
              </a>
            )}
            {/* The map opens on the person who signalled: their last known position, pinned, with its age. */}
            <Link
              to="/map"
              onClick={() => {
                if (spot) mapSpot.set({ lat: spot.lat, lon: spot.lon, member: incoming.member, at: spot.at });
                seen();
              }}
              aria-label={spot ? `Show ${sender?.name ?? 'them'} on the map` : 'Open map'}
              className={cx(ACTION, 'bg-wash active:bg-line')}
            >
              <MapPin className="size-5 shrink-0" aria-hidden />
              {spot ? 'Show on map' : 'Open map'}
            </Link>
            <Link to="/talk" onClick={seen} className={cx(ACTION, 'bg-wash active:bg-line')}>
              <MessageSquare className="size-5" aria-hidden />
              Group chat
            </Link>
            <button type="button" onClick={seen} className={cx(ACTION, 'col-span-2 h-14 bg-ink text-base text-snow active:opacity-85')}>
              I have seen this
            </button>
          </div>
          <p className="mt-2 text-center text-xs text-ink-soft">{name} is told when you have seen it. Swiping this card aside does the same.</p>
          {incoming.kind === 'sos' && !resolved && sender && homeContacts(sender).length > 0 && (
            <section className="mt-4 border-t border-line pt-3" aria-label={`${name}'s family`}>
              <h3 className="font-bold">Tell {name}'s family</h3>
              <p className="text-sm text-ink-soft">{name} may not be able to. One tap opens the message, already written.</p>
              <ul className="mt-2 space-y-2">
                {homeContacts(sender).map((c) => (
                  <HomeContactRow key={c.phone} contact={c} text={relay} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
