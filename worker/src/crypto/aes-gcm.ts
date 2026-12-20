// AES-256-GCM sealing shared by the diary backup and the letters store. The sealed form is
// `{"v":1,"alg":"AES-256-GCM","iv":"<b64>","ct":"<b64>"}`; the GCM tag is the tail of `ct`.

const FORMAT_VERSION = 1;
const CIPHER_NAME = 'AES-256-GCM';
export const KEY_BYTES = 32;
const IV_BYTES = 12;

export function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

async function importKey(keyBase64: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const keyBytes = fromBase64(keyBase64);
  if (keyBytes.length !== KEY_BYTES) throw new Error(`the key must decode to ${KEY_BYTES} bytes`);
  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, [usage]);
}

/** Encrypts `plaintext` under a base64 32-byte key, with a fresh random IV each call. */
export async function encryptPayload(keyBase64: string, plaintext: string): Promise<string> {
  const key = await importKey(keyBase64, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return JSON.stringify({
    v: FORMAT_VERSION,
    alg: CIPHER_NAME,
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(cipher)),
  });
}

/** The plaintext of an `encryptPayload` result; rejects on a wrong key, a tampered payload or a bad shape. */
export async function decryptPayload(keyBase64: string, sealed: string): Promise<string> {
  const parsed = JSON.parse(sealed) as { v?: unknown; alg?: unknown; iv?: unknown; ct?: unknown };
  if (parsed.v !== FORMAT_VERSION || parsed.alg !== CIPHER_NAME) throw new Error('unknown sealed format');
  if (typeof parsed.iv !== 'string' || typeof parsed.ct !== 'string') throw new Error('malformed sealed payload');
  const key = await importKey(keyBase64, 'decrypt');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(parsed.iv) }, key, fromBase64(parsed.ct));
  return new TextDecoder().decode(plain);
}
