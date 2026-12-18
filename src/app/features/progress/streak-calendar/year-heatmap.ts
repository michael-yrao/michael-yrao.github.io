import { ProblemProgress } from '../../../core/models/progress.model';
import { addDaysISO } from '../../../core/utils/local-date';

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell {
  readonly date: string;
  readonly count: number;
  readonly level: HeatLevel;
  readonly frozen: boolean;
  readonly isFuture: boolean;
}

export interface MonthBlock {
  readonly month: number;
  readonly label: string;
  readonly weeks: readonly (HeatCell | null)[][];
}

export interface YearStats {
  readonly problems: number;
  readonly activeDays: number;
  readonly maxStreak: number;
}

/** Minimum problem count for levels 1..4 (index i opens level i + 1). */
export const LEVEL_THRESHOLDS = [1, 3, 6, 10] as const;
const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;
const LAST_DAY_OF_YEAR = 31;
const YEAR_SLICE_END = 4;
const MONTH_LABELS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD` for a zero-based month. */
export function isoOf(year: number, month: number, day: number): string {
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

/** Problems practiced per ISO date: each problem counts once per distinct rep date. */
export function repCountsByDay(problems: readonly ProblemProgress[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const problem of problems) {
    for (const date of new Set(problem.repDates)) {
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
  }
  return counts;
}

export function levelFor(count: number): HeatLevel {
  const reached = LEVEL_THRESHOLDS.filter((threshold) => count >= threshold).length;
  return reached as HeatLevel;
}

function weekdayOf(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month, day)).getUTCDay();
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function chunkWeeks(slots: readonly (HeatCell | null)[]): (HeatCell | null)[][] {
  const weeks: (HeatCell | null)[][] = [];
  for (let i = 0; i < slots.length; i += DAYS_PER_WEEK) {
    const week = slots.slice(i, i + DAYS_PER_WEEK);
    weeks.push([...week, ...Array<null>(DAYS_PER_WEEK - week.length).fill(null)]);
  }
  return weeks;
}

function buildMonth(
  year: number,
  month: number,
  counts: ReadonlyMap<string, number>,
  frozen: ReadonlySet<string>,
  today: string,
): MonthBlock {
  const leading = Array<null>(weekdayOf(year, month, 1)).fill(null);
  const cells: HeatCell[] = Array.from({ length: daysInMonth(year, month) }, (_, i) => {
    const date = isoOf(year, month, i + 1);
    const count = counts.get(date) ?? 0;
    return {
      date,
      count,
      level: levelFor(count),
      frozen: count === 0 && frozen.has(date),
      isFuture: date > today,
    };
  });
  return { month, label: MONTH_LABELS[month], weeks: chunkWeeks([...leading, ...cells]) };
}

export function buildYear(
  year: number,
  counts: ReadonlyMap<string, number>,
  frozen: ReadonlySet<string>,
  today: string,
): MonthBlock[] {
  return Array.from({ length: MONTHS_PER_YEAR }, (_, month) =>
    buildMonth(year, month, counts, frozen, today),
  );
}

/** Totals over the year's days up to today. The streak mirrors cse-progress
 *  `study_streak.py`: a freeze keeps a run going without adding to it. */
export function yearStats(
  year: number,
  counts: ReadonlyMap<string, number>,
  frozen: ReadonlySet<string>,
  today: string,
): YearStats {
  const lastDay = isoOf(year, MONTHS_PER_YEAR - 1, LAST_DAY_OF_YEAR);
  const end = today < lastDay ? today : lastDay;
  let problems = 0;
  let activeDays = 0;
  let run = 0;
  let maxStreak = 0;
  for (let date = isoOf(year, 0, 1); date <= end; date = addDaysISO(date, 1)) {
    const count = counts.get(date) ?? 0;
    if (count > 0) {
      problems += count;
      activeDays += 1;
      run += 1;
      maxStreak = Math.max(maxStreak, run);
    } else if (!frozen.has(date)) {
      run = 0;
    }
  }
  return { problems, activeDays, maxStreak };
}

/** Distinct years of the study days plus today's year, newest first. */
export function yearsWithData(studyDays: readonly string[], today: string): number[] {
  const years = new Set([...studyDays, today].map((date) => Number(date.slice(0, YEAR_SLICE_END))));
  return [...years].sort((a, b) => b - a);
}
