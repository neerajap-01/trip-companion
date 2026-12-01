/**
 * Sunrise and sunset, computed on the phone (no network). Standard astronomical formulae
 * (the same ones SunCalc uses); accurate to a minute or two for a flat horizon.
 * In a deep valley the usable light ends earlier, so callers subtract a safety buffer.
 */
const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;

const toJulian = (ms: number) => ms / DAY_MS - 0.5 + J1970;
const fromJulian = (j: number) => (j + 0.5 - J1970) * DAY_MS;

export interface SunTimes {
  /** Milliseconds since epoch (UTC). NaN during polar day/night. */
  sunrise: number;
  sunset: number;
  solarNoon: number;
}

/** Sun times for the calendar day containing `noonUtcMs` (pass roughly local noon of the day you want). */
export function sunTimes(noonUtcMs: number, lat: number, lon: number): SunTimes {
  const lw = RAD * -lon;
  const phi = RAD * lat;
  const d = toJulian(noonUtcMs) - J2000;
  const n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
  const ds = 0.0009 + lw / (2 * Math.PI) + n;
  const M = RAD * (357.5291 + 0.98560028 * ds);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(L) * Math.sin(OBLIQUITY));
  const jNoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const cosH = (Math.sin(RAD * -0.833) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  const h = Math.acos(cosH); // NaN when the sun never crosses the horizon
  const jSet = jNoon + h / (2 * Math.PI);
  const jRise = jNoon - h / (2 * Math.PI);
  return { sunrise: fromJulian(jRise), sunset: fromJulian(jSet), solarNoon: fromJulian(jNoon) };
}

/** Minutes of warning margin for valleys that lose the light before the astronomical sunset. */
export const VALLEY_DUSK_BUFFER_MIN = 45;
