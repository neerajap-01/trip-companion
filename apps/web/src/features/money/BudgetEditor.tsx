import { CURRENCIES, formatMoney, newEntityId, parseAmount, TRIP_EID, TYPES, type Currency } from '@trek/core';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Change } from '@/lib/store.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { Segmented, TextInput } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor } from '../editors.ts';
import type { Money } from './data.ts';

interface Row {
  id: string;
  name: string;
  amount: string;
}
const text = (minor: number) => (minor > 0 ? String(Math.round(minor / 100)) : '');
const IDEAS = ['Travel', 'Stay', 'Food', 'Trekking', 'Activities', 'Shopping'];

/**
 * The group's budget: a short list of what they plan to spend on, each with an amount for one
 * person, all in one currency of their choosing. The total is simply the sum.
 */
export function BudgetEditor({ open, money }: { open: boolean; money: Money }) {
  const { trip, members, save } = useTrip();
  const [currency, setCurrency] = useState<Currency>(trip.budgetCurrency);
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    if (!open) return;
    setCurrency(trip.budgetCurrency);
    const existing = money.budgetItems.map((b) => ({ id: b.id, name: b.name, amount: text(b.amount) }));
    // A budget set before items existed was one figure for the whole trip: it becomes the first item.
    if (existing.length === 0 && trip.budgetPerPerson > 0) existing.push({ id: newEntityId(), name: 'Whole trip', amount: text(trip.budgetPerPerson) });
    setRows(existing.length ? existing : [{ id: newEntityId(), name: '', amount: '' }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (id: string, change: Partial<Row>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const parsed = rows.map((r) => ({ ...r, name: r.name.trim(), minor: r.amount.trim() === '' ? 0 : parseAmount(r.amount, currency) }));
  const filled = parsed.filter((r) => r.name || r.minor);
  const problem = filled.find((r) => !r.name) ? 'Give each line a name.' : filled.find((r) => !r.minor) ? 'Give each line an amount.' : '';
  const total = filled.reduce((sum, r) => sum + (r.minor ?? 0), 0);
  const used = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  const symbol: string = currency;

  async function onSave() {
    if (problem) return;
    const changes: Change[] = [];
    const keep = new Set(filled.map((r) => r.id));
    for (const old of money.budgetItems) if (!keep.has(old.id)) changes.push({ type: TYPES.budget, eid: old.id, fields: { deleted: true } });
    filled.forEach((r, order) => {
      const old = money.budgetItems.find((b) => b.id === r.id);
      if (!old || old.name !== r.name || old.amount !== r.minor || old.order !== order) changes.push({ type: TYPES.budget, eid: r.id, fields: { name: r.name, amount: r.minor!, order } });
    });
    const tripFields: Record<string, string | number> = {};
    if (currency !== trip.budgetCurrency) tripFields.budgetCurrency = currency;
    // The old single figure is replaced by the list.
    if (trip.budgetPerPerson > 0) tripFields.budgetPerPerson = 0;
    if (Object.keys(tripFields).length > 0) changes.push({ type: TYPES.trip, eid: TRIP_EID, fields: tripFields });
    if (changes.length > 0) await save(changes);
    toast('Budget saved');
    closeEditor();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title="Trip budget"
      description="List what you plan to spend on. Each amount is for one person. The app then shows what you have spent against each."
      footer={
        <Button variant="primary" size="lg" block disabled={!!problem} onClick={() => void onSave()}>
          Save budget
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <div>
          <p className="mb-1.5 text-sm font-semibold">Plan the budget in</p>
          <Segmented label="Budget currency" value={currency} onChange={setCurrency} options={(Object.keys(CURRENCIES) as Currency[]).map((c) => ({ value: c, label: c }))} />
        </div>

        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm font-semibold">
            <span>What for</span>
            <span>For one person ({symbol})</span>
          </div>
          <ul className="flex flex-col gap-2">
            {rows.map((r, i) => (
              <li key={r.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <TextInput value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} placeholder={i === 0 ? 'Trekking' : 'What for'} aria-label={`Budget line ${i + 1}: what for`} />
                </div>
                <div className="w-28 shrink-0">
                  <TextInput value={r.amount} onChange={(e) => set(r.id, { amount: e.target.value.replace(/[^\d,]/g, '') })} inputMode="numeric" placeholder="10,000" aria-label={`Budget line ${i + 1}: amount for one person`} className="tnum text-right" />
                </div>
                <button type="button" onClick={() => setRows((list) => (list.length > 1 ? list.filter((x) => x.id !== r.id) : [{ id: newEntityId(), name: '', amount: '' }]))} aria-label={`Remove budget line ${i + 1}`} className="inline-flex size-11 shrink-0 items-center justify-center text-ink-soft active:text-ink">
                  <Trash2 className="size-5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <Button className="mt-3" icon={<Plus className="size-5" aria-hidden />} onClick={() => setRows((list) => [...list, { id: newEntityId(), name: '', amount: '' }])}>
            Add another line
          </Button>
          <div className="mt-3 flex flex-wrap gap-2">
            {IDEAS.filter((idea) => !used.has(idea.toLowerCase())).map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => setRows((list) => (list.some((r) => !r.name.trim() && !r.amount.trim()) ? list.map((r, i) => (i === list.findIndex((x) => !x.name.trim() && !x.amount.trim()) ? { ...r, name: idea } : r)) : [...list, { id: newEntityId(), name: idea, amount: '' }]))}
                className="min-h-9 rounded-full border-2 border-line bg-paper px-3 text-sm font-semibold active:bg-wash"
              >
                + {idea}
              </button>
            ))}
          </div>
        </div>

        {problem ? (
          <p className="text-sm font-semibold text-danger">{problem}</p>
        ) : (
          total > 0 && (
            <p className="rounded-md bg-wash p-3 text-sm">
              <span className="font-bold">{formatMoney(total, currency, { decimals: false })}</span> for one person, <span className="font-bold">{formatMoney(total * members.length, currency, { decimals: false })}</span> for the {members.length} of you.
            </p>
          )
        )}
        <p className="text-sm text-ink-soft">When you add an expense, choose which line it counts towards. Anything you do not mark is shown as “Everything else”.</p>
      </div>
    </Sheet>
  );
}
