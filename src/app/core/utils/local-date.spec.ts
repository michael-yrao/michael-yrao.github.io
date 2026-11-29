import {
  addDaysISO,
  currentWeekStart,
  daysBetweenISO,
  localISODate,
  sessionDateISO,
  shortMonthDay,
  weekStartISO,
} from './local-date';

describe('sessionDateISO', () => {
  // Local-time constructors; months are 0-based. 2026-03-08 and 2026-11-01 are the US DST days.
  const cases: { name: string; now: Date; rolloverHour?: number; expected: string }[] = [
    { name: '04:59 is still the previous day', now: new Date(2026, 9, 25, 4, 59), expected: '2026-10-24' },
    { name: '05:00 is the same day', now: new Date(2026, 9, 25, 5, 0), expected: '2026-10-25' },
    { name: 'spring-forward 01:30', now: new Date(2026, 2, 8, 1, 30), expected: '2026-03-07' },
    { name: 'spring-forward 02:30', now: new Date(2026, 2, 8, 2, 30), expected: '2026-03-07' },
    { name: 'spring-forward 05:30', now: new Date(2026, 2, 8, 5, 30), expected: '2026-03-08' },
    { name: 'fall-back 01:30', now: new Date(2026, 10, 1, 1, 30), expected: '2026-10-31' },
    { name: 'fall-back 02:30', now: new Date(2026, 10, 1, 2, 30), expected: '2026-10-31' },
    { name: 'fall-back 05:30', now: new Date(2026, 10, 1, 5, 30), expected: '2026-11-01' },
    { name: 'a rollover hour of 4 at 04:30 is the same day', now: new Date(2026, 9, 25, 4, 30), rolloverHour: 4, expected: '2026-10-25' },
  ];

  it.each(cases)('$name', ({ now, rolloverHour, expected }) => {
    expect(sessionDateISO(now, rolloverHour)).toBe(expected);
  });
});

describe('localISODate', () => {
  it('formats a Date as YYYY-MM-DD in local time, independent of the time of day', () => {
    // 23:30 local, still Jan 5th locally regardless of the runner's UTC offset.
    expect(localISODate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });

  it('pads a single-digit month and day', () => {
    expect(localISODate(new Date(2026, 2, 4))).toBe('2026-03-04');
  });
});

describe('weekStartISO', () => {
  it('returns the Monday of the ISO week a Sunday date falls in', () => {
    expect(weekStartISO('2026-09-27')).toBe('2026-09-21');
  });

  it('returns the same date when it is already a Monday', () => {
    expect(weekStartISO('2026-09-21')).toBe('2026-09-21');
  });

  it('walks back across a month boundary', () => {
    // 2026-10-01 is a Thursday; its week's Monday is 2026-09-28.
    expect(weekStartISO('2026-10-01')).toBe('2026-09-28');
  });
});

describe('currentWeekStart', () => {
  it('returns the Monday of the week containing the given date', () => {
    const cases: Array<{ todayISO: string; expected: string }> = [
      { todayISO: '2026-09-28', expected: '2026-09-28' }, // a Monday returns itself
      { todayISO: '2026-09-27', expected: '2026-09-21' }, // a Sunday returns the Monday 6 days earlier
      { todayISO: '2026-09-30', expected: '2026-09-28' }, // a mid-week day returns that week's Monday
      { todayISO: '2027-01-03', expected: '2026-12-28' }, // a Sunday across a year rollover
      { todayISO: '2026-09-01', expected: '2026-08-31' }, // a Tuesday across a month rollover
    ];

    for (const { todayISO, expected } of cases) {
      expect(currentWeekStart(todayISO)).toBe(expected);
    }
  });
});

describe('addDaysISO', () => {
  it('adds days forward within a month', () => {
    expect(addDaysISO('2026-09-21', 3)).toBe('2026-09-24');
  });

  it('subtracts days backward across a month boundary', () => {
    expect(addDaysISO('2026-10-01', -1)).toBe('2026-09-30');
  });

  it('rolls forward across a year boundary', () => {
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('is the exact inverse weekStartISO relies on: every day in a 7-day run maps to one Monday', () => {
    const monday = weekStartISO('2026-09-24'); // an arbitrary Thursday
    const week = Array.from({ length: 7 }, (_, i) => addDaysISO(monday, i));
    for (const day of week) {
      expect(weekStartISO(day)).toBe(monday);
    }
  });
});

describe('daysBetweenISO', () => {
  it('is 0 for the same day', () => {
    expect(daysBetweenISO('2026-09-26', '2026-09-26')).toBe(0);
  });

  it('is 1 for the next day', () => {
    expect(daysBetweenISO('2026-09-25', '2026-09-26')).toBe(1);
  });

  it('walks across a month boundary', () => {
    expect(daysBetweenISO('2026-09-30', '2026-10-01')).toBe(1);
  });
});

// A couple of existing shortMonthDay cases are re-asserted here too (not just today-board's
// spec) now that this file exists as local-date's own home.
describe('shortMonthDay', () => {
  it('renders a fixed ISO date as "Mon D"', () => {
    expect(shortMonthDay('2026-10-21')).toBe('Oct 21');
    expect(shortMonthDay('2026-01-05')).toBe('Jan 5');
  });

  it('returns the input unchanged when it does not match YYYY-MM-DD', () => {
    expect(shortMonthDay('not-a-date')).toBe('not-a-date');
  });
});
