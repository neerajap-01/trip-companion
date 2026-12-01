import { DEVICE } from '@/lib/device.ts';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { budgetLines, budgetUse, categoryShares, convertToBase, CURRENCIES, daysBetween, describeDate, expenseEffect, formatMoney, KITTY, trailCash, TRIP_EID, TYPES, type BudgetLine, type Currency, type Expense, type Transfer } from '@trek/core';
import { ArrowLeftRight, HandCoins, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { openEditor } from '@/features/editors.ts';
import { HistoryList } from '@/features/history/HistoryList.tsx';
import { useItinerary } from '@/features/itinerary/data.ts';
import { CopyForAi } from '@/features/money/CopyForAi.tsx';
import { CASH_EXPLAINED, CATEGORY_ICON, CATEGORY_LABEL, KITTY_EXPLAINED, myPairs, payersText, rateSentence, useMoney, type Money as MoneyData } from '@/features/money/data.ts';
import { setShowIn, useShow } from '@/features/money/view.ts';
import { getPref, setPref } from '@/lib/prefs.ts';
import { nowLocal, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Amount } from '@/ui/Amount.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Empty, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Picker } from '@/ui/Picker.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { TabPanel, Tabs } from '@/ui/Tabs.tsx';

/** A bar that fills as the budget is used, with a mark showing where an even pace would be today. */
function UseBar({ used, pace }: { used: number; pace: number }) {
  const over = used > 1;
  return (
    <div className="relative mt-2 h-3 rounded-sm bg-wash" aria-hidden>
      <div className={cx('h-full origin-left rounded-sm transition-transform duration-300 ease-[var(--ease-out-quint)]', over ? 'bg-danger' : 'bg-ink')} style={{ transform: `scaleX(${Math.min(1, used)})` }} />
      {pace > 0 && pace < 1 && <div className="absolute -bottom-1 -top-1 w-[3px] rounded-full bg-marigold ring-1 ring-ink" style={{ left: `calc(${pace * 100}% - 1.5px)` }} />}
    </div>
  );
}

function Budget({ money }: { money: NonNullable<ReturnType<typeof useMoney>> }) {
  const { trip, members, me, readOnly } = useTrip();
  const itinerary = useItinerary();
  const show = useShow();
  const today = nowLocal(useNow()).date;
  const npr = (n: number) => formatMoney(n, 'NPR', { decimals: false });
  const result = budgetLines({ items: money.budgetItems, toBase: trip.rates[trip.budgetCurrency], expenses: money.expenses, me: me?.id ?? '' });
  // A budget set before the list existed: one figure for the whole trip.
  const legacy = money.budgetItems.length === 0 && trip.budgetPerPerson > 0;
  const planned = legacy ? trip.budgetPerPerson : result.total.planned;
  const hasBudget = planned > 0;
  const dates = { startDate: trip.startDate, endDate: trip.endDate, today };
  const mine = budgetUse({ budget: planned, spent: result.total.mine, ...dates });
  const totalDays = trip.startDate && trip.endDate ? daysBetween(trip.startDate, trip.endDate) + 1 : 0;
  const pace = totalDays > 0 && today >= trip.startDate ? Math.min(1, (daysBetween(trip.startDate, today) + 1) / totalDays) : 0;
  const cash = itinerary ? trailCash({ stops: itinerary.active, daily: trip.trailDaily, bufferPct: trip.cashBufferPct, today }) : null;
  const categories = categoryShares(money.expenses.map((e) => ({ category: e.category, base: convertToBase(e.amount, e.toBase) }))).slice(0, 5);
  const day = (d: string) => `${describeDate(d).day} ${describeDate(d).month}`;
  const n = members.length;

  /** One line of the budget: your spending against the amount for one person, and the group's against the amount for everyone. */
  const line = (l: BudgetLine, ai?: boolean) => {
    const over = l.planned > 0 && l.mine > l.planned;
    return (
      <li key={l.id || 'other'} className="py-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="flex min-w-0 items-center gap-1 font-semibold">
            <span className="truncate">{l.name}</span>
            {ai && l.id && <CopyForAi money={money} scope={{ kind: 'budgetItem', id: l.id }} label={`Copy “${l.name}” for AI`} iconOnly />}
          </p>
          <p className="tnum shrink-0 text-sm">
            <span className={cx('font-bold', over && 'text-danger')}>{show.fmt(l.mine)}</span> {l.planned > 0 && <span className="text-ink-soft">of {show.fmt(l.planned)}</span>}
          </p>
        </div>
        {l.planned > 0 && <UseBar used={l.mine / l.planned} pace={0} />}
        <div className="mt-1.5 flex items-baseline justify-between gap-3 text-sm text-ink-soft">
          <span className={cx(over && 'font-bold text-danger')}>{l.planned === 0 ? 'No amount planned for this' : over ? `You are over by ${show.fmt(l.mine - l.planned)}` : `You have ${show.fmt(l.planned - l.mine)} left`}</span>
          <span className="tnum shrink-0">
            All {n}: {show.fmt(l.group)}
            {l.planned > 0 && ` of ${show.fmt(l.planned * n)}`}
          </span>
        </div>
      </li>
    );
  };

  return (
    <Section title="Budget" aside={!readOnly && <button type="button" className="min-h-9 font-semibold text-ink underline decoration-line decoration-2 underline-offset-4" onClick={() => openEditor({ kind: 'budget' })}>{hasBudget ? 'Change' : 'Set up'}</button>}>
      {!hasBudget && readOnly && <p className="text-sm text-ink-soft">No budget was set for this trip.</p>}
      {!hasBudget && !readOnly && (
        <Empty title="No budget yet" action={<Button variant="primary" onClick={() => openEditor({ kind: 'budget' })}>Set a budget</Button>}>
          List what you plan to spend on, such as travel, the trek or an activity, with an amount for one person each. The app then shows what you have spent against each.
        </Empty>
      )}

      {hasBudget && (
        <>
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <p className="font-semibold">Your whole trip</p>
              <p className="tnum text-sm">
                <span className="font-bold">{show.fmt(mine.spent)}</span> <span className="text-ink-soft">of {show.fmt(mine.budget)}</span>
              </p>
            </div>
            <UseBar used={mine.used} pace={pace} />
            <p className={cx('mt-1.5 text-sm', mine.left < 0 ? 'font-bold text-danger' : 'text-ink-soft')}>
              {mine.left < 0
                ? `Over by ${show.fmt(-mine.left)}.`
                : !trip.endDate
                  ? `${show.fmt(mine.left)} left.`
                  : today > trip.endDate
                    ? `${show.fmt(mine.left)} under budget.`
                    : `${show.fmt(mine.left)} left, which is ${show.fmt(mine.perDayLeft)} a day for the rest of the trip.`}
              {mine.projected !== null && mine.left >= 0 && !!trip.endDate && today <= trip.endDate && mine.projected > mine.budget && ` At this pace it ends ${show.fmt(mine.projected - mine.budget)} over.`}
            </p>
            <p className="tnum mt-1 text-sm text-ink-soft">
              All {n} of you: {show.fmt(result.total.group)} of {show.fmt(planned * n)}
            </p>
            {pace > 0 && pace < 1 && <p className="mt-1 text-xs text-ink-soft">The yellow mark is where an even pace would be today.</p>}
          </div>

          {money.budgetItems.length > 0 && (
            <>
              <p className="mb-0 mt-5 text-sm font-semibold">Line by line, your share</p>
              <ul className="divide-y divide-line border-y border-line">
                {result.lines.map((l) => line(l, true))}
                {(result.other.mine > 0 || result.other.group > 0) && line(result.other)}
              </ul>
              <p className="mt-2 text-xs text-ink-soft">An expense counts towards a line when it is marked so on the expense. Planned in {trip.budgetCurrency}{show.cur !== trip.budgetCurrency ? `, shown here in ${show.cur}` : ''}.</p>
            </>
          )}
          <CopyForAi money={money} scope={{ kind: 'budget' }} label="Copy the budget for AI" className="mt-2" />
        </>
      )}

      {/* Optional, and off until someone asks for it. */}
      {cash ? (
        <div className="mt-5 rounded-md bg-amber-wash p-3">
          <div className="flex items-start justify-between gap-3">
            <p className="font-bold">Cash to carry</p>
            {!readOnly && (
              <button type="button" className="min-h-9 shrink-0 text-sm font-semibold underline decoration-line decoration-2 underline-offset-4" onClick={() => openEditor({ kind: 'cash' })}>
                Change
              </button>
            )}
          </div>
          {cash.daysLeft === 0 ? (
            <p className="mt-1 text-sm">The days without cash machines are over.</p>
          ) : (
            <>
              <p className="display tnum mt-1 text-2xl">
                {npr(cash.daysLeft === cash.days ? cash.perPerson : cash.perPersonLeft)} <span className="text-base">each</span>
              </p>
              <p className="mt-1 text-sm">
                {cash.daysLeft === cash.days ? `${cash.days} trekking days, ${day(cash.from)} to ${day(cash.to)}` : `${cash.daysLeft} of ${cash.days} trekking days still ahead`}, at your estimate of {npr(trip.trailDaily)} a day plus {trip.cashBufferPct}% spare. That is {npr((cash.daysLeft === cash.days ? cash.perPerson : cash.perPersonLeft) * n)} for the {n} of you
                {show.cur !== 'NPR' && `, or about ${show.fmt(convertToBase(cash.daysLeft === cash.days ? cash.perPerson : cash.perPersonLeft, trip.rates.NPR))} each`}.
              </p>
              <p className="mt-1 text-sm text-ink-soft">Carry it in Nepali rupees, in small notes.</p>
            </>
          )}
        </div>
      ) : readOnly ? null : (
        <details className="mt-5 rounded-md border-2 border-line p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Going somewhere with no cash machines? (optional)</summary>
          <p className="mt-2 text-ink-soft">{CASH_EXPLAINED}</p>
          {trip.trailDaily > 0 && <p className="mt-2 text-ink-soft">Your estimate is saved, but no day in your plan is marked as trekking yet, so there is nothing to work out.</p>}
          <Button className="mt-3" onClick={() => openEditor({ kind: 'cash' })}>
            {trip.trailDaily > 0 ? 'Change the estimate' : 'Work out cash to carry'}
          </Button>
        </details>
      )}

      {categories.length > 1 && (
        <div className="mt-5">
          <p className="mb-1 text-sm font-semibold">Where the group's money is going</p>
          <ul className="space-y-2">
            {categories.map((c) => (
              <li key={c.category}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{CATEGORY_LABEL[c.category]}</span>
                  <span className="tnum">
                    <span className="font-semibold">{show.fmt(c.amount)}</span> <span className="text-ink-soft">{Math.round(c.share * 100)}%</span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-wash" aria-hidden>
                  <div className="h-full origin-left rounded-full bg-ink-soft" style={{ transform: `scaleX(${c.share})` }} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}


const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CHIP_BASE = 'inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-4 text-sm font-bold';
const CHIP = `${CHIP_BASE} border-line bg-paper active:bg-wash`;
const CHIP_MAIN = `${CHIP_BASE} border-ink bg-ink text-snow active:opacity-85`;

/** The date column down the left of the list: month over day, as on a calendar page. */
function DateBlock({ date }: { date: string }) {
  const { day, month } = describeDate(date);
  return (
    <span className="flex w-9 shrink-0 flex-col items-center leading-none text-ink-soft">
      <span className="text-[11px]">{month}</span>
      <span className="display tnum text-lg leading-5">{String(day).padStart(2, '0')}</span>
    </span>
  );
}

type Line = { kind: 'expense'; date: string; sort: string; expense: Expense } | { kind: 'transfer'; date: string; sort: string; transfer: Transfer };

/** Expenses and payments in one list, newest first, grouped by month. */
function ExpenseList({ money, only }: { money: MoneyData; only?: string }) {
  const { me, memberName } = useTrip();
  const show = useShow();
  if (!me) return null;
  const involves = (e: Expense) => !only || expenseEffect(e, only).paid + expenseEffect(e, only).share > 0;
  const lines: Line[] = [
    ...money.expenses.filter(involves).map((expense) => ({ kind: 'expense' as const, date: expense.date, sort: `${expense.date} ${expense.time} ${expense.created}`, expense })),
    ...money.transfers.filter((t) => !only || t.from === only || t.to === only).map((transfer) => ({ kind: 'transfer' as const, date: transfer.date, sort: `${transfer.date} 23:59 ${transfer.created}`, transfer })),
  ].sort((a, b) => (a.sort < b.sort ? 1 : -1));
  const who = (id: string) => (id === me.id ? 'You' : id === KITTY ? 'Kitty' : memberName(id));
  let month = '';

  return (
    <ul className="long-list">
      {lines.map((line) => {
        const thisMonth = line.date.slice(0, 7);
        const heading = thisMonth !== month ? `${MONTHS[Number(thisMonth.slice(5)) - 1]} ${thisMonth.slice(0, 4)}` : null;
        month = thisMonth;
        if (line.kind === 'transfer') {
          const t = line.transfer;
          const kitty = t.from === KITTY || t.to === KITTY;
          const Icon = kitty ? HandCoins : ArrowLeftRight;
          return (
            <li key={t.id}>
              {heading && <h3 className="mt-4 text-sm font-semibold text-ink-soft first:mt-0">{heading}</h3>}
              <div className="flex min-h-12 items-center gap-3 border-b border-line py-2">
                <DateBlock date={t.date} />
                <Icon className="size-5 shrink-0 text-ok" aria-hidden />
                <p className="min-w-0 flex-1 text-sm">
                  {kitty ? (t.to === KITTY ? `${who(t.from)} put ${formatMoney(t.amount, t.currency)} in the kitty` : `${who(t.to)} took ${formatMoney(t.amount, t.currency)} from the kitty`) : `${who(t.from)} paid ${who(t.to).replace('You', 'you')} ${formatMoney(t.amount, t.currency)}`}
                </p>
              </div>
            </li>
          );
        }
        const e = line.expense;
        const Icon = CATEGORY_ICON[e.category];
        const effect = expenseEffect(e, me.id);
        return (
          <li key={e.id}>
            {heading && <h3 className="mt-4 text-sm font-semibold text-ink-soft first:mt-0">{heading}</h3>}
            <button type="button" onClick={() => openEditor({ kind: 'expenseDetail', id: e.id })} className="flex min-h-16 w-full items-center gap-3 border-b border-line py-2 text-left active:bg-wash">
              <DateBlock date={e.date} />
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-wash">
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{e.title}</span>
                <span className="tnum block truncate text-sm text-ink-soft">
                  {payersText(e, me.id, memberName)} paid {formatMoney(e.amount, e.currency)}
                </span>
              </span>
              {/* What it means for the person holding the phone, in the currency they chose to see. */}
              <span className="shrink-0 text-right">
                {effect.net === 0 && effect.share === 0 ? (
                  <span className="text-sm text-ink-soft">not involved</span>
                ) : effect.net === 0 ? (
                  <span className="text-sm text-ink-soft">settled</span>
                ) : (
                  <>
                    <span className={cx('block text-xs', effect.net > 0 ? 'text-ok' : 'text-danger')}>{effect.net > 0 ? 'you lent' : 'you borrowed'}</span>
                    <span className={cx('tnum block font-bold', effect.net > 0 ? 'text-ok' : 'text-danger')}>
                      <Amount text={show.fmt(Math.abs(effect.net))} />
                    </span>
                  </>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

type Tab = 'expenses' | 'budget' | 'activity';

export function Money() {
  const { trip, allMembers, me, save, readOnly, memberName } = useTrip();
  const money = useMoney();
  const [tab, setTabState] = useState<Tab>(() => ((getPref('moneyTab') as Tab | null) ?? 'expenses'));
  const [person, setPerson] = useState<string | null>(null);
  const setTab = (t: Tab) => (setPref('moneyTab', t), setTabState(t));
  const show = useShow();
  const [aiOpen, setAiOpen] = useState(false);
  if (!money || !me) return <Screen title="Money">{null}</Screen>;

  const base = trip.baseCurrency;
  // The currencies worth offering: the trip's own, Nepali rupees, and any other that has actually been used.
  const usedCurrencies = new Set<Currency>([base, 'NPR', show.cur, ...money.expenses.map((e) => e.currency), ...money.transfers.map((t) => t.currency)]);
  const currencies = (Object.keys(CURRENCIES) as Currency[]).filter((c) => usedCurrencies.has(c));
  const mine = money.balances.net[me.id] ?? 0;
  const pairs = myPairs(money, me.id);
  // The group now; someone removed from the trip only while there is still money open with them.
  const others = allMembers.filter((m) => m.id !== me.id && (!m.removed || (pairs[m.id] ?? 0) !== 0));
  const money_ = (n: number) => show.fmt(Math.abs(n));
  const empty = money.expenses.length === 0 && money.transfers.length === 0;
  const selected = person ? allMembers.find((m) => m.id === person) : undefined;

  return (
    <Screen title="Money">
<div className="money-top">
<div className="money-summary">
      {/* The headline, as on Splitwise's first screen: one sentence saying where you stand overall. */}
      <section className="mt-1">
        <div className="flex items-center justify-between gap-3">
          <p className="text-ink-soft">{mine > 0 ? 'Overall, you are owed' : mine < 0 ? 'Overall, you owe' : empty ? 'Nothing spent yet' : 'You are all settled up'}</p>
          {/* One small switch for every figure on this screen. It changes how amounts are shown, never what is owed. */}
          <div role="radiogroup" aria-label="Show amounts in" className="flex shrink-0 rounded-full bg-wash p-0.5">
            {currencies.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={show.cur === c} onClick={() => setShowIn(c)} className={cx('h-8 min-w-11 rounded-full px-2.5 text-xs font-bold', show.cur === c ? 'bg-ink text-snow' : 'text-ink-soft')}>
                {c}
              </button>
            ))}
          </div>
        </div>
        {mine !== 0 && (
          <p className={cx('display tnum text-3xl', mine > 0 ? 'text-ok' : 'text-danger')}>
            <Amount text={money_(mine)} />
          </p>
        )}
        {show.cur !== base && <p className="text-xs text-ink-soft">At today's rate, {rateSentence(show.cur, base, show.rate)}. Who owes what does not change.</p>}
      </section>

      {/* Person by person: who owes you, whom you owe. Tap one to see only what is between the two of you. */}
      {others.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {others.map((m) => {
            const balance = pairs[m.id] ?? 0;
            return (
              <li key={m.id} className={cx('flex items-center gap-3', person === m.id && 'bg-wash')}>
                <PersonButton member={m} />
                <button type="button" onClick={() => setPerson(person === m.id ? null : m.id)} aria-pressed={person === m.id} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 text-left active:bg-wash">
                  <span className="min-w-0 flex-1 truncate font-semibold">{m.name}</span>
                  <span className="shrink-0 text-right">
                    {balance === 0 ? (
                      <span className="text-sm text-ink-soft">settled up</span>
                    ) : (
                      <>
                        <span className={cx('block text-xs', balance > 0 ? 'text-ok' : 'text-danger')}>{balance > 0 ? 'owes you' : 'you owe'}</span>
                        <span className={cx('tnum block font-bold', balance > 0 ? 'text-ok' : 'text-danger')}>
                          <Amount text={money_(balance)} />
                        </span>
                      </>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

</div>
      <div className="money-actions -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {/* A saved copy keeps only the AI check: it copies, it changes nothing. */}
        {!readOnly && (
          <>
            <button type="button" className={CHIP_MAIN} onClick={() => openEditor({ kind: 'expense', withMembers: selected ? [selected.id] : undefined })}>
              <Plus className="size-4" aria-hidden />
              {selected ? `Add expense with ${selected.name}` : 'Add expense'}
            </button>
            <button type="button" className={CHIP} onClick={() => openEditor({ kind: 'settle' })}>
              Settle up
            </button>
            <button type="button" className={CHIP} onClick={() => openEditor({ kind: 'transfer', transferKind: 'kitty' })}>
              Kitty
            </button>
            <button type="button" className={CHIP} onClick={() => openEditor({ kind: 'rates' })}>
              Rates
            </button>
          </>
        )}
        <button type="button" className={CHIP} onClick={() => setAiOpen(true)}>
          <Sparkles className="size-4" aria-hidden />
          Check with AI
        </button>
      </div>

</div>
<div>
      <div className="mt-3">
        <Tabs<Tab> id="money" label="Money sections" value={tab} onChange={setTab} options={[{ value: 'expenses', label: 'Expenses' }, { value: 'budget', label: 'Budget' }, { value: 'activity', label: 'Activity' }]} />
      </div>

      <TabPanel id="money" value="expenses" active={tab === 'expenses'} className="mt-4">
          {selected && (
            <p className="mb-2 flex items-center justify-between gap-3 text-sm">
              <span>
                Showing only what involves <span className="font-bold">{selected.name}</span>.
              </span>
              <button type="button" className="min-h-9 shrink-0 font-semibold underline decoration-line decoration-2 underline-offset-4" onClick={() => setPerson(null)}>
                Show all
              </button>
            </p>
          )}
          {empty && readOnly ? (
            <Empty title="No expenses">Nobody added a cost on this trip.</Empty>
          ) : empty ? (
            <Empty title="No expenses yet" action={<Button variant="primary" onClick={() => openEditor({ kind: 'expense' })}>Add the first one</Button>}>
              Add costs as you go, in Nepali or Indian rupees. Each one is saved on this {DEVICE} straight away, signal or not.
            </Empty>
          ) : (
            <ExpenseList money={money} only={selected?.id} />
          )}
      </TabPanel>

      <TabPanel id="money" value="budget" active={tab === 'budget'} className="wide-cols">
          <Budget money={money} />
          <Section title="Totals">
            <dl className="divide-y divide-line border-y border-line">
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt>Spent by the group</dt>
                <dd className="tnum font-semibold">{show.fmt(money.balances.total)}</dd>
              </div>
              {allMembers.filter((m) => !m.removed || money.balances.share[m.id] || money.balances.paid[m.id]).map((m) => (
                <div key={m.id} className="flex items-baseline justify-between gap-4 py-3">
                  <dt>{m.id === me.id ? 'Your share' : `${m.name}'s share`}</dt>
                  <dd className="tnum text-right">
                    <span className="font-semibold">{show.fmt(money.balances.share[m.id] ?? 0)}</span>
                    <span className="block text-sm text-ink-soft">paid {show.fmt(money.balances.paid[m.id] ?? 0)}</span>
                  </dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-4 py-1.5">
                <dt>
                  Rate
                  <span className="block text-sm text-ink-soft">{rateSentence('NPR', base, trip.rates.NPR)}</span>
                </dt>
                <dd>{!readOnly && <Button onClick={() => openEditor({ kind: 'rates' })}>Change</Button>}</dd>
              </div>
            </dl>
          </Section>
          <Section title="Kitty (shared cash)">
            <p className="text-sm text-ink-soft">{KITTY_EXPLAINED}</p>
            {money.kittyUsed && (
              <>
                <p className="mt-3">
                  <span className="display tnum text-xl">{show.fmt(money.balances.kittyCash)}</span> <span className="text-ink-soft">left in the kitty</span>
                </p>
                {readOnly ? (
                  <p className="mt-3 text-sm">
                    <span className="font-semibold">Carried by</span> {money.kittyHolder === me.id ? 'you' : memberName(money.kittyHolder)}
                  </p>
                ) : (
                  <label className="mt-3 flex items-center gap-3">
                    <span className="shrink-0 text-sm font-semibold">Carried by</span>
                    <Picker className="min-w-0 flex-1" label="Who carries the kitty" ariaLabel="Who carries the kitty" value={money.kittyHolder} onChange={(v) => void save({ type: TYPES.trip, eid: TRIP_EID, fields: { kittyHolder: v } })} options={allMembers.filter((m) => !m.removed || m.id === money.kittyHolder).map((m) => ({ value: m.id, label: m.id === me.id ? 'You' : m.name }))} />
                  </label>
                )}
                <p className="mt-2 text-sm text-ink-soft">Whoever carries it is holding that cash for the group, so it counts as money they owe back until it is spent or handed out.</p>
              </>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
              {!readOnly && <Button onClick={() => openEditor({ kind: 'transfer', transferKind: 'kitty' })}>{money.kittyUsed ? 'Add or take money' : 'Start a kitty'}</Button>}
              {money.kittyUsed && <CopyForAi money={money} scope={{ kind: 'kitty' }} label="Copy the kitty for AI" />}
            </div>
          </Section>
      </TabPanel>

      <TabPanel id="money" value="activity" active={tab === 'activity'} className="mt-2">
        <HistoryList scope="money" empty="Nothing has happened yet. Every expense, payment and change will be listed here, with who did it and when." onOpen={(item) => openEditor({ kind: 'expenseDetail', id: item.eid })} />
      </TabPanel>
</div>
      <Sheet open={aiOpen} onOpenChange={setAiOpen} title="Check with AI" description="Not sure a figure is right? Copy a full summary, paste it into ChatGPT, Claude or Gemini, and ask. It explains how this app works as well as the numbers, so the assistant can check the sums and answer your questions.">
        <ul className="divide-y divide-line border-y border-line">
          {(
            [
              { scope: { kind: 'balances' }, label: 'Who owes whom, and who I should pay' },
              { scope: { kind: 'all' }, label: 'Everything: every expense, payments, kitty and budget' },
              { scope: { kind: 'budget' }, label: 'Only the budget' },
              { scope: { kind: 'kitty' }, label: 'Only the kitty' },
            ] as const
          ).map((choice) => (
            <li key={choice.label} className="py-1">
              <CopyForAi money={money} scope={choice.scope} label={choice.label} className="min-h-12 w-full text-left" />
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-ink-soft">For one expense, open it and use the copy link there. The summary includes your group's names and amounts; it goes only where you paste it.</p>
      </Sheet>
    </Screen>
  );
}
