import type { CaseResult } from '../runner/runner.model';
import type { RepoRef } from '../services/github-file.service';
import {
  EMPTY_REP_FACTS,
  REP_FACTS_STORAGE_KEY,
  clearRepFacts,
  freezeRepFacts,
  loadRepFacts,
  recordHintShown,
  recordRun,
  recordSolutionViewed,
} from './rep-facts';

const REF: RepoRef = { owner: 'alice', repo: 'cse-progress', branch: 'main' };
const PATH = 'dsa/attempts/20261201/1_two_sum.py';
const OTHER_PATH = 'dsa/attempts/20261202/1_two_sum.py';

function result(verdict: CaseResult['verdict'], isLarge = false): CaseResult {
  return { index: 0, verdict, outcome: null, ...(isLarge ? { large: { n: 100000 } } : {}) };
}

beforeEach(() => localStorage.clear());

describe('rep facts', () => {
  it('keeps one window per attempt path', () => {
    recordHintShown(REF, PATH);
    recordSolutionViewed(REF, OTHER_PATH);

    expect(loadRepFacts(REF, PATH)).toEqual({ ...EMPTY_REP_FACTS, hintShown: true });
    expect(loadRepFacts(REF, OTHER_PATH)).toEqual({ ...EMPTY_REP_FACTS, solutionViewed: true });
  });

  it('is frozen at the first full pass: a later hint, view or run changes nothing', () => {
    recordRun(REF, PATH, [result('fail')]);
    const frozen = freezeRepFacts(REF, PATH);

    recordHintShown(REF, PATH);
    recordSolutionViewed(REF, PATH);
    recordRun(REF, PATH, [result('fail')]);

    expect(frozen).toEqual({ ...EMPTY_REP_FACTS, wrongRuns: 1 });
    expect(loadRepFacts(REF, PATH)).toEqual(frozen);
    expect(freezeRepFacts(REF, PATH)).toEqual(frozen);
  });

  it('is cleared when the complete save lands', () => {
    recordHintShown(REF, PATH);
    recordHintShown(REF, OTHER_PATH);

    clearRepFacts(REF, PATH);

    expect(loadRepFacts(REF, PATH)).toBeNull();
    expect(loadRepFacts(REF, OTHER_PATH)).not.toBeNull();
  });

  it('drops a corrupt stored entry and keeps the good one', () => {
    recordHintShown(REF, PATH);
    const good: unknown = JSON.parse(localStorage.getItem(REP_FACTS_STORAGE_KEY) ?? '[]')[0];
    const corrupt = { ...(good as object), path: OTHER_PATH, facts: { solutionViewed: 'yes', hintShown: false, wrongRuns: -1, tooSlowRuns: 0 } };
    localStorage.setItem(REP_FACTS_STORAGE_KEY, JSON.stringify([corrupt, good]));

    expect(loadRepFacts(REF, OTHER_PATH)).toBeNull();
    expect(loadRepFacts(REF, PATH)).toEqual({ ...EMPTY_REP_FACTS, hintShown: true });
  });

  const runCases: { name: string; results: CaseResult[]; expected: Partial<typeof EMPTY_REP_FACTS> }[] = [
    { name: 'a wrong answer counts as a wrong run', results: [result('pass'), result('fail')], expected: { wrongRuns: 1 } },
    { name: 'error-only and recursion runs are not counted', results: [result('error'), result('recursion')], expected: {} },
    { name: 'a large case over the limit counts as too slow', results: [result('time-limit', true)], expected: { tooSlowRuns: 1 } },
    { name: 'a small-case time limit is not too slow', results: [result('time-limit')], expected: {} },
  ];

  it.each(runCases)('$name', ({ results, expected }) => {
    recordRun(REF, PATH, results);

    expect(loadRepFacts(REF, PATH) ?? EMPTY_REP_FACTS).toEqual({ ...EMPTY_REP_FACTS, ...expected });
  });
});
