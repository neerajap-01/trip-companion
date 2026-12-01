/**
 * Notifications for when the app is closed or in the background: a new message, someone on the
 * walkie-talkie, a call for help. They come from the server, so they need internet.
 *
 * Nothing about the trip travels in the notification itself. The phone is only knocked awake; its
 * service worker (public/sw-notify.js) then asks the server what happened and shows that.
 * The server holds back when the app is on screen, so a phone in use is never notified.
 */
import { db } from './db.ts';
import { createStore, getPref, setPref } from './prefs.ts';
import { getDeviceId } from './store.ts';

export type PushState = 'off' | 'on' | 'blocked' | 'unsupported' | 'needs-install';

const installed = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function current(): PushState {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    // iPhones only offer notifications to a site once it is on the Home Screen.
    return /iPhone|iPad|iPod/.test(navigator.userAgent) && !installed() ? 'needs-install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && getPref('push') === 'on' ? 'on' : 'off';
}
export const pushState = createStore<PushState>(typeof window === 'undefined' ? 'unsupported' : current());

const bytes = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function request(trip: string, path: string, init?: RequestInit): Promise<Response> {
  const row = await db.trips.get(trip);
  return fetch(`/api/trips/${trip}/push/${path}`, { ...init, headers: { Authorization: `Bearer ${row?.key ?? ''}`, 'Content-Type': 'application/json' } });
}

/** Ask for permission (this must follow a tap) and register this device with the trip. Returns what went wrong, or ''. */
export async function enablePush(trip: string, member: string): Promise<string> {
  try {
    if (current() === 'needs-install') return 'On an iPhone, add the app to the Home Screen first (Share, then Add to Home Screen), open it from there, and switch this on again.';
    if (current() === 'unsupported') return 'This browser cannot show notifications.';
    if ((await Notification.requestPermission()) !== 'granted') {
      pushState.set(current());
      return 'Notifications are blocked for this app. Allow them in the settings for this site, then switch this on again.';
    }
    const key = ((await (await request(trip, 'key')).json()) as { key?: string }).key;
    if (!key) return 'Could not reach the server. Try again when you have internet.';
    const registration = await navigator.serviceWorker.ready;
    const subscription = (await registration.pushManager.getSubscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }));
    const res = await request(trip, 'subscribe', { method: 'POST', body: JSON.stringify({ device: await getDeviceId(), member, endpoint: subscription.endpoint }) });
    if (!res.ok) return 'The server would not register this device for notifications.';
    setPref('push', 'on');
    pushState.set('on');
    return '';
  } catch {
    return 'Notifications could not be switched on. Check you have internet and try again.';
  }
}

export async function disablePush(trip: string): Promise<void> {
  setPref('push', null);
  pushState.set(current());
  try {
    await request(trip, 'unsubscribe', { method: 'POST', body: JSON.stringify({ device: await getDeviceId() }) });
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
  } catch {
    /* offline: the server forgets it the first time a knock bounces */
  }
}

/** Push services change a device's address now and then. Called when the app opens, to keep the server's copy current. */
export async function refreshPush(trip: string, member: string): Promise<void> {
  if (current() !== 'on') return;
  try {
    const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!subscription) return void (await enablePush(trip, member));
    await request(trip, 'subscribe', { method: 'POST', body: JSON.stringify({ device: await getDeviceId(), member, endpoint: subscription.endpoint }) });
  } catch {
    /* tried again next time */
  }
}
