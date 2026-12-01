/**
 * Which currency the Money screens show amounts in.
 *
 * Every expense is kept in the currency it was paid in, with the rate of that day, and all the sums
 * (who owes whom, the budget) are done in the trip's main currency. This setting changes none of
 * that: it only chooses the currency the finished figures are shown in, converted at the trip's
 * current rate. So switching between rupees and Nepali rupees can never change who owes what.
 */
import { convertFromBase, formatMoney, type Currency } from '@trek/core';
import { useSyncExternalStore } from 'react';
import { createStore, getPref, setPref } from '@/lib/prefs.ts';
import { useTrip } from '@/lib/trip.tsx';

const saved = () => (typeof localStorage === 'undefined' ? '' : ((getPref('showIn') as Currency | null) ?? ''));
const showIn = createStore<Currency | ''>(saved());
export function setShowIn(currency: Currency): void {
  setPref('showIn', currency);
  showIn.set(currency);
}

export interface Show {
  /** The currency amounts are shown in. */
  cur: Currency;
  /** The trip's main currency, in which the sums are done. */
  base: Currency;
  /** Main-currency units per 1 unit of the shown currency (1 when they are the same). */
  rate: number;
  /** A main-currency amount, written out in the shown currency. Whole units unless asked otherwise. */
  fmt: (baseMinor: number, opts?: { decimals?: boolean }) => string;
  /** The same amount as a number of minor units of the shown currency. */
  amount: (baseMinor: number) => number;
}

export function useShow(): Show {
  const { trip } = useTrip();
  const chosen = useSyncExternalStore(showIn.subscribe, showIn.get);
  const cur = chosen && chosen in trip.rates ? chosen : trip.baseCurrency;
  const rate = trip.rates[cur];
  const amount = (baseMinor: number) => (cur === trip.baseCurrency ? baseMinor : convertFromBase(baseMinor, rate));
  return { cur, base: trip.baseCurrency, rate, amount, fmt: (baseMinor, opts) => formatMoney(amount(baseMinor), cur, { decimals: false, ...opts }) };
}
