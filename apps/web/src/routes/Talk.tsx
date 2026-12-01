import { DEVICE } from '@/lib/device.ts';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { describeDate, formatTime, utcToZoned, type Alert, type Message } from '@trek/core';
import { Check, CheckCheck, ChevronDown, CloudOff, MapPin, Mic, Trash2, Play, Send, Siren, Square, Volume2 } from 'lucide-react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ALERT_TEXT, isUrgent, useAlerts } from '@/features/group/alerts.ts';
import { isCurrentMeet, markChatRead, sendText, talking, sendLocation, sendVoice, useChatRead, useGroup, useMeet, useUnsentMessages } from '@/features/group/state.ts';
import { canRecord, nowPlaying, playClip, startRecording, stopClip, type Recording } from '@/features/group/voice.ts';
import { mapSpot } from '@/features/map/state.ts';
import { lastFix, nameOf, saveFix } from '@/lib/position.ts';
import { OtherApps } from '@/ui/OtherApps.tsx';
import { INSECURE_REASON, insecureAddress } from '@/lib/prefs.ts';
import { onlineMembers, syncState } from '@/lib/sync.ts';
import { deviceZone } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { cx } from '@/ui/cx.ts';
import { TextInput } from '@/ui/fields.tsx';
import { Screen } from '@/ui/Screen.tsx';

/** How many rows of the chat are drawn at first, and how many more each tap on "Earlier messages" adds. */
const PAGE = 60;
/** Updates (signals, "I am OK") older than this fold into one line. */
const FOLD_AFTER_MS = 10 * 60 * 1000;

type Spot = { lat: number; lon: number; member: string; at: number };
type EventItem = { key: string; at: number; kind: 'event'; urgent: boolean; ok?: boolean; text: string; spot?: Spot };
type MessageItem = { key: string; at: number; kind: 'message'; message: Message };
type SosItem = { key: string; at: number; kind: 'sos'; alert: Alert };
type Item = EventItem | MessageItem | SosItem;
type Row = MessageItem | SosItem | { key: string; at: number; kind: 'run'; items: EventItem[] };

const seconds = (ms: number) => `${Math.max(1, Math.round(ms / 1000))} s`;

/** The group's channel: text, and voice clips sent by holding the talk button. */
export function Talk() {
  const { tripId, members, allMembers, me, memberName, readOnly } = useTrip();
  const group = useGroup();
  const meet = useMeet(Date.now());
  const online = useSyncExternalStore(onlineMembers.subscribe, onlineMembers.get);
  const speaking = useSyncExternalStore(talking.subscribe, talking.get);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(PAGE);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const heightBefore = useRef(0);
  // After earlier messages are added above, keep the message being read where it was on screen.
  useLayoutEffect(() => {
    if (heightBefore.current) window.scrollBy(0, document.documentElement.scrollHeight - heightBefore.current);
    heightBefore.current = 0;
  }, [shown]);
  const count = (group?.messages.length ?? 0) + useAlerts().length;
  const playingNow = useSyncExternalStore(nowPlaying.subscribe, nowPlaying.get);
  const sync = useSyncExternalStore(syncState.subscribe, syncState.get);
  const offline = sync.phase === 'offline' || sync.phase === 'error';
  const unsent = useUnsentMessages();
  const readAt = useChatRead();
  const myId = me?.id;
  const newestFromOthers = Math.max(0, ...(group?.messages ?? []).filter((m) => m.member !== myId).map((m) => m.at));

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
    // Having the chat open counts as reading it; the others see that as blue ticks. (A saved copy tells nobody.)
    markChatRead(myId && !readOnly ? { trip: tripId, member: myId, newestFromOthers } : undefined);
  }, [count, tripId, myId, newestFromOthers, readOnly]);

  const [locating, setLocating] = useState(false);
  /** Send where this phone is right now into the chat. */
  function shareLocation() {
    if (!me) return;
    setError('');
    // A position taken in the last minute (for example by live sharing) is sent at once, with no wait.
    const known = lastFix();
    if (known && Date.now() - known.at < 60_000) return void sendLocation(tripId, me.id, known.lat, known.lon);
    if (insecureAddress()) return setError(INSECURE_REASON);
    if (!navigator.geolocation) return setError(`This ${DEVICE} cannot tell where it is.`);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        saveFix(pos.coords.latitude, pos.coords.longitude);
        void sendLocation(tripId, me.id, pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        setLocating(false);
        setError(err.code === err.PERMISSION_DENIED ? `Location is switched off for this app. Allow it in the ${DEVICE} settings, then try again.` : 'Could not get a position. Step outside or wait a moment, then try again.');
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    );
  }

  // A voice message: tap the microphone, talk, then send it (or delete it). Nothing is sent by accident.
  const [recorder, setRecorder] = useState<Recording | null>(null);
  const [recordedSec, setRecordedSec] = useState(0);
  useEffect(() => {
    if (!recorder) return;
    setRecordedSec(0);
    const id = setInterval(() => setRecordedSec((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [recorder]);
  useEffect(() => () => recorder?.cancel(), [recorder]);

  async function startVoice() {
    setError('');
    if (insecureAddress()) return setError(`The microphone is unavailable here. ${INSECURE_REASON}`);
    if (!canRecord()) return setError('This browser cannot record sound.');
    try {
      setRecorder(await startRecording());
    } catch {
      setError(`The microphone is blocked. Allow it for this app in the ${DEVICE} or browser settings, then try again.`);
    }
  }
  async function finishVoice(send: boolean) {
    const r = recorder;
    if (!r || !me) return;
    if (!send) return r.cancel(), setRecorder(null);
    const result = await r.stop();
    setRecorder(null);
    if (result) await sendVoice(tripId, me.id, result.clip, result.durationMs);
  }

  async function onSend(event: FormEvent) {
    event.preventDefault();
    if (!me || !text.trim()) return;
    await sendText(tripId, me.id, text);
    setText('');
  }

  // Signals that were sent to the group are part of the record too, so the chat reads as a log of what happened.
  const alerts = useAlerts();
  const timeline: Item[] = [
    ...(group?.messages ?? []).map((m): Item => ({ key: m.id, at: m.at, kind: 'message', message: m })),
    ...alerts
      .filter((a) => !a.cancelled && Date.now() >= a.notifyAt)
      .flatMap((a): Item[] => {
        const name = a.member === me?.id ? 'You' : memberName(a.member);
        const seenBy = Object.keys(a.seen).map((id) => (id === me?.id ? 'you' : memberName(id)));
        // An SOS is something a person said, so it is shown as their message; "I am OK" stays a short update.
        const ok: Item[] = a.resolvedAt ? [{ key: `${a.id}-ok`, at: a.resolvedAt, kind: 'event', urgent: false, ok: true, text: `${name} said “I am OK”.` }] : [];
        if (a.kind === 'sos') return [{ key: a.id, at: a.notifyAt || a.at, kind: 'sos', alert: a }, ...ok];
        return [
          { key: a.id, at: a.notifyAt || a.at, kind: 'event', urgent: isUrgent(a.kind), text: `${name}: “${ALERT_TEXT[a.kind].meaning}”. ${ALERT_TEXT[a.kind].did}.${a.note ? ` What happened: ${a.note}.` : ''}${a.lat !== undefined && a.lon !== undefined ? '' : ' Position not known.'}${seenBy.length ? ` Seen by ${seenBy.join(', ')}.` : ''}`, ...(a.lat !== undefined && a.lon !== undefined ? { spot: { lat: a.lat, lon: a.lon, member: a.member, at: a.posAt } } : {}) },
          ...ok,
        ];
      }),
  ].sort((x, y) => x.at - y.at);

  // The newest position from somebody else is the one to act on, so it alone shows its buttons.
  // Older ones fold theirs away; a person's own call for help shows none (they know where they are).
  const spotOf = (item: Item): { key: string; member: string } | null =>
    item.kind === 'message' ? (item.message.lat !== undefined && item.message.lon !== undefined ? { key: item.key, member: item.message.member } : null) : item.kind === 'sos' ? (item.alert.lat !== undefined && item.alert.lon !== undefined ? { key: item.key, member: item.alert.member } : null) : item.spot ? { key: item.key, member: item.spot.member } : null;
  const newestSpot = [...timeline].reverse().map(spotOf).find((s) => s && s.member !== me?.id)?.key ?? '';

  // Updates that follow one another become one row, so a burst of signals can fold into "3 updates".
  const rows: Row[] = [];
  for (const item of timeline) {
    const last = rows[rows.length - 1];
    if (item.kind !== 'event') rows.push(item);
    else if (last?.kind === 'run') last.items.push(item);
    else rows.push({ key: item.key, at: item.at, kind: 'run', items: [item] });
  }
  // Only the newest rows are drawn; older ones are added a page at a time, so a long chat stays quick.
  const visible = rows.slice(Math.max(0, rows.length - shown));
  const foldBefore = Date.now() - FOLD_AFTER_MS;

  const others = members.filter((m) => m.id !== me?.id);
  const zone = deviceZone();
  let lastDate = '';

  return (
    <Screen title="Group" back="/">
      <div className="talk-wrap">
      {/* Who is here: a dot for connected now, rings while someone is talking. */}
      <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-3 pt-1">
        {members.map((m) => {
          // A saved copy has no live presence: no dots, no "connected" or "away".
          const here = readOnly || m.id === me?.id || online.includes(m.id);
          return (
            <li key={m.id} className="flex w-16 shrink-0 flex-col items-center gap-1 text-center">
              <span className="relative inline-flex">
                <PersonButton member={m} size="lg" speaking={speaking.includes(m.id)} dim={!here} />
                {!readOnly && <span className={cx('pointer-events-none absolute bottom-0 right-0 size-4 rounded-full border-2 border-snow', here ? 'bg-ok' : 'bg-line')} aria-hidden />}
              </span>
              <span className="w-full truncate text-xs font-semibold">{m.id === me?.id ? 'You' : m.name}</span>
              {!readOnly && <span className="text-[11px] leading-none text-ink-soft">{speaking.includes(m.id) ? 'talking' : here ? 'connected' : 'away'}</span>}
            </li>
          );
        })}
      </ul>
      <div>

      {others.length === 0 && !readOnly && <Notice tone="info">You are the only one here so far. Invite the others from More, then messages and voice reach them as soon as they connect.</Notice>}

      <ol className="mt-2 space-y-2 pb-28" aria-label="Messages">
        {rows.length > visible.length && (
          <li className="text-center">
            <button
              type="button"
              className="min-h-11 rounded-full bg-wash px-4 text-sm font-semibold"
              onClick={() => {
                heightBefore.current = document.documentElement.scrollHeight;
                setShown((n) => n + PAGE);
              }}
            >
              Earlier messages
            </button>
          </li>
        )}
        {visible.map((item) => {
          if (item.kind === 'run') {
            const { date } = utcToZoned(item.at, zone);
            const showDate = date !== lastDate;
            lastDate = date;
            const old = item.items[item.items.length - 1]!.at < foldBefore;
            const open = !old || unfolded.has(item.key);
            const urgent = item.items.some((e) => e.urgent);
            return (
              <li key={item.key} className="chat-row space-y-2">
                {showDate && (
                  <p className="my-2 text-center text-xs text-ink-soft">
                    {describeDate(date).weekday} {describeDate(date).day} {describeDate(date).month}
                  </p>
                )}
                {old && (
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setUnfolded((set) => { const next = new Set(set); if (!next.delete(item.key)) next.add(item.key); return next; })}
                    className="mx-auto flex min-h-9 items-center gap-1.5 rounded-full bg-wash px-3 text-xs font-semibold text-ink-soft"
                  >
                    {urgent ? <Siren className="size-3.5 text-danger" aria-hidden /> : <Volume2 className="size-3.5" aria-hidden />}
                    {item.items.length === 1 ? '1 update' : `${item.items.length} updates`}
                    <ChevronDown className={cx('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
                  </button>
                )}
                {open &&
                  item.items.map((e) => (
                    <p key={e.key} className={cx('mx-auto flex max-w-[92%] items-start gap-2 rounded-md px-3 py-2 text-sm', e.urgent ? 'bg-danger-wash' : e.ok ? 'bg-ok-wash' : 'bg-wash')}>
                      {e.urgent ? <Siren className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /> : e.ok ? <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden /> : <Volume2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
                      <span className="min-w-0 flex-1">
                        <span className={e.urgent ? 'font-bold' : ''}>{e.text}</span> <span className="whitespace-nowrap text-xs text-ink-soft">{formatTime(utcToZoned(e.at, zone).time)}</span>
                        {e.spot && e.spot.member !== me?.id && <SpotActions spot={e.spot} label={memberName(e.spot.member)} folded={e.key !== newestSpot} />}
                      </span>
                    </p>
                  ))}
              </li>
            );
          }
          if (item.kind === 'sos') {
            const a = item.alert;
            const mine = a.member === me?.id;
            const member = allMembers.find((x) => x.id === a.member);
            const { date, time } = utcToZoned(item.at, zone);
            const showDate = date !== lastDate;
            lastDate = date;
            const seenBy = Object.keys(a.seen).map((id) => (id === me?.id ? 'you' : memberName(id)));
            const hasSpot = a.lat !== undefined && a.lon !== undefined;
            return (
              <li key={item.key} className="chat-row">
                {showDate && (
                  <p className="my-2 text-center text-xs text-ink-soft">
                    {describeDate(date).weekday} {describeDate(date).day} {describeDate(date).month}
                  </p>
                )}
                <div className={cx('flex items-end gap-2', mine && 'flex-row-reverse')}>
                  {member && !mine && <PersonButton member={member} size="sm" />}
                  <div className={cx('bubble bubble-theirs !border-[#c8102e]', mine && '!rounded-bl-[1.15rem] !rounded-br-[0.45rem]')}>
                    {!mine && <p className="text-xs font-bold text-ink-soft">{memberName(a.member)}</p>}
                    <p className="flex items-center gap-1.5 font-bold text-danger">
                      <Siren className="size-4 shrink-0" aria-hidden /> SOS. I need help
                    </p>
                    {a.note && <p className="font-semibold">{a.note}</p>}
                    <p className="text-sm text-ink-soft">{hasSpot ? `${nameOf({ lat: a.lat!, lon: a.lon! })}${a.posAt ? `, position from ${formatTime(utcToZoned(a.posAt, zone).time)}` : ''}` : 'Position not known'}</p>
                    {hasSpot && !mine && <SpotActions spot={{ lat: a.lat!, lon: a.lon!, member: a.member, at: a.posAt }} label={memberName(a.member)} folded={item.key !== newestSpot} />}
                    <p className="mt-1 flex items-center justify-end gap-1 text-[11px] leading-4 text-ink-soft">
                      {seenBy.length > 0 && <span className="mr-auto">Seen by {seenBy.join(', ')}</span>}
                      {formatTime(time)}
                    </p>
                  </div>
                </div>
              </li>
            );
          }
          const m = item.message;
          const mine = m.member === me?.id;
          const member = allMembers.find((x) => x.id === m.member);
          const { date, time } = utcToZoned(m.at, zone);
          const showDate = date !== lastDate;
          lastDate = date;
          return (
            <li key={m.id} className="chat-row">
              {showDate && (
                <p className="my-2 text-center text-xs text-ink-soft">
                  {describeDate(date).weekday} {describeDate(date).day} {describeDate(date).month}
                </p>
              )}
              <div className={cx('flex items-end gap-2', mine && 'flex-row-reverse')}>
                {member && !mine && <PersonButton member={member} size="sm" />}
                <div className={cx('bubble', mine ? 'bubble-mine' : 'bubble-theirs')}>
                  {!mine && <p className="text-xs font-bold text-ink-soft">{memberName(m.member)}</p>}
                  {m.audio ? (
                    <button
                      type="button"
                      onClick={() => (playingNow === m.audio ? stopClip() : void playClip(tripId, m.audio, m.member).then((ok) => setFailed(ok ? null : m.id)))}
                      className="flex min-h-11 items-center gap-2.5 font-semibold"
                      aria-label={`${playingNow === m.audio ? 'Stop' : 'Play'} voice clip from ${mine ? 'you' : memberName(m.member)}, ${seconds(m.durationMs)}`}
                    >
                      <span className={cx('inline-flex size-9 items-center justify-center rounded-full', mine ? 'bg-snow text-ink' : 'bg-ink text-snow')}>
                        {playingNow === m.audio ? <Square className="size-3.5 fill-current" aria-hidden /> : <Play className="size-4 fill-current" aria-hidden />}
                      </span>
                      {playingNow === m.audio ? (
                        <>
                          <span className="level flex h-5 items-center gap-[3px]" aria-hidden>
                            <span className="h-full" />
                            <span className="h-full" />
                            <span className="h-full" />
                          </span>
                          Playing
                        </>
                      ) : (
                        <>Voice, {seconds(m.durationMs)}</>
                      )}
                    </button>
                  ) : m.lat !== undefined && m.lon !== undefined ? (
                    <div className="min-w-[13rem]">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <MapPin className="size-4 shrink-0" aria-hidden />
                        {m.text === 'Meet here' ? <span className={cx(!isCurrentMeet(meet, m) && 'line-through opacity-70')}>Meet here</span> : mine ? 'My location' : `${memberName(m.member)}'s location`}
                      </p>
                      <p className={cx('tnum text-sm', mine ? 'opacity-80' : 'text-ink-soft')}>{nameOf({ lat: m.lat, lon: m.lon })}</p>
                      {/* An old meeting point stays in the conversation, tagged, and can still be opened on the map: where the group was heading is worth knowing. */}
                      {m.text === 'Meet here' && !isCurrentMeet(meet, m) && <p className={cx('mt-1 inline-block rounded-sm px-1.5 py-0.5 text-xs font-bold', mine ? 'bg-snow/20' : 'bg-wash')}>No longer the meeting point</p>}
                      <SpotActions spot={{ lat: m.lat, lon: m.lon, member: m.member, at: m.at }} label={m.text === 'Meet here' ? 'Meeting point' : memberName(m.member)} onDark={mine} folded={m.id !== newestSpot} />
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                  )}
                  {failed === m.id && <p className="text-xs">Not downloaded yet. It will play once this {DEVICE} has a connection.</p>}
                  <p className={cx('flex items-center justify-end gap-1 text-[11px] leading-4', mine ? 'opacity-80' : 'text-ink-soft')}>
                    {formatTime(time)}
                    {mine && <Ticks waiting={unsent.has(m.id)} read={others.length > 0 && others.every((o) => (readAt.get(o.id) ?? 0) >= m.at)} />}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
        {group && timeline.length === 0 && <li className="py-6 text-center text-sm text-ink-soft">Nothing said yet. Type a message, or tap the microphone to record one.</li>}
      </ol>
      <div ref={end} />
      </div>
      </div>

      {/* A saved copy is read, not written to: no box to type in. */}
      <div className={`talk-composer page-fixed bottom-[calc(var(--tabbar-h)+var(--safe-bottom))] z-20 border-t border-line bg-snow px-4 pb-3 pt-2${readOnly ? ' hidden' : ''}`}>
        {offline && (
          <p className="mb-2 flex items-start gap-2 rounded-md bg-wash px-3 py-2 text-sm" role="status">
            <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            You are not connected. Messages are saved here and send by themselves the moment you are.
          </p>
        )}
        {error && <p className="mb-2 text-sm font-semibold text-danger">{error}</p>}
        {recorder ? (
          // Recording a voice message: a timer, and the choice to throw it away or send it.
          <div className="flex items-center gap-2" role="group" aria-label="Recording a voice message">
            <button type="button" onClick={() => void finishVoice(false)} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-wash active:bg-line" aria-label="Delete the recording">
              <Trash2 className="size-5" aria-hidden />
            </button>
            <p className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-md border-2 border-[#c8102e] bg-paper px-3 font-semibold" role="timer">
              <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-[#c8102e]" aria-hidden />
              <span className="tnum">{Math.floor(recordedSec / 60)}:{String(recordedSec % 60).padStart(2, '0')}</span>
              <span className="truncate text-sm font-normal text-ink-soft">Recording…</span>
            </p>
            <button type="button" onClick={() => void finishVoice(true)} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-ink text-snow" aria-label="Send voice message">
              <Send className="size-5" aria-hidden />
            </button>
          </div>
        ) : (
          <form onSubmit={onSend} className="flex gap-2">
            <button type="button" onClick={shareLocation} disabled={locating} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-wash active:bg-line disabled:opacity-50" aria-label="Share my location">
              <MapPin className={cx('size-5', locating && 'animate-pulse')} aria-hidden />
            </button>
            <TextInput value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the group" aria-label="Message" enterKeyHint="send" />
            {text.trim() ? (
              <button type="submit" className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-ink text-snow" aria-label="Send message">
                <Send className="size-5" aria-hidden />
              </button>
            ) : (
              <button type="button" onClick={() => void startVoice()} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-marigold text-on-marigold active:bg-marigold-press" aria-label="Record a voice message">
                <Mic className="size-5" aria-hidden />
              </button>
            )}
          </form>
        )}
      </div>
    </Screen>
  );
}

/** One tick: saved on this phone, waiting to send. Two: sent. Two blue: everyone has read it. */
function Ticks({ waiting, read }: { waiting: boolean; read: boolean }) {
  if (waiting) return <Check className="size-3.5" role="img" aria-label="Waiting to send" />;
  return <CheckCheck className={cx('size-3.5', read && 'tick-read')} role="img" aria-label={read ? 'Read by everyone' : 'Sent'} />;
}

/** Under a position in the chat: open it on the app's own map, or hand it to the phone's other map apps. */
function SpotActions({ spot, label, onDark, folded }: { spot: Spot; label: string; onDark?: boolean; folded?: boolean }) {
  const navigate = useNavigate();
  // An older position keeps its buttons, tucked behind one small link: the newest one is what to act on.
  const [open, setOpen] = useState(false);
  if (folded && !open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cx('mt-1 inline-flex min-h-9 items-center gap-1 text-sm font-semibold underline decoration-2 underline-offset-4', onDark ? 'decoration-snow/50' : 'decoration-line')}>
        <MapPin className="size-3.5" aria-hidden /> Map and other apps
      </button>
    );
  }
  const style = cx('inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold', onDark ? 'bg-snow text-ink' : 'bg-ink text-snow');
  return (
    <span className="mt-1.5 flex flex-wrap gap-2">
      <button
        type="button"
        className={style}
        onClick={() => {
          mapSpot.set(spot);
          void navigate({ to: '/map' });
        }}
      >
        <MapPin className="size-4" aria-hidden /> Show on map
      </button>
      <OtherApps lat={spot.lat} lon={spot.lon} label={`${label}'s position`} className={cx('inline-flex h-10 items-center gap-1.5 rounded-full border-2 px-3 text-sm font-semibold', onDark ? 'border-snow/60' : 'border-line')} />
    </span>
  );
}
