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

/** Why a letter can't be sent under this name, or null when it can. */
export type LetterNameProblem = 'needs-name' | 'bad-name' | 'long-name';
export function letterNameProblem(name: string): LetterNameProblem | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'needs-name';
  if (trimmed.length > MAX_LETTER_NAME_CHARS) return 'long-name';
  // Brackets would end the name early inside `> [name]`; a name needs a letter or digit to link to.
  if (/[[\]\r\n]/.test(trimmed) || letterSlug(trimmed) === '') return 'bad-name';
  return null;
}

export interface LetterPerson { handle: string; displayName: string; ink: LetterInk | null }
export interface LettersSessionResponse { token: string; expiresAt: string; me: LetterPerson; canInvite: boolean }
export interface LettersMeResponse { me: LetterPerson; canInvite: boolean }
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
}
export interface ThreadResponse { with: LetterPerson; me: LetterPerson; letters: Letter[] }
export interface DraftInput { title: string; body: string }
export interface LetterResponse { letter: Letter }
export type InviteKind = 'new-account' | 'add-device' | 'correspond';
export interface InviteCreateRequest { kind: InviteKind; displayName: string; handle: string }
export interface InviteCreateResponse { token: string; expiresAt: string }
export interface InvitePreviewResponse { kind: InviteKind; from: LetterPerson; displayName: string; handle: string; expiresAt: string }
export interface PasskeyOptionsResponse { challengeId: string; options: Record<string, unknown> }
export interface PasskeyVerifyRequest { challengeId: string; response: Record<string, unknown> }
export interface InviteRedeemRequest { challengeId?: string; response?: Record<string, unknown> }
export interface InviteRedeemResponse { session: LettersSessionResponse | null; with: LetterPerson | null }
