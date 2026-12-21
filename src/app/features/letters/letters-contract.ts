/** Wire contract of the /letters Worker routes. Mirrors worker/src/letters/contract.ts byte-for-byte (headers aside). */
/** The pens a person may write in; the site maps each name to its colours. Null means "not chosen yet". */
export const LETTER_INKS = ['midnight', 'oxblood', 'forest', 'violet', 'sepia', 'teal', 'plum', 'graphite'] as const;
export type LetterInk = (typeof LETTER_INKS)[number];
/** The envelope a person keeps one correspondent's letters in, on their own desk only. */
export const LETTER_ENVELOPES = ['cream', 'kraft', 'airmail', 'blush', 'sage', 'slate', 'night', 'linen'] as const;
export type LetterEnvelope = (typeof LETTER_ENVELOPES)[number];
export const MAX_LETTER_NAME_CHARS = 120;

export function isLetterInk(value: unknown): value is LetterInk {
  return (LETTER_INKS as readonly unknown[]).includes(value);
}

export function isLetterEnvelope(value: unknown): value is LetterEnvelope {
  return (LETTER_ENVELOPES as readonly unknown[]).includes(value);
}

function inkIndexOf(handle: string): number {
  let hash = 0;
  for (const char of handle) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % LETTER_INKS.length;
}

/** The ink picked for someone who hasn't chosen one, before any clash with the person they write to. */
export function inkPickedFor(handle: string): LetterInk {
  return LETTER_INKS[inkIndexOf(handle)] ?? 'midnight';
}

/**
 * The two inks of a pair, the same on both sides. An ink someone chose is theirs, even when the other
 * person chose it too. Someone who hasn't chosen gets one from their handle; when that would match
 * the other person's, the one without a choice (or, when neither chose, the handle that sorts later)
 * takes the next ink. The Worker stamps the sender's at send, so a letter never changes colour.
 */
export function pairInks(
  me: { handle: string; ink: LetterInk | null },
  other: { handle: string; ink: LetterInk | null },
): { me: LetterInk; other: LetterInk } {
  const mine = LETTER_INKS.indexOf(me.ink ?? inkPickedFor(me.handle));
  const theirs = LETTER_INKS.indexOf(other.ink ?? inkPickedFor(other.handle));
  const ink = (index: number): LetterInk => LETTER_INKS[index % LETTER_INKS.length] ?? 'midnight';
  if (mine !== theirs || (me.ink !== null && other.ink !== null)) return { me: ink(mine), other: ink(theirs) };
  const meMoves = me.ink === null && (other.ink !== null || me.handle > other.handle);
  return meMoves ? { me: ink(mine + 1), other: ink(theirs) } : { me: ink(mine), other: ink(theirs + 1) };
}

/**
 * A letter's name as a reference, in quotes (`> [The lake in March] ...`) and in links
 * (`/letter/carol/the-lake-in-march`). Case, accents' composition and punctuation don't count, so
 * "The Lake!" and "the lake" are the same name, and a pair can't send two letters with one name.
 */
export function letterSlug(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

/**
 * The name a letter sent without one is given: the writer's date, then which letter of that date it
 * is among the pair's letters, both people's counted, as `2026.01.02-1`, `2026.01.02-2`. Counting
 * the pair's letters, not one writer's, makes the name unique in the pair on its own.
 */
export function datedName(writtenOn: string, nth: number): string {
  return `${writtenOn.replace(/-/g, '.')}-${nth}`;
}

/** The date and count of a dated name (read by its slug, so `2026 01 02 1` counts), or null for any other name. */
export function datedNameParts(name: string): { writtenOn: string; nth: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})-(\d+)$/.exec(letterSlug(name));
  return match === null ? null : { writtenOn: `${match[1]}-${match[2]}-${match[3]}`, nth: Number(match[4]) };
}

/**
 * Why a letter can't be sent under this name, or null when it can. No name is fine: the letter is
 * given a dated name at send. A name typed in the dated form is refused, so it can't take a slot
 * from a letter of that date sent later.
 */
export type LetterNameProblem = 'bad-name' | 'long-name' | 'dated-name';
export function letterNameProblem(name: string): LetterNameProblem | null {
  const trimmed = name.trim();
  if (trimmed === '') return null;
  if (trimmed.length > MAX_LETTER_NAME_CHARS) return 'long-name';
  // Brackets would end the name early inside `> [name]`; a name needs a letter or digit to link to.
  if (/[[\]\r\n]/.test(trimmed) || letterSlug(trimmed) === '') return 'bad-name';
  if (datedNameParts(trimmed) !== null) return 'dated-name';
  return null;
}

export interface LetterPerson { handle: string; displayName: string; ink: LetterInk | null }
export interface LettersSessionResponse { token: string; expiresAt: string; me: LetterPerson; canInvite: boolean }
/** `google`: whether this account can be opened with Google. */
export interface LettersMeResponse { me: LetterPerson; canInvite: boolean; google: boolean }
export interface Correspondence {
  with: LetterPerson;
  lastSentAt: string | null;
  sentCount: number;
  unreadCount: number;
  /** The envelope the caller chose for this person; the other person never sees it. */
  envelope: LetterEnvelope | null;
}
export interface InkUpdate { ink: LetterInk | null }
export interface EnvelopeUpdate { envelope: LetterEnvelope | null }
export interface CorrespondencesResponse { correspondences: Correspondence[] }
export type LetterStatus = 'draft' | 'sent';
export interface Letter {
  id: string;
  number: number | null;
  status: LetterStatus;
  author: string;
  title: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
  readAt: string | null;
  /** The ink it was sealed in (fixed at send), or for a draft the author's ink now; null when never chosen. */
  ink: LetterInk | null;
  /** The day it was written by the writer's calendar (YYYY-MM-DD), fixed at send; null for a draft. */
  writtenOn: string | null;
  /** The writer's IANA time zone when they sealed it; null for a draft or a letter sealed before zones were kept. */
  timeZone: string | null;
}
export interface ThreadResponse { with: LetterPerson; me: LetterPerson; letters: Letter[] }
export interface DraftInput { title: string; body: string }
/** The writer's IANA time zone when they seal it; the Worker dates the letter by its own clock in that zone. */
export interface SendRequest { timeZone: string }
export interface LetterResponse { letter: Letter }
/**
 * `correspond` ("write with me") pairs whoever opens it with the inviter: someone signed in accepts
 * as themselves, someone new makes their account on the spot. `add-device` adds a passkey to one account.
 */
export type InviteKind = 'add-device' | 'correspond';
/** `displayName` is a name suggested for the person invited (they may change it); `handle` names the account of an `add-device` invite. */
export interface InviteCreateRequest { kind: InviteKind; displayName: string; handle: string }
export interface InviteCreateResponse { token: string; expiresAt: string }
export interface InvitePreviewResponse { kind: InviteKind; from: LetterPerson; displayName: string; handle: string; expiresAt: string }
export interface PasskeyOptionsResponse { challengeId: string; options: Record<string, unknown> }
export interface PasskeyVerifyRequest { challengeId: string; response: Record<string, unknown> }
/** The name and handle someone new chooses for the account a `correspond` invite makes. */
export interface NewAccountProfile { displayName: string; handle: string }
/** A Google sign-in: the nonce the Worker issued for it, to be put into the ID token Google signs. */
export interface GoogleOptionsResponse { challengeId: string; nonce: string }
/** The ID token Google signed (its "credential"), with the challenge whose nonce it carries. */
export interface GoogleCredential { challengeId: string; credential: string }
/**
 * Signed in: no body, and the caller accepts as themselves. Signed out: the passkey made from
 * register-options, or `google` with the name and handle chosen for a new account (a Google account
 * that already opens letters accepts as that account instead).
 */
export interface InviteRedeemRequest {
  challengeId?: string;
  response?: Record<string, unknown>;
  google?: GoogleCredential;
  displayName?: string;
  handle?: string;
}
export interface InviteRedeemResponse { session: LettersSessionResponse | null; with: LetterPerson | null }
