import { Letter } from './letters-contract';
import {
  inkOfHandle,
  draftsOf,
  excerptOf,
  greetingFor,
  initialOf,
  inksOf,
  insertQuote,
  isUnread,
  letterLabel,
  lettersBeside,
  newestFirst,
  timeBetween,
} from './letters-view';

const ME = { handle: 'michael', displayName: 'Michael' };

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
    ...overrides,
  };
}

describe('letters view helpers', () => {
  it('labels a letter by title, else by number, else as a draft', () => {
    expect(letterLabel({ title: 'Hello', number: 3 })).toBe('Hello');
    expect(letterLabel({ title: '  ', number: 3 })).toBe('Letter 3');
    expect(letterLabel({ title: '', number: null })).toBe('Draft');
  });

  it('lists sent letters newest first, drafts apart, and finds the neighbours of a number', () => {
    const letters = [
      letter({ id: 'a', number: 1 }),
      letter({ id: 'c', number: 3 }),
      letter({ id: 'b', number: 2 }),
      letter({ id: 'd', status: 'draft', author: 'michael', updatedAt: '2026-12-05T00:00:00Z' }),
    ];
    expect(newestFirst(letters).map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
    expect(draftsOf(letters).map((entry) => entry.id)).toEqual(['d']);
    expect(lettersBeside(letters, 2)).toEqual({ previous: letters[0], next: letters[1] });
    expect(lettersBeside(letters, 3).next).toBeNull();
  });

  it('counts a letter unread only when it was written to me and not opened', () => {
    expect(isUnread(letter({}), ME)).toBe(true);
    expect(isUnread(letter({ readAt: '2026-12-02T00:00:00Z' }), ME)).toBe(false);
    expect(isUnread(letter({ author: 'michael' }), ME)).toBe(false);
  });

  it('puts a quote at the caret as its own paragraph', () => {
    expect(insertQuote('', 0, '> [1] q')).toEqual({ body: '> [1] q\n\n', caret: 9 });
    expect(insertQuote('Hello there', 5, '> [1] q')).toEqual({ body: 'Hello\n\n> [1] q\n\nthere', caret: 16 });
    expect(insertQuote('Dear A,\n\n', 99, '> [2] q').body).toBe('Dear A,\n\n> [2] q\n\n');
  });
});

describe('the look of a correspondence', () => {
  it('gives a pair two different inks, the same whichever side asks', () => {
    for (const [a, b] of [['alice', 'michael'], ['ab', 'ba'], ['x', 'y'], ['same', 'same-ish']]) {
      const fromA = inksOf(a, b);
      const fromB = inksOf(b, a);
      expect(fromA.me).not.toBe(fromA.other);
      expect(fromA.me).toBe(fromB.other);
      expect(fromA.other).toBe(fromB.me);
    }
  });

  it('keeps each person in their own ink, moving only the later handle when two clash', () => {
    const clash = Array.from({ length: 50 }, (_, i) => `b${i}`).find((h) => inkOfHandle(h) === inkOfHandle('alice'));
    expect(clash).toBeDefined();
    const pair = inksOf('alice', clash!);
    expect(pair.me).toBe(inkOfHandle('alice'));
    expect(pair.other).not.toBe(pair.me);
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
    expect(excerptOf('> [1] you said\n\nDear **Alice**,\n- one\n## Head')).toBe('Dear Alice, one Head');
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
