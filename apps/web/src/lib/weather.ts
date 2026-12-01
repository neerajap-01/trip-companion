/**
 * Weather from Open-Meteo (free, no key). Fetched when there is a connection and kept, so the last
 * forecast still shows offline, labelled with its age. Positions are rounded to about a kilometre
 * before being sent: enough for a forecast, and no more precise than it needs to be.
 */
import { useEffect, useState } from 'react';
import { getPref, setPref } from './prefs.ts';

export interface Weather {
  fetchedAt: number;
  temperature: number;
  code: number;
  wind: number;
  high: number;
  low: number;
  /** Chance of rain or snow today, percent. */
  precipitation: number | null;
}

const MAX_AGE_MS = 60 * 60 * 1000;
const key = (lat: number, lon: number) => `weather.${lat.toFixed(2)},${lon.toFixed(2)}`;

function read(lat: number, lon: number): Weather | null {
  try {
    return JSON.parse(getPref(key(lat, lon)) ?? 'null') as Weather | null;
  } catch {
    return null;
  }
}

async function load(lat: number, lon: number): Promise<Weather | null> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) return null;
  const data = (await res.json()) as { current?: { temperature_2m?: number; weather_code?: number; wind_speed_10m?: number }; daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[]; precipitation_probability_max?: (number | null)[] } };
  if (typeof data.current?.temperature_2m !== 'number') return null;
  return {
    fetchedAt: Date.now(),
    temperature: data.current.temperature_2m,
    code: data.current.weather_code ?? 0,
    wind: data.current.wind_speed_10m ?? 0,
    high: data.daily?.temperature_2m_max?.[0] ?? data.current.temperature_2m,
    low: data.daily?.temperature_2m_min?.[0] ?? data.current.temperature_2m,
    precipitation: data.daily?.precipitation_probability_max?.[0] ?? null,
  };
}

/**
 * For checking how each kind of weather looks: open the app with ?sky=rain (or clear, partly, cloud, fog,
 * drizzle, snow, storm), optionally &wind=45. Nothing is fetched or saved while this is in use.
 */
const SAMPLE_CODES: Record<Sky, number> = { clear: 0, partly: 2, cloud: 3, fog: 45, drizzle: 53, rain: 63, snow: 73, storm: 95 };
function sampleWeather(): Weather | null {
  const params = new URLSearchParams(location.search);
  const sky = params.get('sky') as Sky | null;
  if (!sky || !(sky in SAMPLE_CODES)) return null;
  return { fetchedAt: Date.now(), temperature: sky === 'snow' ? -4 : 12, code: SAMPLE_CODES[sky], wind: Number(params.get('wind')) || 8, high: 14, low: -6, precipitation: sky === 'clear' ? 5 : 80 };
}

/** The latest known weather for a place: the saved copy at once, refreshed when online and stale. */
export function useWeather(lat: number, lon: number): Weather | null {
  const sample = sampleWeather();
  const [weather, setWeather] = useState<Weather | null>(() => read(lat, lon));
  useEffect(() => {
    const saved = read(lat, lon);
    setWeather(saved);
    if (!navigator.onLine || (saved && Date.now() - saved.fetchedAt < MAX_AGE_MS)) return;
    let cancelled = false;
    load(lat, lon)
      .then((fresh) => {
        if (!fresh || cancelled) return;
        setPref(key(lat, lon), JSON.stringify(fresh));
        setWeather(fresh);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [lat.toFixed(2), lon.toFixed(2)]);
  return sample ?? weather;
}

export type Sky = 'clear' | 'partly' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm';

/** WMO weather codes, as Open-Meteo reports them, grouped into what matters on a walk. */
export function describeWeather(code: number): { sky: Sky; label: string } {
  if (code === 0) return { sky: 'clear', label: 'Clear' };
  if (code === 1) return { sky: 'clear', label: 'Mostly clear' };
  if (code === 2) return { sky: 'partly', label: 'Partly cloudy' };
  if (code === 3) return { sky: 'cloud', label: 'Overcast' };
  if (code === 45 || code === 48) return { sky: 'fog', label: 'Fog' };
  if (code >= 51 && code <= 57) return { sky: 'drizzle', label: 'Drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { sky: 'rain', label: 'Rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { sky: 'snow', label: 'Snow' };
  if (code >= 95) return { sky: 'storm', label: 'Thunderstorm' };
  return { sky: 'cloud', label: 'Cloudy' };
}

// ---------------------------------------------------------------- the days ahead

export interface ForecastDay {
  date: string;
  code: number;
  high: number;
  low: number;
  precipitation: number | null;
  /** Strongest wind of the day, km/h. */
  wind: number;
}
export interface Forecast {
  fetchedAt: number;
  days: ForecastDay[];
}

const forecastKey = (lat: number, lon: number) => `forecast.${lat.toFixed(2)},${lon.toFixed(2)}`;

/** Ten days of weather for a place. Fetched when asked for and kept, so it can still be read offline, with its age. */
export function useForecast(lat: number, lon: number, wanted: boolean): { forecast: Forecast | null; loading: boolean } {
  const read = (): Forecast | null => {
    try {
      return JSON.parse(getPref(forecastKey(lat, lon)) ?? 'null') as Forecast | null;
    } catch {
      return null;
    }
  };
  const [forecast, setForecast] = useState<Forecast | null>(read);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    const saved = read();
    setForecast(saved);
    if (!navigator.onLine || (saved && Date.now() - saved.fetchedAt < MAX_AGE_MS)) return;
    let cancelled = false;
    setLoading(true);
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=10`, { signal: AbortSignal.timeout(12_000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { daily?: { time?: string[]; weather_code?: number[]; temperature_2m_max?: number[]; temperature_2m_min?: number[]; precipitation_probability_max?: (number | null)[]; wind_speed_10m_max?: number[] } } | null) => {
        const d = data?.daily;
        if (cancelled || !d?.time) return;
        const fresh: Forecast = {
          fetchedAt: Date.now(),
          days: d.time.map((date, i) => ({ date, code: d.weather_code?.[i] ?? 0, high: d.temperature_2m_max?.[i] ?? 0, low: d.temperature_2m_min?.[i] ?? 0, precipitation: d.precipitation_probability_max?.[i] ?? null, wind: d.wind_speed_10m_max?.[i] ?? 0 })),
        };
        setPref(forecastKey(lat, lon), JSON.stringify(fresh));
        setForecast(fresh);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, lat.toFixed(2), lon.toFixed(2)]);
  return { forecast, loading };
}
