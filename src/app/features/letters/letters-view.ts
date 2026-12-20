import {
  Letter,
  LetterInk,
  LetterNameProblem,
  LetterPerson,
  datelineReference,
  inkPickedFor,
  letterNameProblem,
  letterReference,
  letterSlug,
  pairInks,
  placeProblem,
} from './letters-contract';

export const STATUS_UNPROCESSABLE = 422;
export const STATUS_CONFLICT = 409;
export const STATUS_FORBIDDEN = 403;
export const STATUS_TOO_MANY = 429;

/** A draft's heading: its name, or `Unnamed draft`; a sent letter is headed by `referenceWords`. */
export function letterLabel(letter: Pick<Letter, 'title'>): string {
  return letter.title.trim() === '' ? 'Unnamed draft' : letter.title.trim();
}

/** The last segment of a sent letter's link: its name, or its dateline, as a slug. */
export function letterPath(letter: Letter): string {
  return letterSlug(letterReference(letter));
}

/** The sent letter a link names; the link is read as a reference too, so `The-Lake` finds "The lake". */
export function letterNamed(letters: readonly Letter[], name: string): Letter | null {
  const slug = letterSlug(name);
  if (slug === '') return null;
  return letters.find((letter) => letter.status === 'sent' && letterPath(letter) === slug) ?? null;
}

/** Why the seal's optional name can't be used, in words; null when it can (no name is fine). */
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
  'dateline-name': 'A name can\'t end in a date: that is how letters without a name are known.',
};
export const PLACE_REFUSAL = 'Keep the place short, on one line, and without square brackets.';
export const DATE_REFUSAL = "Your device's date is more than a day from today's. Check its clock, then seal it again.";
export const DAY_FULL = 'That is a great many letters from one place in one day. Give this one a name.';

/** Why a place can't go on the dateline, in words; null when it can. */
export function placeRefusal(place: string): string | null {
  return placeProblem(place) === null ? null : PLACE_REFUSAL;
}

/** A date as YYYY-MM-DD by this device's calendar: the day a letter is written on, as its writer sees it. */
export function localDateOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A calendar day as a local Date at noon, so no time zone can move it to the day before or after. */
function noonOf(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

/** The day a letter was written by its writer's calendar; for one sent before datelines, its sending day here. */
function dayWritten(letter: Letter): string {
  return letter.writtenOn ?? localDateOf(new Date(letter.sentAt ?? letter.createdAt));
}

/** A dateline's day in words: `January 2`, with the year when it isn't this year's. */
export function dayWords(day: string, now: Date = new Date()): string {
  const date = noonOf(day);
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year });
}

/** The top of a letter: `Lisbon, Friday, January 2, 2026`, or just the long date with no place. */
export function datelineOf(letter: Letter): string {
  const day = noonOf(dayWritten(letter)).toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const place = letter.place.trim();
  return place === '' ? day : `${place}, ${day}`;
}

const ORDINALS = ['', '', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

function ordinalOf(sameDay: number | null): string {
  if (sameDay === null || sameDay < 2) return '';
  return `${ORDINALS[sameDay] ?? `${sameDay}th`} `;
}

/**
 * How a sent letter is called, worded for the person reading: its name when it has one, else its
 * dateline from where the reader sits, "your letter from Lisbon, January 2" for their own and
 * "Carol's second letter from Lisbon, January 2" for the other person's. The stored reference
 * (`letterReference`) is the same for both; only these words change with the reader. No pronouns:
 * "your" or the writer's name.
 */
export function referenceWords(letter: Letter, me: LetterPerson, other: LetterPerson, now: Date = new Date()): string {
  const name = letter.title.trim();
  if (name !== '') return name;
  const whose = letter.author === me.handle ? 'your' : `${other.displayName}\u2019s`;
  return `${whose} ${ordinalOf(letter.sameDay)}letter ${whereAndWhen(letter, now)}`;
}

/** `from Lisbon, January 2`, or `of January 2` with no place. */
function whereAndWhen(letter: Letter, now: Date): string {
  const place = letter.place.trim();
  const day = dayWords(dayWritten(letter), now);
  return place === '' ? `of ${day}` : `from ${place}, ${day}`;
}

/** A slip's top line: `Lisbon · January 2`, and `· second letter` when one place gave two that day. */
export function slipHeadOf(letter: Letter, now: Date = new Date()): string {
  const parts = [letter.place.trim(), dayWords(dayWritten(letter), now), ordinalOf(letter.sameDay).trim()];
  return parts.filter((part) => part !== '').join(' · ') + (ordinalOf(letter.sameDay) === '' ? '' : ' letter');
}

/** A quote's caption after "Carol wrote,": `in Pears`, or `in the second letter from Lisbon, January 2`. */
export function citedWords(letter: Letter, now: Date = new Date()): string {
  const name = letter.title.trim();
  if (name !== '') return name;
  return `the ${ordinalOf(letter.sameDay)}letter ${whereAndWhen(letter, now)}`;
}

/** With its first letter capitalized, for words that open a heading or a sentence. */
export function capitalized(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * What an unnamed letter sealed now would be called, by the Worker's rule: the first ordinal its
 * dateline hasn't used among the pair's sent letters. A letter sealed at the same moment from the
 * other tab can still take it; the Worker then gives this one the next.
 */
export function nextDateline(letters: readonly Letter[], me: string, place: string, writtenOn: string): { reference: string; sameDay: number } {
  const taken = new Set(letters.filter((letter) => letter.status === 'sent').map(letterPath));
  let sameDay = 1;
  while (taken.has(letterSlug(datelineReference(me, place, writtenOn, sameDay)))) sameDay += 1;
  return { reference: datelineReference(me, place, writtenOn, sameDay), sameDay };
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
