import { zoneTag } from '@/lib/time.ts';
import { StopExtras } from './Extras.tsx';
import { formatTime, TYPES, zoneShort, type AscentWarning, type Night, type Stop, type Task } from '@trek/core';
import { ChevronDown, Pencil, TriangleAlert } from 'lucide-react';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { FitLine } from '@/ui/FitLine.tsx';
import { openEditor } from '../editors.ts';
import { KIND_LABEL, metres, MODE_LABEL, stopTitle } from './data.ts';
import { KindIcon, PersonalTag, StatusTag, StopTitle, stopWarningList, stopWarnings, TaskCheck, timeRange } from './StopCard.tsx';

interface Props {
  stop: Stop;
  tasks: Task[];
  /** Where the group slept the night before, to describe the altitude change. */
  previousNight?: Night;
  ascent?: AscentWarning;
  /** The day is over: drawn more quietly, and no cautions about a walk already done. */
  past: boolean;
  open: boolean;
  onToggle: () => void;
  onHistory: () => void;
}

const QUICK = 'inline-flex min-h-11 items-center text-sm font-semibold underline decoration-line decoration-2 underline-offset-4 active:decoration-ink';

/**
 * One stop on the Plan screen. Closed, it is a single calm row: when, what, and one quiet line if
 * something needs care. Tapping it opens the rest (notes, to-dos, cautions in full) and the actions.
 */
export function StopRow({ stop, tasks, previousNight, ascent, past, open, onToggle, onHistory }: Props) {
  const { save, readOnly } = useTrip();
  const time = timeRange(stop);
  const kind = stop.kind === 'transport' ? MODE_LABEL[stop.mode] : KIND_LABEL[stop.kind];
  const warnings = past ? [] : stopWarningList(stop, ascent);
  const todo = tasks.filter((t) => !t.done).length;
  const gain = stop.overnight && stop.ele !== undefined && previousNight?.ele !== undefined ? stop.ele - previousNight.ele : null;
  const legs = stop.legs.filter((l) => l.from || l.to);
  const panel = `stop-${stop.id}`;

  return (
    <article className={cx('border-l-[3px] pl-3', past ? 'border-line' : 'border-ink')}>
      <div className={cx('relative flex min-h-14 items-center gap-2 py-1.5', !open && 'active:bg-wash')}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm text-ink-soft">
            <KindIcon stop={stop} className="size-4 shrink-0" />
            <span className="truncate">
              {time || kind}
              {todo > 0 && `, ${todo} to do`}
            </span>
          </p>
          <h3 className={cx('display', past && 'text-ink-soft')}>
            <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle} className="block w-full text-left after:absolute after:inset-0">
              <FitLine max={20} min={15}>
                <StopTitle stop={stop} />
              </FitLine>
            </button>
          </h3>
          {!open && warnings.length > 0 && (
            <p className="mt-0.5 flex items-start gap-1.5 text-sm">
              <TriangleAlert className={cx('mt-0.5 size-4 shrink-0', warnings.some((w) => w.tone === 'danger') ? 'text-danger' : 'text-ink-soft')} aria-hidden />
              <span>{warnings.map((w) => w.title.replace(/^This ends/, 'Ends')).join('. ')}</span>
            </p>
          )}
        </div>
        {stop.owner && <PersonalTag />}
        {stop.status !== 'idea' && <StatusTag status={stop.status} />}
        <ChevronDown className={cx('size-5 shrink-0 text-ink-soft transition-transform duration-150', open && 'rotate-180')} aria-hidden />
      </div>

      {open && (
        <div id={panel} className="pb-3 pt-1">
          <p className="text-sm text-ink-soft">
            {kind}
            {time && zoneTag(stop.zone) && !time.includes(zoneShort(stop.zone)) && `, times in ${zoneShort(stop.zone)}`}
          </p>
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
          {!past && warnings.length > 0 && <div className="mt-2 space-y-2">{stopWarnings(stop, ascent)}</div>}
          {tasks.length > 0 && (
            <div className="mt-1">
              {tasks.map((task) => (
                <TaskCheck key={task.id} task={task} />
              ))}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* A saved copy keeps only the history: who changed this stop, and when. */}
            {!readOnly && (
              <>
                <Button onClick={() => openEditor({ kind: 'stop', id: stop.id })} aria-label={`Edit ${stopTitle(stop)}`} icon={<Pencil className="size-4" aria-hidden />}>
                  Edit
                </Button>
                <button type="button" className={QUICK} onClick={() => openEditor({ kind: 'expense', stopId: stop.id })}>
                  Add cost
                </button>
                <button type="button" className={QUICK} onClick={() => void save({ type: TYPES.stop, eid: stop.id, fields: { status: stop.status === 'done' ? (stop.booking ? 'booked' : 'idea') : 'done' } })}>
                  {stop.status === 'done' ? 'Not done' : 'Mark done'}
                </button>
              </>
            )}
            <button type="button" className={QUICK} onClick={onHistory}>
              History
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
