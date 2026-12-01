import { assessAms, readCheckin, readContact, TYPES, type AmsLevel, type AmsResult, type Checkin, type Contact } from '@trek/core';
import { useMemo } from 'react';
import { useEntities, useTrip } from '@/lib/trip.tsx';

export interface Health {
  /** Newest first. */
  checkins: Checkin[];
  /** Each member's most recent check-in. */
  latest: Map<string, Checkin>;
  contacts: Contact[];
}

const stamp = (c: Checkin) => `${c.date} ${c.time || '00:00'} ${c.created}`;

export function useHealth(): Health | null {
  const { tripId } = useTrip();
  const checkins = useEntities(tripId, TYPES.checkin, readCheckin);
  const contacts = useEntities(tripId, TYPES.contact, readContact);
  return useMemo(() => {
    if (!checkins || !contacts) return null;
    const sorted = [...checkins].sort((a, b) => (stamp(a) < stamp(b) ? 1 : -1));
    const latest = new Map<string, Checkin>();
    for (const c of sorted) if (!latest.has(c.member)) latest.set(c.member, c);
    return { checkins: sorted, latest, contacts: [...contacts].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1)) };
  }, [checkins, contacts]);
}

export const assess = (c: Checkin): AmsResult => assessAms(c, c.flags);

export const LEVEL_LABEL: Record<AmsLevel, string> = {
  ok: 'Feeling fine',
  watch: 'A few symptoms',
  mild: 'Mild altitude sickness',
  moderate: 'Moderate altitude sickness',
  severe: 'Severe altitude sickness',
  emergency: 'Emergency',
};

/** What to do, following standard altitude guidance. Shown as advice between friends, not a diagnosis. */
export const LEVEL_ADVICE: Record<AmsLevel, string> = {
  ok: 'Keep drinking water, eat well and keep an easy pace.',
  watch: 'Not the usual pattern of altitude sickness, but keep an eye on it. Rest, drink, eat something, and check in again in a few hours.',
  mild: 'Do not go higher today. Rest where you are, drink, and check in again in the morning. If a night at this height does not help, go down.',
  moderate: 'Do not go higher. If it is no better within a few hours, go down at least 500 m. Nobody with these symptoms should be left alone.',
  severe: 'Go down now, at least 500 to 1,000 m, with someone alongside. Do not wait for the morning.',
  emergency: 'This can kill within hours. Go down immediately, day or night, with help, and call for rescue. Do not let them walk alone.',
};

export const LEVEL_TONE: Record<AmsLevel, 'ok' | 'info' | 'warn' | 'danger'> = { ok: 'ok', watch: 'info', mild: 'warn', moderate: 'warn', severe: 'danger', emergency: 'danger' };

export const SYMPTOMS = [
  { key: 'headache', label: 'Headache', options: ['None', 'Mild', 'Moderate', 'Severe'] },
  { key: 'gi', label: 'Stomach', options: ['Fine', 'Poor appetite or nausea', 'Nausea or vomiting', 'Cannot keep anything down'] },
  { key: 'fatigue', label: 'Tiredness', options: ['Not tired', 'A bit', 'Very', 'Exhausted'] },
  { key: 'dizzy', label: 'Dizziness', options: ['None', 'Mild', 'Moderate', 'Severe'] },
] as const;

export const FLAG_LABEL: Record<string, string> = {
  ataxia: 'Stumbling, cannot walk a straight line',
  confusion: 'Confused, drowsy or acting strangely',
  breathless_rest: 'Out of breath while resting',
  wet_cough: 'Wet or bubbling cough',
  blue_lips: 'Blue lips or fingertips',
  cannot_walk: 'Cannot walk without help',
};
