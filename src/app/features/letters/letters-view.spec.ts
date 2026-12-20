import { Letter } from './letters-contract';
import { draftsOf, insertQuote, isUnread, letterLabel, lettersBeside, newestFirst } from './letters-view';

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
