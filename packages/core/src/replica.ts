import { Clock, type ClockState } from './hlc.ts';
import { acceptOps, applyOp, entityKey, OP_VERSION, type Entity, type Json, type Op, type SyncRequest, type SyncResponse, type Vector } from './ops.ts';

/**
 * A complete replica held in memory: the reference implementation of the sync rules.
 * The phone (IndexedDB) and the server (SQLite) follow the same rules over their own storage.
 * Used directly by tests, scripts and the base station.
 */
export class MemoryReplica {
  readonly device: string;
  readonly clock: Clock;
  private readonly log = new Map<string, Op[]>();
  readonly entities = new Map<string, Entity>();
  member = '';

  constructor(device: string, now?: () => number, clockState?: ClockState) {
    this.device = device;
    this.clock = new Clock(device, clockState, now);
  }

  vector(): Vector {
    const v: Vector = {};
    for (const [device, ops] of this.log) v[device] = ops.length;
    return v;
  }

  /** Make a local change. */
  commit(type: string, eid: string, fields: Record<string, Json>): Op {
    const mine = this.log.get(this.device) ?? [];
    const op: Op = { v: OP_VERSION, device: this.device, seq: mine.length + 1, member: this.member, hlc: this.clock.tick(), type, eid, fields };
    this.store(op);
    return op;
  }

  /** Ops we hold that a peer with `vector` lacks. */
  opsSince(vector: Vector, limit = Infinity): Op[] {
    const out: Op[] = [];
    for (const [device, ops] of this.log) {
      for (let i = vector[device] ?? 0; i < ops.length && out.length < limit; i++) out.push(ops[i]!);
    }
    return out;
  }

  /** Store ops from a peer. Returns the ones that were new. */
  receive(ops: readonly Op[]): { accepted: Op[]; gap: boolean } {
    const { accepted, gap } = acceptOps(this.vector(), ops);
    for (const op of accepted) {
      this.clock.observe(op.hlc);
      this.store(op);
    }
    return { accepted, gap };
  }

  /** Answer a peer's sync request (what the server does). */
  answer(request: SyncRequest, limit = Infinity): SyncResponse {
    this.receive(request.ops);
    const ops = this.opsSince(request.vector, limit);
    return { vector: this.vector(), ops, more: ops.length >= limit };
  }

  /** Run one full sync round against a peer (what the phone does). */
  syncWith(peer: MemoryReplica, peerVector: Vector = {}): void {
    const response = peer.answer({ vector: this.vector(), ops: this.opsSince(peerVector) });
    this.receive(response.ops);
  }

  get(type: string, eid: string): Entity | undefined {
    return this.entities.get(entityKey({ type, eid }));
  }

  list(type: string, includeDeleted = false): Entity[] {
    return [...this.entities.values()].filter((e) => e.type === type && (includeDeleted || !e.deleted));
  }

  allOps(): Op[] {
    return [...this.log.values()].flat();
  }

  private store(op: Op): void {
    const ops = this.log.get(op.device) ?? [];
    ops.push(op);
    this.log.set(op.device, ops);
    const key = entityKey(op);
    this.entities.set(key, applyOp(this.entities.get(key), op));
  }
}
