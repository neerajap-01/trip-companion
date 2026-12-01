import { BLOOD_GROUPS, formatPhone, toInternational, TYPES, type Json, type Member, type MemberColor, type PhoneCountry } from '@trek/core';
import { useEffect, useState } from 'react';
import { useClipUrl } from '@/lib/clip.ts';
import { putFile } from '@/lib/files.ts';
import { useTrip } from '@/lib/trip.tsx';
import { avatarOf, PicturePicker } from '@/ui/avatars.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Field, Segmented, TextArea, TextInput } from '@/ui/fields.tsx';
import { Picker } from '@/ui/Picker.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor } from '../editors.ts';

const FIELDS = ['name', 'phone', 'nationality', 'dob', 'bloodGroup', 'medical', 'emergencyName', 'emergencyPhone', 'emergencyRelation', 'emergency2Name', 'emergency2Phone', 'emergency2Relation', 'insurer', 'policyNo', 'insurerPhone'] as const;
type Draft = Pick<Member, (typeof FIELDS)[number]>;
const PHONE_FIELDS: readonly string[] = ['phone', 'emergencyPhone', 'emergency2Phone', 'insurerPhone'];

/** The details a rescuer or a doctor would ask for. Shared with the group so anyone can read them out. */
export function ProfileEditor({ open, memberId }: { open: boolean; memberId?: string }) {
  const { tripId, members, me, save } = useTrip();
  const member = members.find((m) => m.id === memberId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [country, setCountry] = useState<PhoneCountry>('IN');
  const [avatar, setAvatar] = useState('');
  const [photo, setPhoto] = useState('');
  // A moving picture just recorded (a file, not saved yet), or null when a plain photo has replaced the one there was.
  const [newClip, setNewClip] = useState<Blob | null | undefined>(undefined);
  const [newClipUrl, setNewClipUrl] = useState('');
  const keptClipUrl = useClipUrl(tripId, member?.clip || undefined);
  useEffect(() => {
    if (!newClip) return setNewClipUrl('');
    const url = URL.createObjectURL(newClip);
    setNewClipUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [newClip]);
  const [color, setColor] = useState<MemberColor>('ember');
  const set = (key: keyof Draft, value: string) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  useEffect(() => {
    if (open && member) {
      setDraft(Object.fromEntries(FIELDS.map((f) => [f, member[f]])) as Draft);
      setAvatar(avatarOf(member));
      setPhoto(member.photo);
      setNewClip(undefined);
      setColor(member.color);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memberId]);

  async function onSave() {
    if (!draft || !member) return;
    const changed: Record<string, Json> = {};
    for (const f of FIELDS) {
      // Phone numbers are stored in full international form, so calls and WhatsApp work from any SIM.
      const value = PHONE_FIELDS.includes(f) ? formatPhone(toInternational(draft[f], country)) : draft[f].trim();
      if (value !== member[f]) changed[f] = value;
    }
    if (avatar !== member.avatar) changed.avatar = avatar;
    if (photo !== member.photo) changed.photo = photo;
    // The moving picture is a file of its own: kept on this device, sent when there is a connection.
    if (newClip) changed.clip = await putFile(tripId, newClip);
    else if (newClip === null && member.clip) changed.clip = '';
    if (color !== member.color) changed.color = color;
    if (Object.keys(changed).length > 0) await save({ type: TYPES.member, eid: member.id, fields: changed });
    toast('Details saved');
    closeEditor();
  }

  if (!draft || !member) return <Sheet open={false} onOpenChange={() => {}} title="Details">{null}</Sheet>;
  const mine = member.id === me?.id;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={mine ? 'Your emergency details' : `${member.name}'s emergency details`}
      description="Everyone in the group can see these, so any of you can read them out to a doctor or a rescue team."
      footer={
        <Button variant="primary" size="lg" block disabled={!draft.name.trim()} onClick={() => void onSave()}>
          Save details
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="Name">{(id) => <TextInput id={id} value={draft.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        <div>
          <p className="mb-2 text-sm font-semibold">Picture</p>
          <PicturePicker art={avatar} color={color} photo={photo} moving={mine ? (newClip === undefined ? keptClipUrl : newClipUrl) : undefined} onChange={(next) => (setAvatar(next.art), setColor(next.color), setPhoto(next.photo ?? photo), next.clip !== undefined && setNewClip(next.clip))} taken={members.filter((m) => m.id !== member.id).map((m) => m.color)} />
          <p className="mt-2 text-sm text-ink-soft">Shown on the map and next to your messages.</p>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-semibold">Phone numbers below are from</p>
          <Segmented<PhoneCountry> label="Country of the phone numbers" value={country} onChange={setCountry} options={[{ value: 'IN', label: 'India +91' }, { value: 'NP', label: 'Nepal +977' }, { value: 'other', label: 'Other' }]} />
          <p className="mt-1.5 text-sm text-ink-soft">{country === 'other' ? 'Type each number with its country code, starting with +.' : 'Type the numbers as you normally would; the country code is added for you.'}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Blood group">
            {(id) => (
              <Picker id={id} label="Blood group" value={draft.bloodGroup} onChange={(v) => set('bloodGroup', v)} options={[{ value: '', label: 'Not known' }, ...BLOOD_GROUPS.map((g) => ({ value: g, label: g }))]} />
            )}
          </Field>
          <Field label="Phone">{(id) => <TextInput id={id} type="tel" value={draft.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nationality">{(id) => <TextInput id={id} value={draft.nationality} onChange={(e) => set('nationality', e.target.value)} placeholder="Indian" />}</Field>
          <Field label="Date of birth">{(id) => <TextInput id={id} type="date" value={draft.dob} onChange={(e) => set('dob', e.target.value)} />}</Field>
        </div>
        <Field label="Medical notes" hint="Allergies, regular medicines, asthma, anything a doctor should know.">
          {(id) => <TextArea id={id} value={draft.medical} onChange={(e) => set('medical', e.target.value)} />}
        </Field>

        <h3 className="display -mb-2 text-lg">Who to call at home</h3>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Their name">{(id) => <TextInput id={id} value={draft.emergencyName} onChange={(e) => set('emergencyName', e.target.value)} />}</Field>
          <Field label="Relation">{(id) => <TextInput id={id} value={draft.emergencyRelation} onChange={(e) => set('emergencyRelation', e.target.value)} placeholder="Father, sister…" />}</Field>
        </div>
        <Field label="Their phone">
          {(id) => <TextInput id={id} type="tel" value={draft.emergencyPhone} onChange={(e) => set('emergencyPhone', e.target.value)} />}
        </Field>

        <h3 className="display -mb-2 text-lg">A second person at home (optional)</h3>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Second name">{(id) => <TextInput id={id} value={draft.emergency2Name} onChange={(e) => set('emergency2Name', e.target.value)} />}</Field>
          <Field label="Second relation">{(id) => <TextInput id={id} value={draft.emergency2Relation} onChange={(e) => set('emergency2Relation', e.target.value)} placeholder="Friend, mother…" />}</Field>
        </div>
        <Field label="Second phone" hint="An SOS is prepared for both people.">
          {(id) => <TextInput id={id} type="tel" value={draft.emergency2Phone} onChange={(e) => set('emergency2Phone', e.target.value)} />}
        </Field>

        <h3 className="display -mb-2 text-lg">Travel insurance</h3>
        <Field label="Insurer">{(id) => <TextInput id={id} value={draft.insurer} onChange={(e) => set('insurer', e.target.value)} />}</Field>
        <Field label="Policy number">{(id) => <TextInput id={id} value={draft.policyNo} onChange={(e) => set('policyNo', e.target.value)} autoCapitalize="characters" />}</Field>
        <Field label="Emergency helpline" hint="The 24-hour number to call before a helicopter rescue. Most insurers must approve it first.">
          {(id) => <TextInput id={id} type="tel" value={draft.insurerPhone} onChange={(e) => set('insurerPhone', e.target.value)} />}
        </Field>
      </div>
    </Sheet>
  );
}
