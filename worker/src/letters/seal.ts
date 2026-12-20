// A letter's title, body and place, encrypted together at rest. D1 holds only the sealed string.
import { decryptPayload, encryptPayload, fromBase64 } from '../crypto/aes-gcm';

export interface LetterText {
  readonly title: string;
  readonly body: string;
  /** Where it was written from; sealed with the text because a place says where someone was. */
  readonly place: string;
}

export function sealLetter(key: string, text: LetterText): Promise<string> {
  return encryptPayload(key, JSON.stringify({ title: text.title, body: text.body, place: text.place }));
}

export async function openLetter(key: string, sealed: string): Promise<LetterText> {
  const parsed = JSON.parse(await decryptPayload(key, sealed)) as Partial<LetterText>;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  // Letters sealed before places existed have none, and read as written from nowhere in particular.
  return { title: text(parsed.title), body: text(parsed.body), place: text(parsed.place) };
}

const NAME_KEY_INFO = new TextEncoder().encode('letters/name-key/v1');

/**
 * The `name_key` of a sent letter: HMAC-SHA-256 of its pair and its name's slug, under a key derived
 * (HKDF) from LETTERS_KEY so the sealing key is never used for a second purpose. Equal names in one
 * pair give equal keys, which is all the UNIQUE index and the quote lookup need; the pair id in the
 * input keeps two pairs' keys from being compared. Rotating LETTERS_KEY means recomputing these.
 */
export async function nameKeyOf(keyBase64: string, correspondenceId: string, slug: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', fromBase64(keyBase64), 'HKDF', false, ['deriveKey']);
  const hmac = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: NAME_KEY_INFO },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(`${correspondenceId}\n${slug}`));
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
