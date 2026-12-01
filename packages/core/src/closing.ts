/**
 * When a finished trip is closed on the server: saved as one file, then cleared.
 *
 * The rule, in one place so the server and the tests agree:
 * - two weeks after the trip's last day (a trip with no last day is never closed);
 * - but not while people are still using it: any change puts the closing off to three days after that change;
 * - and never while anyone still owes or is owed money (see settled.ts): it waits until everyone is settled up.
 */
export const CLOSE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
export const STILL_IN_USE_MS = 3 * 24 * 60 * 60 * 1000;

/** The earliest moment a trip may be closed for its last day alone (0 = never: no last day set). */
export function closeAfterLastDay(endDate: unknown): number {
  if (typeof endDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return 0;
  const end = Date.parse(`${endDate}T23:59:59Z`);
  return Number.isFinite(end) ? end + CLOSE_AFTER_MS : 0;
}

/**
 * When the trip is due to close, given the last change anyone made (0 = never). Even then, the server
 * closes it only once everyone is settled up (`unsettledInTrip` in settled.ts is empty).
 */
export function closingDue(closeAt: number, lastChangeAt: number): number {
  return closeAt ? Math.max(closeAt, lastChangeAt + STILL_IN_USE_MS) : 0;
}
