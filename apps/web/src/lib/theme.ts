import { sunTimes } from '@trek/core';
import { createStore, getPref, setPref } from './prefs.ts';
import { appNow } from './time.ts';

export type ThemePref = 'auto' | 'day' | 'night';
export type Theme = 'day' | 'night';

/** Used for sun times until the phone has a GPS fix of its own: Pokhara. */
export const DEFAULT_POSITION = { lat: 28.2096, lon: 83.9856 };

export const themePref = createStore<ThemePref>((getPref('theme') as ThemePref | null) ?? 'auto');
export const liteMode = createStore<boolean>(detectLite());

function detectLite(): boolean {
  const pref = getPref('lite');
  if (pref) return pref === 'on';
  const nav = navigator as Navigator & { deviceMemory?: number };
  // Only a phone that says it has very little memory. (Counting processor cores is no guide: iPhones
  // deliberately report a low number.)
  return nav.deviceMemory !== undefined && nav.deviceMemory <= 2;
}

export function lastPosition(): { lat: number; lon: number } {
  const raw = getPref('position');
  if (raw) {
    const [lat, lon] = raw.split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat: lat!, lon: lon! };
  }
  return DEFAULT_POSITION;
}

/** Day between sunrise and sunset where the phone last knew it was; night otherwise. */
export function themeForNow(pref: ThemePref = themePref.get(), now = appNow()): Theme {
  if (pref !== 'auto') return pref;
  const { lat, lon } = lastPosition();
  const { sunrise, sunset } = sunTimes(now, lat, lon);
  if (!Number.isFinite(sunrise)) return 'day';
  return now >= sunrise && now < sunset ? 'day' : 'night';
}

export function applyTheme(): void {
  const theme = themeForNow();
  const root = document.documentElement;
  if (root.dataset.theme !== theme) {
    root.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'night' ? '#0d1a33' : '#f2f5f8');
  }
  root.dataset.lite = String(liteMode.get());
}

export function setThemePref(pref: ThemePref): void {
  setPref('theme', pref === 'auto' ? null : pref);
  themePref.set(pref);
  applyTheme();
}

export function setLiteMode(on: boolean): void {
  setPref('lite', on ? 'on' : 'off');
  liteMode.set(on);
  applyTheme();
}

export function startTheme(): void {
  applyTheme();
  setInterval(applyTheme, 5 * 60_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && applyTheme());
}
