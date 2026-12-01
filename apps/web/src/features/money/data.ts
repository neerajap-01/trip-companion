import { convertToBase, expensePayers, KITTY, openBalance, pairBalances, readBudgetItem, readExpense, readTransfer, simplifyDebts, tripMoney, TYPES, unsettled, unsettledText, type Balances, type BudgetItem, type Category, type Currency, type Expense, type Payment, type Transfer } from '@trek/core';
import { Backpack, BedDouble, Bus, HandCoins, Receipt, Smartphone, Sparkles, Ticket, Utensils, Zap, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useEntities, useTrip } from '@/lib/trip.tsx';

export interface Money {
  expenses: Expense[];
  transfers: Transfer[];
  balances: Balances;
  /** Who should pay whom to settle everything, in base currency. */
  payments: Payment[];
  kittyUsed: boolean;
  kittyHolder: string;
  /** Spending per local date, base currency minor units. */
  byDate: Map<string, number>;
  /** What the group plans to spend on, in the order they listed it. */
  budgetItems: BudgetItem[];
}

const newestFirst = (a: Expense, b: Expense) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.time !== b.time ? (a.time < b.time ? 1 : -1) : a.created < b.created ? 1 : -1);

export function useMoney(): Money | null {
  // Everyone ever in the trip, removed people too: their old expenses still count, so the sums stay right.
  const { tripId, trip, allMembers: members } = useTrip();
  const expenses = useEntities(tripId, TYPES.expense, readExpense);
  const transfers = useEntities(tripId, TYPES.transfer, readTransfer);
  const budgetRows = useEntities(tripId, TYPES.budget, readBudgetItem);

  return useMemo(() => {
    if (!expenses || !transfers || !budgetRows) return null;
    const budgetItems = [...budgetRows].sort((a, b) => a.order - b.order || (a.created < b.created ? -1 : 1));
    // The same sums the server does before a trip may close (see settled.ts in core).
    const { balances, kittyUsed, kittyHolder } = tripMoney(trip.kittyHolder, members, expenses, transfers);
    const byDate = new Map<string, number>();
    for (const e of expenses) byDate.set(e.date, (byDate.get(e.date) ?? 0) + convertToBase(e.amount, e.toBase));
    return { expenses: [...expenses].sort(newestFirst), transfers, balances, payments: simplifyDebts(balances.net), kittyUsed, kittyHolder, byDate, budgetItems };
  }, [expenses, transfers, budgetRows, members, trip.kittyHolder]);
}

export const CATEGORY_LABEL: Record<Category, string> = {
  food: 'Food',
  stay: 'Stay',
  transport: 'Transport',
  permits: 'Permits',
  activities: 'Activities',
  utilities: 'Charging, Wi-Fi, shower',
  gear: 'Gear',
  data: 'SIM and data',
  tips: 'Tips',
  other: 'Other',
};

/**
 * Rates are stored as "base units per 1 unit". People think of the Nepali rupee the other way round
 * ("₹1 = NPR 1.6"), so small-valued currencies are shown and typed inverted.
 */
export const rateIsInverted = (toBase: number) => toBase < 1;
export const rateShown = (toBase: number) => +(rateIsInverted(toBase) ? 1 / toBase : toBase).toFixed(4);
export const rateFromShown = (shown: number, inverted: boolean) => (inverted ? 1 / shown : shown);
export function rateSentence(currency: Currency, base: Currency, toBase: number): string {
  return rateIsInverted(toBase) ? `1 ${base} = ${rateShown(toBase)} ${currency}` : `1 ${currency} = ${rateShown(toBase)} ${base}`;
}

export const CATEGORY_ICON: Record<Category, LucideIcon> = {
  food: Utensils, stay: BedDouble, transport: Bus, permits: Ticket, activities: Sparkles, utilities: Zap, gear: Backpack, data: Smartphone, tips: HandCoins, other: Receipt,
};

/** What one person still owes (negative) or is owed (positive), in base minor units; under one whole unit counts as 0. */
export const openFor = (money: Money, member: string, base: Currency) => openBalance(money.balances.net, member, base);

/** Why a trip cannot close or be deleted yet ("Asha still owes 1,200 INR"), or '' when everyone is settled up. */
export const unsettledReason = (money: Money, base: Currency, name: (id: string) => string, fmt: (baseMinor: number) => string): string =>
  unsettledText(unsettled(money.balances.net, base).map((o) => ({ name: name(o.member), amount: o.amount })), fmt);

/** Who owes me and whom I owe, person by person (positive = they owe me). */
export const myPairs = (money: Money, me: string) => pairBalances(money.balances.net, me);

/** "You", "Aarav", "Aarav and Kabir", "3 people": who paid an expense, for one line of text. */
export function payersText(e: Expense, me: string, name: (id: string) => string): string {
  const ids = Object.keys(expensePayers(e));
  const who = (id: string) => (id === me ? 'You' : id === KITTY ? 'Kitty' : name(id));
  if (ids.length === 1) return who(ids[0]!);
  if (ids.length === 2) return `${who(ids[0]!)} and ${who(ids[1]!).replace('You', 'you')}`;
  return `${ids.length} people`;
}


/** What a kitty is, in words anyone can follow. Shown wherever the kitty is set up, and given to an AI asked to check the sums. */
export const KITTY_EXPLAINED =
  'A kitty is shared cash for the whole group. Everyone puts some money in and one person carries it. Shared costs, such as a taxi or a meal for everyone, are then paid from the kitty instead of from one person\'s pocket, so nobody has to keep paying for the others. The app keeps count of what each person put in, what was spent from it and how much is left.';

/** What "cash to carry" is. */
export const CASH_EXPLAINED =
  'Some places have no cash machines and take no cards: a trek, a village, a small island. For those days you need cash in your pocket. Tell the app roughly what one person spends in a day there, and it works out how much each of you should withdraw beforehand, with some spare for surprises.';
