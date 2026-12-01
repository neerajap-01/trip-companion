import { CURRENCIES, describeDate, formatMoney, formatTime, isDate, isTime, KITTY, TYPES, type Currency, type Json, type LogEntry } from '@trek/core';
import { KIND_LABEL, MODE_LABEL, STATUS_LABEL } from '@/features/itinerary/data.ts';
import { CATEGORY_LABEL, rateSentence } from '@/features/money/data.ts';

export type Scope = 'money' | 'plan';

/** Which kinds of thing each log reads. */
export const SCOPE_TYPES: Record<Scope, string[]> = {
  money: [TYPES.expense, TYPES.transfer, TYPES.trip, TYPES.budget],
  plan: [TYPES.stop, TYPES.task, TYPES.choice, TYPES.trip],
};

/** One field's old and new value, already in words. '' means there was (or is) nothing. */
export interface Detail {
  label: string;
  from: string;
  to: string;
}

export interface HistoryItem {
  key: string;
  at: number;
  member: string;
  /** What happened, written to follow the person's name: "changed the start time of ...". */
  text: string;
  /** Shown under the sentence when one change touched several things. */
  details: Detail[];
  type: string;
  eid: string;
  /** The stop this is about (the stop itself, or the stop a to-do belongs to). */
  stopId: string;
  /** False once the thing has been deleted, so there is nothing left to open. */
  alive: boolean;
}

export interface Words {
  me: string;
  name: (id: string) => string;
  base: Currency;
  /** The currency the budget is planned in (the trip's main one if not given). */
  budget?: Currency;
}

type Fields = Record<string, Json>;
const str = (v: Json | undefined) => (typeof v === 'string' ? v : '');
const num = (v: Json | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const cur = (v: Json | undefined): Currency => (typeof v === 'string' && v in CURRENCIES ? (v as Currency) : 'NPR');
const clip = (s: string) => (s.length > 80 ? `${s.slice(0, 77)}...` : s);
const quote = (s: string) => `“${s}”`;
const day = (v: Json | undefined) => {
  if (!isDate(v)) return '';
  const d = describeDate(v);
  return `${d.weekday} ${d.day} ${d.month}`;
};
const time = (v: Json | undefined) => (isTime(v) ? formatTime(v) : '');
const label = <T extends string>(labels: Record<T, string>, v: Json | undefined) => (typeof v === 'string' && v in labels ? labels[v as T] : '');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function stopName(f: Fields): string {
  const route = (f.kind === 'trek' || f.kind === 'transport') && str(f.from) && str(f.to);
  return route ? `${str(f.from)} → ${str(f.to)}` : str(f.title).trim() || str(f.to) || label(KIND_LABEL, f.kind) || 'Stop';
}

/** Sentence for one change, or a heading plus the list when there are several. */
function changed(subject: string, details: Detail[]): { text: string; details: Detail[] } {
  const of = subject ? ` of ${subject}` : '';
  if (details.length === 1) {
    const d = details[0]!;
    if (d.from && d.to) return { text: `changed the ${d.label}${of} from ${d.from} to ${d.to}`, details: [] };
    if (d.to) return { text: `set the ${d.label}${of} to ${d.to}`, details: [] };
    return { text: `removed the ${d.label}${of}${d.from ? ` (it was ${d.from})` : ''}`, details: [] };
  }
  return { text: `changed ${subject || 'the settings'}`, details };
}

/** Build details for the fields that changed, using one formatter per field. Unlisted fields are left out. */
function detailsOf(entry: LogEntry, formats: Record<string, { label: string; show: (v: Json | undefined, f: Fields) => string }>): Detail[] {
  const out: Detail[] = [];
  const seen = new Set<string>();
  for (const c of entry.changes) {
    const format = formats[c.field];
    if (!format || seen.has(format.label)) continue;
    seen.add(format.label);
    const from = clip(format.show(entry.before[c.field], entry.before));
    const to = clip(format.show(entry.after[c.field], entry.after));
    if (from !== to) out.push({ label: format.label, from, to });
  }
  return out;
}

/**
 * Turn the raw change log (oldest first) into plain sentences, oldest first.
 * Changes nobody would recognise (map positions, sort keys) are left out.
 */
export function describeLog(entries: readonly LogEntry[], scope: Scope, words: Words): HistoryItem[] {
  const who = (id: string) => (id === words.me ? 'you' : id === KITTY ? 'the kitty' : words.name(id));
  const latest = new Map<string, Fields>();
  const out: HistoryItem[] = [];

  const stopFormats: Parameters<typeof detailsOf>[1] = {
    title: { label: 'name', show: (v) => str(v) },
    from: { label: 'starting place', show: (v) => str(v) },
    to: { label: 'place', show: (v) => str(v) },
    date: { label: 'day', show: day },
    start: { label: 'start time', show: time },
    end: { label: 'end time', show: time },
    zone: { label: 'time zone', show: (v) => (v === 'Asia/Kolkata' ? 'India time' : v ? 'Nepal time' : '') },
    kind: { label: 'kind', show: (v) => label(KIND_LABEL, v) },
    mode: { label: 'way of travel', show: (v, f) => (f.kind === 'transport' ? label(MODE_LABEL, v) : '') },
    status: { label: 'status', show: (v) => label(STATUS_LABEL, v) },
    notes: { label: 'notes', show: (v) => str(v) },
    ele: { label: 'altitude', show: (v) => (typeof v === 'number' ? `${Math.round(v).toLocaleString('en-US')} m` : '') },
    overnight: { label: 'sleeping here', show: (v) => (v === true ? 'yes' : 'no') },
    booking: { label: 'booking reference', show: (v) => str(v) },
    contact: { label: 'phone number', show: (v) => str(v) },
    decision: { label: 'decision note', show: (v) => str(v) },
    altLabel: { label: 'plan', show: (v) => (str(v) ? `Plan ${str(v)}` : '') },
    legs: { label: 'travel details', show: (v) => (Array.isArray(v) && v.length > 0 ? `${v.length} ${v.length === 1 ? 'part' : 'parts'}` : '') },
  };

  const payers = (f: Fields) => {
    const several = typeof f.payers === 'object' && f.payers !== null && !Array.isArray(f.payers) ? Object.keys(f.payers) : [];
    return (several.length > 0 ? several : [str(f.paidBy)]).filter(Boolean).map(who).join(', ');
  };
  const SPLIT = { equal: 'equally', exact: 'exact amounts', percent: 'percentages', shares: 'shares', adjust: 'equally with adjustments' };
  const split = (v: Json | undefined) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return '';
    const among = Array.isArray(v.among) ? v.among.filter((x): x is string => typeof x === 'string').map(who) : [];
    return `${label(SPLIT, v.mode) || 'equally'}${among.length > 0 ? `, ${among.join(', ')}` : ''}`;
  };
  const amount = (_: Json | undefined, f: Fields) => (num(f.amount) > 0 ? formatMoney(num(f.amount), cur(f.currency)) : '');
  const rate = (_: Json | undefined, f: Fields) => (num(f.toBase) > 0 && cur(f.currency) !== words.base ? rateSentence(cur(f.currency), words.base, num(f.toBase)) : '');
  const expenseFormats: Parameters<typeof detailsOf>[1] = {
    title: { label: 'name', show: (v) => str(v) },
    amount: { label: 'amount', show: amount },
    currency: { label: 'amount', show: amount },
    paidBy: { label: 'payer', show: (_, f) => payers(f) },
    payers: { label: 'payer', show: (_, f) => payers(f) },
    split: { label: 'split', show: split },
    category: { label: 'category', show: (v) => label(CATEGORY_LABEL, v) },
    date: { label: 'day', show: day },
    time: { label: 'time', show: time },
    note: { label: 'note', show: (v) => str(v) },
    receipt: { label: 'receipt photo', show: (v) => (str(v) ? 'a photo' : '') },
    toBase: { label: 'rate', show: rate },
    rateFixed: { label: 'rate', show: rate },
  };
  const transferFormats: Parameters<typeof detailsOf>[1] = {
    amount: { label: 'amount', show: amount },
    currency: { label: 'amount', show: amount },
    from: { label: 'payer', show: (v) => who(str(v)) },
    to: { label: 'receiver', show: (v) => who(str(v)) },
    date: { label: 'day', show: day },
    note: { label: 'note', show: (v) => str(v) },
  };
  const payment = (f: Fields) => {
    const sum = formatMoney(num(f.amount), cur(f.currency));
    if (f.to === KITTY) return `${who(str(f.from))} put ${sum} in the kitty`;
    if (f.from === KITTY) return `${who(str(f.to))} took ${sum} from the kitty`;
    return `${who(str(f.from))} paid ${who(str(f.to))} ${sum}`;
  };
  const rates = (v: Json | undefined, c: Currency) => {
    const r = typeof v === 'object' && v !== null && !Array.isArray(v) ? num(v[c]) : 0;
    return r > 0 ? rateSentence(c, words.base, r) : '';
  };

  for (const entry of entries) {
    const id = `${entry.type}:${entry.eid}`;
    latest.set(id, entry.after);
    const f = entry.after;
    const only = (fields: string[]) => entry.changes.every((c) => fields.includes(c.field));
    let text = '';
    let details: Detail[] = [];
    let stopId = '';

    if (entry.type === TYPES.stop && scope === 'plan') {
      stopId = entry.eid;
      const name = quote(stopName(f));
      if (entry.verb === 'created') text = `added ${name}${day(f.date) ? ` to ${day(f.date)}` : ''}`;
      else if (entry.verb === 'deleted') text = `removed ${name}${day(f.date) ? ` from ${day(f.date)}` : ''}`;
      else if (entry.verb === 'restored') text = `brought back ${name}`;
      else if (only(['status']) && f.status === 'done') text = `marked ${name} done`;
      else if (only(['status']) && entry.before.status === 'done') text = `marked ${name} not done`;
      else if (only(['date', 'order']) && entry.changes.some((c) => c.field === 'date')) text = `moved ${name} from ${day(entry.before.date)} to ${day(f.date)}`;
      else if (only(['order'])) text = `changed the order of ${name} on ${day(f.date)}`;
      else {
        const list = detailsOf(entry, stopFormats);
        if (list.length === 0) continue;
        ({ text, details } = changed(name, list));
      }
    } else if (entry.type === TYPES.task && scope === 'plan') {
      stopId = str(f.stopId);
      if (!stopId) continue;
      const name = quote(str(f.title));
      const stop = latest.get(`${TYPES.stop}:${stopId}`);
      if (entry.verb === 'created') text = `added the to-do ${name}${stop ? ` to ${quote(stopName(stop))}` : ''}`;
      else if (entry.verb === 'deleted') text = `removed the to-do ${name}`;
      else if (entry.verb === 'restored') text = `brought back the to-do ${name}`;
      else if (entry.changes.some((c) => c.field === 'done')) text = f.done === true ? `marked ${name} done` : `marked ${name} not done`;
      else if (entry.changes.some((c) => c.field === 'title')) text = `renamed the to-do ${quote(str(entry.before.title))} to ${name}`;
    } else if (entry.type === TYPES.choice && scope === 'plan') {
      const chosen = str(f.chosen);
      if (!chosen || entry.changes.every((c) => c.field !== 'chosen')) continue;
      const stop = [...latest].find(([k, s]) => k.startsWith(`${TYPES.stop}:`) && s.altGroup === entry.eid && s.altLabel === chosen && s.deleted !== true);
      if (stop) stopId = stop[0].slice(TYPES.stop.length + 1);
      text = `chose Plan ${chosen}${stop ? `, ${quote(stopName(stop[1]))}` : ''}`;
    } else if (entry.type === TYPES.trip) {
      if (entry.verb === 'created') continue;
      const before: Fields = { budgetPerPerson: 0, trailDaily: 0, cashBufferPct: 25, ...entry.before };
      const e = { ...entry, before };
      const list =
        scope === 'plan'
          ? detailsOf(e, {
              name: { label: 'trip name', show: (v) => str(v) },
              startDate: { label: 'first day of the trip', show: day },
              endDate: { label: 'last day of the trip', show: day },
            })
          : [
              ...(Object.keys(CURRENCIES) as Currency[])
                .filter((c) => c !== words.base && entry.changes.some((x) => x.field === 'rates'))
                .map((c) => ({ label: c === 'NPR' ? 'rate' : `${CURRENCIES[c].name} rate`, from: rates(before.rates, c), to: rates(f.rates, c) }))
                .filter((d) => d.from !== d.to),
              ...detailsOf(e, {
                budgetPerPerson: { label: 'budget for each person', show: (v) => (num(v) > 0 ? formatMoney(num(v), words.base, { decimals: false }) : '') },
                trailDaily: { label: 'trail estimate for a day', show: (v) => (num(v) > 0 ? formatMoney(num(v), 'NPR', { decimals: false }) : '') },
                cashBufferPct: { label: 'spare cash', show: (v) => `${num(v)}%` },
                kittyHolder: { label: 'kitty carrier', show: (v) => (str(v) ? who(str(v)) : '') },
              }),
            ];
      if (list.length === 0) continue;
      ({ text, details } = changed('', list));
      if (details.length > 0) text = scope === 'plan' ? 'changed the trip' : 'changed the money settings';
    } else if (entry.type === TYPES.expense && scope === 'money') {
      const name = `${quote(str(f.title) || 'Expense')}`;
      const sum = num(f.amount) > 0 ? ` (${formatMoney(num(f.amount), cur(f.currency))})` : '';
      if (entry.verb === 'created') text = `added ${name}${sum}`;
      else if (entry.verb === 'deleted') text = `deleted ${name}${sum}`;
      else if (entry.verb === 'restored') text = `brought back ${name}${sum}`;
      else {
        // A rate change on the trip recalculates many expenses at once; the rate change itself is the entry.
        if (only(['toBase']) && f.rateFixed !== true) continue;
        const list = detailsOf(entry, expenseFormats);
        if (list.length === 0) continue;
        ({ text, details } = changed(name, list));
      }
    } else if (entry.type === TYPES.transfer && scope === 'money') {
      const kitty = f.to === KITTY || f.from === KITTY;
      if (entry.verb === 'created') text = kitty ? `recorded kitty money: ${payment(f)}` : `recorded a payment: ${payment(f)}`;
      else if (entry.verb === 'deleted') text = `deleted a payment: ${payment(f)}`;
      else if (entry.verb === 'restored') text = `brought back a payment: ${payment(f)}`;
      else {
        const list = detailsOf(entry, transferFormats);
        if (list.length === 0) continue;
        ({ text, details } = changed(`the payment (${payment(entry.before)})`, list));
      }
    } else if (entry.type === TYPES.budget && scope === 'money') {
      // A line of the budget: what it is for, and the amount for one person.
      const name = quote(str(f.name) || str(entry.before?.name) || 'a line');
      const amount = (v: Json | undefined) => (num(v) > 0 ? formatMoney(num(v), words.budget ?? words.base, { decimals: false }) : '');
      if (entry.verb === 'created') text = `added ${name} to the budget${amount(f.amount) ? `: ${amount(f.amount)} for each person` : ''}`;
      else if (entry.verb === 'deleted') text = `removed ${name} from the budget`;
      else if (entry.verb === 'restored') text = `brought back ${name} in the budget`;
      else {
        const list = detailsOf(entry, { name: { label: 'name', show: (v) => str(v) }, amount: { label: 'amount for each person', show: amount } });
        if (list.length === 0) continue;
        ({ text, details } = changed(`the budget line ${name}`, list));
      }
    } else continue;

    if (!text) continue;
    out.push({ key: entry.key, at: entry.at, member: entry.member, text, details: details.map((d) => ({ ...d, label: cap(d.label) })), type: entry.type, eid: entry.eid, stopId, alive: true });
  }
  for (const item of out) item.alive = latest.get(`${item.type}:${item.eid}`)?.deleted !== true;
  // An item on someone else's own list is theirs alone, so nothing about it shows here: not when it was
  // added, ticked or deleted. It goes by whose list it is on now, so one moved to the group shows in full.
  const hidden = (item: HistoryItem) => {
    const assignee = item.type === TYPES.task ? str(latest.get(`${item.type}:${item.eid}`)?.assignee) : '';
    return assignee !== '' && assignee !== words.me;
  };
  return out.filter((item) => !hidden(item));
}
