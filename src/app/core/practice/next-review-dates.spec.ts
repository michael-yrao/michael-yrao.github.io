import type { Schedule, ScheduleDay, ScheduleItem } from '../models/progress.model';
import { nextReviewDates } from './next-review-dates';

const LC_NUMBER = 1;
const EARLIER = '2026-12-21';
const TODAY = '2026-12-23';
const FUTURE = '2026-12-25';
const GAPS = { clean: 14, shaky: 7, blank: 1 };
const DATES = { clean: '2027-01-06', shaky: '2026-12-30', blank: '2026-12-24' };

function item(overrides: Record<string, unknown> = {}): ScheduleItem {
  return { lcNumber: LC_NUMBER, title: 'Two Sum', technique: null, startComfort: null, difficulty: null, done: false, nextGaps: GAPS, ...overrides };
}

function day(date: string, items: ScheduleItem[]): ScheduleDay {
  return { date, weekday: '', label: null, items };
}

describe('nextReviewDates', () => {
  it.each([
    { name: "today's undone item", days: [day(TODAY, [item()])], expected: DATES },
    { name: "an earlier day's missed item", days: [day(EARLIER, [item()]), day(TODAY, [])], expected: DATES },
    {
      name: "today's item wins over an earlier day's",
      days: [day(EARLIER, [item({ nextGaps: { clean: 1, shaky: 1, blank: 1 } })]), day(TODAY, [item()])],
      expected: DATES,
    },
    { name: "today's item done",days: [day(TODAY, [item({ done: true })])], expected: null },
    { name: 'only a future-day item', days: [day(FUTURE, [item()])], expected: null },
    { name: 'gaps absent', days: [day(TODAY, [item({ nextGaps: undefined })])], expected: null },
    { name: 'a negative gap', days: [day(TODAY, [item({ nextGaps: { ...GAPS, clean: -1 } })])], expected: null },
    { name: 'a fractional gap', days: [day(TODAY, [item({ nextGaps: { ...GAPS, shaky: 1.5 } })])], expected: null },
    { name: 'a string gap', days: [day(TODAY, [item({ nextGaps: { ...GAPS, blank: '1' } })])], expected: null },
    { name: 'a missing key', days: [day(TODAY, [item({ nextGaps: { clean: 14, shaky: 7 } })])], expected: null },
  ])('$name', ({ days, expected }) => {
    const week: Schedule = { weekOf: EARLIER, days };

    expect(nextReviewDates(week, LC_NUMBER, TODAY)).toEqual(expected);
  });
});
