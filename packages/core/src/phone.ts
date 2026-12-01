/**
 * Phone numbers. The group is Indian, the trip is in Nepal, and a bare 10-digit number starting 98
 * could be either country's mobile, so the country is always chosen, never guessed.
 */
export const COUNTRY_CODES = { NP: '+977', IN: '+91' } as const;
export type PhoneCountry = keyof typeof COUNTRY_CODES | 'other';

/** Emergency short codes (100, 102, 1144…) are dialled exactly as written. */
export const isShortCode = (text: string) => /^\d{2,5}$/.test(text.replace(/[\s-]/g, ''));

/**
 * The number in full international form (+977…, +91…), ready to dial from any SIM.
 * Returns the input's digits unchanged for short codes, and '' when there is nothing dialable.
 */
export function toInternational(text: string, country: PhoneCountry): string {
  const raw = text.trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return `+${digits.slice(1).replace(/\D/g, '')}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (isShortCode(digits)) return digits;
  if (country === 'other') return digits;
  // A leading 0 is the domestic trunk prefix (Nepali landlines: 061-…, Indian STD codes: 080-…); it is dropped abroad.
  return COUNTRY_CODES[country] + digits.replace(/^0+/, '');
}

/** Which country a stored international number belongs to, for pre-selecting the picker. */
export function countryOf(dial: string): PhoneCountry {
  if (dial.startsWith('+977')) return 'NP';
  if (dial.startsWith('+91')) return 'IN';
  return 'other';
}

/**
 * WhatsApp needs a full international mobile number. Short codes and landlines are left out:
 * Nepali mobiles are +977 9…, Indian mobiles +91 6–9… (some Indian landlines look the same and cannot be
 * told apart); other countries are given the benefit of the doubt.
 */
export function canWhatsApp(dial: string): boolean {
  if (!/^\+\d{9,15}$/.test(dial)) return false;
  if (dial.startsWith('+977')) return /^\+9779\d{9}$/.test(dial);
  if (dial.startsWith('+91')) return /^\+91[6-9]\d{9}$/.test(dial);
  return true;
}
/** Opens the chat with that number in WhatsApp; a voice or video call is then one tap away. */
export const whatsAppLink = (dial: string) => `https://wa.me/${dial.replace(/\D/g, '')}`;
export const telLink = (dial: string) => `tel:${dial.replace(/[^\d+]/g, '')}`;

/** "+919876543210" → "+91 98765 43210"; anything unrecognised is returned as it is. */
export function formatPhone(dial: string): string {
  const india = /^\+91(\d{5})(\d{5})$/.exec(dial);
  if (india) return `+91 ${india[1]} ${india[2]}`;
  const nepalMobile = /^\+977(9\d{2})(\d{7})$/.exec(dial);
  if (nepalMobile) return `+977 ${nepalMobile[1]} ${nepalMobile[2]}`;
  return dial;
}
