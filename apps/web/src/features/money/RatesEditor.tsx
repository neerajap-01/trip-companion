import { TRIP_EID, TYPES, type Currency } from '@trek/core';
import { useEffect, useState } from 'react';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { TextInput } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor } from '../editors.ts';
import { rateFromShown, rateIsInverted, rateShown, type Money } from './data.ts';

/**
 * The trip's exchange rates, for expenses added from now on. Every expense already entered keeps
 * the rate it was entered with; one that needs a different rate is changed on that expense itself.
 * (There is deliberately no way to re-rate all past expenses at once: that silently moves every balance.)
 */
export function RatesEditor({ open }: { money: Money; open: boolean }) {
  const { trip, save } = useTrip();
  const others = (Object.keys(trip.rates) as Currency[]).filter((c) => c !== trip.baseCurrency);
  const [shown, setShown] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setShown(Object.fromEntries(others.map((c) => [c, String(rateShown(trip.rates[c]))])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const next: Partial<Record<Currency, number>> = {};
  for (const c of others) {
    const n = Number(shown[c]);
    if (n > 0 && Number.isFinite(n)) next[c] = rateFromShown(n, rateIsInverted(trip.rates[c]));
  }
  const changed = others.filter((c) => next[c] !== undefined && Math.abs(next[c]! - trip.rates[c]) > 1e-12);
  const valid = others.every((c) => next[c] !== undefined);

  async function onSave() {
    await save({ type: TYPES.trip, eid: TRIP_EID, fields: { rates: { ...trip.rates, ...next } } });
    closeEditor();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title="Exchange rates"
      description={`Balances are kept in ${trip.baseCurrency}. The official rate is 1 INR = 1.6 NPR; money changers and cards differ a little.`}
      footer={
        <Button variant="primary" size="lg" block disabled={!valid || changed.length === 0} onClick={() => void onSave()}>
          Save rates
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {others.map((c) => {
          const inverted = rateIsInverted(trip.rates[c]);
          return (
            <label key={c} className="flex items-center gap-3">
              <span className="w-20 shrink-0 font-semibold">{inverted ? `1 ${trip.baseCurrency} =` : `1 ${c} =`}</span>
              <TextInput className="flex-1" inputMode="decimal" value={shown[c] ?? ''} onChange={(e) => setShown((s) => ({ ...s, [c]: e.target.value.replace(/[^\d.]/g, '') }))} aria-label={`Rate for ${c}`} />
              <span className="w-10 shrink-0 font-semibold">{inverted ? c : trip.baseCurrency}</span>
            </label>
          );
        })}
        <p className="text-sm text-ink-soft">
          A new rate is used for expenses added from now on. Expenses already entered keep the rate they were entered with. To change the rate of one of them, open it, tap Edit, tap the currency next to the amount, then “Use a different rate for this one”.
        </p>
      </div>
    </Sheet>
  );
}
