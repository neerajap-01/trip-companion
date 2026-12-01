/**
 * Times in the app are "wall clock + zone": a date (2026-12-07), a time (05:30) and a zone.
 * India and Nepal are 15 minutes apart, which is exactly the kind of difference that causes missed
 * buses if stored carelessly. Any zone in the world can be used; these two have short names of
 * their own because the trip this app was built for crosses between them.
 */
export const ZONES = {
  'Asia/Kolkata': { offsetMin: 330, short: 'IST', label: 'India' },
  'Asia/Kathmandu': { offsetMin: 345, short: 'NPT', label: 'Nepal' },
} as const;
export type Zone = keyof typeof ZONES;
export const DEFAULT_ZONE: Zone = 'Asia/Kathmandu';

const known = (z: unknown): z is Zone => typeof z === 'string' && z in ZONES;
const formatters = new Map<string, Intl.DateTimeFormat | null>();
/** A clock for a zone, made once (they are slow to make). Null for a name the device does not know. */
function clockFor(zone: string): Intl.DateTimeFormat | null {
  let clock = formatters.get(zone);
  if (clock === undefined) {
    try {
      clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      clock = null;
    }
    formatters.set(zone, clock);
  }
  return clock;
}
/** Is this the name of a time zone this device knows? */
export const isZone = (z: unknown): z is string => typeof z === 'string' && (known(z) || !!clockFor(z));

/** Minutes a zone is ahead of UTC at a given moment (zones with summer time differ through the year). */
export function zoneOffsetMin(zone: string, atMs: number = Date.now()): number {
  if (known(zone)) return ZONES[zone].offsetMin; // fixed, and right even where the device's own tables are old
  const clock = clockFor(zone);
  if (!clock) return ZONES[DEFAULT_ZONE].offsetMin;
  const part: Record<string, number> = {};
  for (const p of clock.formatToParts(new Date(atMs))) if (p.type !== 'literal') part[p.type] = Number(p.value);
  const asUtc = Date.UTC(part.year!, part.month! - 1, part.day!, part.hour! % 24, part.minute!);
  return Math.round((asUtc - Math.floor(atMs / 60000) * 60000) / 60000);
}

/** A short name to put beside a time: "NPT", "IST", or for other zones the city, "Singapore". */
export function zoneShort(zone: string): string {
  if (known(zone)) return ZONES[zone].short;
  return zone.split('/').pop()?.replace(/_/g, ' ') || zone;
}
/** How a zone is written out in full: "Nepal time", "India time", "Singapore time". */
export const zoneName = (zone: string): string => `${known(zone) ? ZONES[zone].label : zoneShort(zone)} time`;
/** "UTC+5:45": where a zone sits, for telling two apart in a list. */
export function zoneOffsetLabel(zone: string, atMs: number = Date.now()): string {
  const min = zoneOffsetMin(zone, atMs);
  const abs = Math.abs(min);
  return `UTC${min < 0 ? '−' : '+'}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
}
/** "15 minutes ahead of", "2 hours behind", or '' when two zones show the same time right now. */
export function zoneDifference(zone: string, other: string, atMs: number = Date.now()): string {
  const diff = zoneOffsetMin(zone, atMs) - zoneOffsetMin(other, atMs);
  if (diff === 0) return '';
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const amount = [h ? `${h} ${h === 1 ? 'hour' : 'hours'}` : '', m ? `${m} minutes` : ''].filter(Boolean).join(' ');
  return `${amount} ${diff > 0 ? 'ahead' : 'behind'}`;
}

export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** UTC milliseconds for a wall-clock date + time in a zone. */
export function zonedToUtc(date: string, time: string, zone: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  // The offset depends on the moment, and the moment on the offset: one correction settles it, bar the hour a clock change skips.
  const first = wall - zoneOffsetMin(zone, wall) * 60000;
  return wall - zoneOffsetMin(zone, first) * 60000;
}

/** Wall-clock date and time in a zone for a UTC instant. */
export function utcToZoned(ms: number, zone: string): { date: string; time: string } {
  const shifted = new Date(ms + zoneOffsetMin(zone, ms) * 60000).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function describeDate(date: string): { weekday: string; day: number; month: string } {
  const d = new Date(`${date}T00:00:00Z`);
  return { weekday: WEEKDAYS[d.getUTCDay()]!, day: d.getUTCDate(), month: MONTHS[d.getUTCMonth()]! };
}

/** "5:30 AM" from "05:30". */
export function formatTime(time: string): string {
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}

/** "3 h 20 min" from minutes. */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h === 0 ? `${m} min` : m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}
