import { CONTACT_KINDS, countryOf, newEntityId, orderBetween, toInternational, TYPES, type ContactKind, type PhoneCountry } from '@trek/core';
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { Field, Segmented, TextInput } from '@/ui/fields.tsx';
import { Picker } from '@/ui/Picker.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor } from '../editors.ts';
import type { Health } from './data.ts';

export const CONTACT_KIND_LABEL: Record<ContactKind, string> = {
  personal: 'Personal contact',
  emergency: 'Police and emergency',
  medical: 'Hospital or clinic',
  embassy: 'Embassy',
  rescue: 'Rescue',
  insurance: 'Insurance',
  stay: 'Lodge or hotel',
  transport: 'Driver or transport',
  other: 'Other',
};

export function ContactEditor({ open, id, health }: { open: boolean; id?: string; health: Health }) {
  const { save } = useTrip();
  const existing = id ? health.contacts.find((c) => c.id === id) : undefined;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [kind, setKind] = useState<ContactKind>('personal');
  const [note, setNote] = useState('');
  const [country, setCountry] = useState<PhoneCountry>('NP');

  useEffect(() => {
    if (!open) return;
    setName(existing?.name ?? '');
    setPhone(existing?.phone ?? '');
    setKind(existing?.kind ?? 'personal');
    setNote(existing?.note ?? '');
    setCountry(existing?.dial ? countryOf(existing.dial.split('/')[0]!) : 'NP');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  async function onSave() {
    // Several numbers can be given, separated by "/". Each is stored in full international form for dialling.
    const dial = phone.split('/').map((n) => toInternational(n, country)).filter(Boolean).join('/');
    const fields = { name: name.trim(), phone: phone.trim(), dial, kind, note: note.trim() };
    await save({
      type: TYPES.contact,
      eid: id ?? newEntityId(),
      // Editing a looked-up number makes it the group's own: drop the source so it is not presented as verified.
      fields: existing ? { ...fields, ...(phone.trim() !== existing.phone ? { source: '', checked: '' } : {}) } : { ...fields, source: '', checked: '', order: orderBetween(health.contacts.at(-1)?.order ?? null, null) },
    });
    closeEditor();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={existing ? 'Edit number' : 'Add a number'}
      footer={
        <Button variant="primary" size="lg" block disabled={!name.trim() || !phone.trim()} onClick={() => void onSave()}>
          {existing ? 'Save number' : 'Add number'}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="Name">{(fid) => <TextInput id={fid} value={name} onChange={(e) => setName(e.target.value)} placeholder="Lodge at Chhomrong" />}</Field>
        <Field label="Phone number" hint={`Will be dialled as ${toInternational(phone.split('/')[0] ?? '', country) || 'the number you type'}. Emergency short codes like 100 stay as they are.`}>
          {(fid) => <TextInput id={fid} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />}
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-semibold">Whose number is it</p>
          <Segmented<PhoneCountry> label="Country" value={country} onChange={setCountry} options={[{ value: 'NP', label: 'Nepal +977' }, { value: 'IN', label: 'India +91' }, { value: 'other', label: 'Other' }]} />
          {country === 'other' && <p className="mt-1.5 text-sm text-ink-soft">Type it with its country code, starting with +.</p>}
        </div>
        <Field label="Kind">
          {(fid) => (
            <Picker id={fid} label="Kind of number" value={kind} onChange={(v) => setKind(v as ContactKind)} options={CONTACT_KINDS.map((k) => ({ value: k, label: CONTACT_KIND_LABEL[k] }))} />
          )}
        </Field>
        <Field label="When to call them">{(fid) => <TextInput id={fid} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />}</Field>
        {existing && (
          <Button variant="ghost" onClick={() => void save({ type: TYPES.contact, eid: existing.id, fields: { deleted: true } }).then(closeEditor)} icon={<Trash2 className="size-5" aria-hidden />}>
            Remove this number
          </Button>
        )}
      </div>
    </Sheet>
  );
}
