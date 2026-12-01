import { formatTime, sunTimes, utcToZoned, VALLEY_DUSK_BUFFER_MIN, zonedToUtc, zoneShort } from '@trek/core';

interface Props {
  date: string;
  zone: string;
  lat: number;
  lon: number;
  /** Planned window on the move, as wall-clock times in `zone`. */
  start?: string;
  end?: string;
  now: number;
}

/** The bar covers 4 AM to 9 PM: the hours anyone on a trek is awake. */
const FROM_H = 4;
const TO_H = 21;

/**
 * The day as a strip: dark before sunrise, bright through the day, dimming for the last stretch
 * when a deep valley has already lost the sun, dark after sunset. The planned walk sits on top,
 * so "do we arrive in daylight?" is answered by looking.
 */
export function DaylightBar({ date, zone, lat, lon, start, end, now }: Props) {
  const t0 = zonedToUtc(date, `${String(FROM_H).padStart(2, '0')}:00`, zone);
  const t1 = zonedToUtc(date, `${TO_H}:00`, zone);
  const pct = (ms: number) => Math.min(100, Math.max(0, ((ms - t0) / (t1 - t0)) * 100));
  const { sunrise, sunset } = sunTimes(zonedToUtc(date, '12:00', zone), lat, lon);
  if (!Number.isFinite(sunrise)) return null;
  const dusk = sunset - VALLEY_DUSK_BUFFER_MIN * 60000;
  const startMs = start ? zonedToUtc(date, start, zone) : null;
  const endMs = end ? zonedToUtc(date, end, zone) : null;
  const showNow = now >= t0 && now <= t1;
  const clock = (ms: number) => formatTime(utcToZoned(ms, zone).time);

  return (
    <figure className="m-0" aria-label={`Daylight on this day: sunrise ${clock(sunrise)}, sunset ${clock(sunset)} ${zoneShort(zone)}`}>
      <div className="relative h-9">
        {startMs !== null && endMs !== null && endMs > startMs && (
          <div
            className="absolute top-0 h-3 border-x-[3px] border-t-[3px] border-ink"
            style={{ left: `${pct(startMs)}%`, width: `${pct(endMs) - pct(startMs)}%` }}
            aria-hidden
          />
        )}
        <div className="absolute inset-x-0 bottom-0 h-5 overflow-hidden rounded-sm bg-[var(--night-band)]" aria-hidden>
          <div
            className="absolute inset-y-0 origin-left bg-[var(--day-band)] [animation:band-in_700ms_var(--ease-out-quint)_both]"
            style={{ left: `${pct(sunrise)}%`, width: `${pct(sunset) - pct(sunrise)}%` }}
          />
          <div
            className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,var(--night-band)_0_3px,transparent_3px_7px)] opacity-70"
            style={{ left: `${pct(dusk)}%`, width: `${pct(sunset) - pct(dusk)}%` }}
          />
        </div>
        {showNow && (
          <div className="absolute bottom-0 top-0 w-0" style={{ left: `${pct(now)}%` }} aria-hidden>
            <div className="absolute bottom-0 left-[-1.5px] h-7 w-[3px] rounded-full bg-[#c8102e]" />
          </div>
        )}
      </div>
      <figcaption className="mt-1 flex justify-between text-xs text-ink-soft">
        <span>Sunrise {clock(sunrise)}</span>
        <span>Sunset {clock(sunset)}</span>
      </figcaption>
    </figure>
  );
}
