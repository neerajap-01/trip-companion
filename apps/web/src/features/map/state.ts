import { createStore, getPref, setPref } from '@/lib/prefs.ts';

/** A position someone sent (in the chat or with a signal) that the map should show next time it opens. */
export interface MapSpot {
  lat: number;
  lon: number;
  /** Whose position it is. */
  member: string;
  /** When the position was taken (ms), 0 if not known. */
  at: number;
}
export const mapSpot = createStore<MapSpot | null>(null);
/** Set by another screen to ask the map to open on the group's meeting point. */
export const showMeet = createStore(false);

/** True while the map fills the whole screen (tab bar hidden). */
export const mapFullscreen = createStore(false);

/** Whether the day-summary card over the map is shown. Remembered per phone. */
export const mapCardShown = createStore(getPref('mapCard') !== 'hidden');
export function setMapCardShown(shown: boolean): void {
  setPref('mapCard', shown ? null : 'hidden');
  mapCardShown.set(shown);
}
