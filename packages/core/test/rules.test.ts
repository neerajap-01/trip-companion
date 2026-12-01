import { describe, expect, it } from 'vitest';
import { addDays, ascentWarnings, activeStops, assessAms, byOrder, darkWarning, dateRange, daysBetween, excessSleepingGain, formatDuration, formatTime, orderBetween, orderSeries, readStop, startsBeforeSunrise, sunTimes, utcToZoned, zonedToUtc, type Entity, type Stop } from '../src/index.ts';

const entity = (eid: string, fields: Entity['fields']): Entity => ({ type: 'stop', eid, fields, stamps: {}, deleted: false, created: 'a', updated: 'a', author: '' });
const stop = (eid: string, fields: Entity['fields']): Stop => readStop(entity(eid, fields))!;
const minutes = (ms: number) => Math.round(ms / 60000);

describe('sun times (reference values from the Open-Meteo forecast API, fetched 2026-11-25)', () => {
  it('matches at Annapurna Base Camp on 10 Dec 2026', () => {
    const { sunrise, sunset } = sunTimes(Date.UTC(2026, 11, 10, 6, 15), 28.5308, 83.878);
    expect(Math.abs(minutes(sunrise - Date.UTC(2026, 11, 10, 1, 5)))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutes(sunset - Date.UTC(2026, 11, 10, 11, 28)))).toBeLessThanOrEqual(3);
  });
  it('matches in Kathmandu on 8 Dec 2026', () => {
    const { sunrise, sunset } = sunTimes(Date.UTC(2026, 11, 8, 6, 15), 27.7154, 85.3123);
    expect(Math.abs(minutes(sunrise - Date.UTC(2026, 11, 8, 0, 57)))).toBeLessThanOrEqual(3);
    expect(Math.abs(minutes(sunset - Date.UTC(2026, 11, 8, 11, 23)))).toBeLessThanOrEqual(3);
  });
});

describe('time zones', () => {
  it('keeps Nepal 15 minutes ahead of India', () => {
    expect(zonedToUtc('2026-12-04', '19:30', 'Asia/Kathmandu')).toBe(Date.UTC(2026, 11, 4, 13, 45));
    expect(zonedToUtc('2026-12-04', '12:30', 'Asia/Kolkata')).toBe(Date.UTC(2026, 11, 4, 7, 0));
    const landing = zonedToUtc('2026-12-04', '19:30', 'Asia/Kathmandu');
    expect(utcToZoned(landing, 'Asia/Kolkata')).toEqual({ date: '2026-12-04', time: '19:15' });
  });
  it('crosses midnight correctly', () => {
    expect(utcToZoned(Date.UTC(2026, 11, 4, 19, 0), 'Asia/Kathmandu')).toEqual({ date: '2026-12-05', time: '00:45' });
  });
  it('does date arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-04', '2026-12-20')).toBe(16);
    expect(dateRange('2026-12-04', '2026-12-20')).toHaveLength(17);
    expect(formatTime('05:30')).toBe('5:30 AM');
    expect(formatTime('12:00')).toBe('12:00 PM');
    expect(formatTime('00:05')).toBe('12:05 AM');
    expect(formatDuration(200)).toBe('3 h 20 min');
  });
});

describe('altitude check-in (Lake Louise 2018)', () => {
  it('needs a headache plus a total of 3 to call it AMS', () => {
    expect(assessAms({}).level).toBe('ok');
    expect(assessAms({ fatigue: 3, dizzy: 2 })).toEqual({ score: 5, level: 'watch' }); // no headache
    expect(assessAms({ headache: 1, fatigue: 1 })).toEqual({ score: 2, level: 'watch' });
    expect(assessAms({ headache: 1, fatigue: 2 })).toEqual({ score: 3, level: 'mild' });
    expect(assessAms({ headache: 2, gi: 2, fatigue: 2 })).toEqual({ score: 6, level: 'moderate' });
    expect(assessAms({ headache: 3, gi: 3, fatigue: 2, dizzy: 2 })).toEqual({ score: 10, level: 'severe' });
  });
  it('treats any red flag as an emergency whatever the score', () => {
    expect(assessAms({}, ['ataxia']).level).toBe('emergency');
    expect(assessAms({ headache: 1 }, ['something_unknown']).level).toBe('watch');
  });
  it('flags fast rises in sleeping altitude above 3,000 m', () => {
    expect(excessSleepingGain(2310, 2920)).toBe(0); // Bamboo → Himalaya: still under 3,000 m
    expect(excessSleepingGain(2920, 3700)).toBe(280); // Himalaya → MBC
    expect(excessSleepingGain(2920, 4130)).toBe(710); // Himalaya → ABC
    expect(excessSleepingGain(3700, 4130)).toBe(0); // MBC → ABC
    expect(excessSleepingGain(4130, 2310)).toBe(0); // going down
  });
});

describe('itinerary rules', () => {
  const stops = [
    stop('s1', { date: '2026-12-09', order: 'V', kind: 'trek', to: 'Himalaya', ele: 2920, overnight: true }),
    stop('a', { date: '2026-12-10', order: 'V', kind: 'trek', to: 'ABC', ele: 4130, overnight: true, altGroup: 'g', altLabel: 'A' }),
    stop('b', { date: '2026-12-10', order: 'V', kind: 'trek', to: 'MBC', ele: 3700, overnight: true, altGroup: 'g', altLabel: 'B' }),
  ];
  it('shows Plan A until someone chooses Plan B', () => {
    expect(activeStops(stops, []).map((s) => s.id)).toEqual(['s1', 'a']);
    expect(activeStops(stops, [{ id: 'g', chosen: 'B', created: '', updated: '', author: '' }]).map((s) => s.id)).toEqual(['s1', 'b']);
  });
  it('warns about the Himalaya → ABC push, and less so for MBC', () => {
    expect(ascentWarnings(activeStops(stops, []))).toMatchObject([{ date: '2026-12-10', gain: 1210, excess: 710 }]);
    const planB = ascentWarnings(activeStops(stops, [{ id: 'g', chosen: 'B', created: '', updated: '', author: '' }]));
    expect(planB).toMatchObject([{ gain: 780, excess: 280 }]);
  });
  it('warns when a walk is planned to end after dark (ABC → Bamboo, 8 PM)', () => {
    const late = stop('x', { date: '2026-12-12', kind: 'trek', start: '08:00', end: '20:00', lat: 28.53, lon: 83.878 });
    const warning = darkWarning(late, { lat: 28.2, lon: 83.98 })!;
    expect(warning.afterSunset).toBe(true);
    expect(warning.minutesLate).toBeGreaterThan(180); // sunset ≈ 5:13 PM, so ≈ 2 h 47 min of dark plus the 45 min buffer
    const fine = stop('y', { date: '2026-12-12', kind: 'trek', start: '08:00', end: '15:00', lat: 28.53, lon: 83.878 });
    expect(darkWarning(fine, { lat: 28.2, lon: 83.98 })).toBeNull();
  });
  it('notices starts before sunrise (5:30 AM in December)', () => {
    const early = stop('z', { date: '2026-12-07', kind: 'trek', start: '05:30', end: '17:00', lat: 28.37, lon: 83.8 });
    expect(startsBeforeSunrise(early, { lat: 0, lon: 0 })).toBeGreaterThan(60);
  });
});

describe('order keys', () => {
  it('always finds a key between two others', () => {
    let lo: string | null = null;
    let hi: string | null = null;
    const first = orderBetween(lo, hi);
    lo = first;
    for (let i = 0; i < 200; i++) {
      const mid = orderBetween(lo, hi);
      expect(lo === null || mid > lo).toBe(true);
      expect(hi === null || mid < hi).toBe(true);
      if (i % 2) lo = mid;
      else hi = mid;
    }
  });
  it('can keep inserting at the very front', () => {
    let front = orderBetween(null, null);
    for (let i = 0; i < 100; i++) {
      const next = orderBetween(null, front);
      expect(next < front).toBe(true);
      front = next;
    }
  });
  it('seeds a sorted, well-spaced series', () => {
    const keys = orderSeries(12);
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(12);
    const between = orderBetween(keys[3]!, keys[4]!);
    expect(between > keys[3]! && between < keys[4]!).toBe(true);
  });
  it('sorts equal keys the same way everywhere', () => {
    const items = [{ id: 'b', order: 'V' }, { id: 'a', order: 'V' }, { id: 'c', order: 'A' }];
    expect(items.sort(byOrder).map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });
});
