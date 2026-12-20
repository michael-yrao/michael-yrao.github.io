import { MarkupSpan, blocksOf, quoteMarkup } from './blocks';

const plain = (text: string): MarkupSpan => ({ text, isBold: false, isItalic: false });
const bold = (text: string): MarkupSpan => ({ text, isBold: true, isItalic: false });

describe('blocksOf with quotes', () => {
  it('reads a cited quote, its lines and their emphasis', () => {
    expect(blocksOf('> [Pears, in June] We ate them **all**\n> by Sunday.', { quotes: true })).toEqual([
      { kind: 'quote', source: 'Pears, in June', lines: [[plain('We ate them '), bold('all')], [plain('by Sunday.')]] },
    ]);
  });

  it('reads an uncited quote', () => {
    expect(blocksOf('> a line', { quotes: true })).toEqual([{ kind: 'quote', source: null, lines: [[plain('a line')]] }]);
  });

  it('leaves `>` lines as a paragraph when quotes are off (the diary)', () => {
    expect(blocksOf('> a line')).toEqual([{ kind: 'paragraph', spans: [plain('> a line')] }]);
  });

  it('needs every line of the paragraph to start with `>`', () => {
    expect(blocksOf('> quoted\nplain', { quotes: true })).toEqual([{ kind: 'paragraph', spans: [plain('> quoted\nplain')] }]);
  });
});

describe('quoteMarkup', () => {
  it('cites the letter on the first line and drops blank lines so the quote stays one paragraph', () => {
    expect(quoteMarkup(' The lake ', ' first\n\n second \n')).toBe('> [The lake] first\n> second');
  });

  it('round-trips through blocksOf', () => {
    expect(blocksOf(quoteMarkup('Spring', 'one\ntwo'), { quotes: true })).toEqual([
      { kind: 'quote', source: 'Spring', lines: [[plain('one')], [plain('two')]] },
    ]);
  });
});
