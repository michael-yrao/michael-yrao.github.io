import { buildAttemptFile, parseAttemptFile } from './practice-attempt';

const SAVED_AT = new Date('2026-10-19T10:00:00.000Z');
const CODE = 'def solve():\n    pass\n';

function withHeader(header: Record<string, unknown>): string {
  return `# po-attempt: ${JSON.stringify({ ...header, savedAt: SAVED_AT.toISOString() })}\n${CODE}`;
}

describe('buildAttemptFile facts and proposed', () => {
  const facts = { solutionViewed: false, hintShown: true, wrongRuns: 0, tooSlowRuns: 1 };
  const COMPLEXITY = { time: 'O(n)', space: 'O(1)', whyTime: 'a', whySpace: 'b' };
  const cases = [
    { name: 'a complete save carries both', meta: { complete: true, rating: 'shaky' as const, tests: '3/3', complexity: COMPLEXITY, facts, proposed: 'shaky' as const }, has: true },
    { name: 'a provisional save carries neither', meta: { complete: true, rating: null, tests: '3/3', complexity: null, facts, proposed: 'shaky' as const }, has: false },
    { name: 'an in-progress save carries neither', meta: { complete: false, rating: null, tests: null, complexity: null, facts, proposed: 'shaky' as const }, has: false },
  ];

  it.each(cases)('$name', ({ meta, has }) => {
    const header = JSON.parse(buildAttemptFile(meta, SAVED_AT, CODE).split('\n')[0].slice('# po-attempt: '.length)) as Record<string, unknown>;

    expect('facts' in header).toBe(has);
    expect('proposed' in header).toBe(has);
    if (has) expect(header).toMatchObject({ facts, proposed: 'shaky' });
  });
});

describe('buildAttemptFile graded', () => {
  const COMPLEXITY = { time: 'O(n)', space: 'O(1)', whyTime: 'a', whySpace: 'b' };
  const graded = { time: 'O(n)', space: 'O(k)' };
  const cases = [
    { name: 'a complete save with both bounds carries graded', meta: { complete: true, rating: 'clean' as const, tests: '3/3', complexity: COMPLEXITY, graded }, has: true },
    { name: 'a complete save without graded bounds omits it', meta: { complete: true, rating: 'clean' as const, tests: '3/3', complexity: COMPLEXITY }, has: false },
    { name: 'an in-progress save omits it', meta: { complete: false, rating: null, tests: null, complexity: null, graded }, has: false },
  ];

  it.each(cases)('$name', ({ meta, has }) => {
    const header = JSON.parse(buildAttemptFile(meta, SAVED_AT, CODE).split('\n')[0].slice('# po-attempt: '.length)) as Record<string, unknown>;

    expect('graded' in header).toBe(has);
    if (has) expect(header['graded']).toEqual(graded);
  });
});

describe('parseAttemptFile', () => {
  const cases: { name: string; content: string; expected: { complete: boolean; rating: string | null } | null }[] = [
    {
      name: 'complete true keeps the rating',
      content: buildAttemptFile({ complete: true, rating: 'clean', tests: '3/3', complexity: null }, SAVED_AT, CODE),
      expected: { complete: true, rating: 'clean' },
    },
    {
      name: 'complete false',
      content: buildAttemptFile({ complete: false, rating: null, tests: null, complexity: null }, SAVED_AT, CODE),
      expected: { complete: false, rating: null },
    },
    {
      name: 'complete key missing',
      content: withHeader({ rating: 'shaky' }),
      expected: { complete: false, rating: 'shaky' },
    },
    { name: 'header that is not JSON', content: '# po-attempt: {nope\nx = 1\n', expected: null },
  ];

  for (const { name, content, expected } of cases) {
    it(name, () => {
      const parsed = parseAttemptFile(content);
      if (expected === null) {
        expect(parsed).toBeNull();
        return;
      }
      expect(parsed?.complete).toBe(expected.complete);
      expect(parsed?.rating).toBe(expected.rating);
      expect(parsed?.code).toBe(CODE);
    });
  }
});
