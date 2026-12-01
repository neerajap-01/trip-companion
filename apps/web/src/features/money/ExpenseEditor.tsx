import { DEVICE } from '@/lib/device.ts';
import {
  CATEGORIES, checkPayers, checkSplit, convertToBase, CURRENCIES, describeDate, formatMoney, KITTY, newEntityId, parseAmount, splitAmounts, TYPES,
  type Category, type Currency, type Json, type Split, type SplitMode,
} from '@trek/core';
import { Camera, ChevronLeft, ChevronRight, Check, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getPref, setPref } from '@/lib/prefs.ts';
import { deviceZone, nowLocal } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Field, Segmented, TextInput } from '@/ui/fields.tsx';
import { Picker } from '@/ui/Picker.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor } from '../editors.ts';
import { CATEGORY_ICON, CATEGORY_LABEL, rateFromShown, rateIsInverted, rateSentence, rateShown, type Money } from './data.ts';
import { receiptUrl, saveReceipt } from './receipt.ts';

interface Props {
  money: Money;
  open: boolean;
  id?: string;
  stopId?: string;
  /** Start as an expense between you and just these people (a "non-group" expense). */
  withMembers?: string[];
}

type View = 'main' | 'with' | 'payer' | 'paid' | 'quick' | 'split' | 'category' | 'details';
const minorToText = (minor: number) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));
const CHIP = 'inline-flex min-h-10 items-center rounded-md border-2 border-ink bg-paper px-2.5 font-bold active:bg-wash';

/** The five ways to split, in the order Splitwise shows them. */
const MODES: { mode: SplitMode; tab: string; title: string; help: string }[] = [
  { mode: 'equal', tab: '=', title: 'Split equally', help: 'Tick the people who owe an equal share.' },
  { mode: 'exact', tab: '1.23', title: 'Split by exact amounts', help: 'Say exactly how much each person owes.' },
  { mode: 'percent', tab: '%', title: 'Split by percentages', help: 'Give each person a percentage. They must add up to 100.' },
  { mode: 'shares', tab: 'Shares', title: 'Split by shares', help: 'Good for unequal use: two nights against one is 2 shares and 1 share.' },
  { mode: 'adjust', tab: '+/−', title: 'Split by adjustment', help: 'Add what someone owes extra. The rest is shared equally.' },
];

/**
 * Add or edit an expense, in the steps Splitwise uses: who it is with, what and how much, then one
 * sentence, "Paid by … and split …", whose two halves open the payer and the split choices.
 */
export function ExpenseEditor({ money, open, id, stopId, withMembers }: Props) {
  const { trip, tripId, allMembers: members, me, save, memberName } = useTrip();
  const existing = id ? money.expenses.find((e) => e.id === id) : undefined;
  // The group now; someone removed from the trip only when editing an older expense they were part of.
  const everyone = useMemo(() => {
    const inIt = new Set(existing ? [...existing.split.among, ...Object.keys(existing.payers), existing.paidBy] : []);
    return members.filter((m) => !m.removed || inIt.has(m.id)).map((m) => m.id);
  }, [members, existing]);
  const myId = me?.id ?? '';

  const [view, setView] = useState<View>('main');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('NPR');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<Category>('food');
  const [budget, setBudget] = useState('');
  /** Everyone this expense is between, in member order. */
  const [involved, setInvolved] = useState<string[]>([]);
  const [paidBy, setPaidBy] = useState('');
  /** Set when several people paid: what each put in, as typed. */
  const [paid, setPaid] = useState<Record<string, string> | null>(null);
  const [mode, setMode] = useState<SplitMode>('equal');
  const [among, setAmong] = useState<string[]>([]);
  const [parts, setParts] = useState<Record<string, string>>({});
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const [customRate, setCustomRate] = useState<string | null>(null);
  const [receipt, setReceipt] = useState('');
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const camera = useRef<HTMLInputElement>(null);

  const ordered = (ids: string[]) => everyone.filter((m) => ids.includes(m));

  useEffect(() => {
    if (!open) return;
    setView('main');
    setConfirmDelete(false);
    if (existing) {
      const payers = Object.keys(existing.payers);
      setAmount(minorToText(existing.amount));
      setCurrency(existing.currency);
      setTitle(existing.title === 'Expense' ? '' : existing.title);
      setCategory(existing.category);
      setBudget(existing.budget);
      setInvolved(ordered([...new Set([...existing.split.among, ...payers, ...(existing.paidBy !== KITTY ? [existing.paidBy] : [])])]));
      setPaidBy(existing.paidBy);
      setPaid(payers.length > 1 ? Object.fromEntries(payers.map((m) => [m, minorToText(existing.payers[m]!)])) : null);
      setMode(existing.split.mode);
      setAmong(existing.split.among);
      const money_ = existing.split.mode === 'exact' || existing.split.mode === 'adjust';
      setParts(Object.fromEntries(Object.entries(existing.split.parts ?? {}).map(([k, v]) => [k, money_ ? minorToText(v) : String(v)])));
      setDate(existing.date);
      setTime(existing.time);
      setNote(existing.note);
      setCustomRate(existing.rateFixed ? String(rateShown(existing.toBase)) : null);
      setReceipt(existing.receipt);
    } else {
      const now = nowLocal();
      const saved = getPref('currency') as Currency | null;
      const between = withMembers?.length ? ordered([myId, ...withMembers]) : everyone;
      setAmount('');
      setCurrency(saved && saved in CURRENCIES ? saved : 'NPR');
      setTitle('');
      setCategory('food');
      setBudget('');
      setInvolved(between);
      setPaidBy(myId || everyone[0] || '');
      setPaid(null);
      setMode('equal');
      setAmong(between);
      setParts({});
      setDate(now.date);
      setTime(now.time);
      setNote('');
      setCustomRate(null);
      setReceipt('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  // Show the receipt photo, wherever it is stored.
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    setReceiptPreview(null);
    if (receipt) void receiptUrl(tripId, receipt).then((u) => (cancelled ? u && URL.revokeObjectURL(u) : ((url = u), setReceiptPreview(u))));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [receipt, tripId]);

  const who = (m: string) => (m === myId ? 'you' : m === KITTY ? 'the kitty' : memberName(m));
  const Who = (m: string) => (m === myId ? 'You' : m === KITTY ? 'Kitty' : memberName(m));
  const isBase = currency === trip.baseCurrency;
  const tripRate = trip.rates[currency];
  const inverted = rateIsInverted(tripRate);
  const typedRate = customRate !== null ? Number(customRate) : NaN;
  const toBase = isBase ? 1 : customRate !== null && typedRate > 0 ? rateFromShown(typedRate, inverted) : existing && existing.currency === currency && !existing.rateFixed ? existing.toBase : tripRate;
  const minor = parseAmount(amount, currency);
  const symbol: string = currency;

  // The split as numbers.
  const moneyParts = mode === 'exact' || mode === 'adjust';
  const splitAmong = ordered(among.filter((m) => involved.includes(m)));
  const numericParts = Object.fromEntries(splitAmong.map((m) => [m, moneyParts ? (parseAmount(parts[m] ?? '', currency) ?? 0) : Math.max(0, Number(parts[m] ?? (mode === 'shares' ? '1' : '0')) || 0)]));
  const split: Split = { mode, among: splitAmong, parts: mode === 'equal' ? {} : numericParts };
  const splitCheck = checkSplit(minor ?? 0, split);
  const shares = minor ? splitAmounts(minor, split) : {};

  // Who paid, as numbers.
  const paidAmounts = paid ? Object.fromEntries(Object.entries(paid).map(([m, text]) => [m, parseAmount(text, currency) ?? 0]).filter(([, n]) => (n as number) > 0)) : {};
  const payersCheck = checkPayers(minor ?? 0, paidAmounts);
  const severalPaid = paid !== null && Object.keys(paidAmounts).length > 1;
  const payersOk = paid === null || payersCheck.ok;

  const canSave = !!minor && !!paidBy && splitAmong.length > 0 && splitCheck.ok && payersOk && !!date;
  const payerLabel = paid !== null && Object.keys(paidAmounts).length > 0 ? (Object.keys(paidAmounts).length === 1 ? who(Object.keys(paidAmounts)[0]!) : `${Object.keys(paidAmounts).length} people`) : who(paidBy);
  const splitLabel = mode === 'equal' && splitAmong.length === involved.length ? 'equally' : 'unequally';
  const withLabel = involved.length === everyone.length ? `Everyone (${everyone.length})` : involved.filter((m) => m !== myId).map(memberName).join(', ') || 'Only you';
  const money_ = (n: number) => formatMoney(n, currency);

  function setWith(next: string[]) {
    const between = ordered([myId, ...next]);
    setInvolved(between);
    setAmong(between);
    setMode('equal');
    setParts({});
    if (paidBy !== KITTY && !between.includes(paidBy)) setPaidBy(myId);
    setPaid(null);
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setReceiptBusy(true);
    try {
      setReceipt(await saveReceipt(tripId, file));
    } catch {
      toast('That picture could not be read');
    }
    setReceiptBusy(false);
  }

  async function onSave() {
    if (!minor || !canSave) return;
    const payerIds = Object.keys(paidAmounts);
    const single = !severalPaid;
    // The biggest payer is kept in `paidBy` so older versions of the app still show someone sensible.
    const mainPayer = single ? (payerIds[0] ?? paidBy) : payerIds.reduce((best, m) => ((paidAmounts[m] as number) > (paidAmounts[best] as number) ? m : best), payerIds[0]!);
    const fields: Record<string, Json> = {
      title: title.trim() || CATEGORY_LABEL[category],
      amount: minor,
      currency,
      toBase,
      rateFixed: !isBase && customRate !== null && typedRate > 0,
      paidBy: mainPayer,
      payers: single ? {} : (paidAmounts as Record<string, number>),
      split: { mode, among: splitAmong, parts: mode === 'equal' ? {} : numericParts },
      category,
      date,
      time: time || '12:00',
      zone: existing?.zone ?? deviceZone(),
      note: note.trim(),
      stopId: existing?.stopId ?? stopId ?? '',
      receipt,
      budget: money.budgetItems.some((b) => b.id === budget) ? budget : '',
    };
    const before = existing as unknown as Record<string, unknown> | undefined;
    const changed = before ? Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v))) : fields;
    if (Object.keys(changed).length > 0) await save({ type: TYPES.expense, eid: id ?? newEntityId(), fields: changed });
    toast(existing ? 'Expense updated' : `Expense saved on this ${DEVICE}`);
    setPref('currency', currency);
    closeEditor();
  }

  async function onDelete() {
    if (!existing) return;
    if (!confirmDelete) return setConfirmDelete(true);
    await save({ type: TYPES.expense, eid: existing.id, fields: { deleted: true } });
    toast('Expense deleted');
    closeEditor();
  }

  // ------------------------------------------------------------------ pieces

  const Back = ({ to = 'main', label }: { to?: View; label: string }) => (
    <button type="button" onClick={() => setView(to)} className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 font-semibold">
      <ChevronLeft className="size-5" aria-hidden />
      {label}
    </button>
  );
  const PersonRow = ({ m, right, onClick, checked }: { m: string; right?: React.ReactNode; onClick?: () => void; checked?: boolean }) => {
    const member = members.find((x) => x.id === m);
    const body = (
      <>
        {member ? <MemberAvatar member={member} /> : <span className="inline-flex size-10 items-center justify-center rounded-full bg-wash text-xs font-bold">Kitty</span>}
        <span className="min-w-0 flex-1 truncate font-semibold">{Who(m)}</span>
        {right}
        {checked !== undefined && <Check className={cx('size-5 shrink-0', checked ? 'text-ok' : 'opacity-0')} aria-hidden />}
      </>
    );
    return onClick ? (
      <button type="button" role={checked !== undefined ? 'radio' : undefined} aria-checked={checked} onClick={onClick} className="flex min-h-14 w-full items-center gap-3 py-2 text-left active:bg-wash">
        {body}
      </button>
    ) : (
      <div className="flex min-h-14 items-center gap-3 py-2">{body}</div>
    );
  };
  const Tally = ({ line, sub, bad }: { line: string; sub?: string; bad?: boolean }) => (
    <div className={cx('mt-3 rounded-md px-3 py-2 text-center', bad ? 'bg-danger-wash' : 'bg-wash')} role="status">
      <p className="tnum font-bold">{line}</p>
      {sub && <p className={cx('tnum text-sm', bad ? 'font-semibold text-danger' : 'text-ink-soft')}>{sub}</p>}
    </div>
  );
  const CategoryIcon = CATEGORY_ICON[category];

  // ------------------------------------------------------------------ views

  let body: React.ReactNode;
  let footer: React.ReactNode;
  let sheetTitle = existing ? 'Edit expense' : 'Add an expense';

  if (view === 'with') {
    sheetTitle = 'Who is this with?';
    const others = involved.filter((m) => m !== myId);
    body = (
      <>
        <Back label="Back" />
        <button type="button" role="radio" aria-checked={involved.length === everyone.length} onClick={() => setWith(everyone.filter((m) => m !== myId))} className="flex min-h-14 w-full items-center gap-3 border-y border-line py-2 text-left active:bg-wash">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Everyone in {trip.name}</span>
            <span className="block text-sm text-ink-soft">A group expense, shared by all {everyone.length} of you</span>
          </span>
          <Check className={cx('size-5', involved.length === everyone.length ? 'text-ok' : 'opacity-0')} aria-hidden />
        </button>
        <p className="mb-1 mt-4 text-sm font-semibold">Or just you and</p>
        <ul className="divide-y divide-line border-y border-line">
          {everyone
            .filter((m) => m !== myId)
            .map((m) => {
              const on = involved.length !== everyone.length && others.includes(m);
              return (
                <li key={m}>
                  <PersonRow m={m} checked={on} onClick={() => setWith(involved.length === everyone.length ? [m] : on ? others.filter((x) => x !== m) : [...others, m])} />
                </li>
              );
            })}
        </ul>
        <p className="mt-2 text-sm text-ink-soft">An expense with only some of you leaves the others' balances untouched.</p>
      </>
    );
    footer = (
      <Button variant="primary" size="lg" block onClick={() => setView('main')}>
        Done
      </Button>
    );
  } else if (view === 'payer') {
    sheetTitle = 'Choose payer';
    body = (
      <>
        <Back label="Back" />
        <ul role="radiogroup" aria-label="Who paid" className="divide-y divide-line border-y border-line">
          {[...involved, KITTY].map((m) => (
            <li key={m}>
              <PersonRow m={m} checked={paid === null && paidBy === m} onClick={() => (setPaidBy(m), setPaid(null), setView('main'))} />
            </li>
          ))}
          <li>
            <button type="button" onClick={() => (setPaid(paid ?? {}), setView('paid'))} className="flex min-h-14 w-full items-center gap-3 py-2 text-left font-semibold active:bg-wash">
              <span className="flex-1">Several people</span>
              {paid !== null && <Check className="size-5 text-ok" aria-hidden />}
              <ChevronRight className="size-5 text-ink-soft" aria-hidden />
            </button>
          </li>
        </ul>
        <p className="mt-2 text-sm text-ink-soft">Choose Kitty when it was paid from the shared cash.</p>
      </>
    );
    footer = null;
  } else if (view === 'paid') {
    sheetTitle = 'Enter paid amounts';
    body = (
      <>
        <Back to="payer" label="Choose payer" />
        <ul className="divide-y divide-line border-y border-line">
          {involved.map((m) => (
            <li key={m}>
              <PersonRow
                m={m}
                right={
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-sm text-ink-soft">{symbol}</span>
                    <span className="block w-24">
                      <TextInput className="text-right" inputMode="decimal" placeholder="0" value={paid?.[m] ?? ''} onChange={(e) => setPaid((p) => ({ ...(p ?? {}), [m]: e.target.value.replace(/[^\d.]/g, '') }))} aria-label={`${Who(m)} paid`} />
                    </span>
                  </span>
                }
              />
            </li>
          ))}
        </ul>
        {minor ? (
          <Tally line={`${money_(payersCheck.assigned)} of ${money_(minor)}`} sub={payersCheck.left === 0 ? 'All accounted for' : payersCheck.left > 0 ? `${money_(payersCheck.left)} left` : `${money_(-payersCheck.left)} over`} bad={payersCheck.left !== 0} />
        ) : (
          <Tally line="Enter the total first" bad />
        )}
      </>
    );
    footer = (
      <Button variant="primary" size="lg" block disabled={!payersCheck.ok} onClick={() => setView('main')}>
        Done
      </Button>
    );
  } else if (view === 'quick') {
    // Two people: the four common answers, as Splitwise offers them.
    const other = involved.find((m) => m !== myId)!;
    sheetTitle = 'How was this split?';
    const options = [
      { label: 'You paid, split equally', detail: minor ? `${Who(other)} owes you ${money_(splitAmounts(minor, { mode: 'equal', among: involved })[other] ?? 0)}` : '', payer: myId, owing: involved },
      { label: 'You are owed the full amount', detail: minor ? `${Who(other)} owes you ${money_(minor)}` : '', payer: myId, owing: [other] },
      { label: `${Who(other)} paid, split equally`, detail: minor ? `You owe ${who(other)} ${money_(splitAmounts(minor, { mode: 'equal', among: involved })[myId] ?? 0)}` : '', payer: other, owing: involved },
      { label: `${Who(other)} is owed the full amount`, detail: minor ? `You owe ${who(other)} ${money_(minor)}` : '', payer: other, owing: [myId] },
    ];
    const current = (o: (typeof options)[number]) => paid === null && paidBy === o.payer && mode === 'equal' && splitAmong.length === o.owing.length && o.owing.every((m) => splitAmong.includes(m));
    body = (
      <>
        <Back label="Back" />
        <ul role="radiogroup" aria-label="How was this split" className="divide-y divide-line border-y border-line">
          {options.map((o) => (
            <li key={o.label}>
              <button type="button" role="radio" aria-checked={current(o)} onClick={() => (setPaidBy(o.payer), setPaid(null), setMode('equal'), setAmong(o.owing), setParts({}), setView('main'))} className="flex min-h-16 w-full items-center gap-3 py-2 text-left active:bg-wash">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{o.label}</span>
                  {o.detail && <span className="tnum block text-sm text-ink-soft">{o.detail}</span>}
                </span>
                <Check className={cx('size-5 shrink-0', current(o) ? 'text-ok' : 'opacity-0')} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <Button className="mt-4" onClick={() => setView('split')}>
          More options
        </Button>
      </>
    );
    footer = null;
  } else if (view === 'split') {
    const meta = MODES.find((x) => x.mode === mode)!;
    sheetTitle = 'Split options';
    const toggle = (m: string) => setAmong((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m]));
    const allIn = splitAmong.length === involved.length;
    const each = minor && mode === 'equal' && splitAmong.length > 0 ? Math.round(minor / splitAmong.length) : 0;
    body = (
      <>
        <Back label="Back" />
        <button type="button" onClick={() => setView('payer')} className="flex min-h-12 w-full items-center gap-2 border-y border-line text-left active:bg-wash">
          <span className="flex-1">
            Paid by <span className="font-bold">{payerLabel}</span>
          </span>
          <ChevronRight className="size-5 text-ink-soft" aria-hidden />
        </button>
        <p className="display mt-4 text-lg">{meta.title}</p>
        <p className="text-sm text-ink-soft">{meta.help}</p>
        <div role="tablist" aria-label="How to split" className="mt-3 flex gap-1.5">
          {MODES.map((x) => (
            <button
              key={x.mode}
              type="button"
              role="tab"
              aria-selected={mode === x.mode}
              aria-label={x.title}
              onClick={() => (setMode(x.mode), setParts({}), setAmong(involved))}
              className={cx('h-12 min-w-0 flex-1 rounded-md border-2 text-sm font-bold', mode === x.mode ? 'border-ink bg-ink text-snow' : 'border-line bg-paper active:bg-wash')}
            >
              {x.tab}
            </button>
          ))}
        </div>

        <ul className="mt-3 divide-y divide-line border-y border-line">
          {involved.map((m) => {
            const included = splitAmong.includes(m);
            const owes = shares[m];
            return (
              <li key={m}>
                {mode === 'equal' ? (
                  <label className="flex min-h-14 cursor-pointer items-center gap-3 py-2">
                    <PersonRowInner m={m} members={members} name={Who(m)} />
                    <input type="checkbox" className="size-6 accent-[var(--ink)]" checked={included} onChange={() => toggle(m)} aria-label={`${Who(m)} owes a share`} />
                  </label>
                ) : (
                  <div className="flex min-h-14 items-center gap-3 py-2">
                    <PersonRowInner m={m} members={members} name={Who(m)} detail={(mode === 'shares' || mode === 'adjust' || mode === 'percent') && minor && owes !== undefined ? money_(owes) : undefined} />
                    <span className="flex shrink-0 items-center gap-1.5">
                      {mode === 'exact' && <span className="text-sm text-ink-soft">{symbol}</span>}
                      {mode === 'adjust' && <span className="text-sm text-ink-soft">+</span>}
                      <span className="block w-20">
                        <TextInput
                          className="text-right"
                          inputMode="decimal"
                          placeholder={mode === 'shares' ? '1' : '0'}
                          value={parts[m] ?? (mode === 'shares' ? '1' : '')}
                          onChange={(e) => setParts((p) => ({ ...p, [m]: e.target.value.replace(/[^\d.]/g, '') }))}
                          aria-label={`${Who(m)}: ${mode === 'percent' ? 'percentage' : mode === 'shares' ? 'shares' : mode === 'adjust' ? 'extra amount' : 'amount'}`}
                        />
                      </span>
                      {mode === 'percent' && <span className="w-3 text-sm text-ink-soft">%</span>}
                      {mode === 'shares' && <span className="w-11 text-xs text-ink-soft">shares</span>}
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {mode === 'equal' && (
          <div className="mt-3 flex items-center gap-3">
            <div className="flex-1">
              <Tally line={splitAmong.length === 0 ? 'Tick at least one person' : minor ? `${money_(each)} a person` : `${splitAmong.length} people`} sub={splitAmong.length > 0 ? `${splitAmong.length} ${splitAmong.length === 1 ? 'person' : 'people'}` : undefined} bad={splitAmong.length === 0} />
            </div>
            <label className="mt-3 flex min-h-12 cursor-pointer items-center gap-2 font-semibold">
              All
              <input type="checkbox" className="size-6 accent-[var(--ink)]" checked={allIn} onChange={() => setAmong(allIn ? [] : involved)} />
            </label>
          </div>
        )}
        {mode === 'exact' && (minor ? <Tally line={`${money_(splitCheck.assigned)} of ${money_(minor)}`} sub={splitCheck.left === 0 ? 'All assigned' : splitCheck.left > 0 ? `${money_(splitCheck.left)} left` : `${money_(-splitCheck.left)} over`} bad={!splitCheck.ok} /> : <Tally line="Enter the total first" bad />)}
        {mode === 'percent' && <Tally line={`${splitCheck.assigned}% of 100%`} sub={splitCheck.left === 0 ? 'Adds up' : splitCheck.left > 0 ? `${splitCheck.left}% left` : `${-splitCheck.left}% over`} bad={!splitCheck.ok} />}
        {mode === 'shares' && <Tally line={`${splitCheck.assigned} total shares`} bad={!splitCheck.ok} />}
        {mode === 'adjust' && (minor ? <Tally line={splitCheck.ok ? `${money_(splitCheck.left)} shared equally` : `Extras come to ${money_(splitCheck.assigned)}`} sub={splitCheck.ok ? undefined : `That is more than the ${money_(minor)} total`} bad={!splitCheck.ok} /> : <Tally line="Enter the total first" bad />)}
      </>
    );
    footer = (
      <Button variant="primary" size="lg" block disabled={!splitCheck.ok || splitAmong.length === 0} onClick={() => setView('main')}>
        Done
      </Button>
    );
  } else if (view === 'category') {
    sheetTitle = 'Category';
    body = (
      <>
        <Back label="Back" />
        <ul role="radiogroup" aria-label="Category" className="grid grid-cols-2 gap-2">
          {CATEGORIES.map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <li key={c}>
                <button type="button" role="radio" aria-checked={category === c} onClick={() => (setCategory(c), setView('main'))} className={cx('flex min-h-14 w-full items-center gap-2 rounded-md border-2 px-3 text-left text-sm font-semibold', category === c ? 'border-ink bg-ink text-snow' : 'border-line bg-paper active:bg-wash')}>
                  <Icon className="size-5 shrink-0" aria-hidden />
                  {CATEGORY_LABEL[c]}
                </button>
              </li>
            );
          })}
        </ul>
      </>
    );
    footer = null;
  } else if (view === 'details') {
    sheetTitle = 'Date, currency and note';
    body = (
      <>
        <Back label="Back" />
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date">{(fid) => <TextInput id={fid} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            <Field label="Time">{(fid) => <TextInput id={fid} type="time" value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-semibold">Currency</p>
            <Segmented label="Currency" value={currency} onChange={(c) => (setCurrency(c), setCustomRate(null))} options={(Object.keys(CURRENCIES) as Currency[]).map((c) => ({ value: c, label: c }))} />
            {!isBase && (
              <div className="mt-2 text-sm text-ink-soft">
                <p>Converted at {rateSentence(currency, trip.baseCurrency, toBase)}.</p>
                {customRate === null ? (
                  <button type="button" className="mt-1 min-h-9 font-semibold text-ink underline decoration-line decoration-2 underline-offset-4" onClick={() => setCustomRate(String(rateShown(toBase)))}>
                    Use a different rate for this one
                  </button>
                ) : (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="shrink-0 text-ink">{inverted ? `1 ${trip.baseCurrency} =` : `1 ${currency} =`}</span>
                    <TextInput className="w-28" inputMode="decimal" value={customRate} onChange={(e) => setCustomRate(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Rate for this expense" />
                    <span className="shrink-0 text-ink">{inverted ? currency : trip.baseCurrency}</span>
                    <button type="button" className="ml-auto min-h-9 font-semibold text-ink underline decoration-line decoration-2 underline-offset-4" onClick={() => setCustomRate(null)}>
                      Reset
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          <Field label="Note">{(fid) => <TextInput id={fid} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />}</Field>
        </div>
      </>
    );
    footer = (
      <Button variant="primary" size="lg" block onClick={() => setView('main')}>
        Done
      </Button>
    );
  } else {
    const { weekday, day, month } = date ? describeDate(date) : { weekday: '', day: 0, month: '' };
    const isToday = date === nowLocal().date;
    body = (
      <div className="flex flex-col gap-5">
        <button type="button" onClick={() => setView('with')} className="flex min-h-12 items-center gap-2 border-b border-line pb-2 text-left">
          <span className="shrink-0 text-ink-soft">With you and:</span>
          <span className="min-w-0 flex-1 truncate rounded-full border-2 border-line bg-paper px-3 py-1 font-semibold">{withLabel}</span>
          <ChevronRight className="size-5 shrink-0 text-ink-soft" aria-hidden />
        </button>

        <div className="flex items-end gap-3">
          <button type="button" onClick={() => setView('category')} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md border-2 border-ink bg-paper active:bg-wash" aria-label={`Category: ${CATEGORY_LABEL[category]}. Change`}>
            <CategoryIcon className="size-6" aria-hidden />
          </button>
          <input aria-label="Description" className="h-12 min-w-0 flex-1 border-b-[3px] border-line bg-transparent text-lg outline-none placeholder:text-ink-soft/70 focus:border-ink" placeholder="Enter a description" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!existing} />
        </div>
        <div className="flex items-end gap-3">
          <button type="button" onClick={() => setView('details')} className="display inline-flex h-12 min-w-12 shrink-0 items-center justify-center rounded-md border-2 border-ink bg-paper px-1.5 text-base active:bg-wash" aria-label={`Currency: ${CURRENCIES[currency].name}. Change`}>
            {symbol}
          </button>
          <input aria-label={`Amount in ${CURRENCIES[currency].name}s`} className="display tnum h-12 min-w-0 flex-1 border-b-[3px] border-line bg-transparent text-2xl outline-none placeholder:text-line focus:border-ink" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} />
        </div>
        {!isBase && minor ? (
          <p className="-mt-3 text-sm text-ink-soft">
            That is <span className="tnum font-semibold text-ink">{formatMoney(convertToBase(minor, toBase), trip.baseCurrency)}</span> at {rateSentence(currency, trip.baseCurrency, toBase)}.
          </p>
        ) : null}

        {/* The one sentence that carries both decisions. Each bold part opens its choices. */}
        <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2 text-center">
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            Paid by
            <button type="button" className={CHIP} onClick={() => setView('payer')} aria-label={`Paid by ${payerLabel}. Change`}>
              {payerLabel}
            </button>
          </span>
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            and split
            <button type="button" className={CHIP} onClick={() => setView(involved.length === 2 ? 'quick' : 'split')} aria-label={`Split ${splitLabel}. Change`}>
              {splitLabel}
            </button>
          </span>
        </p>
        {(!splitCheck.ok || !payersOk || splitAmong.length === 0) && minor ? <Notice tone="warn">{!payersOk ? 'The amounts paid do not add up to the total yet.' : 'The split does not add up to the total yet.'}</Notice> : null}

        {money.budgetItems.length > 0 && (
          <Field label="Counts towards" hint="Which line of your budget this belongs to. Optional.">
            {(fid) => (
              <Picker id={fid} label="Budget lines" value={budget} onChange={setBudget} options={[{ value: '', label: 'Nothing in particular' }, ...money.budgetItems.map((b) => ({ value: b.id, label: b.name }))]} />
            )}
          </Field>
        )}
        <div className="flex items-center gap-2 border-t border-line pt-3">
          <button type="button" onClick={() => setView('details')} className="inline-flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-md bg-wash px-3 text-left text-sm font-semibold active:bg-line">
            <span className="truncate">
              {isToday ? 'Today' : `${weekday} ${day} ${month}`}
              {note && `, ${note}`}
            </span>
          </button>
          <button type="button" onClick={() => camera.current?.click()} disabled={receiptBusy} className="inline-flex size-12 shrink-0 items-center justify-center rounded-md bg-wash active:bg-line" aria-label={receipt ? 'Replace the receipt photo' : 'Add a photo of the receipt'}>
            <Camera className="size-6" aria-hidden />
          </button>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void onPhoto(e.target.files?.[0])} />
        </div>
        {(receipt || receiptBusy) && (
          <div className="flex items-center gap-3">
            {receiptPreview ? <img src={receiptPreview} alt="Receipt" className="size-20 rounded-md border-2 border-line object-cover" /> : <div className="flex size-20 items-center justify-center rounded-md bg-wash text-xs text-ink-soft">{receiptBusy ? 'Saving…' : 'Photo'}</div>}
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold">Receipt photo attached</p>
              <p className="text-ink-soft">Kept with the expense for everyone to see.</p>
              <button type="button" className="min-h-9 font-semibold underline decoration-line decoration-2 underline-offset-4" onClick={() => setReceipt('')}>
                Remove photo
              </button>
            </div>
          </div>
        )}

        {existing && (
          <div className="border-t border-line pt-3">
            {confirmDelete && <Notice tone="danger">This removes the expense for everyone and changes the balances. Tap again to confirm.</Notice>}
            <Button variant={confirmDelete ? 'danger' : 'ghost'} className="mt-1" onClick={() => void onDelete()} icon={<Trash2 className="size-5" aria-hidden />}>
              {confirmDelete ? 'Yes, delete this expense' : 'Delete this expense'}
            </Button>
          </div>
        )}
      </div>
    );
    footer = (
      <Button variant="primary" size="lg" block disabled={!canSave} onClick={() => void onSave()}>
        Save
      </Button>
    );
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && closeEditor()} title={sheetTitle} footer={footer}>
      {body}
    </Sheet>
  );
}

function PersonRowInner({ m, members, name, detail }: { m: string; members: ReturnType<typeof useTrip>['members']; name: string; detail?: string }) {
  const member = members.find((x) => x.id === m);
  return (
    <>
      {member && <MemberAvatar member={member} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{name}</span>
        {detail && <span className="tnum block text-sm text-ink-soft">{detail}</span>}
      </span>
    </>
  );
}
