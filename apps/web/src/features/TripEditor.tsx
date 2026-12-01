import { TRIP_EID, TYPES, type Json } from '@trek/core';
import { useEffect, useState } from 'react';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { Field, TextInput, Toggle } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor } from './editors.ts';

/** The trip's name and dates, for when a date was wrong or the trip grows longer. Changes are for the whole group. */
export function TripEditor({ open }: { open: boolean }) {
  const { trip, save } = useTrip();
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [noEnd, setNoEnd] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(trip.name);
    setStartDate(trip.startDate);
    setEndDate(trip.endDate);
    setNoEnd(!trip.endDate);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function onSave() {
    if (!name.trim() || !startDate || (!noEnd && !endDate)) return setError(noEnd ? 'Give the trip a name and a first day.' : 'Give the trip a name and both dates.');
    if (!noEnd && endDate < startDate) return setError('The last day is before the first day.');
    const changed: Record<string, Json> = {};
    if (name.trim() !== trip.name) changed.name = name.trim();
    if (startDate !== trip.startDate) changed.startDate = startDate;
    if ((noEnd ? '' : endDate) !== trip.endDate) changed.endDate = noEnd ? '' : endDate;
    if (Object.keys(changed).length > 0) await save({ type: TYPES.trip, eid: TRIP_EID, fields: changed });
    toast(Object.keys(changed).length > 0 ? 'Trip updated for everyone' : 'Nothing changed');
    closeEditor();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title="Trip name and dates"
      description="This changes it for everyone in the group. Plans already made keep their own days."
      footer={
        <Button variant="primary" size="lg" block onClick={() => void onSave()}>
          Save
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="Trip name">{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day">{(id) => <TextInput id={id} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />}</Field>
          {!noEnd && <Field label="Last day">{(id) => <TextInput id={id} type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />}</Field>}
        </div>
        <Toggle label="No last day" detail="For a group that carries on. It is never marked as done, and never cleared from a phone by itself." on={noEnd} onChange={setNoEnd} />
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </Sheet>
  );
}
