import { CURRENCIES, KITTY, newEntityId, parseAmount, TYPES, type Currency } from '@trek/core';
import { useEffect, useState } from 'react';
import { nowLocal } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { Field, Segmented, TextInput } from '@/ui/fields.tsx';
import { Picker } from '@/ui/Picker.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor, type EditorState } from '../editors.ts';
import { KITTY_EXPLAINED } from './data.ts';

type State = Extract<EditorState, { kind: 'transfer' }>;

/** Records money moving between people (paying someone back) or into and out of the shared kitty. */
export function TransferEditor({ open, state }: { open: boolean; state: State | null }) {
  const { trip, allMembers, me, save, memberName } = useTrip();
  // The group now, plus the one person this payment was opened for (in case they were removed with money still open).
  const members = allMembers.filter((m) => !m.removed || m.id === state?.from || m.id === state?.to);
  const isKitty = state?.transferKind === 'kitty';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Currency>('INR');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open || !state) return;
    const mine = me?.id ?? '';
    const firstOther = members.find((m) => m.id !== mine)?.id ?? '';
    if (state.transferKind === 'kitty') {
      setFrom(state.from ?? mine);
      setTo('');
    } else if (state.to === mine && state.from && state.from !== mine) {
      // Someone paid me.
      setFrom(state.from);
      setTo(mine);
    } else {
      // I paid someone. (One side of a payment recorded here is always the person holding the phone.)
      setFrom(mine);
      setTo(state.to && state.to !== mine ? state.to : firstOther);
    }
    setDirection('in');
    setAmount(state.amount ? (state.amount % 100 === 0 ? String(state.amount / 100) : (state.amount / 100).toFixed(2)) : '');
    setCurrency(isKitty ? 'NPR' : trip.baseCurrency);
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, state]);

  const minor = parseAmount(amount, currency);
  const actualFrom = isKitty ? (direction === 'in' ? from : KITTY) : from;
  const actualTo = isKitty ? (direction === 'in' ? KITTY : from) : to;
  const canSave = !!minor && !!actualFrom && !!actualTo && actualFrom !== actualTo;

  async function onSave() {
    if (!minor) return;
    await save({
      type: TYPES.transfer,
      eid: newEntityId(),
      fields: { from: actualFrom, to: actualTo, amount: minor, currency, toBase: trip.rates[currency], kind: isKitty ? 'kitty' : 'settle', date: nowLocal().date, note: note.trim() },
    });
    toast(isKitty ? 'Kitty updated' : 'Payment recorded');
    closeEditor();
  }

  const people = members.map((m) => ({ value: m.id, label: m.id === me?.id ? 'You' : m.name }));

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={isKitty ? 'Kitty (shared cash)' : 'Record a payment'}
      description={isKitty ? KITTY_EXPLAINED : 'For when you pay someone back, or someone pays you back, in cash or by UPI. Record it once the money has changed hands.'}
      footer={
        <Button variant="primary" size="lg" block disabled={!canSave} onClick={() => void onSave()}>
          {isKitty ? (direction === 'in' ? 'Add to kitty' : 'Take from kitty') : 'Record payment'}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        {isKitty ? (
          <>
            <Segmented label="Direction" value={direction} onChange={setDirection} options={[{ value: 'in', label: 'Putting money in' }, { value: 'out', label: 'Taking money out' }]} />
            <div>
              <p className="mb-1.5 text-sm font-semibold">{direction === 'in' ? 'Who is putting it in' : 'Who is taking it'}</p>
              <Segmented label="Who" wrap value={from} onChange={setFrom} options={people} />
            </div>
          </>
        ) : (
          <>
            {/* A payment is recorded by one of the two people in it: you paid someone, or someone paid you. */}
            <Segmented
              label="Which way the money went"
              value={from === me?.id ? 'paid' : 'received'}
              onChange={(way) => {
                const other = from === me?.id ? to : from;
                setFrom(way === 'paid' ? (me?.id ?? '') : other);
                setTo(way === 'paid' ? other : (me?.id ?? ''));
              }}
              options={[
                { value: 'paid', label: 'I paid someone' },
                { value: 'received', label: 'Someone paid me' },
              ]}
            />
            <Field label={from === me?.id ? 'Who you paid' : 'Who paid you'}>
              {(id) => (
                <Picker id={id} label="People" value={from === me?.id ? to : from} onChange={(v) => (from === me?.id ? setTo(v) : setFrom(v))} options={people.filter((p) => p.value !== me?.id)} />
              )}
            </Field>
          </>
        )}
        {!isKitty && from === to && <p className="-mt-3 text-sm font-semibold text-danger">Pick two different people.</p>}

        <Field label="Amount">
          {(id) => <TextInput id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="0" className="display tnum h-14 text-xl" />}
        </Field>
        <Segmented label="Currency" value={currency} onChange={setCurrency} options={(Object.keys(CURRENCIES) as Currency[]).map((c) => ({ value: c, label: c }))} />
        <Field label="Note">{(id) => <TextInput id={id} value={note} onChange={(e) => setNote(e.target.value)} placeholder={isKitty ? 'Optional' : `Optional, e.g. UPI to ${memberName(to)}`} />}</Field>
      </div>
    </Sheet>
  );
}
