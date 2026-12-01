/**
 * Fractional order keys: strings that sort with plain `<`, where a new key can always be made between
 * any two existing ones. Lets two people reorder the same list offline without clobbering each other.
 */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a ? DIGITS.indexOf(a[0]!) : 0;
  const digitB = b !== null ? DIGITS.indexOf(b[0]!) : DIGITS.length;
  if (digitB - digitA > 1) return DIGITS[Math.round(0.5 * (digitA + digitB))]!;
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[digitA]! + midpoint(a.slice(1), null);
}

/** A key strictly between `before` and `after`. Pass null for "start of list" / "end of list". */
export function orderBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) {
    // Equal or inverted neighbours (two phones made the same key): fall back to "just after `before`".
    return midpoint(before, null);
  }
  return midpoint(before ?? '', after);
}

/** `count` spread-out keys, for seeding a fresh list. */
export function orderSeries(count: number): string[] {
  if (count <= 60) {
    // One leading digit spread across the alphabet, plus a middle digit so there is room on both sides.
    return Array.from({ length: count }, (_, i) => DIGITS[1 + Math.floor((i * 60) / Math.max(count, 1))]! + 'V');
  }
  const keys: string[] = [];
  let previous: string | null = null;
  for (let i = 0; i < count; i++) {
    previous = orderBetween(previous, null);
    keys.push(previous);
  }
  return keys;
}

/** Sort comparator: by order key, then by id so equal keys still sort the same on every phone. */
export function byOrder<T extends { order: string; id: string }>(a: T, b: T): number {
  return a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
