import { parseAmount, TRIP_EID, TYPES } from '@trek/core';
import { useEffect, useState } from 'react';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { Field, TextInput } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor } from '../editors.ts';
import { CASH_EXPLAINED } from './data.ts';

const text = (minor: number) => (minor > 0 ? String(Math.round(minor / 100)) : '');

/** Optional: how much cash to carry for the days with no cash machines. */
export function CashEditor({ open }: { open: boolean }) {
  const { trip, save } = useTrip();
  const [daily, setDaily] = useState('');
  const [buffer, setBuffer] = useState('25');
  useEffect(() => {
    if (!open) return;
    setDaily(text(trip.trailDaily));
    setBuffer(String(trip.cashBufferPct));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const amount = daily.trim() === '' ? 0 : parseAmount(daily, 'NPR');
  const spare = Math.min(200, Math.max(0, Number(buffer) || 0));

  async function onSave(value: number) {
    await save({ type: TYPES.trip, eid: TRIP_EID, fields: { trailDaily: value, cashBufferPct: spare } });
    toast(value > 0 ? 'Saved' : 'Cash to carry switched off');
    closeEditor();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title="Cash to carry"
      description={CASH_EXPLAINED}
      footer={
        <div className="flex flex-col gap-2">
          <Button variant="primary" size="lg" block disabled={!amount} onClick={() => amount && void onSave(amount)}>
            Work it out
          </Button>
          {trip.trailDaily > 0 && (
            <Button block onClick={() => void onSave(0)}>
              Switch this off
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="What one person spends in a day there (NPR)" hint="Your own estimate for food, a bed, charging, hot water and tea. In Nepali rupees, because that is the cash you will carry.">
          {(id) => <TextInput id={id} inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value.replace(/[^\d,]/g, ''))} placeholder="Your estimate" className="display tnum h-14 text-xl" />}
        </Field>
        <Field label="Spare on top (%)" hint="For prices higher than expected, an extra night, or a porter in an emergency.">
          {(id) => <TextInput id={id} inputMode="numeric" value={buffer} onChange={(e) => setBuffer(e.target.value.replace(/\D/g, '').slice(0, 3))} className="w-28" />}
        </Field>
        <p className="text-sm text-ink-soft">The days counted are the ones marked as trekking in your plan.</p>
      </div>
    </Sheet>
  );
}
