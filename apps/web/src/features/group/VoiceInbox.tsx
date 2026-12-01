import { useEffect, useRef, useSyncExternalStore } from 'react';
import { onAudio, onSignal } from '@/lib/sync.ts';
import { useTrip } from '@/lib/trip.tsx';
import { toast } from '@/ui/Toast.tsx';
import { duckSpeaker, liveBacklog, playLive, soundLocked } from './live.ts';
import { radioSound } from './radio.ts';
import { setTalking, talking, useGroup } from './state.ts';

/** With no sound arriving for this long, a talker is taken to have let go (their "stopped" may have been lost). */
const SILENCE_MS = 2500;

/**
 * Mounted once while the app is open, so the walkie-talkie is heard on any screen.
 *
 * Walkie-talkie audio is live: it arrives a fraction of a second at a time from a phone that is
 * connected right now and is played at once, with the radio's sound as the channel opens and closes.
 * Nothing is kept; a phone that is not connected at that moment never hears it. If two people key up
 * together, everyone hears a burst of static instead.
 *
 * A voice message sent in the chat is different: it is stored, announced here, and waits in the chat.
 * (A web app can only make sound while it is open and has been touched at least once.)
 */
export function VoiceInbox() {
  const { me, memberName } = useTrip();
  const group = useGroup();
  const myId = me?.id;

  useEffect(() => {
    if (!myId) return;
    const quiet = new Map<string, ReturnType<typeof setTimeout>>();
    let clashedAt = 0;
    const offSignal = onSignal((from, data) => {
      const signal = data as { kind?: string; on?: boolean; to?: unknown } | null;
      if (!from || from === myId) return;
      // The talker's microphone is hearing a speaker close by. The talker names whose it thinks it is:
      // those phones turn their speaker right down for a while; any other turns it back up.
      if (signal?.kind === 'duck') return duckSpeaker(Array.isArray(signal.to) && signal.to.includes(myId) ? 3 * 60_000 : 0);
      if (signal?.kind !== 'talk') return;
      if (signal.on === true) {
        // Someone else already holds the channel (possibly this phone's owner): that is a clash.
        if (talking.get().some((id) => id !== from)) {
          clashedAt = Date.now();
          return void radioSound('clash');
        }
        return void radioSound('open');
      }
      clearTimeout(quiet.get(from));
      if (Date.now() - clashedAt < 1500) return; // the static already said it
      // Let what is still waiting to be played finish, then the sign-off.
      setTimeout(() => void radioSound('close'), liveBacklog() * 1000);
    });
    const offAudio = onAudio((from, audio) => {
      if (from === myId || talking.get().includes(myId)) return; // while transmitting, a radio does not receive
      if (!talking.get().includes(from)) setTalking(from, true);
      playLive(audio);
      clearTimeout(quiet.get(from));
      quiet.set(from, setTimeout(() => setTalking(from, false), SILENCE_MS));
    });
    return () => {
      offSignal();
      offAudio();
      for (const timer of quiet.values()) clearTimeout(timer);
    };
  }, [myId]);

  // "New" means "arrived while the app was open", judged by arrival, never by the sender's clock:
  // phones' clocks differ, and a message from a phone running a little slow must not be mistaken for an old one.
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!group || !myId) return;
    if (known.current === null) {
      known.current = new Set(group.messages.map((m) => m.id)); // everything already here when the app opened
      return;
    }
    for (const m of group.messages) {
      if (known.current.has(m.id)) continue;
      known.current.add(m.id);
      if (m.audio && m.member !== myId) toast(`Voice message from ${memberName(m.member)}`);
    }
  }, [group, myId, memberName]);

  // A phone that has just been opened will not make sound until its screen is touched (an iPhone rule
  // no app can change). So when a voice arrives in that state, say so across the top: one tap anywhere
  // lets it through. The bar goes as soon as sound is playing, or the talker stops.
  const locked = useSyncExternalStore(soundLocked.subscribe, soundLocked.get);
  const speaking = useSyncExternalStore(talking.subscribe, talking.get);
  const who = speaking.find((id) => id !== myId);
  useEffect(() => {
    if (!who && locked) soundLocked.set(false);
  }, [who, locked]);
  if (!locked || !who) return null;
  return (
    <button type="button" onClick={() => soundLocked.set(false)} className="fixed inset-x-0 top-0 z-[70] bg-marigold px-4 pb-3 pt-[calc(var(--safe-top)+12px)] text-center font-bold text-on-marigold" role="alert">
      {memberName(who)} is talking. Tap here to hear.
    </button>
  );
}
