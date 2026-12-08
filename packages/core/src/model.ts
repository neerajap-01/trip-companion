/**
 * Typed views over entities. Ops carry loose JSON (other phones may run older or newer versions),
 * so every reader tolerates missing or odd fields and never throws.
 */
import type { AmsLevel } from './ams.ts';
import type { Hlc } from './hlc.ts';
import type { Currency, Split } from './money.ts';
import { CURRENCIES, NPR_PER_INR_PEG, SPLIT_MODES } from './money.ts';
import type { Entity, Json } from './ops.ts';
import { DEFAULT_ZONE, isDate, isTime } from './time.ts';

export const TYPES = {
  trip: 'trip',
  member: 'member',
  expense: 'expense',
  transfer: 'transfer',
  stop: 'stop',
  choice: 'choice',
  task: 'task',
  checkin: 'checkin',
  contact: 'contact',
  presence: 'presence',
  message: 'message',
  alert: 'alert',
  chatread: 'chatread',
  track: 'track',
  route: 'route',
  trackpart: 'trackpart',
  device: 'device',
  seen: 'seen',
  meet: 'meet',
  budget: 'budget',
  nudge: 'nudge',
  doc: 'doc',
  goal: 'goal',
} as const;

/** The trip's one meeting point lives in an entity with this id: setting a new one replaces the old. */
export const MEET_EID = 'meet';

/** The group's goal for the day lives in one entity with this id: setting a new one replaces the old. */
export const GOAL_EID = 'goal';

/** The trip's settings live in one entity with this id. */
export const TRIP_EID = 'trip';

const str = (v: Json | undefined, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: Json | undefined, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const optNum = (v: Json | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = (v: Json | undefined): boolean => v === true;
const strList = (v: Json | undefined): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const oneOf = <T extends string>(v: Json | undefined, options: readonly T[], fallback: T): T =>
  typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : fallback;
const currency = (v: Json | undefined): Currency => (typeof v === 'string' && v in CURRENCIES ? (v as Currency) : 'NPR');

interface Base {
  id: string;
  created: Hlc;
  updated: Hlc;
  author: string;
}
const base = (e: Entity): Base => ({ id: e.eid, created: e.created, updated: e.updated, author: e.author });

// ---------------------------------------------------------------- trip

export interface Trip extends Base {
  name: string;
  startDate: string;
  endDate: string;
  baseCurrency: Currency;
  /** Base-currency units per 1 unit of each currency (the trip's current default rates). */
  rates: Record<Currency, number>;
  kittyHolder: string;
  /** Budget per person for the whole trip, in base minor units; 0 = none. */
  budgetPerPerson: number;
  /** What one person expects to spend per day on the trail, in NPR minor units; 0 = not set. */
  trailDaily: number;
  /** The route the group has chosen to walk: a built-in route's id, a saved route's id, or '' for none yet. */
  route: string;
  /** Spare cash to carry on top of the estimate, as a percentage. */
  cashBufferPct: number;
  /** The currency the group plans its budget in. */
  budgetCurrency: Currency;
}

export const DEFAULT_RATES: Record<Currency, number> = { INR: 1, NPR: 1 / NPR_PER_INR_PEG, USD: 89 };

export function readTrip(e: Entity | undefined): Trip | null {
  if (!e || e.deleted) return null;
  const f = e.fields;
  const rates = { ...DEFAULT_RATES };
  if (typeof f.rates === 'object' && f.rates !== null && !Array.isArray(f.rates)) {
    for (const c of Object.keys(CURRENCIES) as Currency[]) {
      const r = (f.rates as Record<string, Json>)[c];
      if (typeof r === 'number' && r > 0 && Number.isFinite(r)) rates[c] = r;
    }
  }
  const baseCurrency = typeof f.baseCurrency === 'string' && f.baseCurrency in CURRENCIES ? (f.baseCurrency as Currency) : 'INR';
  rates[baseCurrency] = 1;
  return {
    ...base(e),
    name: str(f.name, 'Trip'),
    startDate: isDate(f.startDate) ? f.startDate : '',
    endDate: isDate(f.endDate) ? f.endDate : '',
    baseCurrency,
    rates,
    kittyHolder: str(f.kittyHolder),
    budgetPerPerson: Math.max(0, num(f.budgetPerPerson)),
    trailDaily: Math.max(0, num(f.trailDaily)),
    route: str(f.route),
    cashBufferPct: Math.min(200, Math.max(0, num(f.cashBufferPct, 25))),
    budgetCurrency: typeof f.budgetCurrency === 'string' && f.budgetCurrency in CURRENCIES ? (f.budgetCurrency as Currency) : baseCurrency,
  };
}

// ---------------------------------------------------------------- member

export const MEMBER_COLORS = ['ember', 'glacier', 'moss', 'plum', 'gold', 'slate'] as const;
export type MemberColor = (typeof MEMBER_COLORS)[number];
export const BLOOD_GROUPS = ['A+', 'A−', 'B+', 'B−', 'AB+', 'AB−', 'O+', 'O−'] as const;

export interface Member extends Base {
  /**
   * The sign-in code, if this person has set one: asked for when someone picks their name on a device
   * that is not yet signed in as them. Only a scrambled form is kept, never the digits. Empty = no code.
   */
  pinSalt: string;
  pinHash: string;
  name: string;
  color: MemberColor;
  /** Which illustration is their picture ('' = one is chosen for them from their id). */
  avatar: string;
  /** Their own photo, if they chose one: a small square JPEG written out as text ('' = none). Shown when `avatar` is 'photo'. */
  photo: string;
  /**
   * A moving picture of themselves: the stored file's hash of a small looping GIF ('' = none). Shown on the
   * map and in their profile when `avatar` is 'photo'; everywhere else, and until the file arrives, `photo` shows.
   */
  clip: string;
  phone: string;
  nationality: string;
  /** Date of birth, YYYY-MM-DD, or ''. */
  dob: string;
  bloodGroup: string;
  /** Allergies, medicines, conditions a rescuer should know. */
  medical: string;
  emergencyName: string;
  emergencyPhone: string;
  emergencyRelation: string;
  /** A second person at home, optional. */
  emergency2Name: string;
  emergency2Phone: string;
  emergency2Relation: string;
  insurer: string;
  policyNo: string;
  insurerPhone: string;
  /**
   * Taken off the trip by the owner. Unlike `deleted`, the person is still read, so their name keeps
   * showing on old expenses, messages and history; they are only left out wherever the current group is
   * listed or chosen. Set back to false to bring them back (undo, or joining again as the same person).
   */
  removed: boolean;
}

/** The people in the group now: everyone except those the owner has removed. */
export const activeMembers = <T extends Pick<Member, 'removed'>>(members: readonly T[]): T[] => members.filter((m) => !m.removed);

export function readMember(e: Entity): Member | null {
  if (e.deleted) return null;
  const f = e.fields;
  const name = str(f.name).trim();
  if (!name) return null;
  return {
    ...base(e),
    name,
    color: oneOf(f.color, MEMBER_COLORS, 'ember'),
    avatar: str(f.avatar),
    photo: /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{100,60000}$/.test(str(f.photo)) ? str(f.photo) : '',
    clip: /^[0-9a-f]{64}$/.test(str(f.clip)) ? str(f.clip) : '',
    phone: str(f.phone),
    nationality: str(f.nationality),
    dob: isDate(f.dob) ? f.dob : '',
    bloodGroup: str(f.bloodGroup),
    medical: str(f.medical),
    emergencyName: str(f.emergencyName),
    emergencyPhone: str(f.emergencyPhone),
    emergencyRelation: str(f.emergencyRelation),
    emergency2Name: str(f.emergency2Name),
    emergency2Phone: str(f.emergency2Phone),
    emergency2Relation: str(f.emergency2Relation),
    pinSalt: str(f.pinSalt),
    pinHash: str(f.pinHash),
    insurer: str(f.insurer),
    policyNo: str(f.policyNo),
    insurerPhone: str(f.insurerPhone),
    removed: bool(f.removed),
  };
}

// ---------------------------------------------------------------- money

export const CATEGORIES = ['food', 'stay', 'transport', 'permits', 'activities', 'utilities', 'gear', 'data', 'tips', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Expense extends Base {
  title: string;
  /** Minor units of `currency`. */
  amount: number;
  currency: Currency;
  /** Rate saved with this expense: base units per 1 unit of `currency`. */
  toBase: number;
  /** True when someone set this expense's rate by hand, rather than taking the trip's rate of the day. */
  rateFixed: boolean;
  /** Member id, or 'kitty'. When several people paid, this is the one who paid most (older app versions read only this). */
  paidBy: string;
  /** When several people paid: what each put in, minor units of `currency`. Empty for a single payer. */
  payers: Record<string, number>;
  split: Split;
  category: Category;
  /** Local date and time the money was spent, in `zone`. */
  date: string;
  time: string;
  zone: string;
  note: string;
  stopId: string;
  /** A photo of the receipt: the stored file's hash ('' = none). */
  receipt: string;
  /** Which part of the budget this counts towards: a budget item's id ('' = none in particular). */
  budget: string;
}

function readAmounts(v: Json | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
    for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isSafeInteger(n) && n > 0) out[k] = n;
  }
  return out;
}

function readSplit(v: Json | undefined): Split {
  const s = typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {};
  const parts: Record<string, number> = {};
  if (typeof s.parts === 'object' && s.parts !== null && !Array.isArray(s.parts)) {
    for (const [k, n] of Object.entries(s.parts)) if (typeof n === 'number' && n >= 0 && Number.isFinite(n)) parts[k] = n;
  }
  return { mode: oneOf(s.mode, SPLIT_MODES, 'equal'), among: strList(s.among), parts };
}

export function readExpense(e: Entity): Expense | null {
  if (e.deleted) return null;
  const f = e.fields;
  const amount = num(f.amount);
  const toBase = num(f.toBase);
  if (!Number.isSafeInteger(amount) || amount <= 0 || toBase <= 0 || !isDate(f.date)) return null;
  return {
    ...base(e),
    title: str(f.title).trim() || 'Expense',
    amount,
    currency: currency(f.currency),
    toBase,
    rateFixed: bool(f.rateFixed),
    paidBy: str(f.paidBy),
    payers: readAmounts(f.payers),
    split: readSplit(f.split),
    category: oneOf(f.category, CATEGORIES, 'other'),
    date: f.date,
    time: isTime(f.time) ? f.time : '12:00',
    zone: str(f.zone, DEFAULT_ZONE),
    note: str(f.note),
    stopId: str(f.stopId),
    receipt: str(f.receipt),
    budget: str(f.budget),
  };
}

export interface Transfer extends Base {
  from: string;
  to: string;
  amount: number;
  currency: Currency;
  toBase: number;
  /** 'settle' = one person paying another back; 'kitty' = money into or out of the shared pool. */
  kind: 'settle' | 'kitty';
  date: string;
  note: string;
}

export function readTransfer(e: Entity): Transfer | null {
  if (e.deleted) return null;
  const f = e.fields;
  const amount = num(f.amount);
  const toBase = num(f.toBase);
  const from = str(f.from);
  const to = str(f.to);
  if (!Number.isSafeInteger(amount) || amount <= 0 || toBase <= 0 || !from || !to || from === to || !isDate(f.date)) return null;
  return {
    ...base(e),
    from,
    to,
    amount,
    currency: currency(f.currency),
    toBase,
    kind: oneOf(f.kind, ['settle', 'kitty'] as const, 'settle'),
    date: f.date,
    note: str(f.note),
  };
}

// ---------------------------------------------------------------- itinerary

/** 'note' is something to remember for a day (a phone number, a booking, a link) rather than somewhere to go. */
export const STOP_KINDS = ['trek', 'transport', 'stay', 'activity', 'food', 'sight', 'rest', 'other', 'note'] as const;
export type StopKind = (typeof STOP_KINDS)[number];
export const STOP_STATUSES = ['idea', 'tentative', 'booked', 'done'] as const;
export type StopStatus = (typeof STOP_STATUSES)[number];
export const TRANSPORT_MODES = ['flight', 'bus', 'jeep', 'taxi', 'walk', 'other'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export interface Leg {
  from: string;
  to: string;
  /** Wall-clock times with their own zones: a flight can leave in one zone and land in another. */
  dep: string;
  depZone: string;
  arr: string;
  arrZone: string;
  note: string;
}

export interface Stop extends Base {
  /**
   * Set on a personal plan: the member it belongs to. Only that person's app shows it. It is still
   * saved and synced with the trip like any other plan, so it is hidden from the others, not secret.
   * Chosen when the plan is created and not changed afterwards. Empty for a plan the group shares.
   */
  owner: string;
  /** Local calendar date of the stop. */
  date: string;
  /** Position within the day (fractional key). */
  order: string;
  kind: StopKind;
  title: string;
  /** Free-text endpoints, e.g. "Chhomrong" → "Bamboo". `to` alone is used for stays and activities. */
  from: string;
  to: string;
  /** Ids into the bundled place data, when known, for map position and verified altitude. */
  fromPlace: string;
  toPlace: string;
  start: string;
  end: string;
  zone: string;
  status: StopStatus;
  mode: TransportMode;
  legs: Leg[];
  notes: string;
  /** Altitude at the end of this stop in metres, if known. */
  ele?: number;
  lat?: number;
  lon?: number;
  /** True for the stop where the group sleeps that night. */
  overnight: boolean;
  /** Stops sharing an `altGroup` are alternatives (Plan A / Plan B); `altLabel` says which. */
  altGroup: string;
  altLabel: string;
  /** A decision to make on the spot, shown as a prompt card, e.g. "At MBC: continue to ABC?". */
  decision: string;
  booking: string;
  contact: string;
  /** Photos kept with this entry: the stored files' hashes, oldest first. */
  photos: string[];
  /** Web links kept with this entry, each with the page's title and site as they were when it was added. */
  links: StopLink[];
}

export interface StopLink {
  url: string;
  title: string;
  site: string;
}
export const MAX_STOP_PHOTOS = 6;
export const MAX_STOP_LINKS = 8;
function readLinks(v: Json | undefined): StopLink[] {
  if (!Array.isArray(v)) return [];
  const out: StopLink[] = [];
  for (const item of v) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const url = str(item.url);
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) continue;
    out.push({ url, title: str(item.title).slice(0, 200), site: str(item.site).slice(0, 80) });
  }
  return out.slice(0, MAX_STOP_LINKS);
}

function readLegs(v: Json | undefined): Leg[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    return [
      {
        from: str(raw.from),
        to: str(raw.to),
        dep: isTime(raw.dep) ? raw.dep : '',
        depZone: str(raw.depZone, DEFAULT_ZONE),
        arr: isTime(raw.arr) ? raw.arr : '',
        arrZone: str(raw.arrZone, DEFAULT_ZONE),
        note: str(raw.note),
      },
    ];
  });
}

export function readStop(e: Entity): Stop | null {
  if (e.deleted) return null;
  const f = e.fields;
  if (!isDate(f.date)) return null;
  return {
    ...base(e),
    owner: str(f.owner),
    date: f.date,
    order: str(f.order, 'V'),
    kind: oneOf(f.kind, STOP_KINDS, 'other'),
    title: str(f.title).trim(),
    from: str(f.from),
    to: str(f.to),
    fromPlace: str(f.fromPlace),
    toPlace: str(f.toPlace),
    start: isTime(f.start) ? f.start : '',
    end: isTime(f.end) ? f.end : '',
    zone: str(f.zone, DEFAULT_ZONE),
    status: oneOf(f.status, STOP_STATUSES, 'idea'),
    mode: oneOf(f.mode, TRANSPORT_MODES, 'other'),
    legs: readLegs(f.legs),
    notes: str(f.notes),
    ele: optNum(f.ele),
    lat: optNum(f.lat),
    lon: optNum(f.lon),
    overnight: bool(f.overnight),
    altGroup: str(f.altGroup),
    altLabel: str(f.altLabel),
    decision: str(f.decision),
    booking: str(f.booking),
    contact: str(f.contact),
    photos: strList(f.photos).filter((h) => /^[0-9a-f]{64}$/.test(h)).slice(0, MAX_STOP_PHOTOS),
    links: readLinks(f.links),
  };
}

/** Which alternative is currently chosen for an `altGroup` (entity id = the group id). */
export interface Choice extends Base {
  chosen: string;
}
export function readChoice(e: Entity): Choice | null {
  return e.deleted ? null : { ...base(e), chosen: str(e.fields.chosen, 'A') };
}

export const TASK_LISTS = ['todo', 'packing', 'documents'] as const;
export type TaskList = (typeof TASK_LISTS)[number];

export interface Task extends Base {
  title: string;
  done: boolean;
  doneBy: string;
  list: TaskList;
  /** Set when the task belongs to a stop ("book room" on the Kathmandu night). */
  stopId: string;
  assignee: string;
  order: string;
}
export function readTask(e: Entity): Task | null {
  if (e.deleted) return null;
  const f = e.fields;
  const title = str(f.title).trim();
  if (!title) return null;
  return {
    ...base(e),
    title,
    done: bool(f.done),
    doneBy: str(f.doneBy),
    list: oneOf(f.list, TASK_LISTS, 'todo'),
    stopId: str(f.stopId),
    assignee: str(f.assignee),
    order: str(f.order, 'V'),
  };
}

// ---------------------------------------------------------------- health & safety

export interface Checkin extends Base {
  member: string;
  date: string;
  time: string;
  zone: string;
  headache: number;
  gi: number;
  fatigue: number;
  dizzy: number;
  flags: string[];
  /** Resting heart rate, counted by hand. */
  heartRate?: number;
  ele?: number;
  place: string;
  note: string;
}
export function readCheckin(e: Entity): Checkin | null {
  if (e.deleted) return null;
  const f = e.fields;
  const member = str(f.member);
  if (!member || !isDate(f.date)) return null;
  return {
    ...base(e),
    member,
    date: f.date,
    time: isTime(f.time) ? f.time : '',
    zone: str(f.zone, DEFAULT_ZONE),
    headache: num(f.headache),
    gi: num(f.gi),
    fatigue: num(f.fatigue),
    dizzy: num(f.dizzy),
    flags: strList(f.flags),
    heartRate: optNum(f.heartRate),
    ele: optNum(f.ele),
    place: str(f.place),
    note: str(f.note),
  };
}
export type { AmsLevel };

export const CONTACT_KINDS = ['personal', 'emergency', 'medical', 'embassy', 'rescue', 'insurance', 'stay', 'transport', 'other'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export interface Contact extends Base {
  name: string;
  /** As people read it out: may hold several numbers separated by " / ". */
  phone: string;
  /** The same numbers in full international form, for dialling from any SIM. Same order, separated by "/". */
  dial: string;
  kind: ContactKind;
  /** What to call them for, in a few words. */
  note: string;
  /** Where the number was checked, and when. Empty for numbers the group typed in themselves. */
  source: string;
  checked: string;
  order: string;
}
export function readContact(e: Entity): Contact | null {
  if (e.deleted) return null;
  const f = e.fields;
  const name = str(f.name).trim();
  const phone = str(f.phone).trim();
  if (!name || !phone) return null;
  return {
    ...base(e),
    name,
    phone,
    dial: str(f.dial),
    kind: oneOf(f.kind, CONTACT_KINDS, 'other'),
    note: str(f.note),
    source: str(f.source),
    checked: str(f.checked),
    order: str(f.order, 'V'),
  };
}

// ---------------------------------------------------------------- group: where people are, and what they say

/** A member's last shared position. One per member (the entity id is the member id), overwritten as they move. */
export interface Presence extends Base {
  lat: number;
  lon: number;
  /** Accuracy in metres, as the phone reported it. */
  accuracy: number;
  altitude?: number;
  /** When the phone took the fix (ms since epoch). */
  at: number;
}
export function readPresence(e: Entity): Presence | null {
  if (e.deleted) return null;
  const f = e.fields;
  const lat = optNum(f.lat);
  const lon = optNum(f.lon);
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { ...base(e), lat, lon, accuracy: num(f.accuracy), altitude: optNum(f.altitude), at: num(f.at) };
}

/** A chat message or a voice clip, to the whole group. */
export interface Message extends Base {
  member: string;
  text: string;
  /** For a voice clip: the stored file's hash, its type and length. */
  audio: string;
  mime: string;
  durationMs: number;
  at: number;
  /** For a shared position. */
  lat?: number;
  lon?: number;
}
export function readMessage(e: Entity): Message | null {
  if (e.deleted) return null;
  const f = e.fields;
  const member = str(f.member);
  const text = str(f.text);
  const audio = str(f.audio);
  if (!member || (!text && !audio)) return null;
  return { ...base(e), member, text, audio, mime: str(f.mime), durationMs: Math.max(0, num(f.durationMs)), at: num(f.at), lat: optNum(f.lat), lon: optNum(f.lon) };
}

/**
 * Someone used an emergency signal (whistle or light) on their phone. It is stored and synced like
 * everything else, so the others learn of it even if they only connect hours later.
 */
export const ALERT_KINDS = ['where', 'come', 'help', 'distress', 'continuous', 'sos_light', 'blink', 'sos'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
/** Signals that mean "I need help", as opposed to "where are you?" or "come to me". */
export const URGENT_ALERTS: readonly AlertKind[] = ['help', 'distress', 'continuous', 'sos_light', 'sos'];

export interface Alert extends Base {
  member: string;
  kind: AlertKind;
  at: number;
  /** Where their phone was, if known, and when that position was taken (it can be older than the signal). */
  lat?: number;
  lon?: number;
  posAt: number;
  /**
   * When the others should start being told. A short delay after the signal gives the sender time to
   * say "false alarm" first. 0 on alerts from older versions, which notify at once.
   */
  notifyAt: number;
  /** True if the sender called it off before anyone was told. Such alerts are never shown to the others. */
  cancelled: boolean;
  /** Set when the person who signalled says they are all right. */
  resolvedAt: number;
  /** What happened, in the sender's words (SOS only; may be empty). */
  note: string;
  /** Member id → when they tapped "I have seen this". */
  seen: Record<string, number>;
}
export function readAlert(e: Entity): Alert | null {
  if (e.deleted) return null;
  const f = e.fields;
  const member = str(f.member);
  if (!member || !num(f.at)) return null;
  const seen: Record<string, number> = {};
  // Each acknowledgement is its own field ("seen_<member>"), so two people acknowledging at once both count.
  for (const [key, value] of Object.entries(f)) if (key.startsWith('seen_') && typeof value === 'number') seen[key.slice(5)] = value;
  return { ...base(e), member, kind: oneOf(f.kind, ALERT_KINDS, 'help'), at: num(f.at), lat: optNum(f.lat), lon: optNum(f.lon), posAt: num(f.posAt), notifyAt: num(f.notifyAt), cancelled: bool(f.cancelled), resolvedAt: num(f.resolvedAt), note: str(f.note), seen };
}

/** Read every live entity of a kind, dropping anything unreadable. */
export function readAll<T>(entities: readonly Entity[], reader: (e: Entity) => T | null): T[] {
  const out: T[] = [];
  for (const e of entities) {
    const item = reader(e);
    if (item) out.push(item);
  }
  return out;
}

// ---------------------------------------------------------------- recorded paths

/** A path someone walked, recorded by their phone's GPS between pressing Start and Stop. */
export interface Track extends Base {
  member: string;
  startedAt: number;
  /** 0 while it is still being recorded. */
  endedAt: number;
  distanceM: number;
  ascentM: number;
  /** How long the recording was paused in all: left out of the walk's time. */
  pausedMs: number;
  /** When it was paused, if it is paused now; else 0. */
  pausedAt: number;
}
export function readTrack(e: Entity): Track | null {
  if (e.deleted) return null;
  const f = e.fields;
  const member = str(f.member);
  if (!member || !num(f.startedAt)) return null;
  return { ...base(e), member, startedAt: num(f.startedAt), endedAt: num(f.endedAt), distanceM: Math.max(0, num(f.distanceM)), ascentM: Math.max(0, num(f.ascentM)), pausedMs: Math.max(0, num(f.pausedMs)), pausedAt: Math.max(0, num(f.pausedAt)) };
}

/** One point of a path: longitude, latitude, height in metres (null if the phone did not know) and the time. */
export type TrackPoint = [lon: number, lat: number, ele: number | null, at: number];
/** A path is saved a stretch at a time, so a long walk is never one huge change and survives the app closing midway. */
export interface TrackPart extends Base {
  track: string;
  n: number;
  points: TrackPoint[];
  /** True for a stretch that was filled in along the trail, not read from the GPS. */
  est: boolean;
}
export function readTrackPart(e: Entity): TrackPart | null {
  if (e.deleted) return null;
  const f = e.fields;
  const track = str(f.track);
  if (!track || !Array.isArray(f.pts)) return null;
  const points: TrackPoint[] = [];
  for (const p of f.pts) {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') continue;
    points.push([p[0], p[1], typeof p[2] === 'number' ? p[2] : null, typeof p[3] === 'number' ? p[3] : 0]);
  }
  return { ...base(e), track, n: num(f.n), points, est: f.est === true };
}

// ---------------------------------------------------------------- routes

/** A named place along a route. */
export interface RouteStop {
  name: string;
  lat: number;
  lon: number;
}
/** A route someone added to the trip (from a file, a map link or a recorded walk), for the group to choose from. */
export interface Route extends Base {
  name: string;
  /** Where it came from: 'file', 'link' or 'walk'. */
  source: string;
  /** Who added it. */
  member: string;
  line: [number, number][];
  stops: RouteStop[];
  distanceM: number;
}
export function readRoute(e: Entity): Route | null {
  if (e.deleted) return null;
  const f = e.fields;
  const name = str(f.name).trim();
  if (!name || !Array.isArray(f.line)) return null;
  const line: [number, number][] = [];
  for (const p of f.line) if (Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number') line.push([p[0], p[1]]);
  const stops: RouteStop[] = [];
  if (Array.isArray(f.stops)) {
    for (const st of f.stops) {
      if (typeof st !== 'object' || st === null || Array.isArray(st)) continue;
      const lat = st.lat;
      const lon = st.lon;
      if (typeof lat === 'number' && typeof lon === 'number') stops.push({ name: str(st.name), lat, lon });
    }
  }
  if (line.length < 2 && stops.length < 2) return null;
  return { ...base(e), name, source: str(f.source, 'file'), member: str(f.member), line, stops, distanceM: Math.max(0, num(f.distanceM)) };
}

/**
 * One phone, tablet or computer that has joined the trip. Each publishes the fingerprint of the
 * certificate it uses for direct (nearby) links, so the others can recognise it later with no
 * internet: a short typed code then only has to say where it is on the network, not who it is.
 */
export interface DeviceInfo {
  /** The device's own id (the entity id). */
  id: string;
  member: string;
  /** SHA-256 fingerprint of its certificate, as in a connection description ("AB:CD:…"). */
  fingerprint: string;
  /** "phone", "tablet", "computer" or "TV", for telling one person's devices apart. */
  kind: string;
  /** What it is and how the app is opened there, such as "iPhone, installed app" or "Mac, Chrome". Empty for entries from before this was recorded. */
  label: string;
  /** When the app was last opened there (to the day), in milliseconds. 0 if not known. */
  seen: number;
}
export function readDevice(e: Entity): DeviceInfo | null {
  if (e.deleted) return null;
  const f = e.fields;
  const fingerprint = str(f.fingerprint);
  const member = str(f.member);
  if (!member || !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint)) return null;
  return { id: e.eid, member, fingerprint, kind: str(f.kind, 'phone'), label: str(f.label), seen: typeof f.seen === 'number' ? f.seen : 0 };
}

/**
 * When a person's phone last had the app open, and how much battery it had. Written every so often
 * by their own phone; one per person (the entity id is their member id).
 */
export interface Seen extends Base {
  /** When the phone last said "I am here" (ms since epoch). */
  at: number;
  /** Battery, 0 to 100, where the phone will say (iPhones do not). */
  battery?: number;
  charging: boolean;
}
export function readSeen(e: Entity): Seen | null {
  if (e.deleted) return null;
  const at = num(e.fields.at);
  if (at <= 0) return null;
  const battery = optNum(e.fields.battery);
  return { ...base(e), at, battery: battery !== undefined && battery >= 0 && battery <= 100 ? Math.round(battery) : undefined, charging: e.fields.charging === true };
}

/** A spot one person has marked for the group to gather at. */
export interface Meet extends Base {
  lat: number;
  lon: number;
  /** Member id of who set it. */
  member: string;
  at: number;
  /** True once someone has removed it. */
  cleared: boolean;
}
export function readMeet(e: Entity): Meet | null {
  if (e.deleted) return null;
  const lat = optNum(e.fields.lat);
  const lon = optNum(e.fields.lon);
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { ...base(e), lat, lon, member: str(e.fields.member), at: num(e.fields.at), cleared: e.fields.cleared === true };
}

/**
 * Where the group means to walk to today, when that is not what the plan says (or the plan says nothing).
 * It is for one date only, and leaves the plan as it is.
 */
export interface Goal extends Base {
  /** The day it is for, YYYY-MM-DD. */
  date: string;
  name: string;
  lat: number;
  lon: number;
  /** Where the day's walk set off from, when the phone that set the goal could tell. */
  start: { name: string; lat: number; lon: number } | null;
  /** Member id of who set it. */
  member: string;
  at: number;
  /** True once someone has removed it. */
  cleared: boolean;
}
export function readGoal(e: Entity): Goal | null {
  if (e.deleted) return null;
  const lat = optNum(e.fields.lat);
  const lon = optNum(e.fields.lon);
  const date = str(e.fields.date);
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !isDate(date)) return null;
  const startLat = optNum(e.fields.startLat);
  const startLon = optNum(e.fields.startLon);
  const start = startLat !== undefined && startLon !== undefined && Math.abs(startLat) <= 90 && Math.abs(startLon) <= 180 ? { name: str(e.fields.startName), lat: startLat, lon: startLon } : null;
  return { ...base(e), date, name: str(e.fields.name).trim() || 'Goal', lat, lon, start, member: str(e.fields.member), at: num(e.fields.at), cleared: e.fields.cleared === true };
}

/**
 * One line of the group's budget: something they plan to spend on ("Trekking", "Bungee jumping"),
 * and how much one person means to spend on it, in the trip's budget currency.
 */
export interface BudgetItem extends Base {
  name: string;
  /** For one person, minor units of the trip's budget currency. */
  amount: number;
  order: number;
}
export function readBudgetItem(e: Entity): BudgetItem | null {
  if (e.deleted) return null;
  const name = str(e.fields.name).trim();
  const amount = num(e.fields.amount);
  if (!name || !Number.isSafeInteger(amount) || amount <= 0) return null;
  return { ...base(e), name, amount, order: num(e.fields.order) };
}

/**
 * A nudge: one person asking for another's attention ("look at your phone"). There is one per pair
 * of people (the entity id is "<from>-<to>"); nudging again moves its time forward.
 */
export interface Nudge extends Base {
  from: string;
  to: string;
  at: number;
}
export function readNudge(e: Entity): Nudge | null {
  if (e.deleted) return null;
  const from = str(e.fields.from);
  const to = str(e.fields.to);
  const at = num(e.fields.at);
  return from && to && at > 0 ? { ...base(e), from, to, at } : null;
}

// ---------------------------------------------------------------- attached documents

export const DOC_KINDS = ['permit', 'id', 'passport', 'visa', 'boarding', 'ticket', 'insurance', 'booking', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];
/** Front and back of a card, or a few pages of a booking: more than this is not one document. */
export const MAX_DOC_FILES = 6;

/** One page of a document: a stored file (a photo or a PDF) and what it was called. */
export interface DocFile {
  hash: string;
  name: string;
  type: string;
  size: number;
}

/**
 * A document someone shared with the whole group (a permit, a boarding pass). Documents kept to one
 * phone ("Only me") are never written here: they would sync to everyone. They live on that phone alone.
 */
export interface TripDoc extends Base {
  title: string;
  kind: DocKind;
  /** Whose document it is: the member who attached it. Only they can change or delete it. */
  member: string;
  files: DocFile[];
  note: string;
  /**
   * The item on the Documents list it is attached to (a passport scan on "Passport"). '' for a document
   * attached before files went on items: those are shown together at the bottom of the list.
   */
  taskId: string;
}

/** An entity id another entity points to. Anything else counts as none (''). */
const ref = (v: Json | undefined): string => (typeof v === 'string' && /^[0-9a-z_.-]{1,64}$/.test(v) ? v : '');

export function readDocFiles(v: Json | undefined): DocFile[] {
  if (!Array.isArray(v)) return [];
  const out: DocFile[] = [];
  for (const item of v) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const hash = str(item.hash);
    if (!/^[0-9a-f]{64}$/.test(hash) || out.some((f) => f.hash === hash)) continue;
    out.push({ hash, name: str(item.name).slice(0, 200), type: str(item.type).slice(0, 100), size: Math.max(0, num(item.size)) });
  }
  return out.slice(0, MAX_DOC_FILES);
}

export function readDoc(e: Entity): TripDoc | null {
  if (e.deleted) return null;
  const f = e.fields;
  const member = str(f.member);
  const files = readDocFiles(f.files);
  if (!member || files.length === 0) return null;
  return { ...base(e), title: str(f.title).trim() || 'Document', kind: oneOf(f.kind, DOC_KINDS, 'other'), member, files, note: str(f.note), taskId: ref(f.taskId) };
}
