/**
 * Map downloads that carry on while the person moves around the app.
 *
 * A download used to belong to the screen that started it, and stopped when that screen was left.
 * Here it belongs to the app: start it anywhere, go anywhere, and it keeps going. A small pill on
 * every screen shows it is running.
 *
 * What a web app cannot do is download while it is closed (or, on an iPhone, while it is in the
 * background for long). So: closing the page mid-download asks first where the browser allows a
 * question; and whatever happens, what has arrived is kept, and the download picks up from there by
 * itself the next time the app is open with a connection.
 */
import { useSyncExternalStore } from 'react';
import { downloadFile, downloadPack, MAP_PACK, type PackInfo } from './mapPack.ts';
import { createStore, getPref, setPref } from './prefs.ts';
import { note } from './diary.ts';

export interface Download {
  title: string;
  received: number;
  total: number;
  /** Running now. False once it has stopped with `error`. */
  active: boolean;
  error: string;
}

const state = createStore<Record<string, Download>>({});
const aborts = new Map<string, AbortController>();
/** What was asked for and has not finished, so it can be picked up again: on this run, and after the app is reopened. */
const wanted = new Map<string, { trip: string; key: string; pack: PackInfo; title: string }>();
const remember = () => setPref('downloads', JSON.stringify([...wanted.values()].map((w) => ({ trip: w.trip, pack: w.pack, title: w.title }))));

const set = (name: string, next: Download | null) =>
  state.set((all) => {
    const copy = { ...all };
    if (next) copy[name] = next;
    else delete copy[name];
    return copy;
  });

export function startDownload(trip: string, key: string, pack: PackInfo, title: string): void {
  if (state.get()[pack.name]?.active) return;
  const controller = new AbortController();
  aborts.set(pack.name, controller);
  wanted.set(pack.name, { trip, key, pack, title });
  remember();
  set(pack.name, { title, received: 0, total: pack.bytes, active: true, error: '' });
  const onProgress = (p: { received: number; total: number }) => state.get()[pack.name]?.active && set(pack.name, { title, received: p.received, total: p.total, active: true, error: '' });
  void (async () => {
    try {
      await navigator.storage?.persist?.();
      if (pack.name === MAP_PACK.name) await downloadPack(trip, key, onProgress, controller.signal);
      else await downloadFile(trip, key, pack, onProgress, controller.signal);
      wanted.delete(pack.name);
      remember();
      set(pack.name, null);
    } catch (err) {
      if (controller.signal.aborted) return; // paused by the person: cleared by pauseDownload
      const why = navigator.onLine ? (err instanceof Error ? err.message : 'The download stopped.') : 'The connection dropped. What has arrived is kept, and it carries on by itself when you are back online.';
      note('maps', 'download-stopped', { map: pack.name, online: navigator.onLine });
      set(pack.name, { ...(state.get()[pack.name] ?? { title, received: 0, total: pack.bytes }), active: false, error: why });
    }
  })();
}

/** Stop a download for now. What has arrived stays, and "Carry on" picks it up. */
export function pauseDownload(name: string): void {
  aborts.get(name)?.abort();
  wanted.delete(name);
  remember();
  set(name, null);
}

export const useDownloads = () => useSyncExternalStore(state.subscribe, state.get);
export const downloadsRunning = () => Object.values(state.get()).some((d) => d.active);

/** Start again whatever stopped for want of a connection. */
function resume(): void {
  if (!navigator.onLine || document.visibilityState !== 'visible') return;
  for (const [name, w] of wanted) if (!state.get()[name]?.active) startDownload(w.trip, w.key, w.pack, w.title);
}

/**
 * Downloads that were cut short by the app being closed: picked up when the app is next open.
 * Called once the trip (and its key) is known.
 */
export function resumeDownloadsFor(trip: string, key: string): void {
  try {
    const left = JSON.parse(getPref('downloads') ?? '[]') as { trip: string; pack: PackInfo; title: string }[];
    for (const item of left) if (item.trip === trip && item.pack?.name && !wanted.has(item.pack.name)) wanted.set(item.pack.name, { trip, key, pack: item.pack, title: item.title });
  } catch {
    /* nothing remembered */
  }
  resume();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', resume);
  // Where the browser allows a question on closing (computers, and Android for a tab), ask before a download is cut short.
  window.addEventListener('beforeunload', (event) => {
    if (!downloadsRunning()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}
