/**
 * "Copy for AI": the trip's money written out as plain text that can be pasted into ChatGPT, Claude
 * or Gemini, so someone unsure about a figure can ask it to check the sums and explain them.
 *
 * The text has to stand on its own. An assistant reading it knows nothing about this app, so it
 * starts by saying how the app works (how costs are split, what the kitty is, which rate is used
 * where), then gives the figures, then says what the person may ask. Nothing is sent anywhere by
 * the app: the person copies the text and pastes it themselves.
 */
import { budgetLines, convertFromBase, convertToBase, expensePayers, formatMoney, KITTY, splitAmounts, type Currency, type Expense, type Member, type Transfer, type Trip } from '@trek/core';
import { CATEGORY_LABEL, KITTY_EXPLAINED, rateSentence, type Money } from './data.ts';

export type BriefScope = { kind: 'all' } | { kind: 'balances' } | { kind: 'expense'; id: string } | { kind: 'budget' } | { kind: 'budgetItem'; id: string } | { kind: 'kitty' };

interface Context {
  trip: Trip;
  members: Member[];
  me: Member;
  money: Money;
  /** The currency the person has chosen to look at amounts in. */
  showIn: Currency;
}

const RULES = (c: Context) => {
  const others = (Object.keys(c.trip.rates) as Currency[]).filter((cur) => cur !== c.trip.baseCurrency);
  return [
    'HOW THIS APP WORKS',
    `- The group records what each person paid and who it was for. From that the app works out who owes whom.`,
    `- An expense is kept in the currency it was paid in. It is converted to the trip's main currency (${c.trip.baseCurrency}) at the rate saved with that expense on the day, and all sums are done in ${c.trip.baseCurrency}.`,
    `- Current rates: ${others.map((cur) => rateSentence(cur, c.trip.baseCurrency, c.trip.rates[cur])).join('; ')}. An older expense may carry a different rate; where it does, that rate is given with it.`,
    `- "Share" means what one person's part of an expense comes to. "Paid" means what they actually handed over. Paid minus share is what they lent (if positive) or borrowed (if negative) on that expense.`,
    `- A person's balance is everything they lent minus everything they borrowed, adjusted for payments between people. Positive: the group owes them. Negative: they owe the group. All balances add up to zero.`,
    `- "Settle up" is one person paying another back. The app suggests the fewest payments that bring everyone to zero, so the person you pay may not be the person whose expense you shared.`,
    `- Kitty: ${KITTY_EXPLAINED} Money put into the kitty is not spending yet; it becomes spending when something is paid from the kitty. Cash still in the kitty counts as money its carrier holds for the group.`,
    `- Budget: the group lists what they plan to spend on, with an amount for ONE person each. Spending is set against an item only if the expense was marked as counting towards it; the rest is "everything else".`,
  ].join('\n');
};

export function moneyBrief(scope: BriefScope, c: Context): string {
  const { trip, members, me, money } = c;
  const base = trip.baseCurrency;
  const name = (id: string) => (id === KITTY ? 'the kitty' : (members.find((m) => m.id === id)?.name ?? 'someone who left'));
  const inBase = (minor: number) => formatMoney(minor, base);
  // `members` is everyone ever in the trip (their old expenses still count); `group` is who is in it now.
  const group = members.filter((m) => !m.removed);
  const both = (baseMinor: number) => (c.showIn === base ? inBase(baseMinor) : `${inBase(baseMinor)} (${formatMoney(convertFromBase(baseMinor, trip.rates[c.showIn]), c.showIn)} at today's rate)`);
  const budgetName = (id: string) => money.budgetItems.find((b) => b.id === id)?.name ?? '';

  const expenseText = (e: Expense): string => {
    const paid = expensePayers(e);
    const owes = splitAmounts(e.amount, e.split);
    const m = (n: number) => formatMoney(n, e.currency);
    const lines = [
      `- ${e.date} "${e.title}" (${CATEGORY_LABEL[e.category]}${e.budget && budgetName(e.budget) ? `, counts towards budget item "${budgetName(e.budget)}"` : ''}): ${m(e.amount)}` +
        (e.currency === base ? '' : ` = ${inBase(convertToBase(e.amount, e.toBase))} at ${rateSentence(e.currency, base, e.toBase)}${e.rateFixed ? ' (rate set by hand for this expense)' : ''}`),
      `    paid by: ${Object.entries(paid).map(([id, n]) => `${name(id)} ${m(n)}`).join(', ') || 'nobody recorded'}`,
      `    split (${e.split.mode}): ${Object.entries(owes).map(([id, n]) => `${name(id)} ${m(n)}`).join(', ')}`,
    ];
    if (e.note) lines.push(`    note: ${e.note}`);
    return lines.join('\n');
  };
  const transferText = (t: Transfer): string => {
    const amount = `${formatMoney(t.amount, t.currency)}${t.currency === base ? '' : ` = ${inBase(convertToBase(t.amount, t.toBase))}`}`;
    if (t.to === KITTY) return `- ${t.date} ${name(t.from)} put ${amount} into the kitty`;
    if (t.from === KITTY) return `- ${t.date} ${name(t.to)} took ${amount} out of the kitty`;
    return `- ${t.date} ${name(t.from)} paid ${name(t.to)} ${amount} (settling up)`;
  };
  const balances = () =>
    [
      'BALANCES NOW (positive: is owed money; negative: owes money)',
      ...members.map((m) => `- ${m.name}${m.removed ? ' (no longer in the trip)' : ''}: ${formatMoney(money.balances.net[m.id] ?? 0, base, { sign: true })}; own share of all spending ${inBase(money.balances.share[m.id] ?? 0)}; paid out ${inBase(money.balances.paid[m.id] ?? 0)}`),
      `- Total spent by the group: ${inBase(money.balances.total)}`,
      '',
      'PAYMENTS THE APP SUGGESTS TO SETTLE EVERYTHING',
      ...(money.payments.length ? money.payments.map((p) => `- ${name(p.from)} pays ${name(p.to)} ${both(p.amount)}`) : ['- none: everyone is settled up']),
    ].join('\n');
  const kitty = () => {
    const moves = money.transfers.filter((t) => t.from === KITTY || t.to === KITTY);
    const spent = money.expenses.filter((e) => KITTY in expensePayers(e));
    return [
      'THE KITTY',
      money.kittyUsed ? `- Carried by ${name(money.kittyHolder)}. Cash left in it: ${both(money.balances.kittyCash)}.` : '- The group has not started a kitty.',
      ...(moves.length ? ['Money in and out:', ...moves.map(transferText)] : []),
      ...(spent.length ? ['Paid from the kitty:', ...spent.map(expenseText)] : []),
    ].join('\n');
  };
  const budget = (only?: string) => {
    const result = budgetLines({ items: money.budgetItems, toBase: trip.rates[trip.budgetCurrency], expenses: money.expenses, me: me.id });
    const line = (l: { name: string; planned: number; mine: number; group: number }) =>
      `- ${l.name}: planned ${l.planned ? `${inBase(l.planned)} per person (${inBase(l.planned * group.length)} for all ${group.length})` : 'no amount set'}; ${me.name}'s share of spending so far ${inBase(l.mine)}; the group has spent ${inBase(l.group)}`;
    const lines = only ? result.lines.filter((l) => l.id === only) : [...result.lines, result.other];
    const tagged = only ? money.expenses.filter((e) => e.budget === only) : [];
    return [
      `THE BUDGET (planned in ${trip.budgetCurrency}; figures below are in ${base})`,
      ...(money.budgetItems.length ? lines.map(line) : ['- No budget has been set.']),
      ...(only ? [] : [`- Whole trip: planned ${inBase(result.total.planned)} per person; ${me.name}'s share so far ${inBase(result.total.mine)}; the group has spent ${inBase(result.total.group)}`]),
      ...(tagged.length ? ['Expenses counted towards it:', ...tagged.map(expenseText)] : []),
    ].join('\n');
  };

  const head = [
    `I am ${me.name}. I am on a group trip called "${trip.name}" with ${group.length} people: ${group.map((m) => m.name).join(', ')}.`,
    'We track our shared money in an app. Below is how the app works, then the figures. Please check the arithmetic, explain it to me in plain words, and tell me if anything looks wrong. I may ask follow-up questions.',
    '',
    RULES(c),
    '',
  ];
  let body: string;
  let ask: string;
  if (scope.kind === 'expense') {
    const e = money.expenses.find((x) => x.id === scope.id);
    body = ['THE EXPENSE I AM ASKING ABOUT', e ? expenseText(e) : '- (not found)'].join('\n');
    ask = 'Am I paying the right amount for this expense? Show how each person\'s part is worked out.';
  } else if (scope.kind === 'budget' || scope.kind === 'budgetItem') {
    body = budget(scope.kind === 'budgetItem' ? scope.id : undefined);
    ask = 'How am I doing against this budget? Is anything about to run over?';
  } else if (scope.kind === 'kitty') {
    body = kitty();
    ask = 'Does the cash left in the kitty add up? Who has put in or taken out how much?';
  } else if (scope.kind === 'balances') {
    body = [balances(), '', 'PAYMENTS ALREADY MADE BETWEEN PEOPLE', ...(money.transfers.filter((t) => t.from !== KITTY && t.to !== KITTY).map(transferText).concat([]).length ? money.transfers.filter((t) => t.from !== KITTY && t.to !== KITTY).map(transferText) : ['- none'])].join('\n');
    ask = 'Who should I pay, how much, and why that person?';
  } else {
    body = [
      balances(),
      '',
      `EVERY EXPENSE (${money.expenses.length})`,
      ...(money.expenses.length ? [...money.expenses].reverse().map(expenseText) : ['- none yet']),
      '',
      'PAYMENTS AND KITTY MOVES',
      ...(money.transfers.length ? money.transfers.map(transferText) : ['- none']),
      '',
      kitty(),
      '',
      budget(),
    ].join('\n');
    ask = 'Check that the balances follow from the expenses, and tell me what I owe or am owed, and why.';
  }
  return [...head, body, '', `MY QUESTION TO START WITH: ${ask}`].join('\n');
}

/** Put text on the clipboard. Falls back to the old way where the modern one is refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
