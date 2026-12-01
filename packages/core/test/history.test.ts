import { describe, expect, it } from 'vitest';
import { changeLog, packHlc, sameJson, type Json, type Op } from '../src/index.ts';

let seq = 0;
const op = (ms: number, member: string, type: string, eid: string, fields: Record<string, Json>, device = 'aaaaaaaa'): Op => ({ v: 1, device, seq: ++seq, member, hlc: packHlc(ms, 0, device), type, eid, fields });

describe('change log', () => {
  it('gives each change its old and new value, whatever order the ops arrive in', () => {
    const ops = [
      op(3000, 'kabir', 'stop', 's1', { start: '06:00' }, 'bbbbbbbb'),
      op(1000, 'neeraj', 'stop', 's1', { title: 'Walk', start: '05:30' }),
      op(2000, 'neeraj', 'stop', 's1', { start: '05:45', notes: 'Early' }),
    ];
    const log = changeLog(ops);
    expect(log.map((e) => [e.verb, e.member, e.at])).toEqual([['created', 'neeraj', 1000], ['changed', 'neeraj', 2000], ['changed', 'kabir', 3000]]);
    expect(log[1]!.changes).toEqual([{ field: 'start', from: '05:30', to: '05:45' }, { field: 'notes', from: undefined, to: 'Early' }]);
    expect(log[2]!.changes).toEqual([{ field: 'start', from: '05:45', to: '06:00' }]);
    expect(log[2]!.before.title).toBe('Walk');
    expect(log[2]!.after).toEqual({ title: 'Walk', start: '06:00', notes: 'Early' });
  });

  it('marks deleting and bringing back, and skips saves that changed nothing', () => {
    const log = changeLog([
      op(1000, 'a', 'expense', 'e.1', { title: 'Lunch', amount: 1200, split: { mode: 'equal', among: ['a', 'b'] } }),
      op(2000, 'a', 'expense', 'e.1', { title: 'Lunch', split: { among: ['a', 'b'], mode: 'equal' } }),
      op(3000, 'b', 'expense', 'e.1', { deleted: true }),
      op(4000, 'a', 'expense', 'e.1', { deleted: false }),
      op(5000, 'a', 'expense', 'e.2', { title: 'Tea' }),
    ]);
    expect(log.map((e) => `${e.eid} ${e.verb}`)).toEqual(['e.1 created', 'e.1 deleted', 'e.1 restored', 'e.2 created']);
    expect(log[1]!.after.amount).toBe(1200);
  });

  it('compares values by content', () => {
    expect(sameJson({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(sameJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson(null, undefined)).toBe(false);
  });
});
