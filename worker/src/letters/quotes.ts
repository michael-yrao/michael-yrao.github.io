// Quote markup in a letter body. A paragraph (blank-line separated) whose every line starts with `>`
// is a quote; `[n]` right after the first `>` cites letter n of the same pair:
//
//   > [3] the words being quoted
//   > can run over more than one line
//
// On send, every cited quote must be a real passage of letter n, so a quote can't put words in the
// other person's mouth. Sent letters never change, so the check holds forever.

const PARAGRAPH_BREAK = /\n\s*\n/;
const QUOTE_LINE = /^>/;
const QUOTE_MARKERS = /^(?:>\s?)+/;
const SOURCE_MARKER = /^\[(\d{1,6})\]\s*/;
const LINE_MARKERS = /^(?:##\s+|-\s+)/;
const EMPHASIS = /\*/g;
const WHITESPACE_RUN = /\s+/g;

export interface Quote {
  readonly source: number | null;
  readonly text: string;
}

function linesOf(paragraph: string): string[] {
  return paragraph.split('\n').map((line) => line.trim());
}

/** Every quote paragraph of `body`, with its cited letter number (null when it cites none). */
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
      return { source: source === null ? null : Number(source[1]), text: lines.join('\n') };
    });
}

/**
 * Text as a reader sees it rendered: quote, citation, heading and list markers and `*` emphasis
 * dropped, whitespace collapsed. Both sides of the check go through this, so a quote picked by
 * selecting rendered text matches the source it came from.
 */
export function readableText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim().replace(QUOTE_MARKERS, '').replace(SOURCE_MARKER, '').replace(LINE_MARKERS, ''))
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

/** The cited letter numbers of `body`, each once. */
export function citedNumbers(body: string): number[] {
  return [...new Set(quotesOf(body).flatMap((quote) => (quote.source === null ? [] : [quote.source])))];
}
