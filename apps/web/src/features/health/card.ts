import type { Member } from '@trek/core';

/** Age in whole years on a given day, from a YYYY-MM-DD date of birth. */
export function ageOn(dob: string, today: string): number | null {
  if (!dob) return null;
  const years = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - (today.slice(5) < dob.slice(5) ? 1 : 0);
  return years >= 0 && years < 130 ? years : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 1996-03-14 → 14 Mar 1996: the month as a word, so day and month cannot be mixed up. */
const readableDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${date.slice(0, 4)}`;

export interface HomeContact {
  name: string;
  relation: string;
  phone: string;
}
/** The people at home this member wants told, in the order they gave them. Only those with a phone number. */
export function homeContacts(member: Member): HomeContact[] {
  return [
    { name: member.emergencyName, relation: member.emergencyRelation, phone: member.emergencyPhone },
    { name: member.emergency2Name, relation: member.emergency2Relation, phone: member.emergency2Phone },
  ].filter((c) => c.phone.trim());
}

const dialOf = (phone: string) => phone.replace(/[^\d+]/g, '');
/** Opens the phone's text-message app with the number and message filled in. "?&body=" suits both iPhone and Android. */
export const smsLink = (phone: string, text: string) => `sms:${dialOf(phone)}?&body=${encodeURIComponent(text)}`;
/** Opens WhatsApp on a chat with that number, message filled in. */
export const whatsAppTextLink = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

export interface CardLine {
  label: string;
  value: string;
}

/** The emergency card as label/value lines. Empty details are left out. */
export function cardLines(member: Member, companions: Member[], tripName: string, today: string): CardLine[] {
  const age = ageOn(member.dob, today);
  const home = homeContacts(member).map((c) => [c.name, c.relation && `(${c.relation})`, c.phone].filter(Boolean).join(' ')).join('; ');
  const insurance = [member.insurer, member.policyNo && `policy ${member.policyNo}`, member.insurerPhone && `helpline ${member.insurerPhone}`].filter(Boolean).join(', ');
  const group = companions.map((c) => [c.name, c.phone].filter(Boolean).join(' ')).join('; ');
  return [
    { label: 'Name', value: member.name },
    { label: 'Nationality', value: member.nationality },
    { label: 'Born', value: member.dob ? `${readableDate(member.dob)}${age !== null ? ` (age ${age})` : ''}` : '' },
    { label: 'Blood group', value: member.bloodGroup },
    { label: 'Phone', value: member.phone },
    { label: 'Medical', value: member.medical },
    { label: 'In an emergency call', value: home },
    { label: 'Insurance', value: insurance },
    { label: `Travelling with${tripName ? ` (${tripName})` : ''}`, value: group },
  ].filter((l) => l.value.trim());
}

/** The same card as plain text: what the QR code holds and what the notification shows. */
export const cardText = (lines: CardLine[]) => ['EMERGENCY CARD', ...lines.map((l) => `${l.label}: ${l.value}`)].join('\n');

export interface SosInput {
  member: Member;
  companions: Member[];
  /** In the sender's own words; may be empty. */
  what: string;
  position: { lat: number; lon: number; at: number } | null;
  /** Name of the place the position is in or near, if known. */
  placeName: string;
  now: number;
  /** Shown as "sent at"; already formatted in local time. */
  sentAt: string;
  today: string;
  /** A link that opens the trip in the app, or '' to leave it out. */
  link: string;
  /** Set when a companion sends the message on the member's behalf: the companion's name and phone. */
  relayedBy?: { name: string; phone: string };
}

/** The text of an SOS message: complete on its own, because the reader may never open a link. */
export function sosText(input: SosInput): string {
  const { member, companions, position } = input;
  const age = ageOn(member.dob, input.today);
  const about = [member.nationality, age !== null && `age ${age}`, member.bloodGroup && `blood group ${member.bloodGroup}`, member.phone && `phone ${member.phone}`].filter(Boolean).join(', ');
  const minutes = position ? Math.max(0, Math.round((input.now - position.at) / 60_000)) : 0;
  const fixAge = minutes < 2 ? 'just now' : minutes < 90 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
  const insurance = [member.insurer, member.policyNo && `policy ${member.policyNo}`, member.insurerPhone && `helpline ${member.insurerPhone}`].filter(Boolean).join(', ');
  return [
    input.relayedBy
      ? `SOS about ${member.name}, sent by ${input.relayedBy.name}${input.relayedBy.phone ? ` (${input.relayedBy.phone})` : ''}, who is on the same trip. ${member.name} has signalled for help.`
      : `SOS from ${member.name}. I need help.`,
    input.what.trim() && `What happened: ${input.what.trim()}`,
    position
      ? `${input.relayedBy ? 'Their last position' : 'My position'} (${fixAge})${input.placeName ? `, near ${input.placeName}` : ''}: ${position.lat.toFixed(5)}, ${position.lon.toFixed(5)}\nMap: https://maps.google.com/?q=${position.lat.toFixed(5)},${position.lon.toFixed(5)}`
      : input.relayedBy ? 'Their position is not known.' : 'My position is not known to my phone right now.',
    `Sent: ${input.sentAt}`,
    about && `${input.relayedBy ? `About ${member.name}` : 'About me'}: ${about}`,
    member.medical.trim() && `Medical: ${member.medical.trim()}`,
    companions.length > 0 && `${input.relayedBy ? 'In the group' : 'With me'}: ${companions.map((c) => [c.name, c.phone].filter(Boolean).join(' ')).join('; ')}`,
    insurance && `Insurance: ${insurance}`,
    input.link && `Open our trip (plan, map, where each of us is): ${input.link}`,
  ]
    .filter(Boolean)
    .join('\n');
}
