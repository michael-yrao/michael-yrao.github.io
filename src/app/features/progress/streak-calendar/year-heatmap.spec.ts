import { ProblemProgress } from '../../../core/models/progress.model';
import {
  buildYear,
  levelFor,
  repCountsByDay,
  yearsWithData,
  yearStats,
} from './year-heatmap';

const NO_FROZEN: ReadonlySet<string> = new Set();
const NO_COUNTS: ReadonlyMap<string, number> = new Map();

describe('buildYear', () => {
  const today = '2026-12-17';
  const dec = buildYear(2026, NO_COUNTS, NO_FROZEN, today)[11];
  const feb2028 = buildYear(2028, NO_COUNTS, NO_FROZEN, today)[1];
  const cells = buildYear(2026, NO_COUNTS, NO_FROZEN, today).flatMap((m) => m.weeks.flat());
  const find = (date: string) => cells.find((c) => c?.date === date);

  const cases: { name: string; actual: () => unknown; expected: unknown }[] = [
    { name: 'Dec 2026 starts with 2 null slots', actual: () => dec.weeks[0].slice(0, 3).map((c) => c?.date ?? null), expected: [null, null, '2026-12-01'] },
    { name: 'every week has 7 slots', actual: () => dec.weeks.every((w) => w.length === 7), expected: true },
    { name: 'Feb 2028 has 29 cells', actual: () => feb2028.weeks.flat().filter((c) => c !== null).length, expected: 29 },
    { name: 'an empty day is present at level 0', actual: () => [find('2026-12-14')?.count, find('2026-12-14')?.level], expected: [0, 0] },
    { name: 'the day after today is future', actual: () => find('2026-12-18')?.isFuture, expected: true },
    { name: 'today is not future', actual: () => find('2026-12-17')?.isFuture, expected: false },
  ];
  it.each(cases)('$name', ({ actual, expected }) => {
    expect(actual()).toEqual(expected);
  });
});

describe('levelFor', () => {
  const cases: [number, number][] = [
    [0, 0], [1, 1], [2, 1], [3, 2], [5, 2], [6, 3], [9, 3], [10, 4], [40, 4],
  ];
  it.each(cases)('maps %i problems to level %i', (count, level) => {
    expect(levelFor(count)).toBe(level);
  });
});

describe('yearStats', () => {
  const today = '2026-12-31';
  const counts = (dates: Record<string, number>) => new Map(Object.entries(dates));
  const cases: { name: string; counts: Map<string, number>; frozen: string[]; expected: object }[] = [
    {
      name: 'a freeze bridges a gap',
      counts: counts({ '2026-03-01': 1, '2026-03-03': 1 }),
      frozen: ['2026-03-02'],
      expected: { maxStreak: 2 },
    },
    {
      name: 'a plain gap breaks the run',
      counts: counts({ '2026-03-01': 1, '2026-03-03': 1 }),
      frozen: [],
      expected: { maxStreak: 1 },
    },
    {
      name: 'only in-year days count',
      counts: counts({ '2025-12-30': 1, '2025-12-31': 1, '2026-01-01': 1, '2026-01-02': 1 }),
      frozen: [],
      expected: { maxStreak: 2 },
    },
    {
      name: 'problems sum and active days count',
      counts: counts({ '2026-03-01': 3, '2026-03-05': 2 }),
      frozen: [],
      expected: { problems: 5, activeDays: 2 },
    },
  ];
  it.each(cases)('$name', ({ counts: c, frozen, expected }) => {
    expect(yearStats(2026, c, new Set(frozen), today)).toMatchObject(expected);
  });
});

describe('yearsWithData', () => {
  it('lists data years plus today, newest first', () => {
    expect(yearsWithData(['2025-03-01', '2026-01-02'], '2027-01-05')).toEqual([2027, 2026, 2025]);
  });
});

describe('repCountsByDay', () => {
  it('counts two problems sharing a date as two', () => {
    const problems = [
      { repDates: ['2026-05-01'] },
      { repDates: ['2026-05-01', '2026-05-02'] },
    ] as ProblemProgress[];
    expect(repCountsByDay(problems).get('2026-05-01')).toBe(2);
  });
});
