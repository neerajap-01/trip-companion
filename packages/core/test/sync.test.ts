import { describe, expect, it } from 'vitest';
import { acceptOps, applyOp, Clock, isOp, MAX_DRIFT_MS, MemoryReplica, newDeviceId, packHlc, unpackHlc, type Entity, type Op } from '../src/index.ts';

/** Small seeded random generator so failures are reproducible. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, items: readonly T[]) => items[Math.floor(r() * items.length)]!;
function shuffle<T>(r: () => number, items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
/** Stable text form of a state: object keys sorted, so two equal states always print the same. */
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canonical(v)]))
      : value;
const snapshot = (entities: Map<string, Entity>) =>
  JSON.stringify(canonical([...entities.entries()].sort(([a], [b]) => (a < b ? -1 : 1))));

describe('hybrid logical clock', () => {
  it('always moves forward, even if the wall clock goes backwards', () => {
    let now = 1_000_000;
    const clock = new Clock('aaaaaaaa', undefined, () => now);
    const a = clock.tick();
    now -= 50_000;
    const b = clock.tick();
    const c = clock.tick();
    expect(a < b && b < c).toBe(true);
  });

  it('sorts after anything it has observed', () => {
    const clock = new Clock('aaaaaaaa', undefined, () => 1000);
    clock.observe(packHlc(5000, 7, 'bbbbbbbb'));
    expect(clock.tick() > packHlc(5000, 7, 'bbbbbbbb')).toBe(true);
  });

  it('is not dragged forward by a phone whose clock is far in the future', () => {
    const now = Date.UTC(2026, 11, 10);
    const clock = new Clock('aaaaaaaa', undefined, () => now);
    clock.observe(packHlc(now + MAX_DRIFT_MS + 1, 0, 'bbbbbbbb'));
    expect(unpackHlc(clock.tick()).ms).toBe(now);
    clock.observe(packHlc(now + 60_000, 0, 'bbbbbbbb'));
    expect(unpackHlc(clock.tick()).ms).toBe(now + 60_000);
  });

  it('round-trips and stays sortable as text', () => {
    const parts = unpackHlc(packHlc(1796000000000, 42, 'abcdefgh'));
    expect(parts).toEqual({ ms: 1796000000000, counter: 42, device: 'abcdefgh' });
    expect(packHlc(1796000000000, 0, 'zzzzzzzz') < packHlc(1796000000001, 0, 'aaaaaaaa')).toBe(true);
    expect(packHlc(1796000000000, 1, 'aaaaaaaa') > packHlc(1796000000000, 0, 'zzzzzzzz')).toBe(true);
  });
});

describe('merge', () => {
  it('keeps the later change per field and both people\'s edits to different fields', () => {
    let now = 1000;
    const a = new MemoryReplica('aaaaaaaa', () => now);
    const b = new MemoryReplica('bbbbbbbb', () => now);
    a.commit('expense', 'e1', { title: 'Dal bhat', amount: 90000 });
    b.syncWith(a);
    now = 2000;
    a.commit('expense', 'e1', { title: 'Dal bhat x4' });
    now = 3000;
    b.commit('expense', 'e1', { amount: 95000 });
    a.syncWith(b);
    b.syncWith(a);
    expect(a.get('expense', 'e1')!.fields).toEqual({ title: 'Dal bhat x4', amount: 95000 });
    expect(snapshot(a.entities)).toBe(snapshot(b.entities));
  });

  it('gives the same state for every order and any amount of repetition', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed);
      const devices = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'];
      const now = { aaaaaaaa: 1000, bbbbbbbb: 900, cccccccc: 5000 } as Record<string, number>; // clocks disagree
      const replicas = devices.map((d) => new MemoryReplica(d, () => now[d]!));
      const ops: Op[] = [];
      for (let i = 0; i < 120; i++) {
        const replica = pick(r, replicas);
        now[replica.device]! += Math.floor(r() * 3); // sometimes the same millisecond
        if (r() < 0.3) replica.syncWith(pick(r, replicas)); // devices see each other's clocks along the way
        const fields: Record<string, number | boolean | string> = {};
        for (const f of shuffle(r, ['title', 'amount', 'note', 'deleted']).slice(0, 1 + Math.floor(r() * 2))) {
          fields[f] = f === 'deleted' ? r() < 0.5 : f === 'amount' ? Math.floor(r() * 1000) : `v${i}`;
        }
        ops.push(replica.commit(pick(r, ['expense', 'stop']), pick(r, ['e1', 'e2', 'e3']), fields));
      }
      const apply = (list: Op[]) => {
        const state = new Map<string, Entity>();
        for (const op of list) state.set(`${op.type}:${op.eid}`, applyOp(state.get(`${op.type}:${op.eid}`), op));
        return snapshot(state);
      };
      const expected = apply(ops);
      for (let k = 0; k < 5; k++) {
        expect(apply(shuffle(r, [...ops, ...shuffle(r, ops).slice(0, 30)]))).toBe(expected);
      }
    }
  });

  it('lets a delete and a concurrent edit coexist, and restores cleanly', () => {
    let now = 1000;
    const a = new MemoryReplica('aaaaaaaa', () => now);
    const b = new MemoryReplica('bbbbbbbb', () => now);
    a.commit('stop', 's1', { title: 'Bamboo' });
    b.syncWith(a);
    now = 2000;
    a.commit('stop', 's1', { deleted: true });
    b.commit('stop', 's1', { title: 'Bamboo lodge' });
    a.syncWith(b);
    b.syncWith(a);
    expect(a.get('stop', 's1')!.deleted).toBe(true);
    expect(a.list('stop')).toHaveLength(0);
    now = 3000;
    b.commit('stop', 's1', { deleted: false });
    a.syncWith(b);
    expect(a.list('stop').map((e) => e.fields.title)).toEqual(['Bamboo lodge']);
  });
});

describe('sync', () => {
  it('stores only the next op in each sequence and reports gaps', () => {
    const a = new MemoryReplica('aaaaaaaa');
    const [o1, o2, o3] = [a.commit('x', '1', {}), a.commit('x', '2', {}), a.commit('x', '3', {})];
    expect(acceptOps({}, [o3!, o1!]).accepted).toEqual([o1]);
    expect(acceptOps({}, [o3!, o1!]).gap).toBe(true);
    expect(acceptOps({ aaaaaaaa: 1 }, [o1!, o2!, o3!, o2!])).toMatchObject({ accepted: [o2, o3], gap: false, vector: { aaaaaaaa: 3 } });
  });

  it('converges through any mix of server, peer and relayed syncs', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed * 7919);
      let now = 1_000_000;
      const server = new MemoryReplica('ssssssss', () => now);
      const phones = [0, 1, 2, 3].map(() => new MemoryReplica(newDeviceId(), () => now));
      const everyone = [server, ...phones];
      for (let step = 0; step < 400; step++) {
        now += Math.floor(r() * 5000);
        const phone = pick(r, phones);
        const action = r();
        if (action < 0.55) {
          phone.commit(pick(r, ['expense', 'stop', 'checkin']), `e${Math.floor(r() * 12)}`, { [pick(r, ['a', 'b', 'c', 'deleted'])]: r() < 0.5 });
        } else if (action < 0.8) {
          phone.syncWith(server); // phone ↔ cloud
        } else {
          const other = pick(r, phones);
          if (other !== phone) {
            phone.syncWith(other); // phone ↔ phone over the hotspot; ops from third devices get relayed
            other.syncWith(phone);
          }
        }
      }
      // A final round: everyone reaches the server twice (second pass picks up what later phones pushed).
      for (let pass = 0; pass < 2; pass++) for (const p of phones) p.syncWith(server);
      const expected = snapshot(server.entities);
      for (const node of everyone) {
        expect(snapshot(node.entities)).toBe(expected);
        expect(node.vector()).toEqual(server.vector());
      }
      // And the server, which never made a change of its own, holds exactly the phones' ops.
      expect(server.allOps().every((op) => op.device !== 'ssssssss')).toBe(true);
    }
  });

  it('pages large histories with `more`', () => {
    const a = new MemoryReplica('aaaaaaaa');
    for (let i = 0; i < 25; i++) a.commit('x', `${i}`, { n: i });
    const b = new MemoryReplica('bbbbbbbb');
    let rounds = 0;
    for (;;) {
      const res = a.answer({ vector: b.vector(), ops: [] }, 10);
      b.receive(res.ops);
      rounds++;
      if (!res.more) break;
    }
    expect(rounds).toBe(3); // 10 + 10 + 5
    expect(b.vector()).toEqual({ aaaaaaaa: 25 });
  });

  it('validates the shape of incoming ops', () => {
    const op = new MemoryReplica('aaaaaaaa').commit('expense', 'abc', { title: 'x' });
    expect(isOp(op)).toBe(true);
    expect(isOp({ ...op, seq: 0 })).toBe(false);
    // Ids the app really uses: a recorded walk's stretch is "<walk id>.<number>".
    expect(isOp({ ...op, type: 'trackpart', eid: 'abc123def456.0' })).toBe(true);
    expect(isOp({ ...op, eid: 'has space' })).toBe(false);
    expect(isOp({ ...op, device: 'short' })).toBe(false);
    expect(isOp({ ...op, hlc: op.hlc.slice(0, -8) + 'bbbbbbbb' })).toBe(false); // timestamp must belong to the device
    expect(isOp({ ...op, fields: [] })).toBe(false);
    expect(isOp({ ...op, type: 'Bad Type' })).toBe(false);
  });
});
