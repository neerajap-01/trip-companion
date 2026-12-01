import { isHlc, type Hlc } from './hlc.ts';
import { isId } from './ids.ts';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export const OP_VERSION = 1;
/** Hard limits so one bad client cannot bloat every phone's storage. */
export const MAX_OP_BYTES = 64 * 1024;
export const MAX_OPS_PER_MESSAGE = 5000;

/**
 * One change. Ops are never edited or removed; the state of the trip is whatever results from merging them.
 * (device, seq) is the op's identity: each device numbers its own ops 1, 2, 3… with no gaps.
 */
export interface Op {
  v: number;
  device: string;
  seq: number;
  /** Member who made the change ('' before a member exists, e.g. while creating the trip). */
  member: string;
  hlc: Hlc;
  /** Entity type: 'expense', 'stop', 'checkin'… Unknown types are stored and forwarded untouched. */
  type: string;
  eid: string;
  /** Only the fields that changed. `deleted: true` removes the entity; `deleted: false` restores it. */
  fields: Record<string, Json>;
}

/** The merged state of one thing, with the timestamp of the last change to each field. */
export interface Entity {
  type: string;
  eid: string;
  fields: Record<string, Json>;
  stamps: Record<string, Hlc>;
  deleted: boolean;
  /** Earliest and latest timestamps seen, handy for "created" / "last edited" sorting. */
  created: Hlc;
  updated: Hlc;
  /** Member who made the earliest change we know of. */
  author: string;
}

export const opKey = (op: Pick<Op, 'device' | 'seq'>) => `${op.device}:${op.seq}`;
export const entityKey = (e: Pick<Entity, 'type' | 'eid'>) => `${e.type}:${e.eid}`;

export function isOp(value: unknown): value is Op {
  if (typeof value !== 'object' || value === null) return false;
  const op = value as Record<string, unknown>;
  return (
    typeof op.v === 'number' &&
    isId(op.device, 8) &&
    Number.isSafeInteger(op.seq) &&
    (op.seq as number) >= 1 &&
    typeof op.member === 'string' &&
    op.member.length <= 32 &&
    isHlc(op.hlc) &&
    (op.hlc as string).endsWith(op.device as string) &&
    typeof op.type === 'string' &&
    /^[a-z][a-z0-9_]{0,31}$/.test(op.type) &&
    typeof op.eid === 'string' &&
    // A dot is allowed: a recorded walk's stretches are named "<walk id>.<number>".
    /^[0-9a-z_.-]{1,64}$/.test(op.eid) &&
    typeof op.fields === 'object' &&
    op.fields !== null &&
    !Array.isArray(op.fields)
  );
}

/**
 * Merge one op into an entity. Per field, the change with the later timestamp wins.
 * The result is the same whatever order ops arrive in and however often they repeat.
 * Returns the same object when the op changes nothing.
 */
export function applyOp(entity: Entity | undefined, op: Op): Entity {
  let next: Entity | undefined;
  const base: Entity = entity ?? {
    type: op.type,
    eid: op.eid,
    fields: {},
    stamps: {},
    deleted: false,
    created: op.hlc,
    updated: op.hlc,
    author: op.member,
  };
  const ensure = () => (next ??= { ...base, fields: { ...base.fields }, stamps: { ...base.stamps } });

  for (const field of Object.keys(op.fields)) {
    const stamp = base.stamps[field];
    if (stamp === undefined || op.hlc > stamp) {
      const target = ensure();
      target.fields[field] = op.fields[field]!;
      target.stamps[field] = op.hlc;
    }
  }
  if (op.hlc < base.created) {
    const target = ensure();
    target.created = op.hlc;
    target.author = op.member;
  }
  if (op.hlc > base.updated) ensure().updated = op.hlc;
  if (!entity) ensure();
  if (next) next.deleted = next.fields.deleted === true;
  return next ?? base;
}

/** Version vector: for each device, the highest op number we hold (we hold all of 1…n). */
export type Vector = Record<string, number>;

export function compareOps(a: Op, b: Op): number {
  return a.device === b.device ? a.seq - b.seq : a.device < b.device ? -1 : 1;
}

/**
 * Decide which incoming ops can be stored: only the next number in each device's sequence, in order.
 * Already-known ops are skipped silently. `gap` means something was missing and a full sync round is needed.
 */
export function acceptOps(vector: Vector, incoming: readonly Op[]): { accepted: Op[]; vector: Vector; gap: boolean } {
  const next: Vector = { ...vector };
  const accepted: Op[] = [];
  let gap = false;
  for (const op of [...incoming].sort(compareOps)) {
    const have = next[op.device] ?? 0;
    if (op.seq <= have) continue;
    if (op.seq === have + 1) {
      next[op.device] = op.seq;
      accepted.push(op);
    } else {
      gap = true;
    }
  }
  return { accepted, vector: next, gap };
}

/** True when `a` holds everything `b` holds. */
export function vectorCovers(a: Vector, b: Vector): boolean {
  return Object.entries(b).every(([device, seq]) => (a[device] ?? 0) >= seq);
}

export function mergeVectors(a: Vector, b: Vector): Vector {
  const out: Vector = { ...a };
  for (const [device, seq] of Object.entries(b)) out[device] = Math.max(out[device] ?? 0, seq);
  return out;
}

export function isVector(value: unknown): value is Vector {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= 256 && entries.every(([d, n]) => isId(d, 8) && Number.isSafeInteger(n) && (n as number) >= 0);
}

/** Messages of the sync protocol. The same shapes travel over HTTP, WebSocket and WebRTC data channels. */
export interface SyncRequest {
  /** What the sender holds. */
  vector: Vector;
  /** Ops the sender believes the receiver lacks. */
  ops: Op[];
}
export interface SyncResponse {
  /** What the receiver holds after storing the request's ops. */
  vector: Vector;
  /** Ops the sender lacked. */
  ops: Op[];
  /** True if more remain than fit in one message; sync again. */
  more?: boolean;
}
