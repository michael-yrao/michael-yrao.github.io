import { describe, expect, it } from 'vitest';
import { citedSlugs, isPassageOf, quotesOf, readableText } from './quotes';

describe('quotesOf', () => {
  it('finds quote paragraphs, their citation and their text', () => {
    const body = 'Hi.\n\n> [The lake in March]  first line\n> second line\n\nMiddle.\n\n> uncited\n\nnot > a quote';
    expect(quotesOf(body)).toEqual([
      { source: 'The lake in March', text: 'first line\nsecond line' },
      { source: null, text: 'uncited' },
    ]);
  });

  it('does not count a paragraph with one plain line as a quote', () => {
    expect(quotesOf('> quoted\nplain')).toEqual([]);
  });

  it('lists each cited name once, by slug', () => {
    expect(citedSlugs('> [Pears] a\n\n> [pears!] b\n\n> [Café, again] c\n\n> d')).toEqual(['pears', 'café-again']);
  });
});

describe('isPassageOf', () => {
  const source = '## A heading\n\nWe ate them **all**\nby Sunday.\n\n- pears\n- plums\n\n> [Spring] an older quote\n\n[sic] as written';

  it('matches across emphasis, line breaks, list and heading markers', () => {
    expect(readableText(source)).toBe('A heading We ate them all by Sunday. pears plums an older quote [sic] as written');
    expect(isPassageOf('ate them all by Sunday', source)).toBe(true);
    expect(isPassageOf('heading We ate', source)).toBe(true);
    expect(isPassageOf('pears plums', source)).toBe(true);
  });

  it('refuses altered and empty text', () => {
    expect(isPassageOf('ate them all by Monday', source)).toBe(false);
    expect(isPassageOf('   ', source)).toBe(false);
  });
});
