import { formatTime, utcToZoned } from '@trek/core';
import { km } from '@/features/map/geo.ts';
import { useTrekProgress, type Bar } from '@/features/map/progress.ts';
import { walkTime } from '@/features/map/walktime.ts';
import { deviceZone } from '@/lib/time.ts';
import { metres } from './data.ts';

const round10 = (m: number) => Math.round(m / 10) * 10;
const percent = (bar: Bar) => Math.min(100, Math.max(0, Math.round(bar.fraction * 100)));

function Track({ bar, label }: { bar: Bar; label: string }) {
  return (
    <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(bar)}>
      <div className="h-full rounded-full bg-ink" style={{ width: `${percent(bar)}%` }} />
    </div>
  );
}

/**
 * How far along the walking is: today's walk from the phone's position, and all the walking days of the
 * trip together. `compact` is one line per bar, for the map's cards.
 */
export function WalkProgress({ now, compact }: { now: number; compact?: boolean }) {
  const { today, walkingToday, trek } = useTrekProgress(now);
  if (!today && !trek) return null;
  if (compact) {
    return (
      <div className="mt-1.5 space-y-1" role="group" aria-label="Progress">
        {today && (
          <p className="tnum flex items-center gap-2 text-sm">
            <span className="w-11 shrink-0">Today</span>
            <Track bar={today} label="Today's walk" />
            <span className="shrink-0">
              {percent(today)}%, {km(today.leftM)} left
            </span>
          </p>
        )}
        {trek && (
          <p className="tnum flex items-center gap-2 text-sm">
            <span className="w-11 shrink-0">Trek</span>
            <Track bar={trek} label="The whole trek" />
            <span className="shrink-0">
              {percent(trek)}%, {km(trek.leftM)} left
            </span>
          </p>
        )}
      </div>
    );
  }
  const figures = (bar: Bar, done: boolean) => (
    <>
      <p className="tnum mt-1 text-sm">{done ? `${km(bar.doneM)} walked. Done.` : `${km(bar.doneM)} done, ${km(bar.leftM)} to go, about ${walkTime(bar.minutesLeft)} of walking`}</p>
      <p className="tnum text-sm text-ink-soft">
        {metres(round10(bar.climbedM))} climbed{!done && `, ${metres(round10(bar.climbLeftM))} still to climb`}
      </p>
    </>
  );
  return (
    <div className="mt-4 space-y-3" role="group" aria-label="Progress">
      {today && (
        <div>
          <div className="flex items-center gap-3">
            <p className="shrink-0 font-semibold">Today's walk</p>
            <Track bar={today} label="Today's walk" />
            <p className="tnum shrink-0 font-semibold">{percent(today)}%</p>
          </div>
          {figures(today, today.leftM === 0)}
          {today.asOf !== null && <p className="text-sm text-ink-soft">From where this phone was at {formatTime(utcToZoned(today.asOf, deviceZone()).time)}.</p>}
        </div>
      )}
      {walkingToday && !today && <p className="text-sm text-ink-soft">Today's progress shows once this phone has been located on the trail.</p>}
      {trek && (
        <div>
          <div className="flex items-center gap-3">
            <p className="shrink-0 font-semibold">The whole trek</p>
            <Track bar={trek} label="The whole trek" />
            <p className="tnum shrink-0 font-semibold">{percent(trek)}%</p>
          </div>
          {figures(trek, trek.leftM === 0)}
          <p className="text-sm text-ink-soft">
            Walking day {Math.max(1, trek.day)} of {trek.days} in the plan.
          </p>
        </div>
      )}
    </div>
  );
}
