import { unpackHlc } from './hlc.ts';
import type { Json, Op } from './ops.ts';

/** One field that an op really changed, with the value it had just before. */
export interface FieldChange {
  field: string;
  /** Undefined when the field had never been set. */
  from: Json | undefined;
  to: Json;
}

/** One line of the change log: who changed what, when, and what it was before. */
export interface LogEntry {
  /** The op's identity (device:seq), stable across phones. */
  key: string;
  /** Wall-clock time of the change, UTC ms. */
  at: number;
  member: string;
  type: string;
  eid: string;
  verb: 'created' | 'changed' | 'deleted' | 'restored';
  changes: FieldChange[];
  /** Every field of the thing just before and just after this change. Treat as read-only. */
  before: Record<string, Json>;
  after: Record<string, Json>;
}

export function sameJson(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && sameJson(a[k], b[k]));
}

/**
 * Turn ops into a change log, oldest first. The ops are replayed in timestamp order, which is the
 * order the merge rules resolve them in, so "before" is always the value the change replaced.
 * Ops that changed nothing (saving the same value again) leave no entry.
 */
export function changeLog(ops: readonly Op[]): LogEntry[] {
  const sorted = [...ops].sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0));
  const state = new Map<string, Record<string, Json>>();
  const out: LogEntry[] = [];
  for (const op of sorted) {
    const id = `${op.type}:${op.eid}`;
    const before = state.get(id);
    const prev = before ?? {};
    const changes: FieldChange[] = [];
    for (const field of Object.keys(op.fields)) {
      const to = op.fields[field]!;
      if (!sameJson(prev[field], to)) changes.push({ field, from: prev[field], to });
    }
    if (before && changes.length === 0) continue;
    const after = { ...prev, ...op.fields };
    state.set(id, after);
    const wasDeleted = prev.deleted === true;
    const isDeleted = after.deleted === true;
    const verb = !before ? 'created' : isDeleted && !wasDeleted ? 'deleted' : wasDeleted && !isDeleted ? 'restored' : 'changed';
    out.push({ key: `${op.device}:${op.seq}`, at: unpackHlc(op.hlc).ms, member: op.member, type: op.type, eid: op.eid, verb, changes, before: prev, after });
  }
  return out;
}
