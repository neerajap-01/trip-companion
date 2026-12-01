import { describe, expect, it } from 'vitest';
import { closeAfterLastDay, closingDue, packHlc, unsettledInTrip, type Entity, type Json, zoneDifference, zoneName, zoneOffsetLabel, zoneOffsetMin, zoneShort, zonedToUtc, utcToZoned, isZone } from '../src/index.ts';

const DAY = 24 * 60 * 60 * 1000;

describe('when a finished trip is closed on the server', () => {
  it('is two weeks after the last day', () => {
    // The trek ends on 20 Dec 2026: it is closed at the very end of 3 Jan 2027.
    expect(new Date(closeAfterLastDay('2026-12-20')).toISOString()).toBe('2027-01-03T23:59:59.000Z');
  });

  it('never happens to a trip with no last day', () => {
    expect(closeAfterLastDay('')).toBe(0);
    expect(closeAfterLastDay(undefined)).toBe(0);
    expect(closeAfterLastDay('soon')).toBe(0);
    expect(closingDue(0, Date.now())).toBe(0);
  });

  it('waits while the trip is still being used: three days after the last change', () => {
    const closeAt = closeAfterLastDay('2026-12-20');
    // Quiet since the trip: closes on time.
    expect(closingDue(closeAt, Date.parse('2026-12-21T10:00:00Z'))).toBe(closeAt);
    // Someone settled up the evening before it was due: put off to three days after that.
    const late = Date.parse('2027-01-03T18:00:00Z');
    expect(closingDue(closeAt, late)).toBe(late + 3 * DAY);
    // Still in use weeks later: still put off.
    const muchLater = Date.parse('2027-02-01T08:00:00Z');
    expect(closingDue(closeAt, muchLater)).toBe(muchLater + 3 * DAY);
  });
});

describe('a trip with money still owed', () => {
  it('knows who still owes or is owed, from the trip records alone', () => {
    let n = 0;
    const e = (type: string, eid: string, fields: Record<string, Json>): Entity => ({ type, eid, fields, stamps: {}, deleted: false, created: packHlc(1_700_000_000_000 + ++n, 0, 'devdevde'), updated: packHlc(1_700_000_000_000 + n, 0, 'devdevde'), author: '' });
    const trip = e('trip', 'trip', { name: 'Goa', baseCurrency: 'INR' });
    const asha = e('member', 'a', { name: 'Asha' });
    const bala = e('member', 'b', { name: 'Bala' });
    const lunch = e('expense', 'x', { title: 'Lunch', amount: 240_000, currency: 'INR', toBase: 1, paidBy: 'a', split: { mode: 'equal', among: ['a', 'b'] }, date: '2026-12-10' });
    const { base, open } = unsettledInTrip([trip, asha, bala, lunch]);
    expect(base).toBe('INR');
    expect(open).toEqual([
      { member: 'a', name: 'Asha', amount: 120_000 },
      { member: 'b', name: 'Bala', amount: -120_000 },
    ]);
    // Bala pays Asha back: settled, so it may close.
    const paid = e('transfer', 'p', { from: 'b', to: 'a', amount: 120_000, currency: 'INR', toBase: 1, kind: 'settle', date: '2026-12-11' });
    expect(unsettledInTrip([trip, asha, bala, lunch, paid]).open).toEqual([]);
    // A few paise left over from rounding count as settled.
    const almost = e('transfer', 'p', { from: 'b', to: 'a', amount: 119_950, currency: 'INR', toBase: 1, kind: 'settle', date: '2026-12-11' });
    expect(unsettledInTrip([trip, asha, bala, lunch, almost]).open).toEqual([]);
  });
});

describe('time zones anywhere in the world', () => {
  const at = Date.UTC(2026, 11, 7, 6, 0);

  it('knows where a zone sits, including the odd ones', () => {
    expect(zoneOffsetMin('Asia/Kathmandu', at)).toBe(345);
    expect(zoneOffsetMin('Asia/Kolkata', at)).toBe(330);
    expect(zoneOffsetMin('Asia/Singapore', at)).toBe(480);
    expect(zoneOffsetMin('America/New_York', at)).toBe(-300);
    expect(zoneOffsetLabel('Asia/Kathmandu', at)).toBe('UTC+5:45');
    expect(zoneOffsetLabel('America/New_York', at)).toBe('UTC−5');
  });

  it('follows summer time where a place has it', () => {
    expect(zoneOffsetMin('Europe/London', Date.UTC(2026, 11, 7))).toBe(0);
    expect(zoneOffsetMin('Europe/London', Date.UTC(2026, 6, 7))).toBe(60);
  });

  it('says the difference between two places in plain words, or nothing when they agree', () => {
    expect(zoneDifference('Asia/Kathmandu', 'Asia/Kolkata', at)).toBe('15 minutes ahead');
    expect(zoneDifference('Asia/Kolkata', 'Asia/Kathmandu', at)).toBe('15 minutes behind');
    expect(zoneDifference('Asia/Singapore', 'Asia/Kolkata', at)).toBe('2 hours 30 minutes ahead');
    expect(zoneDifference('Asia/Kolkata', 'Asia/Calcutta', at)).toBe('');
  });

  it('names the trip\'s usual zones shortly, and any other by its city', () => {
    expect(zoneShort('Asia/Kathmandu')).toBe('NPT');
    expect(zoneShort('Asia/Kolkata')).toBe('IST');
    expect(zoneShort('America/New_York')).toBe('New York');
    expect(zoneName('Asia/Kathmandu')).toBe('Nepal time');
    expect(zoneName('Asia/Singapore')).toBe('Singapore time');
  });

  it('keeps a time as the place has it: 7:00 in Singapore is 7:00 there, whatever the phone thinks', () => {
    const bus = zonedToUtc('2026-12-07', '07:00', 'Asia/Singapore');
    expect(bus).toBe(Date.UTC(2026, 11, 6, 23, 0));
    expect(utcToZoned(bus, 'Asia/Singapore')).toEqual({ date: '2026-12-07', time: '07:00' });
    expect(utcToZoned(bus, 'Asia/Kolkata')).toEqual({ date: '2026-12-07', time: '04:30' });
  });

  it('refuses a zone that does not exist', () => {
    expect(isZone('Asia/Kathmandu')).toBe(true);
    expect(isZone('Europe/Paris')).toBe(true);
    expect(isZone('Mars/Olympus')).toBe(false);
    expect(isZone(7)).toBe(false);
  });
});
