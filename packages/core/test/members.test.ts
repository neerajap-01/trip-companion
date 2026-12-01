import { describe, expect, it } from 'vitest';
import { activeMembers, applyOp, computeBalances, openBalance, packHlc, readMember, type Op } from '../src/index.ts';

const op = (seq: number, fields: Op['fields']): Op => ({ v: 1, device: 'devdevde', seq, member: 'owner', hlc: packHlc(1_700_000_000_000 + seq, 0, 'devdevde'), type: 'member', eid: 'm1', fields });

describe('removing a person from the trip', () => {
  const joined = applyOp(undefined, op(1, { name: 'Kabir', color: 'moss' }));
  it('reads an ordinary member as not removed', () => {
    expect(readMember(joined)!.removed).toBe(false);
  });
  it('keeps a removed member readable, so their name still shows on old records', () => {
    const removed = applyOp(joined, op(2, { removed: true }));
    const m = readMember(removed);
    expect(m).not.toBeNull();
    expect(m!.name).toBe('Kabir');
    expect(m!.removed).toBe(true);
    expect(activeMembers([m!])).toEqual([]);
  });
  it('brings them back when removed is set to false (undo, or joining again)', () => {
    const back = applyOp(applyOp(joined, op(2, { removed: true })), op(3, { removed: false }));
    expect(readMember(back)!.removed).toBe(false);
  });
});

describe('open balance', () => {
  const balances = (amount: number) =>
    computeBalances({
      members: ['a', 'b'],
      expenses: [{ amount, toBase: 1, paidBy: 'a', split: { mode: 'equal', among: ['a', 'b'] } }],
      transfers: [],
    }).net;
  it('says what someone owes or is owed', () => {
    const net = balances(240_000);
    expect(openBalance(net, 'b', 'INR')).toBe(-120_000);
    expect(openBalance(net, 'a', 'INR')).toBe(120_000);
  });
  it('treats less than one whole rupee as settled', () => {
    const net = balances(198);
    expect(openBalance(net, 'b', 'INR')).toBe(0);
    expect(openBalance(net, 'a', 'INR')).toBe(0);
    expect(openBalance({}, 'nobody', 'INR')).toBe(0);
  });
});
