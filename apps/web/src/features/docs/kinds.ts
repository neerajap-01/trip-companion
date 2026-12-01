import type { DocKind } from '@trek/core';
import { BedDouble, BookUser, FileText, IdCard, Mountain, Plane, ShieldCheck, Stamp, Ticket, type LucideIcon } from 'lucide-react';

export interface KindInfo {
  value: DocKind;
  label: string;
  icon: LucideIcon;
}

export const KINDS: readonly KindInfo[] = [
  { value: 'permit', label: 'Permit', icon: Mountain },
  { value: 'id', label: 'ID card', icon: IdCard },
  { value: 'passport', label: 'Passport', icon: BookUser },
  { value: 'visa', label: 'Visa', icon: Stamp },
  { value: 'boarding', label: 'Boarding pass', icon: Plane },
  { value: 'ticket', label: 'Ticket', icon: Ticket },
  { value: 'insurance', label: 'Insurance', icon: ShieldCheck },
  { value: 'booking', label: 'Booking', icon: BedDouble },
  { value: 'other', label: 'Other', icon: FileText },
];

export const kindInfo = (kind: DocKind): KindInfo => KINDS.find((k) => k.value === kind) ?? KINDS[KINDS.length - 1]!;

/** Words in a name that say what it is. Checked in this order, so "boarding pass" wins over "pass". */
const NAME_HINTS: [RegExp, DocKind][] = [
  [/\bboarding\b|\bboardingpass\b|\bbpass\b/, 'boarding'],
  [/\bpassport\b/, 'passport'],
  [/\be ?visa\b|\bvisa\b/, 'visa'],
  [/\bpermit\b|\btims\b|\bacap\b|\bmcap\b/, 'permit'],
  [/\binsurance\b|\bpolicy\b/, 'insurance'],
  [/\btickets?\b|\beticket\b|\bflights?\b|\bbus\b|\btrain\b/, 'ticket'],
  [/\bbooking\b|\bhotel\b|\breservation\b|\bvoucher\b/, 'booking'],
  [/\bid\b|\bid ?card\b|\baadhaa?r\b|\bvoter\b|\blicen[cs]e\b|\bnational\b/, 'id'],
];

/**
 * A first guess at what a file is from a name: the item it goes on ("Flight tickets") or the file's own
 * name ("BoardingPass_KTM.pdf"). Only used for the icon; null when the name says nothing.
 */
export function guessKind(name: string): DocKind | null {
  const words = name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');
  for (const [pattern, kind] of NAME_HINTS) if (pattern.test(words)) return kind;
  return null;
}
