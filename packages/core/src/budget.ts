/**
 * Budget arithmetic. No prices are assumed anywhere: every figure comes from what the group
 * typed in (their budget, their own estimate of a day on the trail) and what they have actually spent.
 */
import { convertToBase, expenseEffect, type LedgerExpense } from './money.ts';
import type { Stop } from './model.ts';
import { daysBetween } from './time.ts';

export interface BudgetUse {
  budget: number;
  spent: number;
  /** Budget minus spent; negative when over. */
  left: number;
  /** 0…1+, how much of the budget is used. */
  used: number;
  /** What is left divided by the days left (including today); 0 once the trip is over. */
  perDayLeft: number;
  /** Where spending will end up if every remaining day costs the same as the average so far. Null until there is a day of data. */
  projected: number | null;
}

/** All money values share one unit (base-currency minor units). Dates are local calendar dates. */
export function budgetUse(input: { budget: number; spent: number; startDate: string; endDate: string; today: string }): BudgetUse {
  const { budget, spent, startDate, endDate, today } = input;
  // A trip with no last day has no "days left" and no end to project to: only what was spent and what is left.
  if (!endDate) return { budget, spent, left: budget - spent, used: budget > 0 ? spent / budget : 0, perDayLeft: 0, projected: null };
  const totalDays = Math.max(1, daysBetween(startDate, endDate) + 1);
  const elapsed = Math.min(totalDays, Math.max(0, daysBetween(startDate, today) + 1));
  const daysLeft = today > endDate ? 0 : Math.min(totalDays, daysBetween(today < startDate ? startDate : today, endDate) + 1);
  const left = budget - spent;
  return {
    budget,
    spent,
    left,
    used: budget > 0 ? spent / budget : 0,
    perDayLeft: daysLeft > 0 ? Math.max(0, Math.round(left / daysLeft)) : 0,
    projected: elapsed >= 1 && spent > 0 && today >= startDate ? Math.round((spent / elapsed) * totalDays) : null,
  };
}

export interface TrailCash {
  /** First and last day on foot, when cards and ATMs cannot be relied on. */
  from: string;
  to: string;
  days: number;
  /** Days still ahead on the trail, counting today. */
  daysLeft: number;
  /** Per person, in the same unit as `daily`: days × daily, plus the spare. */
  perPerson: number;
  /** Per person for the days still ahead. */
  perPersonLeft: number;
  spare: number;
}

/**
 * Cash to carry for the walking part of the trip: every day from the first trek stop to the last.
 * Returns null when the plan has no trek days or no daily estimate has been entered.
 */
export function trailCash(input: { stops: readonly Stop[]; daily: number; bufferPct: number; today: string }): TrailCash | null {
  const dates = input.stops.filter((s) => s.kind === 'trek').map((s) => s.date).sort();
  const from = dates[0];
  const to = dates.at(-1);
  if (!from || !to || input.daily <= 0) return null;
  const days = daysBetween(from, to) + 1;
  const daysLeft = input.today > to ? 0 : daysBetween(input.today < from ? from : input.today, to) + 1;
  const withSpare = (n: number) => Math.round(n * input.daily * (1 + input.bufferPct / 100));
  return { from, to, days, daysLeft, perPerson: withSpare(days), perPersonLeft: withSpare(daysLeft), spare: withSpare(days) - days * input.daily };
}

/** Spending per category, largest first, as shares of the total. */
export function categoryShares<C extends string>(items: readonly { category: C; base: number }[]): { category: C; amount: number; share: number }[] {
  const totals = new Map<C, number>();
  let total = 0;
  for (const item of items) {
    totals.set(item.category, (totals.get(item.category) ?? 0) + item.base);
    total += item.base;
  }
  return [...totals]
    .map(([category, amount]) => ({ category, amount, share: total > 0 ? amount / total : 0 }))
    .sort((a, b) => b.amount - a.amount || (a.category < b.category ? -1 : 1));
}


export interface BudgetLine {
  /** The budget item's id, or '' for spending that counts towards none of them. */
  id: string;
  name: string;
  /** What one person planned to spend, base minor units (0 for the "everything else" line). */
  planned: number;
  /** This person's own share of what has been spent on it. */
  mine: number;
  /** What the whole group has spent on it. */
  group: number;
}

/**
 * Spending set against the budget, item by item. An expense counts towards the item it was tagged
 * with; untagged ones (and ones tagged with an item since removed) are gathered as "everything else".
 * All results are in base minor units.
 */
export function budgetLines(input: {
  items: readonly { id: string; name: string; amount: number }[];
  /** Base units per 1 unit of the budget currency. */
  toBase: number;
  expenses: readonly (LedgerExpense & { budget: string })[];
  me: string;
}): { lines: BudgetLine[]; other: BudgetLine; total: BudgetLine } {
  const lines = new Map<string, BudgetLine>(input.items.map((item) => [item.id, { id: item.id, name: item.name, planned: convertToBase(item.amount, input.toBase), mine: 0, group: 0 }]));
  const other: BudgetLine = { id: '', name: 'Everything else', planned: 0, mine: 0, group: 0 };
  const total: BudgetLine = { id: '*', name: 'Whole trip', planned: 0, mine: 0, group: 0 };
  for (const line of lines.values()) total.planned += line.planned;
  for (const expense of input.expenses) {
    const line = lines.get(expense.budget) ?? other;
    const mine = expenseEffect(expense, input.me).share;
    const group = convertToBase(expense.amount, expense.toBase);
    line.mine += mine;
    line.group += group;
    total.mine += mine;
    total.group += group;
  }
  return { lines: [...lines.values()], other, total };
}
