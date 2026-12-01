import { describeDate } from '@trek/core';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun, Wind, type LucideIcon } from 'lucide-react';
import { ago, nowLocal } from '@/lib/time.ts';
import { describeWeather, useForecast, type Sky } from '@/lib/weather.ts';
import { Notice } from '@/ui/bits.tsx';
import { Sheet } from '@/ui/Sheet.tsx';

const ICON: Record<Sky, LucideIcon> = { clear: Sun, partly: CloudSun, cloud: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: CloudSnow, storm: CloudLightning };

/** The next ten days where the sun arc is showing, for planning ahead. */
export function ForecastSheet({ open, onClose, place, lat, lon }: { open: boolean; onClose: () => void; place: string; lat: number; lon: number }) {
  const { forecast, loading } = useForecast(lat, lon, open);
  const today = nowLocal().date;
  const days = forecast?.days.filter((d) => d.date >= today) ?? [];
  // One shared scale, so the bars can be compared from day to day.
  const lo = Math.min(...days.map((d) => d.low));
  const hi = Math.max(...days.map((d) => d.high));
  const span = Math.max(1, hi - lo);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={`Weather in ${place}`} description="The next ten days. Mountain weather changes fast, so trust the nearer days more than the later ones.">
      {days.length === 0 ? (
        <Notice tone="info">{loading ? 'Getting the forecast…' : 'The forecast needs a connection the first time. Open this again when you have signal and it will be kept for later.'}</Notice>
      ) : (
        <>
          <ul className="divide-y divide-line border-y border-line">
            {days.map((d) => {
              const { sky, label } = describeWeather(d.code);
              const Icon = ICON[sky];
              const { weekday, day, month } = describeDate(d.date);
              return (
                <li key={d.date} className="flex items-center gap-3 py-2.5">
                  <div className="w-16 shrink-0">
                    <p className="font-bold leading-tight">{d.date === today ? 'Today' : weekday}</p>
                    <p className="text-xs text-ink-soft">
                      {day} {month}
                    </p>
                  </div>
                  <Icon className="size-7 shrink-0" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{label}</p>
                    <p className="flex items-center gap-2 text-xs text-ink-soft">
                      {d.precipitation !== null && <span className="whitespace-nowrap">{Math.round(d.precipitation)}% rain or snow</span>}
                      {d.wind >= 25 && (
                        <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                          <Wind className="size-3.5" aria-hidden />
                          {Math.round(d.wind)} km/h
                        </span>
                      )}
                    </p>
                  </div>
                  {/* Low to high, placed on the ten-day scale. */}
                  <div className="flex w-28 shrink-0 items-center gap-1 tnum text-sm">
                    <span className="w-7 text-right text-ink-soft">{Math.round(d.low)}°</span>
                    <span className="relative h-1.5 flex-1 rounded-full bg-wash" aria-hidden>
                      <span className="absolute inset-y-0 rounded-full bg-marigold" style={{ left: `${((d.low - lo) / span) * 100}%`, right: `${((hi - d.high) / span) * 100}%` }} />
                    </span>
                    <span className="w-7 font-bold">{Math.round(d.high)}°</span>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-ink-soft">
            Forecast from {ago(forecast!.fetchedAt, Date.now())}, by Open-Meteo. It is for this spot's altitude; higher up it is colder, by roughly 6° for every 1,000 m.
          </p>
        </>
      )}
    </Sheet>
  );
}
