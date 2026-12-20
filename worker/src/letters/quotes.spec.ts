import { describe, expect, it } from 'vitest';
import { citedNumbers, isPassageOf, quotesOf, readableText } from './quotes';

describe('quotesOf', () => {
  it('finds quote paragraphs, their citation and their text', () => {
    const body = 'Hi.\n\n> [3] first line\n> second line\n\nMiddle.\n\n> uncited\n\nnot > a quote';
    expect(quotesOf(body)).toEqual([
      { source: 3, text: 'first line\nsecond line' },
      { source: null, text: 'uncited' },
    ]);
  });

  it('does not count a paragraph with one plain line as a quote', () => {
    expect(quotesOf('> quoted\nplain')).toEqual([]);
  });

  it('lists each cited number once', () => {
    expect(citedNumbers('> [2] a\n\n> [2] b\n\n> [5] c\n\n> d')).toEqual([2, 5]);
  });
});

describe('isPassageOf', () => {
  const source = '## A heading\n\nWe ate them **all**\nby Sunday.\n\n- pears\n- plums\n\n> [1] an older quote';

  it('matches across emphasis, line breaks, list and heading markers', () => {
    expect(readableText(source)).toBe('A heading We ate them all by Sunday. pears plums an older quote');
    expect(isPassageOf('ate them all by Sunday', source)).toBe(true);
    expect(isPassageOf('heading We ate', source)).toBe(true);
    expect(isPassageOf('pears plums', source)).toBe(true);
  });

  it('refuses altered and empty text', () => {
    expect(isPassageOf('ate them all by Monday', source)).toBe(false);
    expect(isPassageOf('   ', source)).toBe(false);
  });
});
