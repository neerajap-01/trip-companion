import { addDays, daysBetween, describeDate, TYPES, type Stop } from '@trek/core';
import { History, Lock, Plus, StickyNote } from 'lucide-react';
import { addNote } from '@/features/itinerary/paste.ts';
import { useEffect, useRef, useState } from 'react';
import { openEditor } from '@/features/editors.ts';
import { MODE_LABEL, showMoreDays, stopTitle, useItinerary, type AltGroup, type Itinerary } from '@/features/itinerary/data.ts';
import { HistoryList } from '@/features/history/HistoryList.tsx';
import { StopRow } from '@/features/itinerary/StopRow.tsx';
import { nowLocal, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from '@/ui/cx.ts';
import { Screen } from '@/ui/Screen.tsx';
import { Sheet } from '@/ui/Sheet.tsx';

/** Choose between alternatives. Whatever is chosen here drives the warnings, tonight's altitude and the map. */
export function AltSwitch({ group, date }: { group: AltGroup; date: string }) {
  const { save, readOnly } = useTrip();
  const labels = [...group.options.keys()].sort();
  // A saved copy shows only what was chosen: there is nothing left to choose.
  if (readOnly) return <p className="rounded-md bg-wash p-2 px-3 text-sm font-semibold">Two ways this could go. Plan {group.chosen} was chosen.</p>;
  return (
    <div className="rounded-md bg-wash p-2">
      <p className="mb-1.5 px-1 text-sm font-semibold">Two ways this could go. Showing Plan {group.chosen}.</p>
      <div role="radiogroup" aria-label="Which plan" className="flex gap-1.5">
        {labels.map((label) => {
          const stops = group.options.get(label) ?? [];
          const here = stops.find((s) => s.date === date) ?? stops[0];
          const selected = group.chosen === label;
          return (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => void save({ type: TYPES.choice, eid: group.id, fields: { chosen: label } })}
              className={cx('min-h-14 min-w-0 flex-1 rounded-md border-2 px-2 py-1.5 text-left transition-colors duration-100', selected ? 'border-ink bg-ink text-snow' : 'border-line bg-paper active:bg-snow')}
            >
              <span className="block text-sm font-bold">Plan {label}</span>
              <span className="block truncate text-xs">{here ? (here.kind === 'transport' ? `${MODE_LABEL[here.mode]}, ${stopTitle(here)}` : stopTitle(here)) : ''}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Height of everything that stays at the top of the Plan screen: the title bar, the today line and the day strip. */
const STUCK = 'calc(var(--safe-top) + 9.75rem)';
const LINK = 'inline-flex min-h-10 items-center gap-1 text-sm font-semibold underline decoration-line decoration-2 underline-offset-4 active:decoration-ink';

interface DayProps {
  itinerary: Itinerary;
  date: string;
  index: number;
  isToday: boolean;
  isPast: boolean;
  /** The last day is given room below it, so it too can be scrolled up under the day strip. */
  isLast: boolean;
  openStop: string | null;
  onToggle: (id: string) => void;
  onHistory: (stop: Stop) => void;
  /** Show only this person's personal plans, and skip days that have none. */
  onlyMine: boolean;
}

function Day({ itinerary, date, index, isToday, isPast, isLast, openStop, onToggle, onHistory, onlyMine }: DayProps) {
  const { readOnly } = useTrip();
  const stops = (itinerary.byDate.get(date) ?? []).filter((s) => !onlyMine || s.owner);
  if (onlyMine && stops.length === 0) return null;
  const { weekday, day, month } = describeDate(date);
  const groups = [...itinerary.groups.values()].filter((g) => [...g.options.values()].flat().some((s) => s.date === date));
  const previousNight = itinerary.nights.get(addDays(date, -1));

  return (
    <section id={`day-${date}`} data-day={date} className={cx('border-line py-4', date !== itinerary.dates[0] && 'border-t', isLast && 'min-h-[calc(100dvh-300px)]')} style={{ scrollMarginTop: STUCK }}>
      <div className="mb-1 flex items-center gap-2">
        <h2 className={cx('display text-lg', isPast && 'text-ink-soft')}>
          {weekday} {day} {month}
        </h2>
        {isToday && <span className="rounded-sm bg-marigold px-1.5 text-xs font-bold text-on-marigold">Today</span>}
        {index >= 0 && <span className="text-sm text-ink-soft">Day {index + 1}</span>}
        {!readOnly && (
          <>
            <button type="button" className={cx(LINK, 'ml-auto')} aria-label="Add a note to this day" onClick={() => addNote(date)}>
              <StickyNote className="size-4" aria-hidden />
              Note
            </button>
            <button type="button" className={LINK} aria-label="Add to this day" onClick={() => openEditor({ kind: 'stop', date })}>
              <Plus className="size-4" aria-hidden />
              Add
            </button>
          </>
        )}
      </div>
      <div className="space-y-2">
        {groups.map((g) => (
          <AltSwitch key={g.id} group={g} date={date} />
        ))}
        {stops.map((stop) => (
          <StopRow
            key={stop.id}
            stop={stop}
            tasks={itinerary.tasksByStop.get(stop.id) ?? []}
            previousNight={previousNight}
            ascent={itinerary.ascent.get(date)}
            past={isPast}
            open={openStop === stop.id}
            onToggle={() => onToggle(stop.id)}
            onHistory={() => onHistory(stop)}
          />
        ))}
        {stops.length === 0 && <p className="text-sm text-ink-soft">Nothing planned yet.</p>}
      </div>
    </section>
  );
}

/** "in 9 days", "tomorrow": how far off the trip is. */
const inDays = (n: number) => (n === 1 ? 'tomorrow' : `in ${n} days`);

export function Plan() {
  const { trip, readOnly } = useTrip();
  const itinerary = useItinerary();
  const now = useNow();
  const today = nowLocal(now).date;
  const scrolled = useRef(false);
  const strip = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** While a tapped day is still scrolling into place, the strip keeps showing that day. */
  const holdUntil = useRef(0);
  const remeasure = useRef<() => void>(undefined);
  const [inView, setInView] = useState('');
  const [openStop, setOpenStop] = useState<string | null>(null);
  const [history, setHistory] = useState<{ open: boolean; stop?: Stop }>({ open: false });
  const [onlyMine, setOnlyMine] = useState(false);
  const hasPersonal = !!itinerary?.all.some((s) => s.owner);
  const dates = itinerary?.dates;
  const dateKey = dates?.join() ?? '';
  const todayInPlan = !!dates?.includes(today);
  const selected = inView || dates?.[0] || '';

  const goTo = (date: string) => {
    setInView(date);
    holdUntil.current = performance.now() + 900;
    setTimeout(() => remeasure.current?.(), 950);
    document.getElementById(`day-${date}`)?.scrollIntoView({ block: 'start', behavior: document.documentElement.dataset.lite === 'true' ? 'auto' : 'smooth' });
  };

  // Open the plan at today, once, when today is part of it.
  useEffect(() => {
    if (!itinerary || scrolled.current) return;
    scrolled.current = true;
    document.getElementById(`day-${today}`)?.scrollIntoView({ block: 'start' });
  }, [itinerary, today]);

  // The day strip follows the page: whichever day is at the top of the screen is the one marked as showing.
  useEffect(() => {
    if (!dateKey) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (performance.now() < holdUntil.current) return;
      const line = (bar.current?.getBoundingClientRect().bottom ?? 150) + 40;
      // On a wide screen several days sit side by side in one row, so a row is found first, then a day in it.
      let current = '';
      let rowTop = 0;
      const row: string[] = [];
      for (const section of document.querySelectorAll<HTMLElement>('section[data-day]')) {
        const top = section.getBoundingClientRect().top;
        if (current && top > line) break;
        if (!current || top > rowTop + 2) {
          current = section.dataset.day ?? current;
          rowTop = top;
          row.length = 0;
        }
        row.push(section.dataset.day ?? '');
      }
      // A day picked from the strip stays marked while its row is the one at the top.
      setInView((before) => (row.includes(before) ? before : current));
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    remeasure.current = onScroll;
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      remeasure.current = undefined;
      cancelAnimationFrame(frame);
    };
  }, [dateKey]);

  // Keep the marked day in sight within the strip.
  useEffect(() => {
    const nav = strip.current;
    const chip = nav?.querySelector<HTMLElement>(`[data-date="${selected}"]`);
    if (nav && chip) nav.scrollTo({ left: chip.offsetLeft - (nav.clientWidth - chip.clientWidth) / 2, behavior: document.documentElement.dataset.lite === 'true' ? 'auto' : 'smooth' });
  }, [selected]);

  const t = describeDate(today);
  const toStart = trip.startDate ? daysBetween(today, trip.startDate) : 0;
  const where = !trip.startDate ? '' : toStart > 0 ? `Starts ${inDays(toStart)}` : !trip.endDate ? `Day ${1 - toStart}` : today > trip.endDate ? 'The trip is over' : `Day ${1 - toStart} of ${daysBetween(trip.startDate, trip.endDate) + 1}`;
  const todayLine = (
    <>
      <span className="size-2.5 shrink-0 rounded-full bg-marigold ring-1 ring-on-marigold" aria-hidden />
      <span className="shrink-0 font-bold">
        Today, {t.weekday} {t.day} {t.month}
      </span>
      {where && <span className="truncate text-ink-soft">{where}</span>}
    </>
  );

  return (
    <Screen title="Plan">
      <div ref={bar} className="sticky top-[calc(var(--safe-top)+3.5rem)] z-10 -mx-4 border-b border-line bg-snow px-4">
        <div className="flex h-10 items-center gap-3 text-sm">
          {todayInPlan ? (
            <button type="button" onClick={() => goTo(today)} aria-label={`Go to today, ${t.weekday} ${t.day} ${t.month}`} className="flex h-10 min-w-0 flex-1 items-center gap-2 text-left">
              {todayLine}
            </button>
          ) : (
            <p className="flex min-w-0 flex-1 items-center gap-2">{todayLine}</p>
          )}
          {hasPersonal && (
            <button type="button" className={cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border-2 px-3 font-semibold', onlyMine ? 'border-ink bg-ink text-snow' : 'border-line bg-paper')} aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)}>
              <Lock className="size-3.5" aria-hidden />
              Mine
            </button>
          )}
          <button type="button" className={cx(LINK, 'shrink-0')} aria-label="Plan history" onClick={() => setHistory({ open: true })}>
            <History className="size-4" aria-hidden />
            History
          </button>
        </div>
        {dates && dates.length > 3 && (
          <nav ref={strip} aria-label="Jump to a day" className="relative -mx-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
            <ol className="flex gap-1.5">
              {dates.map((date) => {
                const { weekday, day } = describeDate(date);
                const isToday = date === today;
                const isSelected = date === selected;
                return (
                  <li key={date}>
                    <button
                      type="button"
                      onClick={() => goTo(date)}
                      data-date={date}
                      data-today={isToday || undefined}
                      data-selected={isSelected || undefined}
                      aria-current={isToday ? 'date' : undefined}
                      aria-pressed={isSelected}
                      aria-label={`${weekday} ${day}${isToday ? ', today' : ''}`}
                      className={cx(
                        'relative flex h-12 w-12 flex-col items-center justify-center rounded-md border-2 text-xs leading-tight',
                        isToday ? 'bg-marigold font-bold text-on-marigold' : date < today ? 'text-ink-soft' : 'bg-paper',
                        isSelected ? 'border-ink' : isToday ? 'border-marigold' : 'border-line',
                      )}
                    >
                      <span>{isToday ? 'Today' : weekday}</span>
                      <span className="display tnum text-base leading-none">{day}</span>
                      {isSelected && <span className="absolute inset-x-1 -bottom-[7px] h-[3px] rounded-full bg-ink" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
      </div>

      {itinerary?.hidden.earlier && (
        <button type="button" className={cx(LINK, 'mt-3')} onClick={() => showMoreDays('earlier')}>
          Show earlier days
        </button>
      )}
      <div className="plan-days">
      {itinerary?.dates.map((date) => (
        <Day
          key={date}
          itinerary={itinerary}
          date={date}
          index={trip.startDate ? daysBetween(trip.startDate, date) : -1}
          isToday={date === today}
          isPast={date < today}
          isLast={date === itinerary.dates.at(-1)}
          openStop={openStop}
          onToggle={(id) => setOpenStop((current) => (current === id ? null : id))}
          onHistory={(stop) => setHistory({ open: true, stop })}
          onlyMine={onlyMine && hasPersonal}
        />
      ))}
      </div>
      {itinerary?.hidden.later && (
        <div className="border-t border-line py-4">
          <button type="button" className={LINK} onClick={() => showMoreDays('later')}>
            Show 60 more days
          </button>
          <p className="mt-1 text-sm text-ink-soft">This is a long trip, so only the days around today are listed, plus every day that has a plan.{readOnly ? '' : ' To plan a later day, add something and choose its date.'}</p>
        </div>
      )}

      <Sheet
        open={history.open}
        onOpenChange={(open) => setHistory((h) => ({ ...h, open }))}
        title={history.stop ? 'History of this stop' : 'Plan history'}
        description={history.stop ? stopTitle(history.stop) : 'Every change to the plan: who made it, and when.'}
      >
        {history.open && (
          <HistoryList scope="plan" stopId={history.stop?.id} empty={history.stop ? 'Nobody has changed this stop yet.' : 'Nobody has changed the plan yet. Every change will be listed here.'} />
        )}
      </Sheet>
    </Screen>
  );
}
