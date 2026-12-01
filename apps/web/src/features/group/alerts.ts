import { newEntityId, readAlert, TYPES, URGENT_ALERTS, type Alert, type AlertKind } from '@trek/core';
import { useMemo } from 'react';
import { db } from '@/lib/db.ts';
import { saveFix } from '@/lib/position.ts';
import { commit } from '@/lib/store.ts';
import { getCurrentTripAndMember } from '@/lib/trip.tsx';
import { useEntities, useTrip } from '@/lib/trip.tsx';

export const ALERT_TEXT: Record<AlertKind, { did: string; meaning: string }> = {
  where: { did: 'Sounded one whistle blast', meaning: 'Where are you?' },
  come: { did: 'Sounded two whistle blasts', meaning: 'Come to me' },
  help: { did: 'Sounded three whistle blasts', meaning: 'I need help' },
  distress: { did: 'Sounded the distress whistle', meaning: 'I need help' },
  continuous: { did: 'Is sounding the whistle non-stop', meaning: 'I need help' },
  sos_light: { did: 'Flashed SOS with a light', meaning: 'I need help' },
  blink: { did: 'Is flashing a light', meaning: 'Here I am' },
  sos: { did: 'Pressed the SOS button', meaning: 'SOS, I need help' },
};
export const isUrgent = (kind: AlertKind) => URGENT_ALERTS.includes(kind);

/** How long the sender has to call it off before the others are told. */
export const GRACE_MS = 30_000;
/** The SOS button gives longer: it is one press, so a slip must be easy to undo. */
export const SOS_GRACE_MS = 60_000;
/** How long an alert stays worth showing. */
export const ALERT_LIFE_MS = 24 * 60 * 60 * 1000;
/** Signals sent within this window update the same alert rather than piling up new ones. */
const SAME_ALERT_MS = 10 * 60 * 1000;

function lastFix(): { lat: number; lon: number; at: number } | null {
  try {
    const fix = JSON.parse(localStorage.getItem('trek.fix') ?? 'null') as { lat: number; lon: number; at: number } | null;
    return fix && Number.isFinite(fix.lat) ? fix : null;
  } catch {
    return null;
  }
}

/** Ask the phone where it is right now and attach that to the alert, replacing the older position. */
function attachFreshPosition(trip: string, id: string): void {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      saveFix(pos.coords.latitude, pos.coords.longitude);
      void commit(trip, { type: TYPES.alert, eid: id, fields: { lat: +pos.coords.latitude.toFixed(5), lon: +pos.coords.longitude.toFixed(5), posAt: Date.now() } });
    },
    () => undefined, // no fix (indoors, or location not allowed): the last known position stays, with its age
    { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
  );
}

/**
 * Record that this phone's owner used a signal, so the others are told. Works with no connection:
 * it is saved now and reaches them whenever either side next syncs.
 */
export async function raiseAlert(kind: AlertKind): Promise<void> {
  const who = getCurrentTripAndMember();
  if (!who) return;
  const { trip, member } = who;
  const now = Date.now();
  const mine = (await db.entities.where('[trip+type]').equals([trip, TYPES.alert]).toArray()).map(readAlert).filter((a): a is Alert => !!a && a.member === member && !a.resolvedAt && now - a.at < SAME_ALERT_MS);
  // Pressing again while the countdown is still running is the same signal. Once the others have been
  // told, another press is a new signal: they see each one, stacked, rather than one that keeps changing.
  const existing = mine.filter((a) => !a.cancelled && now < a.notifyAt).sort((a, b) => b.at - a.at)[0];
  // An urgent signal is never downgraded by a later, milder one.
  const keep = existing && (existing.kind === 'sos' || (isUrgent(existing.kind) && !isUrgent(kind))) ? existing.kind : kind;
  const fix = lastFix();
  const id = existing?.id ?? newEntityId();
  await commit(trip, {
    type: TYPES.alert,
    eid: id,
    // A repeat signal keeps the original countdown: pressing again must not postpone telling the others.
    // The last known position goes out at once, marked with its age; a fresh one follows as soon as GPS answers.
    fields: { member, kind: keep, at: now, notifyAt: existing?.notifyAt || now + GRACE_MS, ...(fix ? { lat: +fix.lat.toFixed(5), lon: +fix.lon.toFixed(5), posAt: fix.at } : {}) },
  });
  attachFreshPosition(trip, id);
}

/**
 * The SOS button: one press starts a one-minute countdown, after which the group is told without
 * anything more being asked of the sender. Saved at once, so it still goes out if the phone is dropped.
 */
export async function raiseSos(): Promise<void> {
  const who = getCurrentTripAndMember();
  if (!who) return;
  const { trip, member } = who;
  const now = Date.now();
  const open = (await db.entities.where('[trip+type]').equals([trip, TYPES.alert]).toArray()).map(readAlert).find((a) => !!a && a.member === member && a.kind === 'sos' && !a.resolvedAt && !a.cancelled && now - a.at < ALERT_LIFE_MS);
  if (open) return; // already counting down or sent: a second press changes nothing
  const fix = lastFix();
  const id = newEntityId();
  await commit(trip, { type: TYPES.alert, eid: id, fields: { member, kind: 'sos', at: now, notifyAt: now + SOS_GRACE_MS, note: '', ...(fix ? { lat: +fix.lat.toFixed(5), lon: +fix.lon.toFixed(5), posAt: fix.at } : {}) } });
  attachFreshPosition(trip, id);
}
export const setAlertNote = (trip: string, id: string, note: string) => commit(trip, { type: TYPES.alert, eid: id, fields: { note } });

/** Skip the rest of the countdown. */
export const sendAlertNow = (trip: string, id: string) => commit(trip, { type: TYPES.alert, eid: id, fields: { notifyAt: Date.now() } });
/** A false alarm, called off before anyone was told. */
export const cancelAlert = (trip: string, id: string) => commit(trip, { type: TYPES.alert, eid: id, fields: { cancelled: true, resolvedAt: Date.now() } });
export const resolveAlert = (trip: string, id: string) => commit(trip, { type: TYPES.alert, eid: id, fields: { resolvedAt: Date.now() } });
/** "I am OK": every signal of this person's that is still open is closed, not only the latest. */
export async function resolveMine(trip: string, member: string): Promise<void> {
  const now = Date.now();
  const open = (await db.entities.where('[trip+type]').equals([trip, TYPES.alert]).toArray()).map(readAlert).filter((a): a is Alert => !!a && a.member === member && !a.resolvedAt && !a.cancelled);
  if (open.length > 0) await commit(trip, open.map((a) => ({ type: TYPES.alert, eid: a.id, fields: { resolvedAt: now } })));
}
export const acknowledgeAlert = (trip: string, id: string, member: string) => commit(trip, { type: TYPES.alert, eid: id, fields: { [`seen_${member}`]: Date.now() } });

/** Recent alerts, newest first. */
export function useAlerts(): Alert[] {
  const { tripId } = useTrip();
  const alerts = useEntities(tripId, TYPES.alert, readAlert);
  return useMemo(() => (alerts ?? []).filter((a) => Date.now() - a.at < ALERT_LIFE_MS).sort((a, b) => b.at - a.at), [alerts]);
}
