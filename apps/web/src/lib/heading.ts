import { useEffect, useRef, useState } from 'react';

type OrientationEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };
type PermissionApi = { requestPermission?: () => Promise<'granted' | 'denied'> };

/**
 * Ask for access to the phone's compass. iPhones require this to be called from a tap.
 * Resolves false when the phone has no compass or the person said no.
 */
export async function requestCompass(): Promise<boolean> {
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  const api = DeviceOrientationEvent as unknown as PermissionApi;
  if (!api.requestPermission) return true;
  try {
    return (await api.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

/** Signed shortest turn from one compass angle to another, in degrees (-180…180). */
export const shortestTurn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** Which way the top of the phone points, in degrees clockwise from north (0…360). Null until the compass reports. */
export function useHeading(enabled: boolean): number | null {
  const [heading, setHeading] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return setHeading(null);
    let smooth: number | null = null;
    let shown = -1000;
    const onOrientation = (event: Event) => {
      const e = event as OrientationEvent;
      // iPhone reports the compass heading directly; Android reports rotation the other way round.
      let raw = typeof e.webkitCompassHeading === 'number' ? e.webkitCompassHeading : e.absolute && e.alpha !== null ? 360 - e.alpha : null;
      if (raw === null || !Number.isFinite(raw)) return;
      // The reading is relative to the top of the device; allow for the screen being turned sideways.
      raw += screen.orientation?.angle ?? 0;
      // Phone compasses jitter by several degrees. Ease towards each new reading along the shorter way
      // round, so passing through north (359° → 1°) is a 2° nudge and never a full spin.
      smooth = smooth === null ? raw : smooth + shortestTurn(smooth, raw) * 0.25;
      const value = ((smooth % 360) + 360) % 360;
      if (Math.abs(shortestTurn(shown, value)) < 2) return; // not worth redrawing the map for
      shown = value;
      setHeading(value);
    };
    const name = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(name, onOrientation);
    return () => window.removeEventListener(name, onOrientation);
  }, [enabled]);
  return heading;
}

/**
 * Turns an angle that wraps (…358, 359, 0, 1… or …179, 180, -179…) into one that keeps counting,
 * so a CSS rotation follows the short way round instead of unwinding a whole turn.
 */
export function useContinuousAngle(angle: number): number {
  const ref = useRef(angle);
  ref.current += shortestTurn(ref.current, angle);
  return ref.current;
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const cardinal = (degrees: number) => POINTS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8]!;
