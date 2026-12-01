import { describeDate, formatTime, type AmsLevel } from '@trek/core';
import { Link } from '@tanstack/react-router';
import { Pencil } from 'lucide-react';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor, openEditor } from '../editors.ts';
import { assess, FLAG_LABEL, LEVEL_ADVICE, LEVEL_LABEL, LEVEL_TONE, SYMPTOMS, type Health } from './data.ts';

const SERIOUS: AmsLevel[] = ['severe', 'emergency'];

/**
 * One check-in, read-only: what the result was and exactly what was answered to get it. A word like
 * "Emergency" on its own tells nobody what is wrong; this shows the answers behind it, to the person
 * and to the rest of the group. Whoever it is about, or whoever recorded it, can correct it.
 */
export function CheckinDetail({ health, open, id }: { health: Health; open: boolean; id?: string }) {
  const { allMembers: members, me, memberName, readOnly } = useTrip();
  const c = id ? health.checkins.find((x) => x.id === id) : undefined;
  if (!c) return <Sheet open={false} onOpenChange={() => {}} title="Check-in">{null}</Sheet>;
  const result = assess(c);
  const mine = c.member === me?.id;
  const who = mine ? 'You' : (members.find((m) => m.id === c.member)?.name ?? 'Someone');
  const d = describeDate(c.date);
  const canChange = (mine || c.author === me?.id) && !readOnly;
  const latest = health.latest.get(c.member)?.id === c.id;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={LEVEL_LABEL[result.level]}
      description={`${who === 'You' ? 'Your' : `${who}'s`} check-in, ${d.weekday} ${d.day} ${d.month}${c.time ? ` at ${formatTime(c.time)}` : ''}. Score ${result.score} of 12.`}
      footer={
        canChange ? (
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => openEditor({ kind: 'checkin', id: c.id })} icon={<Pencil className="size-5" aria-hidden />}>
              Correct this one
            </Button>
            <Button variant="primary" onClick={() => openEditor({ kind: 'checkin' })}>
              Check in again
            </Button>
          </div>
        ) : (
          <Button variant="primary" size="lg" block onClick={closeEditor}>
            Close
          </Button>
        )
      }
    >
      <Notice tone={LEVEL_TONE[result.level]}>{LEVEL_ADVICE[result.level]}</Notice>
      {!latest && <p className="mt-2 text-sm text-ink-soft">This is an earlier check-in. {who === 'You' ? 'You have' : `${who} has`} checked in again since.</p>}

      {c.flags.length > 0 && (
        <div className="mt-4 rounded-md border-2 border-danger p-3">
          <p className="text-sm font-bold text-danger">Ticked, and each one means go down now</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {c.flags.map((flag) => (
              <li key={flag} className="font-semibold">
                {FLAG_LABEL[flag] ?? flag}
              </li>
            ))}
          </ul>
        </div>
      )}

      <dl className="mt-4 divide-y divide-line border-y border-line" aria-label="What was answered">
        {SYMPTOMS.map((symptom) => {
          const value = c[symptom.key];
          return (
            <div key={symptom.key} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-ink-soft">{symptom.label}</dt>
              <dd className={cx('text-right font-semibold', value >= 2 && 'text-danger')}>
                {symptom.options[value] ?? symptom.options[0]}
                <span className="ml-1.5 text-sm font-normal text-ink-soft">{value} of 3</span>
              </dd>
            </div>
          );
        })}
        {c.heartRate !== undefined && (
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-ink-soft">Resting heart rate</dt>
            <dd className="tnum text-right font-semibold">{c.heartRate} a minute</dd>
          </div>
        )}
        {(c.place || c.ele !== undefined) && (
          <div className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-ink-soft">Where</dt>
            <dd className="tnum text-right font-semibold">{[c.place, c.ele !== undefined ? `${Math.round(c.ele).toLocaleString('en-US')} m` : ''].filter(Boolean).join(', ')}</dd>
          </div>
        )}
        {c.note && (
          <div className="py-2.5">
            <dt className="text-ink-soft">Anything else</dt>
            <dd className="font-semibold">{c.note}</dd>
          </div>
        )}
      </dl>
      <p className="mt-2 text-sm text-ink-soft">
        {c.author && c.author !== c.member ? `Recorded by ${c.author === me?.id ? 'you' : memberName(c.author)}. ` : ''}
        {c.updated !== c.created ? 'Corrected since it was first saved.' : ''}
      </p>

      {SERIOUS.includes(result.level) && (
        // The card of the person this check-in is about, not the general emergency page.
        <Link to="/card" search={{ who: c.member } as never} onClick={closeEditor} className="mt-3 flex h-14 items-center justify-center rounded-md bg-[#c8102e] font-bold text-white">
          {c.member === me?.id ? 'Open my emergency card' : `Open ${memberName(c.member)}'s emergency card`}
        </Link>
      )}
      <p className="mt-3 text-sm text-ink-soft">Guidance for looking after each other, not a medical diagnosis. When in doubt, go down.</p>
    </Sheet>
  );
}
