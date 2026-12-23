import { isRecord } from '../contracts/is-record';
import type { NextGaps, Schedule } from '../models/progress.model';
import { addDaysISO } from '../utils/local-date';
import type { AttemptRating } from './practice-attempt';

/** The ISO date the problem would come back on, per rating. */
export type NextReviewDates = Readonly<Record<AttemptRating, string>>;

function isDayCount(value: unknown): boolean {
  return Number.isInteger(value) && (value as number) >= 0;
}

/** The contract is external input, so the gaps are checked before any date is built from them. */
function isNextGaps(value: unknown): value is NextGaps {
  return isRecord(value) && [value['clean'], value['shaky'], value['blank']].every(isDayCount);
}

/** Dates from the latest undone row for `lcNumber` on or before `sessionDate`; null when it has no valid gaps. */
export function nextReviewDates(week: Schedule | null, lcNumber: number | null, sessionDate: string): NextReviewDates | null {
  if (week === null || lcNumber === null) return null;
  const item = week.days
    .filter((day) => day.date <= sessionDate)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((day) => day.items)
    .find((candidate) => !candidate.done && candidate.lcNumber === lcNumber);
  const gaps: unknown = item?.nextGaps;
  if (!isNextGaps(gaps)) return null;
  return {
    clean: addDaysISO(sessionDate, gaps.clean),
    shaky: addDaysISO(sessionDate, gaps.shaky),
    blank: addDaysISO(sessionDate, gaps.blank),
  };
}
