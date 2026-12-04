// The prior-solves file: the problems a learner solved before using the site.
// The cse-progress engine reads it (scripts/prior_solves.py): one key, `problems`, a list of integers >= 1.
export const PRIOR_PATH = 'docs/foundations/dsa/mastery/prior.yml';

export const MIN_PROBLEM_NUMBER = 1;
// LeetCode numbers plus the site's 5-digit judge numbers.
export const MAX_PROBLEM_NUMBER = 99_999;
export const MAX_PRIOR_PROBLEMS = 1000;

function isProblemNumber(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= MIN_PROBLEM_NUMBER &&
    value <= MAX_PROBLEM_NUMBER
  );
}

/** The problems sorted ascending and de-duplicated, or null when the value is not a valid list. */
export function parsePriorProblems(value: unknown): readonly number[] | null {
  if (!Array.isArray(value) || value.length > MAX_PRIOR_PROBLEMS) return null;
  if (!value.every(isProblemNumber)) return null;
  return [...new Set(value)].sort((a, b) => a - b);
}

export function priorYaml(problems: readonly number[]): string {
  return `problems: [${problems.join(', ')}]\n`;
}
