import { BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import { soundMuted } from '@/lib/prefs.ts';
import { useTrip } from '@/lib/trip.tsx';
import { openEditor } from '../editors.ts';
import { radioSound } from './radio.ts';
import { useIncomingNudges } from './state.ts';

/**
 * Mounted once. When someone nudges this person, their phone buzzes and a bar says who it was.
 * (With the app closed, the server sends a notification instead.) Tapping the bar opens that person.
 */
export function NudgeInbox() {
  const { memberName } = useTrip();
  const [from, setFrom] = useState<string | null>(null);
  useIncomingNudges((who) => {
    setFrom(who);
    navigator.vibrate?.([120, 80, 120, 80, 240]);
    if (!soundMuted.get()) void radioSound('busy');
    // Out of sight but still running: a notification, where the phone allows one.
    if (document.visibilityState !== 'visible' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      void navigator.serviceWorker?.ready.then((r) => r.showNotification(`${memberName(who)} nudged you`, { body: 'They want your attention.', tag: 'nudge', icon: '/icon-192.png', data: { url: '/' } })).catch(() => undefined);
    }
  });
  useEffect(() => {
    if (!from) return;
    const timer = setTimeout(() => setFrom(null), 12_000);
    return () => clearTimeout(timer);
  }, [from]);
  if (!from) return null;
  return (
    <button
      type="button"
      role="alert"
      onClick={() => (openEditor({ kind: 'profile', memberId: from }), setFrom(null))}
      className="fixed inset-x-0 top-0 z-[70] flex items-center justify-center gap-2 bg-ink px-4 pb-3 pt-[calc(var(--safe-top)+12px)] font-bold text-snow"
    >
      <BellRing className="size-5 shrink-0" aria-hidden />
      {memberName(from)} nudged you. Tap to reach them.
    </button>
  );
}
