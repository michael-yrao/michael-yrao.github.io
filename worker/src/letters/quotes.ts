// Quote markup in a letter body. A paragraph (blank-line separated) whose every line starts with `>`
// is a quote; `[name]` right after the first `>` cites the pair's letter of that name:
//
//   > [The lake in March] the words being quoted
//   > can run over more than one line
//
// On send, every cited quote must be a real passage of the named letter, so a quote can't put words
// in the other person's mouth. Sent letters (names included) never change, so the check holds forever.
import { letterSlug } from './contract';

const PARAGRAPH_BREAK = /\n\s*\n/;
const QUOTE_LINE = /^>/;
const QUOTE_MARKERS = /^(?:>\s?)+/;
const SOURCE_MARKER = /^\[([^[\]\n]+)\]\s*/;
const LINE_MARKERS = /^(?:##\s+|-\s+)/;
const EMPHASIS = /\*/g;
const WHITESPACE_RUN = /\s+/g;

export interface Quote {
  /** The cited name as written, or null when the quote cites no letter. */
  readonly source: string | null;
  readonly text: string;
}

function linesOf(paragraph: string): string[] {
  return paragraph.split('\n').map((line) => line.trim());
}

/** Every quote paragraph of `body`, with the name of the letter it cites (null when it cites none). */
export function quotesOf(body: string): Quote[] {
  return body
    .replace(/\r\n/g, '\n')
    .split(PARAGRAPH_BREAK)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '' && linesOf(paragraph).every((line) => QUOTE_LINE.test(line)))
    .map((paragraph) => {
      const lines = linesOf(paragraph).map((line) => line.replace(QUOTE_MARKERS, ''));
      const source = SOURCE_MARKER.exec(lines[0] ?? '');
      if (source !== null) lines[0] = (lines[0] ?? '').slice(source[0].length);
      return { source: source === null ? null : (source[1] ?? '').trim(), text: lines.join('\n') };
    });
}

/**
 * Text as a reader sees it rendered: quote markers (and a citation right after them), heading and
 * list markers and `*` emphasis dropped, whitespace collapsed. Both sides of the check go through this, so a quote picked by
 * selecting rendered text matches the source it came from.
 */
export function readableText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      // Only a quote line carries a citation; `[sic]` opening a plain line is the writer's own words.
      const unquoted = QUOTE_LINE.test(trimmed) ? trimmed.replace(QUOTE_MARKERS, '').replace(SOURCE_MARKER, '') : trimmed;
      return unquoted.replace(LINE_MARKERS, '');
    })
    .join(' ')
    .replace(EMPHASIS, '')
    .replace(WHITESPACE_RUN, ' ')
    .trim();
}

/** True when the quoted text is a passage of the source body. An empty quote matches nothing. */
export function isPassageOf(quoted: string, sourceBody: string): boolean {
  const needle = readableText(quoted);
  return needle !== '' && readableText(sourceBody).includes(needle);
}

/** The slugs of the letter names `body` cites, each once. */
export function citedSlugs(body: string): string[] {
  return [...new Set(quotesOf(body).flatMap((quote) => (quote.source === null ? [] : [letterSlug(quote.source)])))];
}
