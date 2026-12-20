// The light markup the diary and letters share. Rendering is always text nodes (no innerHTML), so a
// body can style its text but never inject markup.

const HEADING_MARKER = '## ';
const PARAGRAPH_BREAK = /\n\s*\n/;
const LIST_MARKER = '- ';
const LINE_BREAK = '\n';
// `**bold**` first, then `*italic*`; the text inside must not start or end with a space.
const INLINE_MARKUP = /\*\*(\S(?:[^*]*\S)?)\*\*|\*(\S(?:[^*]*\S)?)\*/g;
const BOLD_GROUP = 1;
const ITALIC_GROUP = 2;
const QUOTE_LINE = /^>/;
const QUOTE_MARKERS = /^(?:>\s?)+/;
const SOURCE_MARKER = /^\[([^[\]\n]+)\]\s*/;

/** A run of text with one style; always rendered as a text node. */
export interface MarkupSpan { text: string; isBold: boolean; isItalic: boolean }

/** A quote's lines; `source` is the name of the letter it cites, as written, null when it cites none. */
export interface QuoteBlock { kind: 'quote'; source: string | null; lines: MarkupSpan[][] }

export type MarkupBlock =
  | { kind: 'heading' | 'paragraph'; spans: MarkupSpan[] }
  | { kind: 'list'; items: MarkupSpan[][] }
  | QuoteBlock;

export interface MarkupOptions {
  /** Read `>` paragraphs as quotes (letters); off, they stay paragraphs (the diary). */
  readonly quotes?: boolean;
}

/** The spans of one line of text; a `*` or `**` with no closing partner stays literal. */
export function spansOf(text: string): MarkupSpan[] {
  const spans: MarkupSpan[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_MARKUP)) {
    if (match.index > cursor) spans.push({ text: text.slice(cursor, match.index), isBold: false, isItalic: false });
    const isBold = match[BOLD_GROUP] !== undefined;
    spans.push({ text: match[isBold ? BOLD_GROUP : ITALIC_GROUP], isBold, isItalic: !isBold });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) spans.push({ text: text.slice(cursor), isBold: false, isItalic: false });
  return spans;
}

function quoteOf(lines: readonly string[]): QuoteBlock {
  const bare = lines.map((line) => line.replace(QUOTE_MARKERS, ''));
  const source = SOURCE_MARKER.exec(bare[0] ?? '');
  if (source !== null) bare[0] = (bare[0] ?? '').slice(source[0].length);
  return {
    kind: 'quote',
    source: source === null ? null : (source[1] ?? '').trim(),
    lines: bare.filter((line) => line.trim() !== '').map((line) => spansOf(line.trim())),
  };
}

function blockOf(paragraph: string, options: MarkupOptions): MarkupBlock {
  if (paragraph.startsWith(HEADING_MARKER)) {
    return { kind: 'heading', spans: spansOf(paragraph.slice(HEADING_MARKER.length).trim()) };
  }
  const lines = paragraph.split(LINE_BREAK).map((line) => line.trim());
  if (options.quotes === true && lines.every((line) => QUOTE_LINE.test(line))) return quoteOf(lines);
  if (lines.every((line) => line.startsWith(LIST_MARKER))) {
    return { kind: 'list', items: lines.map((line) => spansOf(line.slice(LIST_MARKER.length).trim())) };
  }
  return { kind: 'paragraph', spans: spansOf(paragraph) };
}

/**
 * Splits a body on blank lines. A `## ` paragraph is a heading, a paragraph whose every line starts
 * with `- ` is a list, with `quotes` one whose every line starts with `>` is a quote (`> [name]`
 * cites the letter of that name), anything else is a paragraph; `**bold**` and `*italic*` become styled spans.
 */
export function blocksOf(body: string, options: MarkupOptions = {}): MarkupBlock[] {
  return body
    .replace(/\r\n/g, LINE_BREAK)
    .split(PARAGRAPH_BREAK)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
    .map((paragraph) => blockOf(paragraph, options));
}

/**
 * The quote markup for `text` picked out of the letter named `name`: each line prefixed with `> `, the
 * first with the citation, and blank lines dropped so the quote stays one paragraph.
 */
export function quoteMarkup(name: string, text: string): string {
  const lines = text
    .replace(/\r\n/g, LINE_BREAK)
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.map((line, index) => (index === 0 ? `> [${name.trim()}] ${line}` : `> ${line}`)).join(LINE_BREAK);
}
