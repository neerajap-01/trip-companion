import { assessAms, newEntityId, RED_FLAGS, TYPES, type AmsResult, type Checkin } from '@trek/core';
import { useEffect, useState } from 'react';
import { deviceZone, nowLocal } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Field, Segmented, TextInput } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor } from '../editors.ts';
import { FLAG_LABEL, LEVEL_ADVICE, LEVEL_LABEL, LEVEL_TONE, SYMPTOMS } from './data.ts';
import { Link } from '@tanstack/react-router';

type Scores = Record<(typeof SYMPTOMS)[number]['key'], number>;
const ZERO: Scores = { headache: 0, gi: 0, fatigue: 0, dizzy: 0 };

/** A quick "how is everyone feeling" check, scored the standard way (Lake Louise). */
/** With `existing`, the same form corrects a check-in already saved (its time stays as it was). */
export function CheckinEditor({ open, id, existing, tonightEle, place }: { open: boolean; id?: string; existing?: Checkin; tonightEle?: number; place?: string }) {
  const { members, allMembers, me, save } = useTrip();
  const [member, setMember] = useState('');
  const [scores, setScores] = useState<Scores>(ZERO);
  const [flags, setFlags] = useState<string[]>([]);
  const [heartRate, setHeartRate] = useState('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<AmsResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setMember(existing?.member ?? me?.id ?? '');
    setScores(existing ? { headache: existing.headache, gi: existing.gi, fatigue: existing.fatigue, dizzy: existing.dizzy } : ZERO);
    setFlags(existing?.flags ?? []);
    setHeartRate(existing?.heartRate !== undefined ? String(existing.heartRate) : '');
    setNote(existing?.note ?? '');
    setResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  const toggleFlag = (flag: string) => setFlags((list) => (list.includes(flag) ? list.filter((f) => f !== flag) : [...list, flag]));

  async function onSave() {
    const now = nowLocal();
    const hr = Number(heartRate);
    const answers = { ...scores, flags, heartRate: hr >= 30 && hr <= 220 ? hr : null, note: note.trim() };
    await save(
      existing
        ? { type: TYPES.checkin, eid: existing.id, fields: answers }
        : { type: TYPES.checkin, eid: newEntityId(), fields: { member, date: now.date, time: now.time, zone: deviceZone(), ...answers, ele: tonightEle ?? null, place: place ?? '' } },
    );
    setResult(assessAms(scores, flags));
  }

  if (result) {
    const who = member === me?.id ? 'You' : (allMembers.find((m) => m.id === member)?.name ?? 'They');
    return (
      <Sheet open={open} onOpenChange={(o) => !o && closeEditor()} title={LEVEL_LABEL[result.level]} description={`Check-in ${existing ? 'corrected' : 'saved'} for ${who === 'You' ? 'you' : who}. Score ${result.score} of 12. The group can open it to see what was answered.`} footer={<Button variant="primary" size="lg" block onClick={closeEditor}>Done</Button>}>
        <Notice tone={LEVEL_TONE[result.level]}>{LEVEL_ADVICE[result.level]}</Notice>
        {(result.level === 'severe' || result.level === 'emergency') && (
          <Link to="/card" search={{ who: member } as never} onClick={closeEditor} className="mt-4 flex h-14 items-center justify-center rounded-md bg-[#c8102e] font-bold text-white">
            {who === 'You' ? 'Open my emergency card' : `Open ${who}'s emergency card`}
          </Link>
        )}
        <p className="mt-4 text-sm text-ink-soft">This is guidance for looking after each other, not a medical diagnosis. When in doubt, go down: it is the one treatment that always works.</p>
      </Sheet>
    );
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={existing ? 'Correct this check-in' : 'How are you feeling?'}
      description={existing ? 'Change the answers that were wrong. The time of the check-in stays as it was.' : 'Takes half a minute. Worth doing every evening above 2,500 m, and any time someone feels off.'}
      footer={
        <Button variant="primary" size="lg" block disabled={!member} onClick={() => void onSave()}>
          {existing ? 'Save the correction' : 'Save check-in'}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        {members.length > 1 && !existing && (
          <div>
            <p className="mb-1.5 text-sm font-semibold">Checking in for</p>
            <Segmented label="Who" wrap value={member} onChange={setMember} options={members.map((m) => ({ value: m.id, label: m.id === me?.id ? 'Me' : m.name }))} />
          </div>
        )}

        {SYMPTOMS.map((symptom) => (
          <div key={symptom.key}>
            <p className="mb-1.5 text-sm font-semibold">{symptom.label}</p>
            <div role="radiogroup" aria-label={symptom.label} className="grid grid-cols-2 gap-1.5">
              {symptom.options.map((option, value) => {
                const selected = scores[symptom.key] === value;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setScores((s) => ({ ...s, [symptom.key]: value }))}
                    className={cx('min-h-12 rounded-md border-2 px-3 py-1.5 text-left text-sm font-semibold leading-tight transition-colors duration-100', selected ? 'border-ink bg-ink text-snow' : 'border-line bg-paper active:bg-wash')}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        <fieldset className="rounded-md border-2 border-danger p-3">
          <legend className="px-1 text-sm font-bold text-danger">Any of these? They mean go down now</legend>
          {RED_FLAGS.map((flag) => (
            <label key={flag} className="flex min-h-12 cursor-pointer items-center gap-3">
              <input type="checkbox" className="size-6 shrink-0 accent-[#c8102e]" checked={flags.includes(flag)} onChange={() => toggleFlag(flag)} />
              <span>{FLAG_LABEL[flag]}</span>
            </label>
          ))}
        </fieldset>

        <Field label="Resting heart rate" hint="Optional. Count your pulse for 30 seconds and double it.">
          {(id) => <TextInput id={id} inputMode="numeric" value={heartRate} onChange={(e) => setHeartRate(e.target.value.replace(/\D/g, ''))} placeholder="Beats per minute" />}
        </Field>
        <Field label="Anything else">{(id) => <TextInput id={id} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Slept badly, sore knee…" />}</Field>
      </div>
    </Sheet>
  );
}
