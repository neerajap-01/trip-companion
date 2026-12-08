import { InstallBar } from '@/features/Install.tsx';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { DEVICE } from '@/lib/device.ts';
import { addDays, convertFromBase, daysBetween, describeDate, formatMoney, zoneDifference, zoneName, zoneShort, type Stop } from '@trek/core';
import { Link } from '@tanstack/react-router';
import { ChevronRight, Flag, Plus } from 'lucide-react';
import { openEditor } from '@/features/editors.ts';
import { assess, LEVEL_LABEL, LEVEL_TONE, useHealth } from '@/features/health/data.ts';
import { metres, useItinerary } from '@/features/itinerary/data.ts';
import { SunArc } from '@/features/itinerary/SunArc.tsx';
import { Estimate, WalkEstimate } from '@/features/itinerary/WalkEstimate.tsx';
import { WalkProgress } from '@/features/itinerary/WalkProgress.tsx';
import { useWeather } from '@/lib/weather.ts';
import { StopCard, StopTitle, stopWarnings, TaskCheck, timeRange } from '@/features/itinerary/StopCard.tsx';
import { useMoney } from '@/features/money/data.ts';
import { useState, useSyncExternalStore } from 'react';
import { setSharingLocation, sharingLocation, useMeet } from '@/features/group/state.ts';
import { haversine, km } from '@/features/map/geo.ts';
import { clearGoal, GOAL_REACH_M, useDayWalk } from '@/features/map/goal.ts';
import { clockIn } from '@/features/map/walktime.ts';
import { toast } from '@/ui/Toast.tsx';
import { showMeet } from '@/features/map/state.ts';
import { ago } from '@/lib/time.ts';
import { lastFix } from '@/lib/position.ts';
import { nameOf, usePosition } from '@/lib/position.ts';
import { getPref, INSECURE_REASON, insecureAddress, setPref } from '@/lib/prefs.ts';
import { DEFAULT_POSITION } from '@/lib/theme.ts';
import { deviceZone, isPreviewingTime, nowLocal, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Avatar, Notice, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { FitLine } from '@/ui/FitLine.tsx';
import { cx } from '@/ui/cx.ts';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { AltSwitch } from './Plan.tsx';

/** The day's headline stop: the walk if there is one, else the journey, else whatever comes first. */
const mainStop = (stops: Stop[]) => stops.find((s) => s.kind === 'trek') ?? stops.find((s) => s.kind === 'transport') ?? stops.find((s) => s.kind === 'activity') ?? stops[0];

export function Today() {
  const { trip, tripId, members, me, memberName, readOnly } = useTrip();
  const itinerary = useItinerary();
  const money = useMoney();
  const health = useHealth();
  const now = useNow();
  const today = nowLocal(now).date;
  // Judged by the real clock, also while a different day is being previewed.
  const meet = useMeet(Date.now());
  // The group's goal for today, when one was set on the map: it then stands in for the plan's walk.
  const dayWalk = useDayWalk(now);
  const goal = dayWalk?.kind === 'goal' ? dayWalk : null;
  const { weekday, day, month } = describeDate(today);

  const total = trip.startDate && trip.endDate ? daysBetween(trip.startDate, trip.endDate) + 1 : 0;
  const index = trip.startDate ? daysBetween(trip.startDate, today) : 0;
  // A trip with no last day is never "done".
  const phase = !trip.startDate ? 'during' : index < 0 ? 'before' : trip.endDate && index >= total ? 'after' : 'during';
  // Before the trip the screen looks ahead to the first day; during it, at today.
  const focus = phase === 'before' ? trip.startDate : today;

  const stops = itinerary?.byDate.get(focus) ?? [];
  const main = mainStop(stops);
  // The clock of the place the day is spent in, taken from the day's own plan.
  const placeZone = (stops.find((s) => s.start || s.end) ?? main)?.zone ?? '';
  const others = stops.filter((s) => s !== main);
  const previousNight = itinerary?.nights.get(addDays(focus, -1));
  const tonight = itinerary?.nights.get(focus);
  const ascent = itinerary?.ascent.get(focus);
  const groups = itinerary ? [...itinerary.groups.values()].filter((g) => [...g.options.values()].flat().some((s) => s.date === focus)) : [];
  const tomorrow = itinerary?.byDate.get(addDays(focus, 1)) ?? [];
  const tomorrowMain = mainStop(tomorrow);
  const openTodos = itinerary?.tasks.filter((t) => !t.done && t.list === 'todo') ?? [];
  const sharing = useSyncExternalStore(sharingLocation.subscribe, sharingLocation.get);
  // Asked once per phone, the first time Today is seen. Sharing only ever starts with a yes.
  const [asked, setAsked] = useState(() => getPref('shareAsked') === 'yes');
  const answerSharing = (yes: boolean) => {
    setPref('shareAsked', 'yes');
    setAsked(true);
    if (yes) setSharingLocation(true);
  };
  const position = usePosition();
  // The sun and weather card is about where the phone actually is. Without a position it falls back to the
  // day's planned stop, and says so. A fix more than a day old is treated as no fix.
  const planned = main?.lat !== undefined && main.lon !== undefined ? { lat: main.lat, lon: main.lon } : DEFAULT_POSITION;
  const usingGps = !!position.fix && Date.now() - position.fix.at < 24 * 60 * 60 * 1000;
  const here = usingGps ? position.fix! : planned;

  const weather = useWeather(here.lat, here.lon);
  const spentToday = money?.byDate.get(today) ?? 0;
  const mine = me ? (money?.balances.net[me.id] ?? 0) : 0;
  const walking = main && (main.kind === 'trek' || main.mode === 'walk');

  return (
    <Screen title={`${weekday} ${day} ${month}`}>
      <div className="stagger">
<div className="wide-split">
<div className="wide-stick">
      <p className="text-ink-soft">
        {phase === 'before' && (index === -1 ? `${trip.name} starts tomorrow` : `${-index} days until ${trip.name}`)}
        {phase === 'during' && total > 0 && `Day ${index + 1} of ${total}`}
        {phase === 'during' && trip.startDate && !trip.endDate && `Day ${index + 1}`}
        {phase === 'after' && `${trip.name} is done`}
      </p>
      {!readOnly && <InstallBar />}
      {placeZone && zoneDifference(placeZone, deviceZone()) && (
        <div className="mt-3">
          <Notice tone="info" title={`${zoneName(placeZone)} is ${zoneDifference(placeZone, deviceZone())}`}>
            This {DEVICE}'s clock is on {zoneName(deviceZone())}. Times in the plan are the place's own, marked {zoneShort(placeZone)}, so a 7:00 bus leaves at 7:00 there.
          </Notice>
        </div>
      )}
      {meet && (
        <Link to="/map" onClick={() => showMeet.set(true)} className="mt-3 flex items-center gap-3 rounded-lg border-2 border-ink bg-marigold/25 p-3 active:bg-marigold/40">
          <span className="map-meet shrink-0" aria-hidden>
            <Flag className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">Meeting point set</span>
            <span className="block text-sm">
              By {meet.member === me?.id ? 'you' : memberName(meet.member)}, {ago(meet.at, Date.now())}
              {lastFix() ? `. ${km(haversine(lastFix()!, meet))} from where you last were` : ''}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0" aria-hidden />
        </Link>
      )}
      {isPreviewingTime() && (
        <div className="mt-3">
          <Notice tone="info">
            Previewing this day.{' '}
            <a className="font-bold underline underline-offset-2" href="/?now=off">
              Back to the real date
            </a>
          </Notice>
        </div>
      )}

      {!readOnly && !asked && !sharing && (
        <div className="mt-4 rounded-lg border-2 border-ink bg-amber-wash p-4">
          <p className="display text-lg">Share your location with the group?</p>
          <p className="mt-1 text-sm">The others see you on their map while your app is open, and your last position if you lose signal. It also puts you in any call for help you send. You can switch it off any time under SOS, then Location.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button onClick={() => answerSharing(false)}>Not now</Button>
            <Button variant="primary" onClick={() => answerSharing(true)}>
              Yes, share it
            </Button>
          </div>
        </div>
      )}

      <div className="mt-4">
        <SunArc
          date={today}
          zone={deviceZone()}
          lat={here.lat}
          lon={here.lon}
          place={nameOf(here)}
          placeNote={usingGps ? 'where you are now' : 'planned stop, not your position'}
          onUseMyLocation={usingGps ? undefined : position.request}
          locating={position.asking}
          start={phase === 'during' && walking ? main?.start : undefined}
          end={phase === 'during' && walking ? main?.end : undefined}
          now={now}
          weather={weather}
          showWeather={!isPreviewingTime() || new URLSearchParams(location.search).has('sky')}
        />
        {position.denied && <p className="mt-2 text-sm text-ink-soft">{insecureAddress() ? `Your location is unavailable here. ${INSECURE_REASON}` : `Location is switched off for this app. Allow it in the ${DEVICE} settings to see the sun and weather for where you are.`}</p>}
      </div>

</div>
<div>
      {goal?.goal && (
        <section className="mt-5" aria-label="Today's goal">
          <p className="text-sm font-semibold">Today's goal</p>
          <h2 className="display mt-1">
            <FitLine max={38} min={20}>
              {goal.name}
            </FitLine>
          </h2>
          <p className="mt-0.5 text-sm text-ink-soft">
            Set by {goal.goal.member === me?.id ? 'you' : memberName(goal.goal.member)} at {clockIn(goal.goal.at, deviceZone())}, for the whole group. The plan is not changed.
          </p>
          {goal.whole && <Estimate walk={{ whole: goal.whole, end: goal.to, date: goal.date, zone: goal.zone, plannedStart: null, reachToM: GOAL_REACH_M }} now={now} live />}
          <WalkProgress now={now} />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link to="/map" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md border-2 border-ink bg-paper px-4 font-semibold active:bg-wash">
              See it on the map
            </Link>
            {!readOnly && <Button onClick={() => void clearGoal(tripId).then(() => toast("Today's goal removed, for everyone"))}>Remove goal</Button>}
          </div>
        </section>
      )}
      {phase !== 'after' && main && (
        <section className="mt-5">
          {goal && <p className="text-sm font-semibold">In the plan for today</p>}
          {phase === 'before' && <p className="text-sm font-semibold">First day, {describeDate(focus).weekday} {describeDate(focus).day} {describeDate(focus).month}</p>}
          {/* One line, always: long routes shrink to fit rather than breaking in the middle. */}
          <h2 className="display mt-1">
            <FitLine max={38} min={20}>
              <StopTitle stop={main} />
            </FitLine>
          </h2>
          {timeRange(main) && <p className="mt-1 font-semibold">{timeRange(main)}</p>}
          {walking && main.ele !== undefined && previousNight?.ele !== undefined && (
            <p className="tnum mt-0.5 text-ink-soft">
              {metres(previousNight.ele)} <span aria-label={main.ele >= previousNight.ele ? 'up to' : 'down to'}>{main.ele >= previousNight.ele ? '↗' : '↘'}</span> {metres(main.ele)}
            </p>
          )}
          {!goal && walking && main.fromPlace && main.toPlace && <WalkEstimate stop={main} now={now} live={phase === 'during' && main.date === today} />}
          {!goal && phase === 'during' && <WalkProgress now={now} />}
          {main.notes && <p className="mt-3 whitespace-pre-line text-sm text-ink-soft">{main.notes}</p>}
          <div className="mt-3 space-y-2">
            {groups.map((g) => (
              <AltSwitch key={g.id} group={g} date={focus} />
            ))}
            {main.decision && (
              <Notice tone="info" title="Decide on the day">
                {main.decision}
              </Notice>
            )}
            {stopWarnings(main, ascent)}
          </div>
          {(itinerary?.tasksByStop.get(main.id) ?? []).map((t) => (
            <TaskCheck key={t.id} task={t} />
          ))}
          {!readOnly && (
            <Button variant="ghost" className="mt-1 px-0" onClick={() => openEditor({ kind: 'stop', id: main.id })}>
              Change this
            </Button>
          )}
        </section>
      )}

      {phase !== 'after' && !main && itinerary && (
        <section className="mt-5">
          <h2 className="display text-2xl">Nothing planned</h2>
          <p className="mt-1 text-ink-soft">A free day, or one that has not been planned yet.</p>
          {!readOnly && (
            <Button className="mt-3" onClick={() => openEditor({ kind: 'stop', date: focus })} icon={<Plus className="size-5" aria-hidden />}>
              Add something
            </Button>
          )}
        </section>
      )}

      {others.length > 0 && (
        <Section title={phase === 'before' ? 'Also that day' : 'Also today'}>
          <div className="space-y-4">
            {others.map((s) => (
              <StopCard key={s.id} stop={s} tasks={itinerary?.tasksByStop.get(s.id) ?? []} previousNight={previousNight} ascent={ascent} />
            ))}
          </div>
        </Section>
      )}

      {phase === 'during' && tonight && !others.some((s) => s.overnight) && (
        <Section title="Tonight">
          <p>
            Sleeping at <span className="font-semibold">{tonight.place}</span>
            {tonight.ele !== undefined && (
              <>
                , <span className="tnum font-semibold">{metres(tonight.ele)}</span>
              </>
            )}
          </p>
        </Section>
      )}

      {phase === 'before' && openTodos.length > 0 && (
        <Section title="Before you go" aside={`${openTodos.length} to do`}>
          {openTodos.slice(0, 5).map((t) => (
            <TaskCheck key={t.id} task={t} />
          ))}
          {openTodos.length > 5 && (
            <Link to="/lists" className="mt-1 inline-flex min-h-12 items-center font-semibold underline decoration-line decoration-2 underline-offset-4">
              All {openTodos.length} to-dos
            </Link>
          )}
        </Section>
      )}

      {phase === 'during' && health && (
        <Section title="How everyone is">
          <ul className="space-y-1">
            {members.map((m) => {
              const last = health.latest.get(m.id);
              const fresh = last && last.date === today;
              const result = last ? assess(last) : null;
              const tone = result ? LEVEL_TONE[result.level] : null;
              const body = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{m.id === me?.id ? 'You' : m.name}</span>
                    <span className={cx('block truncate text-sm', fresh && (tone === 'danger' || tone === 'warn') ? 'font-bold text-danger' : 'text-ink-soft')}>
                      {fresh && result ? LEVEL_LABEL[result.level] : last ? `No check-in today. Last: ${LEVEL_LABEL[result!.level].toLowerCase()}, ${describeDate(last.date).day} ${describeDate(last.date).month}` : 'No check-in yet'}
                    </span>
                  </span>
                  {last && <ChevronRight className="size-5 shrink-0 text-ink-soft" aria-hidden />}
                </>
              );
              // A result is a word; what was answered to get it is one tap away, for the person and for the others.
              return (
                <li key={m.id} className="flex items-center gap-3">
                  <PersonButton member={m} dim={!fresh} />
                  {last ? (
                    <button type="button" onClick={() => openEditor({ kind: 'checkinDetail', id: last.id })} aria-label={`${m.id === me?.id ? 'Your' : `${m.name}'s`} check-in: ${LEVEL_LABEL[result!.level]}. See what was answered`} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left active:bg-wash">
                      {body}
                    </button>
                  ) : (
                    <div className="flex min-h-12 min-w-0 flex-1 items-center gap-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {!readOnly && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="ink" onClick={() => openEditor({ kind: 'checkin' })}>
                Check in
              </Button>
              <Link to="/talk" className="inline-flex h-12 items-center justify-center rounded-md bg-wash px-4 text-sm font-semibold active:bg-line">
                Talk to the group
              </Link>
            </div>
          )}
        </Section>
      )}

      {money && phase !== 'before' && (
        <Section title="Money">
          <dl className="divide-y divide-line border-y border-line">
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt>Spent today</dt>
              <dd className="tnum text-right font-semibold">
                {formatMoney(spentToday, trip.baseCurrency, { decimals: false })}
                {spentToday > 0 && trip.baseCurrency !== 'NPR' && <span className="block text-sm font-normal text-ink-soft">{formatMoney(convertFromBase(spentToday, trip.rates.NPR), 'NPR', { decimals: false })}</span>}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt>{mine > 0 ? 'You are owed' : mine < 0 ? 'You owe' : 'You are all square'}</dt>
              <dd className="tnum font-semibold">{mine !== 0 && formatMoney(Math.abs(mine), trip.baseCurrency, { decimals: false })}</dd>
            </div>
          </dl>
          {!readOnly && (
            <Button className="mt-3" onClick={() => openEditor({ kind: 'expense' })} icon={<Plus className="size-5" aria-hidden />}>
              Add expense
            </Button>
          )}
        </Section>
      )}

      {phase !== 'after' && tomorrowMain && (
        <Section title={phase === 'before' ? 'The day after' : 'Tomorrow'}>
          <Link to="/plan" className="flex min-h-14 items-center gap-3 border-y border-line py-2 active:bg-wash">
            <span className="min-w-0 flex-1">
              <span className="display block truncate text-lg">
                <StopTitle stop={tomorrowMain} />
              </span>
              {timeRange(tomorrowMain) && <span className="block text-sm text-ink-soft">{timeRange(tomorrowMain)}</span>}
            </span>
            <ChevronRight className="size-5 shrink-0 text-ink-soft" aria-hidden />
          </Link>
        </Section>
      )}

      {phase === 'after' && (
        <section className="mt-5">
          <h2 className="display text-2xl">Welcome back</h2>
          <p className="mt-1 text-ink-soft">{readOnly ? 'Everything from the trip is here to look back on: the plan, the money and the chat.' : 'Settle up under Money, and export a backup under More to keep the trip.'}</p>
        </section>
      )}
</div>
</div>
      </div>
    </Screen>
  );
}
