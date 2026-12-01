/**
 * Is everyone settled up? One answer for the phones and the server alike, because money that is still
 * owed holds three things back: removing that person from the trip, that person leaving it, and the
 * trip being closed or erased.
 */
import type { Entity } from './ops.ts';
import { computeBalances, expensePayers, KITTY, openBalance, type Balances, type Currency } from './money.ts';
import { readAll, readExpense, readMember, readTransfer, readTrip, TRIP_EID, TYPES, type Expense, type Member, type Transfer } from './model.ts';

export interface TripMoney {
  balances: Balances;
  /** True once anyone has put money into the kitty or paid from it. */
  kittyUsed: boolean;
  /** Who carries the kitty: the one chosen, or else the first person to join. */
  kittyHolder: string;
}

/**
 * The balances, exactly as the Money screen counts them. `members`: everyone ever in the trip, removed
 * people too (their old expenses still count), in the order they joined (oldest first).
 */
export function tripMoney(kittyHolder: string, members: readonly Pick<Member, 'id' | 'removed'>[], expenses: readonly Expense[], transfers: readonly Transfer[]): TripMoney {
  const ids = members.map((m) => m.id);
  const kittyUsed = transfers.some((t) => t.from === KITTY || t.to === KITTY) || expenses.some((e) => KITTY in expensePayers(e));
  // Nobody chosen: the first person to join who is still in the trip.
  const holder = ids.includes(kittyHolder) ? kittyHolder : (members.find((m) => !m.removed)?.id ?? ids[0] ?? '');
  const balances = computeBalances({ members: ids, expenses, transfers, kittyHolder: kittyUsed ? holder : undefined });
  return { balances, kittyUsed, kittyHolder: holder };
}

export interface OpenMoney {
  member: string;
  /** Base minor units: positive = is still owed this, negative = still owes it. */
  amount: number;
}

/** Everyone who still owes or is owed money (one whole unit or more), the largest amount first. Empty = all settled up. */
export function unsettled(net: Record<string, number>, base: Currency): OpenMoney[] {
  return Object.keys(net)
    .filter((id) => id !== KITTY)
    .map((member) => ({ member, amount: openBalance(net, member, base) }))
    .filter((o) => o.amount !== 0)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || (a.member < b.member ? -1 : 1));
}

/** The same check straight from a trip's merged records, for the server. */
export function unsettledInTrip(entities: Iterable<Entity>): { base: Currency; open: (OpenMoney & { name: string })[] } {
  const all = [...entities];
  const of = (type: string) => all.filter((e) => e.type === type);
  const trip = readTrip(all.find((e) => e.type === TYPES.trip && e.eid === TRIP_EID));
  const members: Member[] = readAll(of(TYPES.member), readMember).sort((a, b) => (a.created < b.created ? -1 : 1));
  const money = tripMoney(trip?.kittyHolder ?? '', members, readAll(of(TYPES.expense), readExpense), readAll(of(TYPES.transfer), readTransfer));
  const base = trip?.baseCurrency ?? 'INR';
  const names = new Map(members.map((m) => [m.id, m.name]));
  return { base, open: unsettled(money.balances.net, base).map((o) => ({ ...o, name: names.get(o.member) ?? 'Someone' })) };
}

/** "Asha still owes 1,200 INR", "You are still owed 300 INR": one person's open balance in a few words. `fmt` writes a base amount. */
export function owesLine(who: string, amount: number, fmt: (baseMinor: number) => string): string {
  const you = who === 'You';
  return amount < 0 ? `${who} still ${you ? 'owe' : 'owes'} ${fmt(-amount)}` : `${who} ${you ? 'are' : 'is'} still owed ${fmt(amount)}`;
}

/**
 * Who is holding things up, in a few words, or '' when everyone is settled up: "Asha still owes 1,200 INR",
 * "…, and 1 other person still owes money". Names whoever owes the most (someone always does when anything is open).
 */
export function unsettledText(open: readonly { name: string; amount: number }[], fmt: (baseMinor: number) => string): string {
  const owing = open.filter((o) => o.amount < 0);
  const list = owing.length > 0 ? owing : open;
  if (list.length === 0) return '';
  const first = owesLine(list[0]!.name, list[0]!.amount, fmt);
  const more = list.length - 1;
  if (more === 0) return first;
  const others = more === 1 ? '1 other person' : `${more} other people`;
  return owing.length > 0 ? `${first}, and ${others} ${more === 1 ? 'still owes' : 'still owe'} money` : `${first}, and ${others} ${more === 1 ? 'is' : 'are'} still owed money`;
}
