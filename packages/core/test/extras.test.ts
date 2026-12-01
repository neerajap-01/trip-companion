import { describe, expect, it } from 'vitest';
import { budgetLines, budgetUse, canWhatsApp, categoryShares, countryOf, formatPhone, readStop, toInternational, trailCash, whatsAppLink, type Entity } from '../src/index.ts';

describe('phone numbers', () => {
  it('adds the chosen country code and drops the trunk zero', () => {
    expect(toInternational('98765 43210', 'IN')).toBe('+919876543210');
    expect(toInternational('9856082761', 'NP')).toBe('+9779856082761');
    expect(toInternational('061-462761', 'NP')).toBe('+97761462761');
    expect(toInternational('080 2345 6789', 'IN')).toBe('+918023456789');
  });
  it('never changes a number that already has a country code, or a short code', () => {
    expect(toInternational('+91 98765 43210', 'NP')).toBe('+919876543210');
    expect(toInternational('0091 98765 43210', 'NP')).toBe('+919876543210');
    expect(toInternational('1144', 'IN')).toBe('1144');
    expect(toInternational('100', 'NP')).toBe('100');
    expect(toInternational('  ', 'IN')).toBe('');
  });
  it('offers WhatsApp only for full international numbers', () => {
    expect(canWhatsApp('+919876543210')).toBe(true);
    expect(canWhatsApp('1144')).toBe(false);
    expect(canWhatsApp('9876543210')).toBe(false);
    expect(canWhatsApp('+97761462761')).toBe(false); // a Pokhara landline
    expect(canWhatsApp('+9779856082761')).toBe(true);
    expect(whatsAppLink('+91 98765-43210')).toBe('https://wa.me/919876543210');
    expect(countryOf('+9779856082761')).toBe('NP');
    expect(countryOf('+447911123456')).toBe('other');
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
  });
});

describe('budget', () => {
  const trip = { startDate: '2026-12-04', endDate: '2026-12-20' };
  it('reports what is left and what that allows per remaining day', () => {
    const use = budgetUse({ budget: 4_000_000, spent: 1_000_000, ...trip, today: '2026-12-10' });
    expect(use.left).toBe(3_000_000);
    expect(use.used).toBe(0.25);
    expect(use.perDayLeft).toBe(Math.round(3_000_000 / 11)); // 10–20 Dec is 11 days
    expect(use.projected).toBe(Math.round((1_000_000 / 7) * 17)); // 7 days in, 17 in all
  });
  it('handles before, after and overspent', () => {
    expect(budgetUse({ budget: 1000, spent: 0, ...trip, today: '2026-11-25' })).toMatchObject({ perDayLeft: Math.round(1000 / 17), projected: null });
    expect(budgetUse({ budget: 1000, spent: 1500, ...trip, today: '2026-12-25' })).toMatchObject({ left: -500, perDayLeft: 0 });
    expect(budgetUse({ budget: 0, spent: 500, ...trip, today: '2026-12-10' }).used).toBe(0);
  });

  const stop = (date: string, kind: string) => readStop({ type: 'stop', eid: date + kind, fields: { date, kind }, stamps: {}, deleted: false, created: 'a', updated: 'a', author: '' } as Entity)!;
  const stops = [stop('2026-12-06', 'transport'), stop('2026-12-07', 'trek'), stop('2026-12-11', 'rest'), stop('2026-12-14', 'trek')];
  it('works out cash for the days on foot, with a spare', () => {
    const cash = trailCash({ stops, daily: 400_000, bufferPct: 25, today: '2026-11-25' })!;
    expect(cash).toMatchObject({ from: '2026-12-07', to: '2026-12-14', days: 8, daysLeft: 8, perPerson: 4_000_000, spare: 800_000 });
    expect(trailCash({ stops, daily: 400_000, bufferPct: 25, today: '2026-12-12' })).toMatchObject({ daysLeft: 3, perPersonLeft: 1_500_000 });
    expect(trailCash({ stops, daily: 400_000, bufferPct: 25, today: '2026-12-16' })).toMatchObject({ daysLeft: 0, perPersonLeft: 0 });
  });
  it('says nothing when there is no estimate or no trek', () => {
    expect(trailCash({ stops, daily: 0, bufferPct: 25, today: '2026-12-01' })).toBeNull();
    expect(trailCash({ stops: [stops[0]!], daily: 1000, bufferPct: 25, today: '2026-12-01' })).toBeNull();
  });
  it('ranks categories by spend', () => {
    expect(categoryShares([{ category: 'food', base: 300 }, { category: 'stay', base: 600 }, { category: 'food', base: 100 }])).toEqual([
      { category: 'stay', amount: 600, share: 0.6 },
      { category: 'food', amount: 400, share: 0.4 },
    ]);
  });
});


describe('budget, line by line', () => {
  const everyone = { mode: 'equal' as const, among: ['a', 'b'], parts: {} };
  const expense = (amount: number, budget: string, toBase = 1) => ({ amount, toBase, paidBy: 'a', split: everyone, budget });

  it('sets each expense against the line it was marked for, the rest against "everything else"', () => {
    const result = budgetLines({
      items: [
        { id: 'trek', name: 'Trekking', amount: 1000000 },
        { id: 'jump', name: 'Bungee jumping', amount: 1500000 },
      ],
      toBase: 1,
      expenses: [expense(400000, 'trek'), expense(100000, 'trek'), expense(600000, 'jump'), expense(50000, ''), expense(20000, 'a line that was removed')],
      me: 'a',
    });
    expect(result.lines.map((l) => [l.name, l.planned, l.mine, l.group])).toEqual([
      ['Trekking', 1000000, 250000, 500000],
      ['Bungee jumping', 1500000, 300000, 600000],
    ]);
    expect([result.other.mine, result.other.group]).toEqual([35000, 70000]);
    expect([result.total.planned, result.total.mine, result.total.group]).toEqual([2500000, 585000, 1170000]);
  });

  it('a budget planned in another currency is compared in the trip\'s main one, each expense at its own rate', () => {
    // Planned in NPR (1 NPR = 0.625 INR). One expense in NPR at that rate, one typed in at an older rate.
    const result = budgetLines({ items: [{ id: 't', name: 'Trek', amount: 1600000 }], toBase: 0.625, expenses: [expense(160000, 't', 0.625), expense(160000, 't', 0.5)], me: 'b' });
    expect(result.lines[0]!.planned).toBe(1000000);
    expect(result.lines[0]!.group).toBe(100000 + 80000);
    expect(result.lines[0]!.mine).toBe(50000 + 40000);
  });
});
