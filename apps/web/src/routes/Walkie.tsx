import { DEVICE } from '@/lib/device.ts';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, Mic, Moon } from 'lucide-react';
import { pocketMode } from '@/features/Pocket.tsx';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { keepSpeakerUp, liveHeard, quietSpeaker, setListening, speakerDown, startTransmission, type Transmission } from '@/features/group/live.ts';
import { note } from '@/lib/diary.ts';
import { sendSignal, endAudio, slowLine, staleSound } from '@/lib/sync.ts';
import { prepareRadio, radioSound } from '@/features/group/radio.ts';
import { announceTalking, talking } from '@/features/group/state.ts';
import { INSECURE_REASON, insecureAddress } from '@/lib/prefs.ts';
import { nearbyUp, onlineMembers, syncState } from '@/lib/sync.ts';
import { useTrip } from '@/lib/trip.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { cx } from '@/ui/cx.ts';

/**
 * Which phones are close enough to this one for its voice to come back from their speakers.
 *
 * The talker can hear that there is an echo, but not whose speaker it is. So it works it out: first
 * one listener is asked to turn down; if the echo carries on, that one is let off and the next is
 * asked; and if no single phone stops it, all of them. What it settles on is remembered for ten
 * minutes and sent at the start of every press, so the ringing does not have to start up again first.
 */
const CLOSE_MS = 10 * 60_000;
let closeStep = -1;
let closeIds: string[] = [];
let closeUntil = 0;
function nextClose(listeners: string[]): string[] {
  const plan = [...listeners.map((id) => [id]), ...(listeners.length > 1 ? [listeners] : [])];
  if (plan.length === 0) return [];
  if (Date.now() > closeUntil) closeStep = -1;
  closeStep = Math.min(closeStep + 1, plan.length - 1);
  closeIds = plan[closeStep]!;
  closeUntil = Date.now() + CLOSE_MS;
  return closeIds;
}

/** Nobody may hold the channel longer than this in one go. */
const MAX_TALK_MS = 60_000;

/**
 * Walkie-talkie mode, for use on the move: one big button and nothing to read. Hold it and the others
 * hear you live; let go and you stop. One voice at a time: while someone else is talking the button
 * is locked, and if two people press together both are cut off with a burst of static.
 * It is live only: it needs phones that are connected right now, and nothing is recorded.
 */
export function Walkie() {
  const { members, me, memberName } = useTrip();
  const online = useSyncExternalStore(onlineMembers.subscribe, onlineMembers.get);
  const speaking = useSyncExternalStore(talking.subscribe, talking.get);
  const heard = useSyncExternalStore(liveHeard.subscribe, liveHeard.get);
  const [state, setState] = useState<'idle' | 'starting' | 'talking'>('idle');
  const [error, setError] = useState('');
  const transmission = useRef<Transmission | null>(null);
  const held = useRef(false);
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Each press has a number. A microphone that opens for an earlier press than the current one is closed again at once. */
  const press = useRef(0);
  const slow = useSyncExternalStore(slowLine.subscribe, slowLine.get);
  const stale = useSyncExternalStore(staleSound.subscribe, staleSound.get);
  const turnedDown = useSyncExternalStore(speakerDown.subscribe, speakerDown.get);
  const [close_, setClose] = useState(false);

  const myId = me?.id ?? '';
  const other = speaking.find((id) => id !== myId);
  // A walkie-talkie is live or nothing: it needs this phone connected, and someone connected to hear it.
  const viaServer = useSyncExternalStore(syncState.subscribe, syncState.get).live;
  const viaNearby = useSyncExternalStore(nearbyUp.subscribe, nearbyUp.get);
  const live = viaServer || viaNearby;
  const listeners = members.filter((m) => m.id !== myId && online.includes(m.id)).length;
  const offAir = !live ? 'You are not connected' : listeners === 0 ? 'Nobody else is connected' : '';

  // Fetch the radio's sounds as the screen opens and on the first touch (sound is only allowed after a touch).
  useEffect(() => {
    prepareRadio();
    document.addEventListener('pointerup', prepareRadio, { once: true });
    return () => document.removeEventListener('pointerup', prepareRadio);
  }, []);

  // On this screen the phone is a radio: it is heard even with an iPhone's silent switch on.
  useEffect(() => {
    setListening(true);
    return () => setListening(false);
  }, []);

  // The screen stays on in this mode, so the button is there the moment it is needed.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const wake = () =>
      void (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
        ?.request('screen')
        .then((l) => (lock = l))
        .catch(() => null);
    wake();
    const again = () => document.visibilityState === 'visible' && wake();
    document.addEventListener('visibilitychange', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      void lock?.release();
    };
  }, []);

  /** Let go of the channel. `sound` is the sign-off beep; a clash plays its own static instead. */
  function release(sound: boolean) {
    held.current = false;
    press.current += 1; // whatever is still opening belongs to a press that is over
    clearTimeout(limit.current);
    transmission.current?.stop();
    transmission.current = null;
    if (myId) announceTalking(myId, false);
    endAudio(); // nothing said before now is sent after now
    if (sound) void radioSound('close');
    setState('idle');
  }

  async function begin() {
    if (!me || state !== 'idle' || held.current) return;
    setError('');
    setClose(false);
    if (offAir || other) {
      // Not connected, or the channel is in use: refuse, audibly, and do not open the microphone.
      void radioSound('busy');
      navigator.vibrate?.([40, 60, 40]);
      return;
    }
    if (insecureAddress()) return setError(`The microphone is unavailable here. ${INSECURE_REASON}`);
    if (!navigator.mediaDevices?.getUserMedia) return setError('This browser cannot use the microphone.');
    held.current = true;
    const mine = ++press.current;
    const began = performance.now();
    setState('starting');
    announceTalking(me.id, true); // claim the channel at once
    // Phones found to be close on an earlier press are told again before a word is said.
    if (Date.now() < closeUntil && closeIds.length > 0) {
      sendSignal({ kind: 'duck', to: closeIds });
      setClose(true);
    }
    try {
      // The key-up sound plays while the microphone opens; speech is sent only once it has finished.
      const [t] = await Promise.all([
        startTransmission(() => {
          // This phone hears itself from a speaker close by: work out whose, and have it turned right down.
          const to = nextClose(members.filter((m) => m.id !== me.id && onlineMembers.get().includes(m.id)).map((m) => m.id));
          note('walkie', 'asked-to-turn-down', { phones: to.length, step: closeStep });
          sendSignal({ kind: 'duck', to });
          setClose(true);
        }),
        radioSound('open'),
      ]);
      // Let go, cut off by a clash, or pressed again since: this microphone is not the one in use.
      if (!held.current || press.current !== mine) {
        t.stop();
        // The phone asked "allow the microphone?" and the press was lost while answering.
        if (performance.now() - began > 1500) {
          note('walkie', 'press-lost-while-opening-mic', { ms: Math.round(performance.now() - began) });
          setError('The microphone is ready now. Hold the button and talk.');
        }
        return;
      }
      transmission.current = t;
      t.go();
      setState('talking');
      navigator.vibrate?.(30);
      limit.current = setTimeout(() => {
        release(true);
        setError('That was a minute. Let go, then hold again to carry on.');
      }, MAX_TALK_MS);
    } catch (err) {
      if (press.current === mine) release(false);
      note('walkie', 'microphone-refused', { why: String(err) });
      // "Not allowed" is the person's (or the phone's) refusal. Anything else is the phone failing to open it.
      const refused = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setError(refused ? `The microphone is blocked. Allow it for this app in the ${DEVICE} or browser settings, then try again.` : `The microphone could not be opened. Close the app, open it again and try once more. If it keeps happening, tap "Report a problem" under More.`);
    }
  }

  function end() {
    if (!held.current) return;
    release(state === 'talking');
  }

  // Two people keyed up together: both are cut off (the static is played for everyone by the app).
  useEffect(() => {
    if (other && state !== 'idle') {
      release(false);
      navigator.vibrate?.([60, 40, 60]);
      setError('Two of you pressed at the same time. Try again, one at a time.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [other, state]);

  // Leaving the screen mid-sentence drops the channel rather than leaving it held.
  const leave = useRef(() => {});
  leave.current = () => held.current && release(false);
  useEffect(() => () => leave.current(), []);

  // With a keyboard: holding the space bar is the same as holding the button.
  const keys = useRef({ begin, end });
  keys.current = { begin, end };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || (e.target as HTMLElement).closest?.('input, textarea, a, [contenteditable]')) return;
      e.preventDefault();
      void keys.current.begin();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') keys.current.end();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const onAir = state === 'talking';
  const busy = (!!other || !!offAir) && state === 'idle';
  const status = onAir ? 'You are on air' : state === 'starting' ? 'Opening the channel…' : offAir ? offAir : other ? `${memberName(other)} is talking` : 'Channel clear';
  const hint = onAir ? 'Let go when you have finished' : state !== 'idle' ? 'Talk after the beep' : offAir ? 'It works over the internet, or between linked nearby phones' : other ? 'Wait until they finish' : 'Hold the button and talk';
  const here = members.filter((m) => m.id === myId || online.includes(m.id)).length;

  return (
    <div className="fixed inset-y-0 right-0 left-[var(--nav-w)] z-[45] flex justify-center bg-[#0b1630] text-white">
      <div className="flex w-full max-w-[30rem] flex-col px-5 pb-[calc(var(--safe-bottom)+20px)] pt-[calc(var(--safe-top)+8px)] lg:max-w-[34rem] lg:py-8">
        <header className="flex items-center gap-2">
          <Link to="/" aria-label="Back" className="-ml-3 inline-flex size-12 items-center justify-center rounded-full active:bg-white/10">
            <ChevronLeft className="size-6" aria-hidden />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="display truncate text-2xl leading-tight">Walkie-talkie</h1>
            <p className="truncate text-sm text-white/70">
              {here} of {members.length} connected
            </p>
          </div>
          <Link to="/sos" className="inline-flex h-11 items-center rounded-full bg-[#c8102e] px-4 text-sm font-bold">
            SOS
          </Link>
        </header>

        <ul className="mt-5 flex justify-center gap-5" aria-label="Who is on the channel">
          {members.map((m) => {
            const connected = m.id === myId || online.includes(m.id);
            return (
              <li key={m.id} className="flex w-16 flex-col items-center gap-1 text-center">
                <PersonButton member={m} size="lg" speaking={speaking.includes(m.id)} dim={!connected} />
                <span className="w-full truncate text-xs font-semibold">{m.id === myId ? 'You' : m.name}</span>
                <span className={cx('text-[11px] leading-none', speaking.includes(m.id) ? 'font-bold text-[#ffc94d]' : 'text-white/60')}>{speaking.includes(m.id) ? 'talking' : connected ? 'listening' : 'away'}</span>
              </li>
            );
          })}
        </ul>

        <div className="flex flex-1 flex-col items-center justify-center" data-heard={heard}>
          <p className={cx('display text-center text-3xl leading-tight', onAir && 'text-[#ff6b7f]', other && !offAir && state === 'idle' && 'text-[#ffc94d]', offAir && 'text-white/60')} role="status" aria-live="polite">
            {status}
          </p>
          <p className="mt-1 min-h-6 text-center text-white/70">{hint}</p>

          <button
            type="button"
            onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), void begin())}
            onPointerUp={end}
            onPointerCancel={end}
            onContextMenu={(e) => e.preventDefault()}
            aria-label="Hold to talk"
            aria-pressed={onAir}
            aria-disabled={busy}
            className={cx(
              'relative mt-8 inline-flex size-56 touch-none select-none items-center justify-center rounded-full border-[6px] transition-transform duration-100',
              onAir ? 'scale-105 border-white bg-[#c8102e]' : busy ? 'border-white/20 bg-white/10 text-white/40' : 'border-[#ffd76a] bg-[#f5b700] text-[#11224a] active:scale-95',
            )}
          >
            {onAir && <span className="slow-ring absolute inset-0 rounded-full bg-[#c8102e]" aria-hidden />}
            <span className="relative flex flex-col items-center gap-1">
              <Mic className="size-14" aria-hidden />
              <span className="text-lg font-bold">{onAir ? 'Talking' : offAir ? 'Off air' : other ? 'Channel busy' : 'Hold to talk'}</span>
            </span>
          </button>

          {DEVICE === 'computer' && !busy && <p className="mt-4 text-center text-sm text-white/60">Hold the button with the mouse, or hold the space bar.</p>}
          <p className="mt-5 min-h-10 text-center text-sm font-semibold text-[#ff8f9e]" role="alert">
            {error ||
              (onAir && slow
                ? 'Your connection is too slow for live voice. Send a voice message in the chat instead.'
                : onAir && close_
                  ? 'Someone is close enough to hear you directly. Their speaker was turned right down to stop the ringing.'
                  : !onAir && Date.now() - stale < 8000
                    ? 'The connection is too slow for live voice just now. Some of it was skipped.'
                    : '')}
          </p>
          {turnedDown && !onAir && (
            <div className="mb-3 w-full rounded-lg bg-white/10 p-3 text-center text-sm">
              <p>Your speaker is turned right down, so phones that are close together do not ring. Anyone standing near you is heard directly.</p>
              <button type="button" onClick={keepSpeakerUp} className="mt-2 inline-flex h-11 items-center rounded-full bg-white px-5 font-bold text-[#11224a] active:bg-white/80">
                Turn it back up
              </button>
            </div>
          )}
          {!turnedDown && !onAir && !offAir && (
            <button type="button" onClick={quietSpeaker} className="mb-3 text-sm font-semibold text-white/80 underline decoration-white/40 underline-offset-4">
              Standing together and the phones ring? Turn my speaker down
            </button>
          )}
          {!offAir && state === 'idle' && (
            <button type="button" onClick={() => pocketMode.set(true)} className="inline-flex h-12 items-center gap-2 rounded-full bg-white/10 px-5 text-sm font-semibold active:bg-white/20">
              <Moon className="size-4" aria-hidden /> Pocket mode: keep listening, screen dark
            </button>
          )}
          {offAir && state === 'idle' && (
            <Link to="/nearby" className="inline-flex h-12 items-center gap-2 rounded-full bg-white/10 px-5 text-sm font-semibold active:bg-white/20">
              No internet? Link nearby phones
            </Link>
          )}
        </div>

        <p className="text-center text-xs text-white/50">{viaNearby ? 'Linked directly to nearby phones. ' : ''}Live only: heard by whoever is connected at that moment. Nothing is recorded.</p>
      </div>
    </div>
  );
}
