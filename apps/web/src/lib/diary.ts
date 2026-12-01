/**
 * A diary of what went wrong or looked odd on this device, so a fault seen on the trail can be
 * worked out afterwards instead of guessed at.
 *
 * - Lines are written on the device first (most faults happen with no internet at all).
 * - They are sent to the server last of everything: only when the trip's changes, voice messages and
 *   photos have all been sent, nobody is on the walkie-talkie, and at most one small piece every few
 *   minutes. A slow connection is never spent on the diary while something that matters is waiting.
 * - A line says what happened, never what anyone wrote or said: no messages, names, keys or codes.
 * - The device keeps only the newest lines; the server keeps them for 30 days.
 */
import { db, type DiaryRow } from './db.ts';
import { describeDevice, DEVICE } from './device.ts';

type Data = Record<string, string | number | boolean | null | undefined>;

const KEEP = 3000;
const PIECE = 300;
const GAP_MS = 5 * 60_000;

let trip = '';
let waiting: DiaryRow[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
/** The same line again and again (a failing retry, say) is counted, not repeated. */
let last: { key: string; row: DiaryRow; times: number } | null = null;

/** Which trip the lines belong to from now on. */
export function setDiaryTrip(id: string | null): void {
  trip = id ?? '';
}

async function flush(): Promise<void> {
  timer = undefined;
  const rows = waiting;
  waiting = [];
  last = null;
  if (rows.length === 0) return;
  try {
    await db.diary.bulkAdd(rows);
    const count = await db.diary.count();
    if (count > KEEP) await db.diary.orderBy('id').limit(count - KEEP).delete();
  } catch {
    /* the diary must never be the thing that breaks */
  }
}

/** Write one line. Cheap and safe to call from anywhere; it never throws and never waits. */
export function note(area: string, event: string, data?: Data): void {
  try {
    const clean: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(data ?? {})) if (v !== undefined) clean[k] = typeof v === 'string' ? v.slice(0, 300) : v;
    const key = `${area}|${event}|${JSON.stringify(clean)}`;
    if (last && last.key === key) {
      last.times += 1;
      last.row.data = { ...clean, times: last.times };
      return;
    }
    const row: DiaryRow = { at: Date.now(), trip, area, event, ...(Object.keys(clean).length ? { data: clean } : {}) };
    last = { key, row, times: 1 };
    waiting.push(row);
    if (waiting.length > 500) waiting.splice(0, 100);
    timer ??= setTimeout(() => void flush(), 2000);
  } catch {
    /* never */
  }
}

const describe = (err: unknown): string => {
  if (err instanceof Error) return `${err.name}: ${err.message}${err.stack ? ` @ ${err.stack.split('\n').slice(1, 4).map((l) => l.trim()).join(' < ')}` : ''}`;
  return String(err);
};

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => note('error', 'uncaught', { message: describe(event.error ?? event.message), at: `${(event.filename ?? '').split('/').pop()}:${event.lineno}` }));
  window.addEventListener('unhandledrejection', (event) => note('error', 'unhandled-promise', { message: describe(event.reason) }));
  window.addEventListener('online', () => note('net', 'online'));
  window.addEventListener('offline', () => note('net', 'offline'));
  document.addEventListener('visibilitychange', () => {
    note('app', document.visibilityState === 'visible' ? 'to-front' : 'to-back');
    if (document.visibilityState !== 'visible') void flush(); // the app may be closed next: keep what there is
  });
  window.addEventListener('pagehide', () => void flush());
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  note('app', 'opened', { kind: DEVICE, device: describeDevice(), installed: standalone, online: navigator.onLine, build: document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.split('/').pop() ?? '' });
}

// ------------------------------------------------------------------ sending, last of everything

let sending = false;
let lastTry = 0;

/**
 * Send one piece of the diary, if and only if nothing more important is waiting. `idle` is asked
 * just before sending: it says whether the trip's own data has all gone and the line is quiet.
 * Returns how many lines were sent.
 */
export async function sendDiary(tripId: string, key: string, device: string, idle: () => Promise<boolean>, force = false): Promise<number> {
  if (sending || !navigator.onLine) return 0;
  if (!force && Date.now() - lastTry < GAP_MS) return 0;
  sending = true;
  try {
    await flush();
    const rows = (await db.diary.orderBy('id').limit(2000).toArray()).filter((r) => r.trip === tripId || r.trip === '').slice(0, PIECE);
    if (rows.length === 0 || !(await idle())) return 0;
    lastTry = Date.now();
    const controller = new AbortController();
    const stop = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`/api/trips/${tripId}/diary`, {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ device, agent: navigator.userAgent.slice(0, 200), lines: rows.map(({ id: _id, trip: _trip, ...line }) => line) }),
      });
      // Refused for good (too large, malformed) is dropped as well, or it would block everything behind it for ever.
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 404 && res.status !== 429)) {
        await db.diary.bulkDelete(rows.map((r) => r.id!));
        return res.ok ? rows.length : 0;
      }
      return 0;
    } finally {
      clearTimeout(stop);
    }
  } catch {
    return 0;
  } finally {
    sending = false;
  }
}
