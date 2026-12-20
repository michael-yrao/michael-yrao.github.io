import { Letter, datelineReference, letterNameProblem, letterReference, letterSlug, placeProblem } from './letters-contract';
import {
  INKS,
  NAME_MESSAGES,
  NAME_TAKEN,
  capitalized,
  citedWords,
  datelineOf,
  dayWords,
  localDateOf,
  nextDateline,
  referenceWords,
  slipHeadOf,
  inkNamed,
  inkOfHandle,
  draftsOf,
  excerptOf,
  greetingFor,
  initialOf,
  inksOf,
  insertQuote,
  isUnread,
  letterLabel,
  letterNamed,
  letterPath,
  lettersBeside,
  nameRefusal,
  newestFirst,
  timeBetween,
} from './letters-view';

const ME = { handle: 'michael', displayName: 'Michael', ink: null };

function letter(overrides: Partial<Letter>): Letter {
  return {
    id: 'l',
    number: null,
    status: 'sent',
    author: 'alice',
    title: '',
    body: '',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    sentAt: '2026-12-01T00:00:00Z',
    readAt: null,
    ink: null,
    place: '',
    writtenOn: '2026-12-01',
    sameDay: null,
    ...overrides,
  };
}

describe('letters view helpers', () => {
  it('labels a letter by its name, never by a number', () => {
    expect(letterLabel({ title: ' The lake ' })).toBe('The lake');
    expect(letterLabel({ title: '  ' })).toBe('Unnamed draft');
  });

  it('turns a name into a reference that ignores case, punctuation and how accents were typed', () => {
    expect(letterSlug('The Lake, in March!')).toBe('the-lake-in-march');
    expect(letterSlug('Cafe\u0301 au lait')).toBe(letterSlug('Café au lait'));
    expect(letterSlug('Ça va? 2026')).toBe('ça-va-2026');
    expect(letterPath(letter({ title: 'Pears & plums' }))).toBe('pears-plums');
  });

  it('finds the letter a link names, read as a name too', () => {
    const letters = [letter({ id: 'a', title: 'The lake' }), letter({ id: 'd', title: 'Draft', status: 'draft' })];
    expect(letterNamed(letters, 'the-lake')?.id).toBe('a');
    expect(letterNamed(letters, 'The-LAKE')?.id).toBe('a');
    expect(letterNamed(letters, 'draft')).toBeNull();
    expect(letterNamed(letters, '')).toBeNull();
  });

  it('takes no name, but refuses one a letter could not be found or quoted by, one shaped like a dateline, or one the pair has used', () => {
    expect(letterNameProblem('  ')).toBeNull();
    expect(letterNameProblem('See [1]')).toBe('bad-name');
    expect(letterNameProblem('?!')).toBe('bad-name');
    expect(letterNameProblem('x'.repeat(121))).toBe('long-name');
    expect(letterNameProblem('Lisbon, 2026-01-02')).toBe('dateline-name');
    expect(letterNameProblem('Lisbon 2026.01.02 2')).toBe('dateline-name');
    expect(letterNameProblem('Summer of 2026')).toBeNull();
    const letters = [letter({ title: 'The lake' })];
    expect(nameRefusal('', letters)).toBeNull();
    expect(nameRefusal('Notes 2026-01-02', letters)).toBe(NAME_MESSAGES['dateline-name']);
    expect(nameRefusal('the LAKE.', letters)).toBe(NAME_TAKEN);
    expect(nameRefusal('The river', letters)).toBeNull();
  });

  it('calls an unnamed letter by its dateline: one neutral reference, worded for whoever reads it', () => {
    const carol = { handle: 'carol', displayName: 'Carol', ink: null };
    const hers = letter({ author: 'carol', place: 'Lisbon', writtenOn: '2026-01-02', sameDay: 1 });
    expect(letterReference(hers)).toBe('carol, Lisbon, 2026-01-02');
    expect(letterPath(hers)).toBe('carol-lisbon-2026-01-02');
    const day = dayWords('2026-01-02', new Date('2026-06-01T12:00:00'));
    const now = new Date('2026-06-01T12:00:00');
    expect(referenceWords(hers, ME, carol, now)).toBe(`Carol\u2019s letter from Lisbon, ${day}`);
    expect(referenceWords(hers, carol, ME, now)).toBe(`your letter from Lisbon, ${day}`);
    expect(citedWords(hers, now)).toBe(`the letter from Lisbon, ${day}`);
    // The second from one place on one day says so; no place reads "of"; a name is just the name.
    const second = { ...hers, sameDay: 2 };
    expect(letterReference(second)).toBe('carol, Lisbon, 2026-01-02, 2');
    expect(referenceWords(second, ME, carol, now)).toBe(`Carol\u2019s second letter from Lisbon, ${day}`);
    expect(capitalized(referenceWords({ ...hers, place: '' }, carol, ME, now))).toBe(`Your letter of ${day}`);
    expect(referenceWords({ ...hers, title: 'Pears' }, ME, carol, now)).toBe('Pears');
    // Another year shows its year.
    expect(dayWords('2025-01-02', now)).toMatch(/2025/);
    expect(dayWords('2026-01-02', now)).not.toMatch(/2026/);
    expect(datelineOf(hers)).toMatch(/^Lisbon, Friday, /);
    expect(slipHeadOf(hers, now)).toBe(`Lisbon · ${day}`);
    expect(slipHeadOf(second, now)).toBe(`Lisbon · ${day} · second letter`);
    expect(slipHeadOf({ ...hers, place: '' }, now)).toBe(day);
    // A comma in a place is harmless: the reference is only ever slugged.
    expect(letterSlug(datelineReference('carol', 'Portland, Oregon', '2026-01-02', 1))).toBe('carol-portland-oregon-2026-01-02');
  });

  it('works out the ordinal a letter sealed now would get, by the Worker\'s rule', () => {
    const letters = [
      letter({ author: 'michael', place: 'Leeds', writtenOn: '2026-12-20', sameDay: 1 }),
      letter({ author: 'michael', place: 'leeds', writtenOn: '2026-12-20', sameDay: 2 }),
      letter({ author: 'carol', place: 'Leeds', writtenOn: '2026-12-20', sameDay: 1 }),
      letter({ author: 'michael', place: 'Leeds', writtenOn: '2026-12-20', sameDay: 3, status: 'draft' }),
    ];
    expect(nextDateline(letters, 'michael', 'Leeds', '2026-12-20')).toEqual({ reference: 'michael, Leeds, 2026-12-20, 3', sameDay: 3 });
    expect(nextDateline(letters, 'michael', 'York', '2026-12-20').sameDay).toBe(1);
    expect(nextDateline(letters, 'carol', 'Leeds', '2026-12-20').sameDay).toBe(2);
  });

  it('refuses a place that would break a quote, and dates by the local calendar', () => {
    expect(placeProblem('Lisbon')).toBeNull();
    expect(placeProblem('')).toBeNull();
    expect(placeProblem('Lisbon [old town]')).toBe('bad-place');
    expect(placeProblem('x'.repeat(61))).toBe('bad-place');
    expect(localDateOf(new Date(2026, 0, 2, 23, 59))).toBe('2026-01-02');
  });

  it('lists sent letters newest first, drafts apart, and finds the neighbours of a letter', () => {
    const letters = [
      letter({ id: 'a', number: 1 }),
      letter({ id: 'c', number: 3 }),
      letter({ id: 'b', number: 2 }),
      letter({ id: 'd', status: 'draft', author: 'michael', updatedAt: '2026-12-05T00:00:00Z' }),
    ];
    expect(newestFirst(letters).map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
    expect(draftsOf(letters).map((entry) => entry.id)).toEqual(['d']);
    expect(lettersBeside(letters, letters[2])).toEqual({ previous: letters[0], next: letters[1] });
    expect(lettersBeside(letters, letters[1]).next).toBeNull();
    expect(lettersBeside(letters, null)).toEqual({ previous: null, next: null });
  });

  it('counts a letter unread only when it was written to me and not opened', () => {
    expect(isUnread(letter({}), ME)).toBe(true);
    expect(isUnread(letter({ readAt: '2026-12-02T00:00:00Z' }), ME)).toBe(false);
    expect(isUnread(letter({ author: 'michael' }), ME)).toBe(false);
  });

  it('puts a quote at the caret as its own paragraph', () => {
    expect(insertQuote('', 0, '> [A] q')).toEqual({ body: '> [A] q\n\n', caret: 9 });
    expect(insertQuote('Hello there', 5, '> [A] q')).toEqual({ body: 'Hello\n\n> [A] q\n\nthere', caret: 16 });
    expect(insertQuote('Dear A,\n\n', 99, '> [B] q').body).toBe('Dear A,\n\n> [B] q\n\n');
  });
});

describe('the look of a correspondence', () => {
  const unchosen = (handle: string) => ({ handle, ink: null });

  it('gives a pair two different inks, the same whichever side asks', () => {
    for (const [a, b] of [['alice', 'michael'], ['ab', 'ba'], ['x', 'y'], ['same', 'same-ish']]) {
      const fromA = inksOf(unchosen(a), unchosen(b));
      const fromB = inksOf(unchosen(b), unchosen(a));
      expect(fromA.me).not.toBe(fromA.other);
      expect(fromA.me).toBe(fromB.other);
      expect(fromA.other).toBe(fromB.me);
    }
  });

  it('keeps each person in their own ink, moving only the later handle when two clash', () => {
    const clash = Array.from({ length: 50 }, (_, i) => `b${i}`).find((h) => inkOfHandle(h) === inkOfHandle('alice'));
    expect(clash).toBeDefined();
    const pair = inksOf(unchosen('alice'), unchosen(clash!));
    expect(pair.me).toBe(inkOfHandle('alice'));
    expect(pair.other).not.toBe(pair.me);
  });

  it('lets a chosen ink win: the person who has not chosen moves out of its way', () => {
    const picked = inkOfHandle('zed');
    const pair = inksOf({ handle: 'zed', ink: null }, { handle: 'amy', ink: picked.name });
    expect(pair.other).toBe(picked);
    expect(pair.me).not.toBe(picked);
    const both = inksOf({ handle: 'a', ink: 'teal' }, { handle: 'b', ink: 'teal' });
    expect([both.me.name, both.other.name]).toEqual(['teal', 'teal']);
  });

  it('has one colour for every ink the contract lists', () => {
    expect(INKS.map((ink) => ink.name)).toEqual(['midnight', 'oxblood', 'forest', 'violet', 'sepia', 'teal', 'plum', 'graphite']);
    expect(inkNamed('plum').color).toBe('#6e2148');
  });

  it('says how long the other person waited, by calendar day', () => {
    expect(timeBetween('2026-12-01T09:00:00', '2026-12-01T22:00:00')).toBe('the same day');
    expect(timeBetween('2026-12-01T23:00:00', '2026-12-02T01:00:00')).toBe('the next day');
    expect(timeBetween('2026-12-01T09:00:00', '2026-12-04T09:00:00')).toBe('three days later');
    expect(timeBetween('2026-12-01T09:00:00', '2026-12-15T09:00:00')).toBe('two weeks later');
    expect(timeBetween('2026-01-01T09:00:00', '2026-02-20T09:00:00')).toBe('seven weeks later');
    expect(timeBetween('2026-01-01T09:00:00', '2026-03-05T09:00:00')).toBe('two months later');
    expect(timeBetween('2025-01-01T09:00:00', '2026-01-03T09:00:00')).toBe('a year later');
  });

  it('glimpses a letter without its markup or quotes, cut at a word', () => {
    expect(excerptOf('> [Spring] you said\n\nDear **Alice**,\n- one\n## Head')).toBe('Dear Alice, one Head');
    const long = excerptOf('word '.repeat(60), 20);
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(21);
  });

  it('greets by the hour and seals with an initial', () => {
    expect(greetingFor(new Date(2026, 0, 1, 9))).toBe('Good morning');
    expect(greetingFor(new Date(2026, 0, 1, 15))).toBe('Good afternoon');
    expect(greetingFor(new Date(2026, 0, 1, 21))).toBe('Good evening');
    expect(initialOf(' alice')).toBe('A');
  });
});
