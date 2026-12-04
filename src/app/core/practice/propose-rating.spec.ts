import type { RatingRule } from '../models/practice.model';
import { proposeRating } from './propose-rating';
import { EMPTY_REP_FACTS, RepFacts } from './rep-facts';

const RULES: readonly RatingRule[] = [
  { fact: 'solutionViewed', rating: 'blank' },
  { fact: 'hintShown', rating: 'shaky' },
  { fact: 'tooSlowRuns', min: 1, rating: 'shaky' },
  { fact: 'wrongRuns', min: 2, rating: 'shaky' },
];

describe('proposeRating', () => {
  const cases: { name: string; rules: readonly RatingRule[] | undefined; facts: Partial<RepFacts>; expected: unknown }[] = [
    { name: 'solution viewed', rules: RULES, facts: { solutionViewed: true }, expected: { rating: 'blank', rule: RULES[0], count: null } },
    { name: 'hint shown', rules: RULES, facts: { hintShown: true }, expected: { rating: 'shaky', rule: RULES[1], count: null } },
    { name: 'too-slow runs', rules: RULES, facts: { tooSlowRuns: 1 }, expected: { rating: 'shaky', rule: RULES[2], count: 1 } },
    { name: 'wrong runs at min', rules: RULES, facts: { wrongRuns: 2 }, expected: { rating: 'shaky', rule: RULES[3], count: 2 } },
    { name: 'two facts true: the first rule wins', rules: RULES, facts: { solutionViewed: true, hintShown: true, wrongRuns: 5 }, expected: { rating: 'blank', rule: RULES[0], count: null } },
    { name: 'a count below min does not fire', rules: RULES, facts: { wrongRuns: 1 }, expected: { rating: 'clean', rule: null, count: null } },
    { name: 'no fact proposes clean', rules: RULES, facts: {}, expected: { rating: 'clean', rule: null, count: null } },
    { name: 'no rules pre-selects nothing', rules: undefined, facts: { solutionViewed: true }, expected: null },
    { name: 'an empty rule list pre-selects nothing', rules: [], facts: { solutionViewed: true }, expected: null },
  ];

  it.each(cases)('$name', ({ rules, facts, expected }) => {
    expect(proposeRating(rules, { ...EMPTY_REP_FACTS, ...facts })).toEqual(expected);
  });
});
