/**
 * Money rules. Every amount is a whole number of minor units (paise, cents), never a fraction,
 * and every rule here is deterministic, so all phones compute exactly the same balances.
 */
export type Currency = 'INR' | 'NPR' | 'USD';

export const CURRENCIES: Record<Currency, { symbol: string; name: string; minor: number }> = {
  INR: { symbol: '₹', name: 'Indian rupee', minor: 100 },
  // Spelled out rather than 'रू' or 'Rs': with two kinds of rupee in play, the label must be unmistakable.
  NPR: { symbol: 'NPR', name: 'Nepali rupee', minor: 100 },
  USD: { symbol: '$', name: 'US dollar', minor: 100 },
};

/** The official peg: 1 Indian rupee = 1.6 Nepali rupees. Editable per trip and per expense. */
export const NPR_PER_INR_PEG = 1.6;

/** `toBase` = how many base-currency units one unit of the currency is worth. */
export const toBaseFromPerBase = (unitsPerBase: number) => 1 / unitsPerBase;

export function convertToBase(amountMinor: number, toBase: number): number {
  return Math.round(amountMinor * toBase);
}

export function convertFromBase(baseMinor: number, toBase: number): number {
  return Math.round(baseMinor / toBase);
}

export function formatMoney(minor: number, currency: Currency, opts: { sign?: boolean; decimals?: boolean } = {}): string {
  const { minor: unit } = CURRENCIES[currency];
  // With decimals switched off the amount is rounded to the nearest whole unit, never chopped.
  const abs = opts.decimals === false ? Math.round(Math.abs(minor) / unit) * unit : Math.abs(minor);
  const whole = Math.floor(abs / unit);
  const frac = abs % unit;
  const showDecimals = opts.decimals ?? frac !== 0;
  const grouped = currency === 'USD' ? groupWestern(whole) : groupIndian(whole);
  const text = showDecimals ? `${grouped}.${String(frac).padStart(2, '0')}` : grouped;
  const sign = minor < 0 ? '−' : opts.sign && minor > 0 ? '+' : '';
  // The amount first, then the currency's three letters, the same for every currency and on every
  // screen: "1,000 NPR", "625 INR". (A symbol for one and letters for another reads as two different things.)
  return `${sign}${text} ${currency}`;
}

const groupWestern = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** 12,34,567 — the grouping used in India and Nepal. */
function groupIndian(n: number): string {
  const s = String(n);
  if (s.length <= 3) return s;
  return s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + s.slice(-3);
}

/** Parse what someone typed ("1,250", "99.5") into minor units. Returns null if it is not a positive amount. */
export function parseAmount(text: string, currency: Currency): number | null {
  const cleaned = text.replace(/[,\s]/g, '');
  if (!/^\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '' || cleaned === '.') return null;
  const minor = Math.round(parseFloat(cleaned) * CURRENCIES[currency].minor);
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/**
 * How an expense is shared out:
 *  - equal:   everyone in `among` owes the same.
 *  - exact:   `parts` holds each person's amount, in the expense's own currency (minor units).
 *  - percent: `parts` holds each person's percentage; they must total 100.
 *  - shares:  `parts` holds each person's number of shares (2 nights against 1, a family of 3…).
 *  - adjust:  everyone owes an equal share of what is left after `parts`, which holds each person's extra.
 */
export type SplitMode = 'equal' | 'exact' | 'percent' | 'shares' | 'adjust';
export const SPLIT_MODES: readonly SplitMode[] = ['equal', 'exact', 'percent', 'shares', 'adjust'];

export interface Split {
  mode: SplitMode;
  /** Members sharing the cost. */
  among: string[];
  /** Per-member figure whose meaning depends on `mode` (see SplitMode). Unused for 'equal'. */
  parts?: Record<string, number>;
}

/**
 * Divide `total` between members in proportion to `weights` so the parts add up to exactly `total`.
 * Leftover units go to the largest remainders, ties broken by member id, so every phone agrees.
 */
export function allocate(total: number, weights: Record<string, number>): Record<string, number> {
  const ids = Object.keys(weights)
    .filter((id) => weights[id]! > 0)
    .sort();
  const out: Record<string, number> = {};
  const sum = ids.reduce((acc, id) => acc + weights[id]!, 0);
  if (ids.length === 0 || sum <= 0) return out;
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  let given = 0;
  const remainders: { id: string; rem: number }[] = [];
  for (const id of ids) {
    const exact = (abs * weights[id]!) / sum;
    const floor = Math.floor(exact + 1e-9);
    out[id] = floor;
    given += floor;
    remainders.push({ id, rem: exact - floor });
  }
  remainders.sort((a, b) => b.rem - a.rem || (a.id < b.id ? -1 : 1));
  for (let i = 0; given < abs; i = (i + 1) % remainders.length) {
    out[remainders[i]!.id]! += 1;
    given += 1;
  }
  if (sign < 0) for (const id of ids) out[id] = -out[id]!;
  return out;
}

const part = (split: Split, id: string) => Math.max(0, split.parts?.[id] ?? 0);

/**
 * Each member's share of `amount`, in the same units as `amount` (the expense's own currency).
 * Returns {} when the split cannot be honoured (nobody to split among, adjustments larger than the total).
 */
export function splitAmounts(amount: number, split: Split): Record<string, number> {
  const among = [...new Set(split.among)];
  if (among.length === 0 || amount <= 0) return {};
  if (split.mode === 'adjust') {
    const extras = among.reduce((sum, id) => sum + Math.round(part(split, id)), 0);
    if (extras > amount) return {};
    const even = allocate(amount - extras, Object.fromEntries(among.map((id) => [id, 1])));
    const out: Record<string, number> = {};
    for (const id of among) {
      const owed = (even[id] ?? 0) + Math.round(part(split, id));
      if (owed > 0) out[id] = owed;
    }
    return out;
  }
  const weights: Record<string, number> = {};
  for (const id of among) weights[id] = split.mode === 'equal' ? 1 : part(split, id);
  return allocate(amount, weights);
}

/**
 * Each member's share of an expense in base-currency minor units. `totalBase` is the expense converted
 * to base; `amount` is the expense in its own currency, needed only for 'adjust' (where `parts` are
 * amounts of that currency). The shares always add up to exactly `totalBase`.
 */
export function splitShares(totalBase: number, split: Split, amount: number = totalBase): Record<string, number> {
  if (split.mode !== 'adjust') {
    const weights: Record<string, number> = {};
    for (const id of new Set(split.among)) weights[id] = split.mode === 'equal' ? 1 : part(split, id);
    return allocate(totalBase, weights);
  }
  return allocate(totalBase, splitAmounts(amount, split));
}

export interface SplitCheck {
  ok: boolean;
  /** What has been assigned so far, and what it should come to (amounts, percentages or shares, by mode). */
  assigned: number;
  target: number;
  /** target − assigned. Positive = still to assign, negative = too much. */
  left: number;
}

/** Is this split complete for an expense of `amount` (own currency)? Drives the footer of the split screen. */
export function checkSplit(amount: number, split: Split): SplitCheck {
  const among = [...new Set(split.among)];
  const sum = among.reduce((acc, id) => acc + part(split, id), 0);
  if (among.length === 0) return { ok: false, assigned: 0, target: 0, left: 0 };
  switch (split.mode) {
    case 'equal':
      return { ok: true, assigned: amount, target: amount, left: 0 };
    case 'exact':
      return { ok: Math.round(sum) === amount, assigned: Math.round(sum), target: amount, left: amount - Math.round(sum) };
    case 'percent': {
      const hundredths = Math.round(sum * 100);
      return { ok: hundredths === 10000, assigned: hundredths / 100, target: 100, left: (10000 - hundredths) / 100 };
    }
    case 'shares':
      return { ok: sum > 0, assigned: sum, target: sum, left: 0 };
    case 'adjust':
      return { ok: Math.round(sum) <= amount, assigned: Math.round(sum), target: amount, left: amount - Math.round(sum) };
  }
}

/** Is a "several people paid" breakdown complete? `payers` holds what each paid, in the expense's own currency. */
export function checkPayers(amount: number, payers: Record<string, number>): SplitCheck {
  const sum = Object.values(payers).reduce((acc, n) => acc + Math.max(0, Math.round(n)), 0);
  return { ok: sum === amount && amount > 0, assigned: sum, target: amount, left: amount - sum };
}

/** The shared cash pool, used as a payer / receiver id alongside member ids. */
export const KITTY = 'kitty';

export interface LedgerExpense {
  amount: number;
  toBase: number;
  /** Who paid, when one person (or the kitty) paid it all. */
  paidBy: string;
  /** When several people paid: what each put in, in the expense's own currency. Takes over from `paidBy` if it adds up. */
  payers?: Record<string, number>;
  split: Split;
}

/** Who paid how much of an expense, in its own currency: the several-payers breakdown if it is complete, else the single payer. */
export function expensePayers(e: Pick<LedgerExpense, 'amount' | 'paidBy' | 'payers'>): Record<string, number> {
  if (e.payers) {
    const clean = Object.fromEntries(Object.entries(e.payers).filter(([, n]) => n > 0));
    if (Object.keys(clean).length > 0 && checkPayers(e.amount, clean).ok) return clean;
  }
  return e.paidBy ? { [e.paidBy]: e.amount } : {};
}

export interface LedgerTransfer {
  amount: number;
  toBase: number;
  from: string;
  to: string;
}

export interface Balances {
  /** Positive = is owed money, negative = owes money. Base-currency minor units. Sums to zero. */
  net: Record<string, number>;
  /** What each member's own share of all spending came to. */
  share: Record<string, number>;
  /** What each member (or the kitty) paid out for expenses. */
  paid: Record<string, number>;
  /** Cash still in the kitty (contributions − kitty spending). */
  kittyCash: number;
  /** Total of all expenses. */
  total: number;
}

export function computeBalances(input: {
  members: string[];
  expenses: readonly LedgerExpense[];
  transfers: readonly LedgerTransfer[];
  /** Member physically holding the kitty cash. Leftover kitty cash counts as money they owe the group. */
  kittyHolder?: string;
}): Balances {
  const net: Record<string, number> = { [KITTY]: 0 };
  const share: Record<string, number> = {};
  const paid: Record<string, number> = { [KITTY]: 0 };
  for (const m of input.members) {
    net[m] = 0;
    share[m] = 0;
    paid[m] = 0;
  }
  const add = (map: Record<string, number>, id: string, n: number) => (map[id] = (map[id] ?? 0) + n);
  let total = 0;

  for (const e of input.expenses) {
    const base = convertToBase(e.amount, e.toBase);
    const shares = splitShares(base, e.split, e.amount);
    const allocated = Object.values(shares).reduce((a, b) => a + b, 0);
    const paidShares = allocate(base, expensePayers(e));
    const paidTotal = Object.values(paidShares).reduce((a, b) => a + b, 0);
    // Nobody to split among, or nobody recorded as paying: ignore rather than invent a debt.
    if (allocated !== base || paidTotal !== base) continue;
    total += base;
    for (const [id, amount] of Object.entries(paidShares)) {
      add(net, id, amount);
      add(paid, id, amount);
    }
    for (const [id, part] of Object.entries(shares)) {
      add(net, id, -part);
      add(share, id, part);
    }
  }
  for (const t of input.transfers) {
    const base = convertToBase(t.amount, t.toBase);
    add(net, t.from, base);
    add(net, t.to, -base);
  }

  const kittyCash = -net[KITTY]!;
  if (input.kittyHolder && net[input.kittyHolder] !== undefined) {
    net[input.kittyHolder]! += net[KITTY]!;
    net[KITTY] = 0;
  }
  return { net, share, paid, kittyCash, total };
}

/**
 * What one person still owes (negative) or is owed (positive), in base minor units, as the Money and
 * Settle up screens count it. Under one whole unit of the base currency is only rounding, so it counts as 0.
 */
export function openBalance(net: Record<string, number>, member: string, base: Currency): number {
  const n = net[member] ?? 0;
  return Math.abs(n) < CURRENCIES[base].minor ? 0 : n;
}

export interface Payment {
  from: string;
  to: string;
  amount: number;
}

/** The fewest sensible payments that settle everyone up: biggest debtor pays biggest creditor, repeat. */
export function simplifyDebts(net: Record<string, number>): Payment[] {
  const entries = Object.entries(net)
    .filter(([, n]) => n !== 0)
    .map(([id, amount]) => ({ id, amount }));
  const payments: Payment[] = [];
  for (;;) {
    entries.sort((a, b) => a.amount - b.amount || (a.id < b.id ? -1 : 1));
    const debtor = entries[0];
    const creditor = entries[entries.length - 1];
    if (!debtor || !creditor || debtor.amount >= 0 || creditor.amount <= 0) break;
    const amount = Math.min(-debtor.amount, creditor.amount);
    payments.push({ from: debtor.id, to: creditor.id, amount });
    debtor.amount += amount;
    creditor.amount -= amount;
  }
  return payments;
}

/**
 * What one expense means for one person, in base minor units: what they put in, what their share was,
 * and the difference (positive = they lent, negative = they borrowed). All zero means "not involved".
 */
export function expenseEffect(e: LedgerExpense, member: string): { paid: number; share: number; net: number } {
  const base = convertToBase(e.amount, e.toBase);
  const paid = allocate(base, expensePayers(e))[member] ?? 0;
  const share = splitShares(base, e.split, e.amount)[member] ?? 0;
  return { paid, share, net: paid - share };
}

/**
 * Who owes whom, pair by pair, from one person's point of view: positive = they owe `me`, negative = `me` owes them.
 * Built from the simplified payments, so it matches what "settle up" will suggest.
 */
export function pairBalances(net: Record<string, number>, me: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of simplifyDebts(net)) {
    if (p.to === me) out[p.from] = (out[p.from] ?? 0) + p.amount;
    else if (p.from === me) out[p.to] = (out[p.to] ?? 0) - p.amount;
  }
  return out;
}
