/** The learner's repo file holding the problems they solved before they started. */
export const PRIOR_FILE = 'docs/foundations/dsa/mastery/prior.yml';

export interface PriorProblem {
  readonly number: number;
  readonly title: string;
  readonly url: string | null;
}

export interface PriorParse {
  readonly numbers: readonly number[];
  readonly unmatched: readonly string[];
}

const TOKEN_SEPARATOR = /[\s,]+/;
const LEADING_PUNCTUATION = /^[([<]+/;
const TRAILING_PUNCTUATION = /[)\]>.,;:]+$/;
const NUMBER_TOKEN = /^#?(\d+)$/;
const LEETCODE_SLUG = /(?:^|\/\/)(?:www\.)?leetcode\.com\/problems\/([^/?#]+)/i;
const INTEGER = /\d+/g;
const COMMENT = /#.*$/;

function slugOf(url: string): string | null {
  return LEETCODE_SLUG.exec(url)?.[1].toLowerCase() ?? null;
}

function slugIndex(problems: readonly PriorProblem[]): ReadonlyMap<string, number> {
  const entries = problems.flatMap((problem): [string, number][] => {
    const slug = problem.url === null ? null : slugOf(problem.url);
    return slug === null ? [] : [[slug, problem.number]];
  });
  return new Map(entries);
}

function tokensOf(text: string): readonly string[] {
  return text
    .split(TOKEN_SEPARATOR)
    .map((token) => token.replace(LEADING_PUNCTUATION, '').replace(TRAILING_PUNCTUATION, ''))
    .filter((token) => token !== '');
}

function ascendingUnique(numbers: readonly number[]): readonly number[] {
  return [...new Set(numbers)].sort((a, b) => a - b);
}

/** The problem number a token names, or null when it names none this list holds. */
function numberFor(
  token: string,
  known: ReadonlySet<number>,
  bySlug: ReadonlyMap<string, number>,
): number | null {
  const digits = NUMBER_TOKEN.exec(token)?.[1];
  if (digits !== undefined) {
    const number = Number(digits);
    return known.has(number) ? number : null;
  }
  const slug = slugOf(token);
  return slug === null ? null : (bySlug.get(slug) ?? null);
}

/** The problems a pasted text names (numbers, `#n`, LeetCode links) and the tokens it names none of. */
export function parsePriorList(text: string, problems: readonly PriorProblem[]): PriorParse {
  const known = new Set(problems.map((problem) => problem.number));
  const bySlug = slugIndex(problems);
  const found: number[] = [];
  const unmatched: string[] = [];
  for (const token of tokensOf(text)) {
    const number = numberFor(token, known, bySlug);
    if (number === null) unmatched.push(token);
    else found.push(number);
  }
  return { numbers: ascendingUnique(found), unmatched: [...new Set(unmatched)] };
}

/** Every integer in a prior.yml once `#` comments are removed, so any YAML list form reads back. */
export function readPriorFile(text: string): readonly number[] {
  const uncommented = text.split('\n').map((line) => line.replace(COMMENT, ''));
  const numbers = uncommented.flatMap((line) => (line.match(INTEGER) ?? []).map(Number));
  return ascendingUnique(numbers);
}
