import { darkWarning, formatDuration, formatTime, startsBeforeSunrise, TYPES, utcToZoned, zoneShort, type AscentWarning, type Night, type Stop, type Task } from '@trek/core';
import { BedDouble, Bus, CarFront, Check, Footprints, Lock, MapPin, Mountain, Pencil, Plane, Sparkles, StickyNote, Utensils } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_POSITION } from '@/lib/theme.ts';
import { zoneTag } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { cx } from '@/ui/cx.ts';
import { FitLine } from '@/ui/FitLine.tsx';
import { openEditor } from '../editors.ts';
import { StopExtras } from './Extras.tsx';
import { isRoute, KIND_LABEL, metres, MODE_LABEL, STATUS_LABEL, stopTitle } from './data.ts';

export function KindIcon({ stop, className }: { stop: Stop; className?: string }) {
  const Icon =
    stop.kind === 'trek' ? Footprints
    : stop.kind === 'stay' ? BedDouble
    : stop.kind === 'food' ? Utensils
    : stop.kind === 'activity' ? Sparkles
    : stop.kind === 'rest' ? Mountain
    : stop.kind === 'note' ? StickyNote
    : stop.kind === 'transport' ? (stop.mode === 'flight' ? Plane : stop.mode === 'bus' ? Bus : stop.mode === 'walk' ? Footprints : CarFront)
    : MapPin;
  return <Icon className={className} aria-hidden />;
}

/** Marks a personal plan: one only its owner sees. */
export function PersonalTag() {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-sm bg-glacier-wash px-1.5 text-xs font-bold text-ink">
      <Lock className="size-3.5" aria-hidden />
      Only you
    </span>
  );
}

export function StatusTag({ status }: { status: Stop['status'] }) {
  return (
    <span
      className={cx(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-bold',
        status === 'booked' && 'bg-ok-wash text-ok',
        status === 'done' && 'bg-wash text-ink-soft',
        status === 'tentative' && 'bg-amber-wash text-ink',
        status === 'idea' && 'border border-dashed border-line text-ink-soft',
      )}
    >
      {status === 'done' && <Check className="size-3.5" aria-hidden />}
      {STATUS_LABEL[status]}
    </span>
  );
}

/** Route titles keep the square brackets from the group's handwritten plan. */
export function StopTitle({ stop, className }: { stop: Stop; className?: string }) {
  if (!isRoute(stop)) return <span className={className}>{stopTitle(stop)}</span>;
  return (
    <span className={className}>
      <span className="text-ink-soft" aria-hidden>
        [{' '}
      </span>
      {stop.from} <span aria-label="to">→</span> {stop.to}
      <span className="text-ink-soft" aria-hidden>
        {' '}
        ]
      </span>
    </span>
  );
}

export function timeRange(stop: Stop): string {
  // Times are the place's own. They carry its zone only when this phone's clock is on a different one.
  const tag = zoneTag(stop.zone) ? ` ${zoneTag(stop.zone)}` : '';
  if (stop.start && stop.end) return `${formatTime(stop.start)} to ${formatTime(stop.end)}${tag}`;
  if (stop.start) return `From ${formatTime(stop.start)}${tag}`;
  if (stop.end) return `Until ${formatTime(stop.end)}${tag}`;
  return '';
}

/**
 * A tickable task. `icon` sits between the box and the words (the packing lists use it); `disabled` is for
 * someone else's own list, which can be looked at but not ticked.
 */
export function TaskCheck({ task, icon, disabled }: { task: Task; icon?: ReactNode; disabled?: boolean }) {
  const { save, me, readOnly } = useTrip();
  // Show the tap at once; the saved value catches up a moment later (longer on a slow phone).
  const [tapped, setTapped] = useState<boolean | null>(null);
  useEffect(() => {
    if (tapped !== null && tapped === task.done) setTapped(null);
  }, [tapped, task.done]);
  const checked = tapped ?? task.done;
  return (
    <label className={cx('flex min-h-12 items-center gap-3 py-1', disabled ? 'cursor-default' : 'cursor-pointer')}>
      <input
        type="checkbox"
        className="size-6 shrink-0 accent-[var(--ink)] disabled:opacity-60"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          // In a saved copy nothing is saved, so the tick must not look as if it was.
          if (!readOnly) setTapped(e.target.checked);
          void save({ type: TYPES.task, eid: task.id, fields: { done: e.target.checked, doneBy: e.target.checked ? (me?.id ?? '') : '' } });
        }}
      />
      {icon}
      <span className={cx('min-w-0 flex-1', checked && 'text-ink-soft line-through')}>{task.title}</span>
    </label>
  );
}

export interface StopWarning {
  key: string;
  tone: 'warn' | 'danger';
  title: string;
  body: string;
}

/** The daylight and altitude cautions for one stop, as words. Empty when there is nothing to say. */
export function stopWarningList(stop: Stop, ascent: AscentWarning | undefined): StopWarning[] {
  const out: StopWarning[] = [];
  const onFoot = stop.kind === 'trek' || stop.mode === 'walk';
  if (onFoot) {
    const dark = darkWarning(stop, DEFAULT_POSITION);
    if (dark) {
      const sunset = formatTime(utcToZoned(dark.sunset, stop.zone).time);
      out.push({
        key: 'dark',
        tone: dark.afterSunset ? 'danger' : 'warn',
        title: dark.afterSunset ? 'This ends after dark' : 'This ends as the light goes',
        body: `Sunset is ${sunset}, and valleys lose the light about 45 minutes sooner. The plan runs ${formatDuration(dark.minutesLate)} past that. Leave earlier, stop sooner, or have headlamps ready.`,
      });
    }
    const early = startsBeforeSunrise(stop, DEFAULT_POSITION);
    if (early && early >= 20) {
      out.push({ key: 'early', tone: 'warn', title: 'Starts in the dark', body: `The start is ${formatDuration(early)} before sunrise. Headlamps on, and watch the stone steps.` });
    }
  }
  if (ascent && stop.overnight) {
    out.push({
      key: 'ascent',
      tone: 'warn',
      title: `Sleeping ${metres(ascent.gain)} higher than the night before`,
      body: `Above 3,000 m the usual advice is about 500 m a night. This is ${metres(ascent.excess)} more, so watch each other for headache, nausea and unusual tiredness, and be ready to stop lower.`,
    });
  }
  return out;
}

/** The same cautions as boxed notices. */
export function stopWarnings(stop: Stop, ascent: AscentWarning | undefined): ReactNode[] {
  return stopWarningList(stop, ascent).map((w) => (
    <Notice key={w.key} tone={w.tone} title={w.title}>
      {w.body}
    </Notice>
  ));
}

interface Props {
  stop: Stop;
  tasks: Task[];
  /** Where the group slept the night before, to describe the altitude change. */
  previousNight?: Night;
  ascent?: AscentWarning;
}

const QUICK = 'inline-flex min-h-11 items-center text-sm font-semibold underline decoration-line decoration-2 underline-offset-4 active:decoration-ink';

export function StopCard({ stop, tasks, previousNight, ascent }: Props) {
  const { save, readOnly } = useTrip();
  const time = timeRange(stop);
  const warnings = stopWarnings(stop, ascent);
  const gain = stop.overnight && stop.ele !== undefined && previousNight?.ele !== undefined ? stop.ele - previousNight.ele : null;
  const legs = stop.legs.filter((l) => l.from || l.to);

  return (
    <article className="relative border-l-[3px] border-ink py-1 pl-3">
      <div className="flex items-center gap-2">
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-ink-soft">
          <KindIcon stop={stop} className="size-4 shrink-0" />
          <span className="truncate">{stop.kind === 'transport' ? MODE_LABEL[stop.mode] : KIND_LABEL[stop.kind]}</span>
        </p>
        {stop.owner && <PersonalTag />}
        <StatusTag status={stop.status} />
        {!readOnly && (
          <button type="button" onClick={() => openEditor({ kind: 'stop', id: stop.id })} className="-my-3 -mr-3 inline-flex size-12 items-center justify-center text-ink-soft active:text-ink" aria-label={`Edit ${stopTitle(stop)}`}>
            <Pencil className="size-5" aria-hidden />
          </button>
        )}
      </div>
      <h3 className="display mt-1">
        <FitLine max={21} min={15}>
          <StopTitle stop={stop} />
        </FitLine>
      </h3>
      {time && <p className="mt-0.5 text-sm font-semibold">{time}</p>}

      {legs.length > 0 && (
        <ol className="mt-1 space-y-0.5 text-sm">
          {legs.map((leg, i) => (
            <li key={i}>
              <span className="font-semibold">
                {leg.from} → {leg.to}
              </span>
              {leg.dep && `, leaves ${formatTime(leg.dep)} ${zoneShort(leg.depZone)}`}
              {leg.arr && `, lands ${formatTime(leg.arr)} ${zoneShort(leg.arrZone)}`}
              {leg.note && <span className="text-ink-soft">. {leg.note}</span>}
            </li>
          ))}
        </ol>
      )}

      {stop.ele !== undefined && (stop.overnight || stop.kind === 'trek') && (
        <p className="mt-1 text-sm">
          {stop.overnight ? 'Sleeping at ' : 'Reaches '}
          <span className="tnum font-semibold">{metres(stop.ele)}</span>
          {gain !== null && Math.abs(gain) >= 50 && (
            <span className="text-ink-soft">
              , {metres(Math.abs(gain))} {gain > 0 ? 'higher' : 'lower'} than last night
            </span>
          )}
        </p>
      )}

      <StopExtras stop={stop} />
      {(stop.booking || stop.contact) && (
        <p className="mt-1 text-sm">
          {stop.booking && <span>Booking {stop.booking}. </span>}
          {stop.contact && (
            <a href={`tel:${stop.contact.replace(/[^\d+]/g, '')}`} className="font-semibold underline underline-offset-2">
              Call {stop.contact}
            </a>
          )}
        </p>
      )}

      {stop.decision && (
        <div className="mt-2">
          <Notice tone="info" title="Decide on the day">
            {stop.decision}
          </Notice>
        </div>
      )}
      {warnings.length > 0 && <div className="mt-2 space-y-2">{warnings}</div>}

      {tasks.length > 0 && (
        <div className="mt-1">
          {tasks.map((task) => (
            <TaskCheck key={task.id} task={task} />
          ))}
        </div>
      )}
      {!readOnly && (
        <div className="mt-1 flex flex-wrap gap-x-5">
          <button type="button" className={QUICK} onClick={() => openEditor({ kind: 'expense', stopId: stop.id })}>
            Add cost
          </button>
          <button type="button" className={QUICK} onClick={() => void save({ type: TYPES.stop, eid: stop.id, fields: { status: stop.status === 'done' ? (stop.booking ? 'booked' : 'idea') : 'done' } })}>
            {stop.status === 'done' ? 'Not done after all' : 'Mark done'}
          </button>
        </div>
      )}
    </article>
  );
}
