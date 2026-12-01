import { changeLog, describeDate, formatTime, TYPES, utcToZoned } from '@trek/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '@/lib/db.ts';
import { deviceZone } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { describeLog, SCOPE_TYPES, type HistoryItem, type Scope } from './describe.ts';

const PAGE = 50;

/**
 * Who changed what, and when, newest first. Read from the change log itself, so nothing can be
 * missing or edited. Only the kinds of change this list is about are read from the phone's storage,
 * and only again when one of them changes.
 */
export function useHistory(scope: Scope): HistoryItem[] | undefined {
  const { tripId, me, memberName, trip } = useTrip();
  const ops = useLiveQuery(() => db.ops.where('[trip+type]').anyOf(SCOPE_TYPES[scope].map((type) => [tripId, type])).toArray(), [tripId, scope]);
  const log = useMemo(() => (ops ? changeLog(ops) : undefined), [ops]);
  const myId = me?.id ?? '';
  return useMemo(
    // Changes made while the trip was being set up have no person behind them, and are left out.
    () => log && describeLog(log, scope, { me: myId, name: memberName, base: trip.baseCurrency, budget: trip.budgetCurrency }).filter((item) => item.member).reverse(),
    [log, scope, myId, memberName, trip.baseCurrency, trip.budgetCurrency],
  );
}

interface Props {
  scope: Scope;
  /** Only changes to this stop and its to-dos. */
  stopId?: string;
  /** What to say when there is nothing yet. */
  empty: string;
  /** Called when a line is tapped, for lines whose subject still exists. */
  onOpen?: (item: HistoryItem) => void;
}

export function HistoryList({ scope, stopId, empty, onOpen }: Props) {
  const { me, memberName, tripId } = useTrip();
  const all = useHistory(scope);
  const [shown, setShown] = useState(PAGE);
  const zone = deviceZone();
  // Whose each personal plan is (deleted ones included), so that changes to someone else's never show here.
  const owners = useLiveQuery(async () => new Map((await db.entities.where('[trip+type]').equals([tripId, TYPES.stop]).toArray()).map((e) => [e.eid, typeof e.fields.owner === 'string' ? e.fields.owner : ''])), [tripId]);
  const items = useMemo(() => {
    const mine = all?.filter((item) => !item.stopId || !owners?.get(item.stopId) || owners.get(item.stopId) === me?.id);
    return stopId ? mine?.filter((item) => item.stopId === stopId) : mine;
  }, [all, stopId, owners, me?.id]);
  if (!items) return null;
  if (items.length === 0) return <p className="mt-4 text-sm text-ink-soft">{empty}</p>;

  return (
    <>
      <ul className="divide-y divide-line border-y border-line" aria-label="Changes, newest first">
        {items.slice(0, shown).map((item) => {
          const when = utcToZoned(item.at, zone);
          const d = describeDate(when.date);
          const body = (
            <>
              <span className="block">
                <span className="font-semibold">{item.member === me?.id ? 'You' : memberName(item.member)}</span> {item.text}
              </span>
              {item.details.length > 0 && (
                <span className="mt-1 block space-y-0.5 text-sm">
                  {item.details.map((detail) => (
                    <span key={detail.label} className="block">
                      <span className="text-ink-soft">{detail.label}: </span>
                      {detail.from && (
                        <>
                          <span className="sr-only">was </span>
                          <span className="text-ink-soft line-through">{detail.from}</span>
                          <span className="sr-only">, now</span>{' '}
                        </>
                      )}
                      <span className="font-semibold">{detail.to || 'removed'}</span>
                    </span>
                  ))}
                </span>
              )}
              <span className="mt-0.5 block text-sm text-ink-soft">
                {d.weekday} {d.day} {d.month} at {formatTime(when.time)}
              </span>
            </>
          );
          return (
            <li key={item.key}>
              {onOpen && item.alive && item.type === 'expense' ? (
                <button type="button" onClick={() => onOpen(item)} className="block min-h-14 w-full py-2 text-left active:bg-wash">
                  {body}
                </button>
              ) : (
                <div className="min-h-14 py-2">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {items.length > shown && (
        <Button className="mt-3" block onClick={() => setShown((n) => n + PAGE)}>
          Earlier
        </Button>
      )}
    </>
  );
}
