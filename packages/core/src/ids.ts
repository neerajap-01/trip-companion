// Random identifiers. `crypto.getRandomValues` exists in browsers, Workers, Node and (polyfilled) React Native.
declare const crypto: { getRandomValues<T extends Uint8Array>(array: T): T };

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32, lowercase

export function randomId(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i]! & 31];
  return out;
}

/** 8 chars: identifies one install of the app on one phone. */
export const newDeviceId = () => randomId(8);
/** 16 chars (80 bits): identifies an expense, stop, check-in… */
export const newEntityId = () => randomId(16);
/** Trip id and trip key are long because they are the only access control. */
export const newTripId = () => randomId(22);
export const newTripKey = () => randomId(32);

export const isId = (value: unknown, length: number): value is string =>
  typeof value === 'string' && value.length === length && /^[0-9a-hjkmnp-tv-z]+$/.test(value);
