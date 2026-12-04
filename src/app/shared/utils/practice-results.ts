import { Codec, PracticeCase } from '../../core/models/practice.model';
import { isAnyOf } from '../../core/practice/compare';
import { LEARNER_FILE } from '../../core/runner/python-driver';
import { CaseResult, CaseVerdict, LargeCase } from '../../core/runner/runner.model';

/** A row's mark is a word: the screen draws it as an icon and reads the word aloud. */
export const PASS_MARK = 'pass';
export const FAIL_MARK = 'fail';

/** The word beside a run that hit the time limit. */
export const TIME_LIMIT_WORD = 'Time limit';

const VERDICT_WORDS: Readonly<Partial<Record<CaseVerdict, string>>> = {
  'time-limit': TIME_LIMIT_WORD,
  recursion: 'Recursion limit',
  error: 'Error',
};

/** One drawn result row: everything the template prints, already formatted. */
export interface ResultRow {
  readonly index: number;
  readonly isPass: boolean;
  /** The tab's name: `Case 3`, or `Large · n = 100000` (plus ` · shape`) for a large case. */
  readonly label: string;
  /** A large case shows its label only: no input, expected or got. */
  readonly isLarge: boolean;
  readonly mark: string;
  /** Status word beside the mark; null for a plain pass or fail. */
  readonly word: string | null;
  readonly input: string;
  readonly expected: string;
  /** The `Got` value, whenever the case returned one (a pass included). */
  readonly got: string | null;
  /** The Python error text, only for an error or recursion verdict that carries one. */
  readonly errorMessage: string | null;
  readonly stdout: string;
}

/** `JSON.stringify` that never yields `undefined` (a bare `undefined` has no JSON form). */
function toJson(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

const INFINITY_SPELLINGS: Readonly<Record<string, string>> = { Infinity: 'inf', '-Infinity': '-inf' };

/** Compact JSON, except the 'number-inf' strings read as Python's `inf` / `-inf`, unquoted. */
function toInfJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(toInfJson).join(',')}]`;
  if (typeof value === 'string' && value in INFINITY_SPELLINGS) return INFINITY_SPELLINGS[value];
  return toJson(value);
}

/** An argument list as it reads in a call: `1, [2, 3]`. */
function callArgs(args: readonly unknown[]): string {
  return args.map(toJson).join(', ');
}

/** The case's input: one line per op, `name(args)`, for an ops case; else one line per argument. */
function inputText(testCase: PracticeCase): string {
  const { ops, args } = testCase;
  if (!ops) return args.map(toJson).join('\n');
  return ops.map((name, index) => `${name}(${callArgs((args[index] as readonly unknown[]) ?? [])})`).join('\n');
}

function gotText(result: CaseResult, format: (value: unknown) => string): string | null {
  const outcome = result.outcome;
  if (outcome?.status !== 'ok') return null;
  return outcome.hasJson ? format(outcome.gotJson) : outcome.gotRepr;
}

function errorText(result: CaseResult): string | null {
  const outcome = result.outcome;
  if (result.verdict === 'fail' || outcome?.status !== 'error') return null;
  return outcome.message;
}

const ANY_OF_SEPARATOR = ' | ';
const LIST_SEPARATOR = ',';

/**
 * An anyOf expected reads as its alternatives joined by ` | `; a list holding an anyOf element (an ops
 * case's per-op alternatives) reads element by element; any other value as `format` has it.
 */
function formatExpected(value: unknown, format: (value: unknown) => string): string {
  if (isAnyOf(value)) return value.anyOf.map((alternative) => format(alternative)).join(ANY_OF_SEPARATOR);
  if (Array.isArray(value) && value.some(isAnyOf)) {
    return `[${value.map((element) => formatExpected(element, format)).join(LIST_SEPARATOR)}]`;
  }
  return format(value);
}

function largeLabel({ n, shape }: LargeCase): string {
  return shape === undefined ? `Large · n = ${n}` : `Large · n = ${n} · ${shape}`;
}

export function toResultRow(
  result: CaseResult,
  cases: readonly PracticeCase[],
  resultCodec: Codec | null = null,
): ResultRow {
  const testCase = cases[result.index];
  const formatValue = resultCodec === 'number-inf' ? toInfJson : toJson;
  const format = (value: unknown): string => formatExpected(value, formatValue);
  const isPass = result.verdict === 'pass';
  const isLarge = result.large !== undefined;
  return {
    index: result.index,
    isPass,
    label: result.large ? largeLabel(result.large) : `Case ${result.index + 1}`,
    isLarge,
    mark: isPass ? PASS_MARK : FAIL_MARK,
    word: VERDICT_WORDS[result.verdict] ?? null,
    input: testCase ? inputText(testCase) : '',
    expected: testCase ? format(testCase.expected) : '',
    got: isLarge ? null : gotText(result, format),
    errorMessage: errorText(result),
    stdout: result.outcome?.stdout ?? '',
  };
}

/** The case to show first: the first failure, else the first case (also 0 for an empty list). */
export function defaultCaseIndex(rows: readonly ResultRow[]): number {
  const firstFailure = rows.findIndex((row) => !row.isPass);
  return firstFailure === -1 ? 0 : firstFailure;
}

const ESCAPED_LEARNER_FILE = LEARNER_FILE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LEARNER_FRAME = new RegExp(`File "${ESCAPED_LEARNER_FILE}", line (\\d+)`, 'g');

/** The line of the deepest learner frame in a Python error text (where it was raised), or null. */
export function errorLine(message: string | null): number | null {
  if (!message) return null;
  const frames = [...message.matchAll(LEARNER_FRAME)];
  const last = frames[frames.length - 1];
  return last ? Number(last[1]) : null;
}

/** The case shown in Output: the clicked one if it is still a row, else the default. */
export function activeCaseIndex(rows: readonly ResultRow[], selected: number | null): number {
  return selected !== null && selected < rows.length ? selected : defaultCaseIndex(rows);
}

export function countPassed(results: readonly CaseResult[]): number {
  return results.filter((result) => result.verdict === 'pass').length;
}
