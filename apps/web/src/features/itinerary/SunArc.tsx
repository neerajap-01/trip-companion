import { addDays, formatDuration, formatTime, sunTimes, utcToZoned, VALLEY_DUSK_BUFFER_MIN, zonedToUtc, zoneShort } from '@trek/core';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { ago } from '@/lib/time.ts';
import { describeWeather, type Sky, type Weather } from '@/lib/weather.ts';
import { cx } from '@/ui/cx.ts';
import { ForecastSheet } from './ForecastSheet.tsx';
import { WeatherScene } from './WeatherScene.tsx';

interface Props {
  date: string;
  zone: string;
  lat: number;
  lon: number;
  /** Name of the place the card is for, e.g. "Bengaluru" or "Bamboo". */
  place: string;
  /** Shown under the place name, e.g. "Where you are now" or "Planned stop". */
  placeNote: string;
  /** Offered when the card is not using the phone's own position. */
  onUseMyLocation?: () => void;
  locating?: boolean;
  /** Planned window on the move, as wall-clock times in `zone`. */
  start?: string;
  end?: string;
  now: number;
  weather: Weather | null;
  /** False while previewing another date: the weather shown is today's, so it is hidden. */
  showWeather: boolean;
}

// Geometry of the drawing, in its own 328 × 168 coordinate space.
const CX = 164;
const HORIZON = 126;
const RX = 130;
const RY = 100;
const point = (t: number) => ({ x: CX - RX * Math.cos(Math.PI * t), y: HORIZON - RY * Math.sin(Math.PI * t) });
/** The arc between two fractions of the day, as a smooth run of short lines. */
function arc(from: number, to: number): string {
  const steps = Math.max(2, Math.ceil(Math.abs(to - from) * 48));
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const { x, y } = point(from + ((to - from) * i) / steps);
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

const DAY_ICON: Record<Sky, LucideIcon> = { clear: Sun, partly: CloudSun, cloud: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: CloudSnow, storm: CloudLightning };
const NIGHT_ICON: Record<Sky, LucideIcon> = { ...DAY_ICON, clear: Moon, partly: CloudMoon };

const reduceMotion = () => document.documentElement.dataset.lite === 'true' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Runs a value from 0 up to `target` once, easing out, so the sun travels to where it is now. */
function useTravel(target: number, key: string): number {
  const [value, setValue] = useState(() => (reduceMotion() ? target : 0));
  useEffect(() => {
    if (reduceMotion()) return setValue(target);
    let frame = 0;
    const began = performance.now();
    const tick = (time: number) => {
      const p = Math.min(1, (time - began) / 1100);
      setValue(target * (1 - (1 - p) ** 4));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Replays only when the day changes, not on every minute's update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // After the opening run, follow the real position directly.
  useEffect(() => {
    setValue((v) => (Math.abs(v - target) < 0.02 ? target : v));
  }, [target]);
  return value;
}

/**
 * Where you are right now, drawn as the sun's path: it rises at the left, peaks, and sets at the right, with the sun where it is
 * right now and the weather in the middle. After sunset the moon takes the same path through the night.
 * Dots mark the planned start and finish of the walk, so "do we arrive in daylight?" is a glance.
 */
export function SunArc({ date, zone, lat, lon, place, placeNote, onUseMyLocation, locating, start, end, now, weather: rawWeather, showWeather }: Props) {
  const live = true;
  const weather = showWeather ? rawWeather : null;
  const uid = useId();
  const [forecastOpen, setForecastOpen] = useState(false);
  const noon = zonedToUtc(date, '12:00', zone);
  const { sunrise, sunset } = sunTimes(noon, lat, lon);
  const clock = (ms: number) => formatTime(utcToZoned(ms, zone).time);
  const isNight = live && (now < sunrise || now >= sunset);
  const afterSunset = live && now >= sunset;

  // Fraction of the way along the path: of the day by day, of the night by night.
  let fraction = 0.5;
  let nightEnd = sunrise;
  if (live && !isNight) fraction = (now - sunrise) / (sunset - sunrise);
  else if (isNight) {
    const nightStart = afterSunset ? sunset : sunTimes(zonedToUtc(addDays(date, -1), '12:00', zone), lat, lon).sunset;
    nightEnd = afterSunset ? sunTimes(zonedToUtc(addDays(date, 1), '12:00', zone), lat, lon).sunrise : sunrise;
    fraction = Math.min(1, Math.max(0, (now - nightStart) / (nightEnd - nightStart)));
  }
  const travelled = useTravel(fraction, `${date}-${isNight ? 'night' : 'day'}`);
  const body = point(travelled);

  if (!Number.isFinite(sunrise)) return null;
  const dayLength = sunset - sunrise;
  const duskT = 1 - (VALLEY_DUSK_BUFFER_MIN * 60000) / dayLength;
  const mark = (time: string | undefined) => {
    if (!time) return null;
    const t = (zonedToUtc(date, time, zone) - sunrise) / dayLength;
    // Outside daylight the dot sits on the ground line, beyond the end of the arc.
    const inLight = t >= 0 && t <= 1;
    const spot = inLight ? point(t) : { x: t < 0 ? CX - RX - 16 : CX + RX + 16, y: HORIZON };
    return { ...spot, inLight, late: t > duskT };
  };
  const startMark = mark(start);
  const endMark = mark(end);

  const sky = weather ? describeWeather(weather.code) : null;
  const sunny = !sky || sky.sky === 'clear' || sky.sky === 'partly';
  // Sky colours: warm near sunrise and sunset, blue by day, grey under cloud, deep at night.
  const lowSun = !isNight && (fraction < 0.14 || fraction > 0.86);
  const skyTop = isNight ? 'var(--night-band)' : !sunny ? 'var(--ink-soft)' : lowSun ? 'var(--marigold)' : 'var(--glacier)';
  const skyLow = lowSun && sunny ? 'var(--danger)' : skyTop;
  const skyStrength = isNight ? 0.55 : !sunny ? 0.3 : lowSun ? 0.4 : 0.28;
  const Icon = sky ? (isNight ? NIGHT_ICON : DAY_ICON)[sky.sky] : null;
  const stale = weather ? now - weather.fetchedAt > 3 * 60 * 60 * 1000 : false;
  const headline = isNight ? `Sunrise in ${formatDuration((nightEnd - now) / 60000)}` : `${formatDuration((sunset - now) / 60000)} of light left`;
  const inDark = (m: ReturnType<typeof mark>, isEnd: boolean) => !!m && (!m.inLight || (isEnd && m.late));

  return (
    <figure className="m-0" aria-label={`${place}. Sunrise ${clock(sunrise)}, sunset ${clock(sunset)} ${zoneShort(zone)}. ${headline}.${weather && sky ? ` ${sky.label}, ${Math.round(weather.temperature)} degrees.` : ''}`}>
      {/* Which place this is for. */}
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate">
          <span className="display text-lg">{place}</span> <span className="text-xs text-ink-soft">{placeNote}</span>
        </p>
        {onUseMyLocation && (
          <button type="button" onClick={onUseMyLocation} disabled={locating} className="min-h-9 shrink-0 whitespace-nowrap text-xs font-semibold underline decoration-line decoration-2 underline-offset-4">
            {locating ? 'Finding you…' : 'Use my location'}
          </button>
        )}
      </div>

      <button type="button" onClick={() => setForecastOpen(true)} className="relative block w-full text-left" aria-label={`Weather for the next ten days in ${place}`}>
        <svg viewBox="0 0 328 150" className="block w-full" aria-hidden>
          <defs>
            {/* The sky under the arc: its colour follows the hour and the weather. */}
            <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={skyTop} stopOpacity={skyStrength} />
              <stop offset="1" stopColor={skyLow} stopOpacity={skyStrength * 0.25} />
            </linearGradient>
            <radialGradient id={`${uid}-glow`}>
              <stop offset="0" stopColor="var(--marigold)" stopOpacity="0.55" />
              <stop offset="1" stopColor="var(--marigold)" stopOpacity="0" />
            </radialGradient>
            {/* Weather may spill a little past the arc, but never below the ground line. */}
            <clipPath id={`${uid}-domeWide`}>
              <rect x="0" y="0" width="328" height={HORIZON - 2} />
            </clipPath>
            <clipPath id={`${uid}-dome`}>
              <path d={`${arc(0, 1)} Z`} />
            </clipPath>
          </defs>
          <path d={`${arc(0, 1)} Z`} fill={`url(#${uid}-sky)`} />
          {!isNight && sunny && <circle cx={body.x} cy={body.y} r="34" fill={`url(#${uid}-glow)`} clipPath={`url(#${uid}-dome)`} />}
          {isNight &&
            [
              [58, 40, 0],
              [112, 22, 1.2],
              [206, 30, 0.6],
              [262, 52, 1.8],
              [92, 78, 1.5],
              [236, 84, 0.3],
            ].map(([x, y, delay]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="var(--ink)" className="sun-arc-star" style={{ animationDelay: `${delay}s` }} />)}

          {/* The whole path, faint; the last stretch dashed, when deep valleys have already lost the sun. */}
          <path d={arc(0, isNight ? 1 : duskT)} fill="none" stroke="var(--line)" strokeWidth="3" strokeLinecap="round" strokeDasharray={isNight ? '2 7' : undefined} />
          {!isNight && <path d={arc(duskT, 1)} fill="none" stroke="var(--line)" strokeWidth="3" strokeLinecap="round" strokeDasharray="2 7" />}
          {/* The part already travelled. */}
          <path d={arc(0, travelled)} fill="none" stroke={isNight ? 'var(--ink-soft)' : 'var(--marigold)'} strokeWidth="5" strokeLinecap="round" />

          <line x1="6" y1={HORIZON} x2="322" y2={HORIZON} stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
          <circle cx={CX - RX} cy={HORIZON} r="4" fill="var(--snow)" stroke="var(--ink)" strokeWidth="2" />
          <circle cx={CX + RX} cy={HORIZON} r="4" fill="var(--snow)" stroke="var(--ink)" strokeWidth="2" />

          {/* Planned start and finish of the walk. Red when it falls in the dark or the fading light. */}
          {[startMark, endMark].map(
            (m, i) =>
              m && (
                <g key={i}>
                  <circle cx={m.x} cy={m.y} r="7" fill={inDark(m, i === 1) ? '#c8102e' : 'var(--ink)'} stroke="var(--snow)" strokeWidth="2" />
                  <text x={m.x} y={m.y + 3.2} textAnchor="middle" fontSize="8.5" fontWeight="700" fill={inDark(m, i === 1) ? '#fff' : 'var(--snow)'} fontFamily="var(--font-sans)">
                    {i === 0 ? 'A' : 'B'}
                  </text>
                </g>
              ),
          )}

          {isNight ? (
            <g transform={`translate(${body.x} ${body.y})`}>
              <circle r="13" fill="var(--ink)" />
              <circle cx="6" cy="-5" r="10.5" fill="var(--snow)" />
            </g>
          ) : (
            <g transform={`translate(${body.x} ${body.y})`}>
              <g className="sun-arc-rays" opacity={sunny ? 1 : 0}>
                {Array.from({ length: 8 }, (_, i) => (
                  <line key={i} x1="0" y1="-19" x2="0" y2="-24" stroke="var(--marigold-press)" strokeWidth="3" strokeLinecap="round" transform={`rotate(${i * 45})`} />
                ))}
              </g>
              <circle r="13" fill="var(--marigold)" stroke="var(--ink)" strokeWidth="2" />
            </g>
          )}
          {sky && <g clipPath={`url(#${uid}-domeWide)`}><WeatherScene sky={sky.sky} windy={(weather?.wind ?? 0) >= 30} body={body} /></g>}
        </svg>

        {/* The weather sits inside the arc, where the eye lands. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[22%] flex flex-col items-center text-center">
          {weather && sky && Icon ? (
            <>
              <p className="flex items-center gap-1.5">
                <Icon className="size-6" aria-hidden />
                <span className="display tnum text-2xl leading-none">{Math.round(weather.temperature)}°</span>
              </p>
              <p className="mt-0.5 whitespace-nowrap text-xs">
                <span className="font-bold">{sky.label}</span>
                <span className="text-ink-soft">
                  , {Math.round(weather.low)}° to {Math.round(weather.high)}°{weather.wind >= 30 && `, wind ${Math.round(weather.wind)} km/h`}
                </span>
              </p>
            </>
          ) : (
            showWeather && <p className="whitespace-nowrap text-xs text-ink-soft">Weather needs a connection</p>
          )}
        </div>
      </button>

      <figcaption className="-mt-2">
        <div className="flex justify-between whitespace-nowrap text-xs text-ink-soft">
          <span>Sunrise {clock(sunrise)}</span>
          <span>Sunset {clock(sunset)}</span>
        </div>
        <p className="mt-1.5 whitespace-nowrap text-center font-semibold">{headline}</p>
        {(start || end) && (
          <ul className="mt-1.5 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
            {[
              { letter: 'A', label: 'Set off', time: start, m: startMark, isEnd: false },
              { letter: 'B', label: 'Arrive', time: end, m: endMark, isEnd: true },
            ].map(
              (x) =>
                x.time && (
                  <li key={x.letter} className="flex items-center gap-1.5 whitespace-nowrap">
                    <span className={cx('inline-flex size-5 items-center justify-center rounded-full text-[11px] font-bold', inDark(x.m, x.isEnd) ? 'bg-[#c8102e] text-white' : 'bg-ink text-snow')}>{x.letter}</span>
                    {x.label} <span className="tnum font-semibold">{formatTime(x.time)}</span>
                    {inDark(x.m, x.isEnd) && <span className="font-semibold text-danger">in the dark</span>}
                  </li>
                ),
            )}
          </ul>
        )}
        {weather && (weather.precipitation !== null || stale) && (
          <p className="mt-1 whitespace-nowrap text-center text-xs text-ink-soft">
            {weather.precipitation !== null && `${Math.round(weather.precipitation)}% chance of rain or snow`}
            {stale && `${weather.precipitation !== null ? ', ' : ''}forecast from ${ago(weather.fetchedAt, now)}`}
          </p>
        )}
        <p className="mt-1 text-center text-xs">
          <button type="button" onClick={() => setForecastOpen(true)} className="min-h-9 font-semibold underline decoration-line decoration-2 underline-offset-4">
            Next 10 days
          </button>
        </p>
      </figcaption>
      <ForecastSheet open={forecastOpen} onClose={() => setForecastOpen(false)} place={place} lat={lat} lon={lon} />
    </figure>
  );
}
