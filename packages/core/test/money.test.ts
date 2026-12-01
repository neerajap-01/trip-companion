import { describe, expect, it } from 'vitest';
import { allocate, checkPayers, checkSplit, computeBalances, convertFromBase, convertToBase, expenseEffect, expensePayers, formatMoney, KITTY, NPR_PER_INR_PEG, pairBalances, parseAmount, simplifyDebts, splitAmounts, splitShares, toBaseFromPerBase, type LedgerExpense } from '../src/index.ts';

const NPR = toBaseFromPerBase(NPR_PER_INR_PEG);
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

describe('currency', () => {
  it('converts at the peg: 1,600 NPR = 1,000 INR', () => {
    expect(convertToBase(160000, NPR)).toBe(100000);
    expect(convertFromBase(100000, NPR)).toBe(160000);
  });
  it('rounds to whole paise', () => {
    expect(convertToBase(100, NPR)).toBe(63); // 1.00 NPR = 0.625 INR → 63 paise
    expect(Number.isInteger(convertToBase(123457, 1 / 1.58))).toBe(true);
  });
  it('formats with Indian grouping and drops empty decimals', () => {
    expect(formatMoney(12345600, 'INR')).toBe('1,23,456 INR');
    expect(formatMoney(12345650, 'INR')).toBe('1,23,456.50 INR');
    expect(formatMoney(90000, 'NPR')).toBe('900 NPR');
    expect(formatMoney(-4550, 'USD')).toBe('−45.50 USD');
    expect(formatMoney(100, 'INR', { sign: true })).toBe('+1 INR');
    expect(formatMoney(9375, 'INR', { decimals: false })).toBe('94 INR'); // rounds, does not chop
    expect(formatMoney(9349, 'INR', { decimals: false })).toBe('93 INR');
    expect(formatMoney(-99950, 'INR', { decimals: false })).toBe('−1,000 INR');
  });
  it('parses typed amounts', () => {
    expect(parseAmount('1,250', 'NPR')).toBe(125000);
    expect(parseAmount('99.5', 'INR')).toBe(9950);
    expect(parseAmount('', 'INR')).toBeNull();
    expect(parseAmount('12.345', 'INR')).toBeNull();
    expect(parseAmount('abc', 'INR')).toBeNull();
    expect(parseAmount('0', 'INR')).toBeNull();
  });
});

describe('splitting', () => {
  it('always adds up to the total', () => {
    for (let total = 0; total < 500; total += 7) {
      const cases: Record<string, number>[] = [{ a: 1, b: 1, c: 1 }, { a: 2, b: 1, c: 0 }, { a: 333, b: 333, c: 334 }, { a: 1 }];
      for (const weights of cases) {
        expect(sum(allocate(total, weights))).toBe(total);
      }
    }
  });
  it('gives leftover paise by a fixed rule, not by chance', () => {
    expect(allocate(100, { c: 1, a: 1, b: 1 })).toEqual({ a: 34, b: 33, c: 33 });
    expect(allocate(101, { a: 1, b: 1, c: 1 })).toEqual({ a: 34, b: 34, c: 33 });
  });
  it('splits equally, by shares and by exact amounts', () => {
    expect(splitShares(90000, { mode: 'equal', among: ['a', 'b', 'c'] })).toEqual({ a: 30000, b: 30000, c: 30000 });
    expect(splitShares(90000, { mode: 'shares', among: ['a', 'b'], parts: { a: 2, b: 1 } })).toEqual({ a: 60000, b: 30000 });
    // Exact amounts are typed in the expense's currency (NPR here) and scaled onto the converted total.
    expect(splitShares(convertToBase(160000, NPR), { mode: 'exact', among: ['a', 'b'], parts: { a: 120000, b: 40000 } })).toEqual({ a: 75000, b: 25000 });
  });
  it('leaves out members with no share', () => {
    expect(splitShares(1000, { mode: 'shares', among: ['a', 'b'], parts: { a: 1, b: 0 } })).toEqual({ a: 1000 });
  });
});

describe('balances', () => {
  const members = ['a', 'b', 'c'];
  const equal = { mode: 'equal' as const, among: members };

  it('sums to zero and settles in at most n−1 payments', () => {
    const expenses: LedgerExpense[] = [
      { amount: 480000, toBase: NPR, paidBy: 'a', split: equal }, // 4,800 NPR = 3,000 INR
      { amount: 150000, toBase: 1, paidBy: 'b', split: equal }, // 1,500 INR
      { amount: 2000, toBase: 89, paidBy: 'c', split: { mode: 'equal', among: ['a', 'c'] } }, // 20 USD = 1,780 INR
    ];
    const { net, total } = computeBalances({ members, expenses, transfers: [] });
    expect(total).toBe(300000 + 150000 + 178000);
    expect(sum(net)).toBe(0);
    const payments = simplifyDebts(net);
    expect(payments.length).toBeLessThanOrEqual(2);
    const after = { ...net };
    for (const p of payments) {
      after[p.from]! += p.amount;
      after[p.to]! -= p.amount;
    }
    expect(Object.values(after).every((n) => n === 0)).toBe(true);
  });

  it('counts a repayment', () => {
    const expenses: LedgerExpense[] = [{ amount: 300000, toBase: 1, paidBy: 'a', split: equal }];
    const before = computeBalances({ members, expenses, transfers: [] }).net;
    expect(before).toMatchObject({ a: 200000, b: -100000, c: -100000 });
    const after = computeBalances({ members, expenses, transfers: [{ amount: 100000, toBase: 1, from: 'b', to: 'a' }] }).net;
    expect(after).toMatchObject({ a: 100000, b: 0, c: -100000 });
  });

  it('handles the shared kitty: contributions, kitty spending, and leftover cash with its holder', () => {
    const transfers = members.map((m) => ({ amount: 500000, toBase: NPR, from: m, to: KITTY })); // each puts in 5,000 NPR
    const expenses: LedgerExpense[] = [{ amount: 900000, toBase: NPR, paidBy: KITTY, split: equal }]; // kitty pays 9,000 NPR
    const open = computeBalances({ members, expenses, transfers });
    expect(open.kittyCash).toBe(convertToBase(600000, NPR)); // 6,000 NPR left
    expect(sum(open.net)).toBe(0);
    const held = computeBalances({ members, expenses, transfers, kittyHolder: 'a' });
    expect(held.net[KITTY]).toBe(0);
    // Everyone put in 3,125 INR and used 1,875 INR. b and c are owed 1,250 INR each; a holds the 3,750 INR cash, so owes 2,500 INR.
    expect(held.net).toMatchObject({ a: -250000, b: 125000, c: 125000 });
    expect(simplifyDebts(held.net)).toEqual([
      { from: 'a', to: 'c', amount: 125000 },
      { from: 'a', to: 'b', amount: 125000 },
    ]);
  });

  it('ignores an expense with nobody to split among instead of inventing a debt', () => {
    const { net, total } = computeBalances({ members, expenses: [{ amount: 1000, toBase: 1, paidBy: 'a', split: { mode: 'equal', among: [] } }], transfers: [] });
    expect(total).toBe(0);
    expect(net.a).toBe(0);
  });
});

describe('Splitwise-style splits', () => {
  it('by percentage: must total 100, and shares follow the percentages', () => {
    const split = { mode: 'percent' as const, among: ['a', 'b', 'c'], parts: { a: 50, b: 30, c: 20 } };
    expect(checkSplit(100000, split)).toMatchObject({ ok: true, assigned: 100, left: 0 });
    expect(splitAmounts(100000, split)).toEqual({ a: 50000, b: 30000, c: 20000 });
    expect(checkSplit(100000, { ...split, parts: { a: 50, b: 30, c: 10 } })).toMatchObject({ ok: false, assigned: 90, left: 10 });
    expect(checkSplit(100000, { ...split, parts: { a: 33.33, b: 33.33, c: 33.34 } }).ok).toBe(true);
    // Awkward percentages still add up to the paisa.
    const thirds = splitAmounts(10000, { mode: 'percent', among: ['a', 'b', 'c'], parts: { a: 33.33, b: 33.33, c: 33.34 } });
    expect(sum(thirds)).toBe(10000);
  });
  it('by exact amounts: must total the expense', () => {
    const split = { mode: 'exact' as const, among: ['a', 'b'], parts: { a: 70000, b: 20000 } };
    expect(checkSplit(100000, split)).toMatchObject({ ok: false, assigned: 90000, left: 10000 });
    expect(checkSplit(90000, split).ok).toBe(true);
    expect(splitAmounts(90000, split)).toEqual({ a: 70000, b: 20000 });
  });
  it('by shares: two nights against one', () => {
    const split = { mode: 'shares' as const, among: ['a', 'b'], parts: { a: 2, b: 1 } };
    expect(checkSplit(90000, split)).toMatchObject({ ok: true, assigned: 3 });
    expect(splitAmounts(90000, split)).toEqual({ a: 60000, b: 30000 });
    expect(checkSplit(90000, { ...split, parts: { a: 0, b: 0 } }).ok).toBe(false);
  });
  it('by adjustment: extras first, the rest shared equally', () => {
    const split = { mode: 'adjust' as const, among: ['a', 'b', 'c'], parts: { a: 30000 } }; // a had the extra dish
    expect(splitAmounts(120000, split)).toEqual({ a: 60000, b: 30000, c: 30000 });
    expect(checkSplit(120000, split)).toMatchObject({ ok: true, left: 90000 });
    expect(checkSplit(20000, split).ok).toBe(false); // extras exceed the bill
    expect(splitAmounts(20000, split)).toEqual({});
    // In another currency the adjusted shares are scaled onto the converted total exactly.
    const base = convertToBase(120000, NPR);
    expect(sum(splitShares(base, split, 120000))).toBe(base);
    expect(splitShares(base, split, 120000)).toEqual({ a: 37500, b: 18750, c: 18750 });
  });
  it('equal split always passes and names nobody twice', () => {
    expect(checkSplit(1000, { mode: 'equal', among: ['a', 'b'] }).ok).toBe(true);
    expect(checkSplit(1000, { mode: 'equal', among: [] }).ok).toBe(false);
    expect(splitAmounts(1000, { mode: 'equal', among: ['a', 'a', 'b'] })).toEqual({ a: 500, b: 500 });
  });
});

describe('several payers', () => {
  const members = ['a', 'b', 'c'];
  const equal = { mode: 'equal' as const, among: members };
  it('credits each payer with what they put in', () => {
    const e: LedgerExpense = { amount: 90000, toBase: 1, paidBy: 'a', payers: { a: 60000, b: 30000 }, split: equal };
    expect(checkPayers(90000, e.payers!).ok).toBe(true);
    const { net } = computeBalances({ members, expenses: [e], transfers: [] });
    expect(net).toMatchObject({ a: 30000, b: 0, c: -30000 });
    expect(sum(net)).toBe(0);
    expect(expenseEffect(e, 'a')).toEqual({ paid: 60000, share: 30000, net: 30000 });
    expect(expenseEffect(e, 'c')).toEqual({ paid: 0, share: 30000, net: -30000 });
  });
  it('falls back to the single payer when the breakdown does not add up', () => {
    const e: LedgerExpense = { amount: 90000, toBase: 1, paidBy: 'a', payers: { a: 10000, b: 30000 }, split: equal };
    expect(checkPayers(90000, e.payers!)).toMatchObject({ ok: false, left: 50000 });
    expect(expensePayers(e)).toEqual({ a: 90000 });
  });
  it('converts a shared payment in another currency without losing a paisa', () => {
    const e: LedgerExpense = { amount: 100100, toBase: NPR, paidBy: 'a', payers: { a: 50000, b: 50100 }, split: equal };
    const { net, total } = computeBalances({ members, expenses: [e], transfers: [] });
    expect(total).toBe(convertToBase(100100, NPR));
    expect(sum(net)).toBe(0);
  });
});

describe('non-group expenses and pair balances', () => {
  const members = ['a', 'b', 'c'];
  it('an expense between two people leaves the third untouched', () => {
    const e: LedgerExpense = { amount: 100000, toBase: 1, paidBy: 'a', split: { mode: 'equal', among: ['a', 'b'] } };
    const { net } = computeBalances({ members, expenses: [e], transfers: [] });
    expect(net).toMatchObject({ a: 50000, b: -50000, c: 0 });
    expect(expenseEffect(e, 'c')).toEqual({ paid: 0, share: 0, net: 0 });
  });
  it('"you are owed the full amount": paid by one, owed wholly by the other', () => {
    const e: LedgerExpense = { amount: 100000, toBase: 1, paidBy: 'a', split: { mode: 'equal', among: ['b'] } };
    expect(computeBalances({ members, expenses: [e], transfers: [] }).net).toMatchObject({ a: 100000, b: -100000, c: 0 });
  });
  it('lists who owes me and whom I owe', () => {
    const net = { a: 30000, b: -10000, c: -20000 };
    expect(pairBalances(net, 'a')).toEqual({ b: 10000, c: 20000 });
    expect(pairBalances(net, 'b')).toEqual({ a: -10000 });
    expect(pairBalances({ a: 0, b: 0 }, 'a')).toEqual({});
  });
});
