import { Letter, LetterPerson } from './letters-contract';

export const STATUS_UNPROCESSABLE = 422;
export const STATUS_CONFLICT = 409;
export const STATUS_FORBIDDEN = 403;
export const STATUS_TOO_MANY = 429;

/** A letter's heading: its title, or `Letter n` (or `Draft`) when it has none. */
export function letterLabel(letter: Pick<Letter, 'title' | 'number'>): string {
  if (letter.title.trim() !== '') return letter.title;
  return letter.number === null ? 'Draft' : `Letter ${letter.number}`;
}

/** The sent letters newest first, for the thread's list. */
export function newestFirst(letters: readonly Letter[]): Letter[] {
  return letters.filter((letter) => letter.status === 'sent').sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
}

/** The caller's own drafts, most recently edited first. */
export function draftsOf(letters: readonly Letter[]): Letter[] {
  return letters.filter((letter) => letter.status === 'draft').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** The sent letters either side of letter `number`: previous is the older one. */
export function lettersBeside(
  letters: readonly Letter[],
  number: number,
): { previous: Letter | null; next: Letter | null } {
  const sent = letters.filter((letter) => letter.status === 'sent');
  return {
    previous: sent.find((letter) => letter.number === number - 1) ?? null,
    next: sent.find((letter) => letter.number === number + 1) ?? null,
  };
}

/** The display name of a letter's author, from the two people in the pair. */
export function authorName(letter: Letter, me: LetterPerson, other: LetterPerson): string {
  return letter.author === me.handle ? me.displayName : other.displayName;
}

/** True when the letter was written to `me` and has not been opened yet. */
export function isUnread(letter: Letter, me: LetterPerson): boolean {
  return letter.status === 'sent' && letter.author !== me.handle && letter.readAt === null;
}

/** The body with `quote` put at the caret, kept as its own paragraph (blank lines either side). */
export function insertQuote(body: string, caret: number, quote: string): { body: string; caret: number } {
  const at = Math.max(0, Math.min(caret, body.length));
  const before = body.slice(0, at).replace(/\s+$/, '');
  const after = body.slice(at).replace(/^\s+/, '');
  const lead = before === '' ? '' : `${before}\n\n`;
  const inserted = `${lead}${quote}\n\n`;
  return { body: `${inserted}${after}`, caret: inserted.length };
}

/** The invite link to hand to someone, on this site's own origin. */
export function inviteLink(origin: string, token: string): string {
  return `${origin}/letter/invite/${token}`;
}

/** The local date of an ISO time, e.g. `Dec 20, 2026`. */
export function dateOf(iso: string | null): string {
  return iso === null ? '' : new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
