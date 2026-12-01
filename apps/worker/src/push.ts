/**
 * Web Push, the small part of it this app needs.
 *
 * A push here carries no content. It is only a knock: "something happened in your trip". The phone's
 * service worker then asks this server what it was, using the trip key it already holds. That keeps
 * the trip's contents away from the push services (Google, Apple, Mozilla), and it means no message
 * encryption is needed, only proof of who is knocking (a signed "VAPID" token).
 */

const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = '';
  for (const b of view) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export interface PushKeys {
  /** The public key phones subscribe with (65 bytes, base64url). */
  publicKey: string;
  /** The private key, as a JWK, kept inside the trip's own storage. */
  privateJwk: JsonWebKey;
}

/** A fresh key pair for one trip. */
export async function newPushKeys(): Promise<PushKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { publicKey: b64url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer), privateJwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey };
}

async function token(keys: PushKeys, endpoint: string, contact: string): Promise<string> {
  const header = b64url(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(new TextEncoder().encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60, sub: contact })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${header}.${claims}`));
  return `${header}.${claims}.${b64url(signature)}`;
}

/** Only real push services are ever contacted: a subscription is an address the phone gives us, so it is checked. */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && /(^|\.)(googleapis\.com|push\.apple\.com|mozilla\.com|windows\.com|notify\.windows\.com)$/.test(url.hostname);
  } catch {
    return false;
  }
}

export interface Knock {
  /** How long the push service should keep trying if the phone is unreachable, in seconds. */
  ttl: number;
  urgent: boolean;
  /** Knocks with the same topic replace each other while undelivered, so a phone coming back online gets one, not twenty. */
  topic: string;
}

/** Send one knock. Returns 'gone' if the phone has unsubscribed, so the subscription can be forgotten. */
export async function knock(keys: PushKeys, endpoint: string, contact: string, { ttl, urgent, topic }: Knock): Promise<'sent' | 'gone' | 'failed'> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `vapid t=${await token(keys, endpoint, contact)}, k=${keys.publicKey}`, TTL: String(ttl), Urgency: urgent ? 'high' : 'normal', Topic: topic, 'Content-Length': '0' },
    });
    return res.status === 404 || res.status === 410 ? 'gone' : res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
