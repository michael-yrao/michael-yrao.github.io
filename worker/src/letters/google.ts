// Checks a Google ID token ("Sign in with Google") without any Google library: the token is a JWT
// signed RS256 by one of Google's published keys. Only Google's permanent id for the person (`sub`)
// is taken from it; the email and name it also carries are not kept.
import type { FetchImpl } from '../github/write-file';

export const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS: ReadonlySet<string> = new Set(['accounts.google.com', 'https://accounts.google.com']);
/** How far apart Google's clock and the Worker's may be, either way. */
const CLOCK_SKEW_MS = 60_000;
/** How long Google's keys are kept when its answer names no max-age. */
const DEFAULT_KEYS_MS = 3_600_000;
const MS_PER_SECOND = 1000;

interface GoogleKey {
  readonly kid: string;
  readonly kty: string;
  readonly n: string;
  readonly e: string;
}

interface KeySet {
  readonly keys: readonly GoogleKey[];
  readonly until: number;
}

/** Google's keys, kept per fetch function (one per isolate in production, one per spec) until they expire. */
const keySets = new WeakMap<FetchImpl, KeySet>();

export interface GoogleCheck {
  readonly clientId: string;
  /** The nonce the Worker issued for this sign-in: a token made for any other ceremony is refused. */
  readonly nonce: string;
  readonly nowMs: number;
  readonly fetchImpl: FetchImpl;
}

function base64UrlBytes(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function jsonPart(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(base64UrlBytes(text)));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isGoogleKey(value: unknown): value is GoogleKey {
  if (typeof value !== 'object' || value === null) return false;
  const key = value as Record<string, unknown>;
  return typeof key['kid'] === 'string' && key['kty'] === 'RSA' && typeof key['n'] === 'string' && typeof key['e'] === 'string';
}

/** Google's current keys, fetched again once their max-age has passed or when a token names one not held. */
async function googleKeys(fetchImpl: FetchImpl, nowMs: number, kid: string): Promise<readonly GoogleKey[]> {
  const held = keySets.get(fetchImpl);
  if (held !== undefined && held.until > nowMs && held.keys.some((key) => key.kid === kid)) return held.keys;
  const response = await fetchImpl(GOOGLE_KEYS_URL);
  if (!response.ok) return held?.keys ?? [];
  const body = (await response.json()) as { keys?: unknown };
  const keys = Array.isArray(body.keys) ? body.keys.filter(isGoogleKey) : [];
  const maxAge = /max-age=(\d+)/.exec(response.headers.get('Cache-Control') ?? '')?.[1];
  keySets.set(fetchImpl, { keys, until: nowMs + (maxAge === undefined ? DEFAULT_KEYS_MS : Number(maxAge) * MS_PER_SECOND) });
  return keys;
}

/**
 * Google's id for the person the token names, or null unless every check passes: signed by a
 * current Google key, issued by Google, for this site's client id, unexpired, and carrying the
 * nonce of this sign-in (so a token taken from another sign-in can't be replayed).
 */
export async function googleSubject(token: string, check: GoogleCheck): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 3 || check.clientId === '') return null;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = jsonPart(headerPart);
  const payload = jsonPart(payloadPart);
  if (header === null || payload === null || header['alg'] !== 'RS256' || typeof header['kid'] !== 'string') return null;

  const key = (await googleKeys(check.fetchImpl, check.nowMs, header['kid'])).find((each) => each.kid === header['kid']);
  if (key === undefined) return null;
  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: key.n, e: key.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, base64UrlBytes(signaturePart), signed))) return null;
  } catch {
    return null;
  }

  const { iss, aud, exp, iat, nonce, sub } = payload;
  if (typeof iss !== 'string' || !GOOGLE_ISSUERS.has(iss)) return null;
  if (aud !== check.clientId || nonce !== check.nonce) return null;
  if (typeof exp !== 'number' || exp * MS_PER_SECOND + CLOCK_SKEW_MS <= check.nowMs) return null;
  if (typeof iat !== 'number' || iat * MS_PER_SECOND - CLOCK_SKEW_MS > check.nowMs) return null;
  return typeof sub === 'string' && sub !== '' ? sub : null;
}
