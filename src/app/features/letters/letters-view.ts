import {
  Letter,
  LetterInk,
  LetterNameProblem,
  LetterPerson,
  datedName,
  datedNameParts,
  inkPickedFor,
  letterNameProblem,
  letterSlug,
  pairInks,
} from './letters-contract';

export const STATUS_UNPROCESSABLE = 422;
export const STATUS_CONFLICT = 409;
export const STATUS_FORBIDDEN = 403;
export const STATUS_TOO_MANY = 429;

/** A letter's heading: its name, or `Unnamed draft` for a draft that has none yet. */
export function letterLabel(letter: Pick<Letter, 'title'>): string {
  return letter.title.trim() === '' ? 'Unnamed draft' : letter.title.trim();
}

/** The last segment of a sent letter's link: its name as a reference (see `letterSlug`). */
export function letterPath(letter: Pick<Letter, 'title'>): string {
  return letterSlug(letter.title);
}

/** The sent letter a link names; the link is read as a name too, so `The-Lake` finds "The lake". */
export function letterNamed(letters: readonly Letter[], name: string): Letter | null {
  const slug = letterSlug(name);
  if (slug === '') return null;
  return letters.find((letter) => letter.status === 'sent' && letterSlug(letter.title) === slug) ?? null;
}

/** Why the seal's optional name can't be used, in words; null when it can (no name is fine). A name the pair has used counts. */
export function nameRefusal(name: string, letters: readonly Letter[]): string | null {
  if (name.trim() === '') return null;
  const problem = letterNameProblem(name);
  if (problem !== null) return NAME_MESSAGES[problem];
  return letterNamed(letters, name) === null ? null : NAME_TAKEN;
}

export const NAME_TAKEN = 'One of your letters already has this name. Letters are found by name, so give it its own.';
export const NAME_MESSAGES: Readonly<Record<LetterNameProblem, string>> = {
  'bad-name': 'A name needs a letter or a number in it, and no square brackets.',
  'long-name': 'Keep the name shorter: it goes on every quote of this letter.',
  'dated-name': 'Names shaped like 2026.01.02-1 are kept for letters sent without a name. Leave it empty to get one.',
};
export const ZONE_REFUSAL = "Your device's time zone isn't one the letters know. Check its date and time settings, then seal it again.";
export const TRY_AGAIN = 'Several letters were sealed at once. Seal it again in a moment.';

/** A date as YYYY-MM-DD by this device's calendar: the day a letter is written on, as its writer sees it. */
export function localDateOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A calendar day as a local Date at noon, so no time zone moves it to the day before or after. */
function noonOf(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

/** A day in words: `January 2`, with the year when it isn't this year's. */
export function dayWords(day: string, now: Date = new Date()): string {
  const date = noonOf(day);
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year });
}

/** The day a letter was written by its writer's calendar; for one sent before that was kept, its sending day here. */
function dayWritten(letter: Letter): string {
  return letter.writtenOn ?? localDateOf(new Date(letter.sentAt ?? letter.createdAt));
}

/** The date at the top of a letter, `Sunday, December 20, 2026`: the writer's day. */
export function headDateOf(letter: Letter): string {
  return noonOf(dayWritten(letter)).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

/** This device's IANA time zone: sent when a letter is sealed, so the Worker dates it by the writer's day. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** A zone's everyday name at a moment, `Eastern Time`, which names a region where a city would mislead. */
function zoneName(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'longGeneric' }).formatToParts(at);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
}

/**
 * The time under a letter's date: when it was sealed, by the writer's clock (`10:42 PM`), with the
 * writer's zone named when the reader's is another (`10:42 PM Eastern Time`). Null for a draft.
 */
export function headTimeOf(letter: Letter, readerZone: string = deviceTimeZone()): string | null {
  if (letter.timeZone === null || letter.sentAt === null) return null;
  const at = new Date(letter.sentAt);
  const time = at.toLocaleTimeString(undefined, { timeZone: letter.timeZone, hour: 'numeric', minute: '2-digit' });
  const theirs = zoneName(letter.timeZone, at);
  return theirs === zoneName(readerZone, at) ? time : `${time} ${theirs}`;
}

const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/**
 * A sent letter as words: a name someone typed, as typed; a dated name read out, `2026.01.02-1` as
 * "the letter of January 2" and `2026.01.02-2` as "the second letter of January 2". The words come
 * from that name alone, so a later letter the same day never changes how an earlier one reads.
 */
export function letterWords(letter: Pick<Letter, 'title'>, now: Date = new Date()): string {
  const dated = datedNameParts(letter.title);
  if (dated === null) return letter.title.trim();
  const nth = dated.nth > 1 ? `${ORDINALS[dated.nth] ?? `${dated.nth}th`} ` : '';
  return `the ${nth}letter of ${dayWords(dated.writtenOn, now)}`;
}

/** True when a sent letter carries a name someone typed, not one given at sealing. */
export function isNamed(letter: Pick<Letter, 'title'>): boolean {
  return letter.title.trim() !== '' && datedNameParts(letter.title) === null;
}

/** With its first letter capitalized, for words that open a line. */
export function capitalized(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A slip's top line: the writer's day, and which letter of it when it wasn't the only one so far. */
export function slipHeadOf(letter: Letter, now: Date = new Date()): string {
  const day = dayWords(dayWritten(letter), now);
  const dated = datedNameParts(letter.title);
  return dated !== null && dated.nth > 1 ? `${day} · ${ORDINALS[dated.nth] ?? `${dated.nth}th`} letter` : day;
}

/**
 * The dated name a letter sealed today without a name would get, by the Worker's rule: one more
 * than the pair's letters of that date, past any taken name. A letter the other person seals first
 * moves it on; the Worker's answer is the one that counts.
 */
export function nextDatedName(letters: readonly Letter[], writtenOn: string): string {
  const sent = letters.filter((letter) => letter.status === 'sent');
  const taken = new Set(sent.map((letter) => letterSlug(letter.title)));
  let nth = sent.filter((letter) => letter.writtenOn === writtenOn).length + 1;
  while (taken.has(letterSlug(datedName(writtenOn, nth)))) nth += 1;
  return datedName(writtenOn, nth);
}

/** The sent letters newest first, for the thread's list. */
export function newestFirst(letters: readonly Letter[]): Letter[] {
  return letters.filter((letter) => letter.status === 'sent').sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
}

/** The caller's own drafts, most recently edited first. */
export function draftsOf(letters: readonly Letter[]): Letter[] {
  return letters.filter((letter) => letter.status === 'draft').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** The sent letters either side of `letter` in sending order: previous is the older one. */
export function lettersBeside(
  letters: readonly Letter[],
  letter: Letter | null,
): { previous: Letter | null; next: Letter | null } {
  const sent = letters.filter((entry) => entry.status === 'sent').sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const at = letter === null ? -1 : sent.findIndex((entry) => entry.id === letter.id);
  if (at < 0) return { previous: null, next: null };
  return { previous: sent[at - 1] ?? null, next: sent[at + 1] ?? null };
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

// ---- the look of a correspondence ----

/** A pen: each person writes in one, so a letter (and a quote of it) shows whose hand it is in. */
export interface Ink { name: LetterInk; label: string; color: string }

/** In the contract's order. Dark enough to read on cream paper: contrast 7.9:1 or more on #fbf6ea. */
export const INKS: readonly Ink[] = [
  { name: 'midnight', label: 'Midnight', color: '#1f3a68' },
  { name: 'oxblood', label: 'Oxblood', color: '#7d2620' },
  { name: 'forest', label: 'Forest', color: '#23523a' },
  { name: 'violet', label: 'Violet', color: '#4b2c6b' },
  { name: 'sepia', label: 'Sepia', color: '#6a4321' },
  { name: 'teal', label: 'Teal', color: '#1d5257' },
  { name: 'plum', label: 'Plum', color: '#6e2148' },
  { name: 'graphite', label: 'Graphite', color: '#3b3f46' },
];

/** The ink of that name (an unknown name reads as the first). */
export function inkNamed(name: LetterInk): Ink {
  return INKS.find((ink) => ink.name === name) ?? INKS[0];
}

/** The ink picked for someone who hasn't chosen one, before any clash with the person they write to. */
export function inkOfHandle(handle: string): Ink {
  return inkNamed(inkPickedFor(handle));
}

/** The two inks of a pair as colours, by the contract's `pairInks` (the rule the Worker stamps letters by). */
export function inksOf(
  me: Pick<LetterPerson, 'handle' | 'ink'>,
  other: Pick<LetterPerson, 'handle' | 'ink'>,
): { me: Ink; other: Ink } {
  const names = pairInks(me, other);
  return { me: inkNamed(names.me), other: inkNamed(names.other) };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

function counted(count: number, unit: string): string {
  const word = NUMBER_WORDS[count] ?? String(count);
  return count === 1 ? `a ${unit} later` : `${word} ${unit}s later`;
}

/** The wait between two letters in words, by calendar day: "the same day", "three days later", "a month later". */
export function timeBetween(earlier: string, later: string): string {
  const start = new Date(earlier);
  const end = new Date(later);
  const days = Math.round(
    (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) -
      Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) /
      DAY_MS,
  );
  if (days <= 0) return 'the same day';
  if (days === 1) return 'the next day';
  if (days < 14) return counted(days, 'day');
  if (days < 60) return counted(Math.round(days / 7), 'week');
  if (days < 365) return counted(Math.round(days / 30), 'month');
  return counted(Math.round(days / 365), 'year');
}

/** The opening words of a letter, without markup or quotes, for a glimpse in the thread. */
export function excerptOf(body: string, length = 160): string {
  const text = body
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .map((line) => line.replace(/^(#+|-)\s+/, ''))
    .join(' ')
    .replace(/\*\*|\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= length) return text;
  const cut = text.slice(0, length);
  const space = cut.lastIndexOf(' ');
  return `${(space > length * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

/** The local date written out as at the top of a letter, e.g. `Sunday, December 20, 2026`. */
export function longDateOf(iso: string | null): string {
  return iso === null
    ? ''
    : new Date(iso).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

/** A greeting for the hour: morning before noon, afternoon before six, evening after. */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** The first letter of a name, for a wax seal. */
export function initialOf(name: string): string {
  return (name.trim()[0] ?? '·').toUpperCase();
}

/** A handle from a name: lowercase words joined by dashes, as the Worker expects. */
export function handleFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/** A handle as the Worker takes one: 2 to 32 lowercase letters and digits, single dashes between. */
export function isHandleShaped(handle: string): boolean {
  return handle.length >= 2 && handle.length <= 32 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle);
}
