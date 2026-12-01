import { useRouterState } from '@tanstack/react-router';
import { ArrowDown, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { syncNow } from '@/lib/sync.ts';
import { cx } from './cx.ts';

/** How far the page must be pulled down, in pixels, before letting go reloads it. */
const TRIGGER = 72;
/** The page never stretches further than this. */
const MAX = 132;
/** Screens that fill the display and are moved by touch themselves: no pulling there. */
const NOT_HERE = ['/map', '/walkie'];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A short buzz. Android phones vibrate when asked. iPhones do not let a web page vibrate, but
 * flipping a (hidden) switch control makes the same small tap, so one is flipped there.
 */
let iosSwitch: HTMLLabelElement | null = null;
function tick(): void {
  try {
    if (navigator.vibrate?.(12)) return;
    if (!iosSwitch) {
      iosSwitch = document.createElement('label');
      iosSwitch.setAttribute('aria-hidden', 'true');
      iosSwitch.style.cssText = 'position:fixed;left:-100px;top:0;opacity:0;pointer-events:none';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.tabIndex = -1;
      iosSwitch.append(input);
      document.body.append(iosSwitch);
    }
    iosSwitch.click();
  } catch {
    /* no feedback on this device */
  }
}

/**
 * Reload properly: send and fetch trip changes, then look for a newer version of the app and let
 * it take over before reloading, so one pull is enough to be on the latest version.
 */
async function reload(): Promise<void> {
  const started = Date.now();
  await Promise.race([syncNow().catch(() => undefined), wait(4000)]);
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await Promise.race([registration?.update(), wait(4000)]);
    const next = registration?.installing ?? registration?.waiting;
    if (next) {
      await Promise.race([
        new Promise((resolve) => next.addEventListener('statechange', () => (next.state === 'activated' || next.state === 'redundant') && resolve(null))),
        wait(6000),
      ]);
    }
  } catch {
    /* no connection: the reload still shows what is saved on the device */
  }
  // Long enough to see that something happened.
  await wait(Math.max(0, 600 - (Date.now() - started)));
  location.reload();
}

/** True if the finger is on something that scrolls by itself and is not at its top (a list inside a sheet, say). */
function insideScroller(target: EventTarget | null): boolean {
  for (let el = target as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
    if (el.tagName === 'CANVAS' || el.tagName === 'TEXTAREA' || (el instanceof HTMLInputElement && el.type === 'range')) return true;
  }
  return false;
}

/**
 * Pull the page down from its top and let go to reload: the way to refresh the app once it is
 * installed and has no browser reload button. The page stretches with the finger, the label turns
 * from "Pull to reload" to "Release to reload" with a small buzz, and letting go reloads.
 * Sits at the very top of the page column; it is the thing that grows.
 */
export function PullToReload() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [pull, setPull] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'pulling' | 'reloading'>('idle');
  const state = useRef({ startY: 0, startX: 0, tracking: false, pulling: false, armed: false, distance: 0, busy: false });
  const off = NOT_HERE.includes(path);

  useEffect(() => {
    if (off) return;
    const s = state.current;
    const start = (e: TouchEvent) => {
      s.tracking = false;
      if (s.busy || e.touches.length !== 1 || window.scrollY > 0) return;
      // Not while a sheet, dialog or full-screen panel is open, nor on something that scrolls inside the page.
      if (document.querySelector('[data-vaul-drawer], [aria-modal="true"], [role="alertdialog"]') || insideScroller(e.target)) return;
      s.tracking = true;
      s.pulling = false;
      s.armed = false;
      s.startY = e.touches[0]!.clientY;
      s.startX = e.touches[0]!.clientX;
    };
    const move = (e: TouchEvent) => {
      if (!s.tracking) return;
      const dy = e.touches[0]!.clientY - s.startY;
      const dx = e.touches[0]!.clientX - s.startX;
      if (!s.pulling) {
        // A sideways swipe (the day strip, the tabs) or an upward scroll is not a pull.
        if (Math.abs(dx) > Math.abs(dy) || dy < 0 || window.scrollY > 0) return void (Math.abs(dx) > 8 || dy < -4 ? (s.tracking = false) : undefined);
        if (dy < 6) return;
        s.pulling = true;
        setPhase('pulling');
      }
      if (e.cancelable) e.preventDefault(); // the page itself must not scroll or bounce while it is being pulled
      // Rubber band: easy at first, harder the further it goes.
      s.distance = Math.max(0, MAX * (1 - Math.exp(-(dy * 0.55) / MAX)));
      const armed = s.distance >= TRIGGER;
      if (armed !== s.armed) {
        s.armed = armed;
        tick();
      }
      setPull(s.distance);
    };
    const end = () => {
      if (!s.tracking) return;
      s.tracking = false;
      if (!s.pulling) return;
      s.pulling = false;
      if (s.armed) {
        s.busy = true;
        tick();
        setPhase('reloading');
        setPull(56);
        void reload();
      } else {
        setPhase('idle');
        setPull(0);
      }
    };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, [off]);

  if (off) return null;
  const armed = pull >= TRIGGER;
  return (
    <div
      className={cx('flex items-end justify-center overflow-hidden text-sm font-semibold text-ink-soft', phase !== 'pulling' && 'transition-[height] duration-300 ease-[var(--ease-out-quint)]')}
      style={{ height: pull }}
      role="status"
      aria-live="polite"
      aria-hidden={phase === 'idle'}
    >
      <p className="flex h-12 shrink-0 items-center gap-2" style={{ opacity: Math.min(1, pull / 40) }}>
        {phase === 'reloading' ? (
          <RefreshCw className="size-4 animate-spin" aria-hidden />
        ) : (
          <ArrowDown className="size-4 transition-transform duration-200" style={{ transform: armed ? 'rotate(180deg)' : undefined }} aria-hidden />
        )}
        {phase === 'reloading' ? 'Reloading…' : armed ? 'Release to reload' : 'Pull to reload'}
      </p>
    </div>
  );
}
