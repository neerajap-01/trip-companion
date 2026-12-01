import { DEVICE } from '@/lib/device.ts';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { convertToBase, describeDate, expensePayers, formatMoney, formatTime, KITTY, splitAmounts, unpackHlc, utcToZoned } from '@trek/core';
import { Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { deviceZone } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Amount } from '@/ui/Amount.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Button } from '@/ui/Button.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor, openEditor } from '../editors.ts';
import { CopyForAi } from './CopyForAi.tsx';
import { CATEGORY_ICON, CATEGORY_LABEL, rateSentence, type Money } from './data.ts';
import { useShow } from './view.ts';
import { receiptUrl } from './receipt.ts';

/** One expense, read-only: who paid, who owes what, the receipt. Editing is one tap away. */
export function ExpenseDetail({ money, open, id }: { money: Money; open: boolean; id?: string }) {
  const { trip, tripId, allMembers: members, me, memberName, readOnly } = useTrip();
  const show = useShow();
  const e = id ? money.expenses.find((x) => x.id === id) : undefined;
  const [photo, setPhoto] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    setPhoto(null);
    setZoom(false);
    if (open && e?.receipt) void receiptUrl(tripId, e.receipt).then((u) => (cancelled ? u && URL.revokeObjectURL(u) : ((url = u), setPhoto(u))));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, e?.receipt, tripId]);

  if (!e) return <Sheet open={false} onOpenChange={() => {}} title="Expense">{null}</Sheet>;

  const Icon = CATEGORY_ICON[e.category];
  const who = (m: string) => (m === me?.id ? 'You' : m === KITTY ? 'Kitty' : memberName(m));
  const money_ = (n: number) => formatMoney(n, e.currency);
  const paid = expensePayers(e);
  const owes = splitAmounts(e.amount, e.split);
  const base = convertToBase(e.amount, e.toBase);
  const added = utcToZoned(unpackHlc(e.created).ms, deviceZone());
  const d = describeDate(e.date);
  const people = [...new Set([...Object.keys(paid), ...Object.keys(owes)])];

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={e.title}
      description={`${CATEGORY_LABEL[e.category]}, ${d.weekday} ${d.day} ${d.month}`}
      footer={
        // A saved copy: the expense is only looked at.
        readOnly ? undefined : (
          <Button variant="primary" size="lg" block onClick={() => openEditor({ kind: 'expense', id: e.id })} icon={<Pencil className="size-5" aria-hidden />}>
            Edit expense
          </Button>
        )
      }
    >
      <div className="flex items-center gap-3">
        <span className="inline-flex size-14 shrink-0 items-center justify-center rounded-md bg-wash">
          <Icon className="size-7" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="display tnum text-2xl leading-tight">
            <Amount text={money_(e.amount)} />
          </p>
          {show.cur !== e.currency && <p className="tnum text-sm text-ink-soft">{show.fmt(base, { decimals: true })} in {show.cur}</p>}
        </div>
      </div>

      {/* Where the figures come from: what was typed, the rate of that day, and what that makes. */}
      <dl className="mt-3 divide-y divide-line rounded-md border-2 border-line px-3 text-sm" aria-label="Currency and rate">
        <div className="flex justify-between gap-3 py-2">
          <dt className="text-ink-soft">Added in</dt>
          <dd className="tnum font-semibold">
            {money_(e.amount)}
          </dd>
        </div>
        {e.currency !== trip.baseCurrency && (
          <>
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-ink-soft">Rate used{e.rateFixed ? ', set by hand' : ', the trip rate that day'}</dt>
              <dd className="tnum font-semibold">{rateSentence(e.currency, trip.baseCurrency, e.toBase)}</dd>
            </div>
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-ink-soft">That makes, in {trip.baseCurrency}</dt>
              <dd className="tnum font-semibold">{formatMoney(base, trip.baseCurrency)}</dd>
            </div>
          </>
        )}
        {show.cur !== e.currency && show.cur !== trip.baseCurrency && (
          <div className="flex justify-between gap-3 py-2">
            <dt className="text-ink-soft">In {show.cur}, at today's rate</dt>
            <dd className="tnum font-semibold">{show.fmt(base, { decimals: true })}</dd>
          </div>
        )}
        {e.budget && money.budgetItems.some((b) => b.id === e.budget) && (
          <div className="flex justify-between gap-3 py-2">
            <dt className="text-ink-soft">Counts towards</dt>
            <dd className="font-semibold">{money.budgetItems.find((b) => b.id === e.budget)!.name}</dd>
          </div>
        )}
      </dl>
      {e.currency !== trip.baseCurrency && <p className="mt-1.5 text-xs text-ink-soft">Balances are worked out in {trip.baseCurrency}, the trip's main currency.</p>}
      <p className="mt-2 text-sm text-ink-soft">
        Added by {e.author === me?.id ? 'you' : memberName(e.author)} on {describeDate(added.date).day} {describeDate(added.date).month} at {formatTime(added.time)}
        {e.updated !== e.created && ', edited since'}.
      </p>
      {e.note && <p className="mt-2 rounded-md bg-wash p-3 text-sm">{e.note}</p>}

      <ul className="mt-4 divide-y divide-line border-y border-line">
        {people.map((m) => {
          const member = members.find((x) => x.id === m);
          const p = paid[m] ?? 0;
          const o = owes[m] ?? 0;
          return (
            <li key={m} className="flex min-h-14 items-center gap-3 py-2">
              {member ? <PersonButton member={member} /> : <span className="inline-flex size-10 items-center justify-center rounded-full bg-wash text-xs font-bold">Kitty</span>}
              <p className="min-w-0 flex-1">
                <span className="block font-semibold">{who(m)}</span>
                <span className="tnum block text-sm">
                  {p > 0 && <span className="whitespace-nowrap">paid {money_(p)}</span>}
                  {p > 0 && o > 0 && ' and '}
                  {o > 0 && (
                    <span className="whitespace-nowrap">
                      {m === me?.id ? 'owe' : 'owes'} {money_(o)}
                    </span>
                  )}
                  {/* The same share in the currency being looked at, when that is a different one. */}
                  {o > 0 && show.cur !== e.currency && <span className="whitespace-nowrap text-ink-soft"> ({show.fmt(convertToBase(o, e.toBase))})</span>}
                </span>
              </p>
            </li>
          );
        })}
      </ul>

      <CopyForAi money={money} scope={{ kind: 'expense', id: e.id }} label="Unsure about this one? Copy for AI" className="mt-3" />

      {e.receipt && (
        <div className="mt-4">
          <p className="mb-1.5 text-sm font-semibold">Receipt</p>
          {photo ? (
            <button type="button" onClick={() => setZoom(!zoom)} aria-label={zoom ? 'Make the receipt smaller' : 'Make the receipt larger'}>
              <img src={photo} alt="Receipt" className={zoom ? 'w-full rounded-md border-2 border-line' : 'h-40 rounded-md border-2 border-line object-cover'} />
            </button>
          ) : (
            <p className="text-sm text-ink-soft">The photo is not on this {DEVICE} yet. It will appear once there is a connection.</p>
          )}
        </div>
      )}
    </Sheet>
  );
}
