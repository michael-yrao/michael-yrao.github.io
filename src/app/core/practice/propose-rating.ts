import type { RatingRule } from '../models/practice.model';
import type { AttemptRating } from './practice-attempt';
import type { RepFacts } from './rep-facts';

/** The rating the facts propose and what decided it: the first rule that held, with the fact's
 *  count when it is a count fact (null for a boolean fact); `rule` is null when no rule held. */
export interface RatingProposal {
  readonly rating: AttemptRating;
  readonly rule: RatingRule | null;
  readonly count: number | null;
}

const NO_RULE_RATING: AttemptRating = 'clean';

function holds(rule: RatingRule, facts: RepFacts): boolean {
  const value = facts[rule.fact];
  return typeof value === 'boolean' ? value : value >= (rule.min ?? 1);
}

/** First rule that holds wins; none holding proposes clean; no rules at all proposes nothing. */
export function proposeRating(rules: readonly RatingRule[] | undefined, facts: RepFacts): RatingProposal | null {
  if (rules === undefined || rules.length === 0) return null;
  const rule = rules.find((candidate) => holds(candidate, facts));
  if (rule === undefined) return { rating: NO_RULE_RATING, rule: null, count: null };
  const value = facts[rule.fact];
  return { rating: rule.rating, rule, count: typeof value === 'number' ? value : null };
}
