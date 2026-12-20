// A letter's title and body, encrypted together at rest, with the writer's time zone once it is
// sent. D1 holds only the sealed string.
import { decryptPayload, encryptPayload, fromBase64 } from '../crypto/aes-gcm';

export interface LetterText {
  readonly title: string;
  readonly body: string;
  /** The writer's IANA time zone, sealed in at send; a draft, and a letter sent before, has none. */
  readonly timeZone?: string | null;
}

export function sealLetter(key: string, text: LetterText): Promise<string> {
  const timeZone = text.timeZone ?? null;
  return encryptPayload(key, JSON.stringify({ title: text.title, body: text.body, ...(timeZone === null ? {} : { timeZone }) }));
}

export async function openLetter(key: string, sealed: string): Promise<LetterText> {
  const parsed = JSON.parse(await decryptPayload(key, sealed)) as Partial<LetterText>;
  return {
    title: typeof parsed.title === 'string' ? parsed.title : '',
    body: typeof parsed.body === 'string' ? parsed.body : '',
    timeZone: typeof parsed.timeZone === 'string' ? parsed.timeZone : null,
  };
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
