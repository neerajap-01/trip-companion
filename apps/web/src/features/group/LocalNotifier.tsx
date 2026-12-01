import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { pushState } from '@/lib/push.ts';
import { syncState } from '@/lib/sync.ts';
import { useTrip } from '@/lib/trip.tsx';
import { useAlerts } from './alerts.ts';
import { talking, useGroup } from './state.ts';

/** Same limits as the server keeps: one message notification per two minutes, one walkie-talkie one per ten. */
const CHAT_QUIET_MS = 2 * 60_000;
const TALK_QUIET_MS = 10 * 60_000;

async function show(title: string, body: string, tag: string, url: string, urgent = false): Promise<void> {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, { body, tag, renotify: urgent || tag === 'chat', requireInteraction: urgent, icon: '/icon-192.png', badge: '/icon-192.png', data: { url } } as NotificationOptions);
  } catch {
    /* this device cannot show one right now */
  }
}

/**
 * Notifications with no internet. The server cannot send any then, but phones linked directly (the
 * same Wi-Fi or hotspot) still pass messages, walkie-talkie signals and calls for help to each
 * other. When one arrives while this app is open but not on screen, the app shows the notification
 * itself.
 *
 * It only covers the time the phone lets the app keep running in the background (a while on
 * Android and on computers, very little on an iPhone). Once the phone has paused the app, nothing
 * can reach it without internet. With internet, the server does the notifying and this stays quiet,
 * so nothing is announced twice. Follows the same Notifications switch.
 */
export function LocalNotifier() {
  const { me, memberName } = useTrip();
  const on = useSyncExternalStore(pushState.subscribe, pushState.get) === 'on';
  const live = useSyncExternalStore(syncState.subscribe, syncState.get).live;
  const group = useGroup();
  const alerts = useAlerts();
  const speakers = useSyncExternalStore(talking.subscribe, talking.get);
  const seen = useRef<{ started: number; messages: Set<string>; alerts: Set<string>; chatAt: number; talkAt: number; unread: number }>({ started: Date.now(), messages: new Set(), alerts: new Set(), chatAt: 0, talkAt: 0, unread: 0 });
  const myId = me?.id;
  const [tick, setTick] = useState(0);
  const quiet = !on || live || !myId;

  // Back on screen: whatever was waiting has been seen.
  useEffect(() => {
    const reset = () => document.visibilityState === 'visible' && (seen.current.unread = 0);
    document.addEventListener('visibilitychange', reset);
    return () => document.removeEventListener('visibilitychange', reset);
  }, []);

  useEffect(() => {
    const s = seen.current;
    for (const m of group?.messages ?? []) {
      if (s.messages.has(m.id)) continue;
      s.messages.add(m.id);
      if (quiet || m.member === myId || m.at < s.started || document.visibilityState === 'visible') continue;
      s.unread += 1;
      if (Date.now() - s.chatAt < CHAT_QUIET_MS) continue;
      s.chatAt = Date.now();
      const what = m.lat !== undefined ? 'Shared a location' : m.audio ? 'Sent a voice message' : m.text.slice(0, 120);
      void show(s.unread > 1 ? `${s.unread} new messages` : memberName(m.member), s.unread > 1 ? `${memberName(m.member)}: ${what}` : what, 'chat', '/talk');
    }
  }, [group?.messages, quiet, myId, memberName]);

  useEffect(() => {
    const s = seen.current;
    const now = Date.now();
    // A call for help is announced when its countdown ends, so this is looked at again at that moment.
    const next = Math.min(...alerts.filter((a) => !s.alerts.has(a.id) && !a.cancelled && !a.resolvedAt && a.notifyAt > now).map((a) => a.notifyAt));
    const timer = Number.isFinite(next) ? setTimeout(() => setTick((n) => n + 1), next - now + 200) : undefined;
    for (const a of alerts) {
      if (s.alerts.has(a.id) || a.cancelled || a.resolvedAt || (a.notifyAt || a.at) > now) continue;
      s.alerts.add(a.id);
      if (quiet || a.member === myId || a.at < s.started || document.visibilityState === 'visible') continue;
      const help = a.kind === 'sos' || a.kind === 'help' || a.kind === 'distress' || a.kind === 'sos_light';
      void show(help ? `${memberName(a.member)} needs help` : `${memberName(a.member)} is signalling`, help ? 'Open the app now to see where they are.' : 'Open the app to see what the signal means.', `alert-${a.id}`, '/', true);
    }
    return () => clearTimeout(timer);
  }, [alerts, quiet, myId, memberName, tick]);

  useEffect(() => {
    const s = seen.current;
    const other = speakers.find((m) => m !== myId);
    if (!other || quiet || document.visibilityState === 'visible' || Date.now() - s.talkAt < TALK_QUIET_MS) return;
    s.talkAt = Date.now();
    void show(`${memberName(other)} is on the walkie-talkie`, 'Open the app to listen and reply.', 'walkie', '/walkie');
  }, [speakers, quiet, myId, memberName]);

  return null;
}
