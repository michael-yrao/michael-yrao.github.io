import { Streak } from '../../core/models/progress.model';
import { liveStreak } from './live-streak';

const BASE: Streak = {
  current: 5,
  longest: 9,
  lastStudyDay: '2026-10-22',
  studyDays: 20,
  freezes: 2,
  freezesLeft: 2,
  freezeMax: 3,
  frozenDays: ['2026-10-01'],
};

describe('liveStreak', () => {
  const cases: [string, string, Partial<Streak>, number, number, string[]][] = [
    ['study day itself: nothing spent', '2026-10-22', {}, 5, 2, ['2026-10-01']],
    ['next day: today not over', '2026-10-23', {}, 5, 2, ['2026-10-01']],
    ['one trailing miss spends one freeze', '2026-10-24', {}, 5, 1, ['2026-10-01', '2026-10-23']],
    [
      'two trailing misses spend the bank',
      '2026-10-25',
      {},
      5,
      0,
      ['2026-10-01', '2026-10-23', '2026-10-24'],
    ],
    // Bug fix: `current` is baked at generation time (here 0 for a break not yet reached);
    // the `run` fact is the length the viewer's bank still carries.
    ['run, not the baked current, starts the count', '2026-10-23', { run: 5, current: 0 }, 5, 2, ['2026-10-01']],
    ['no current and no run counts as 0', '2026-10-23', { current: undefined }, 0, 2, ['2026-10-01']],
    ['no current, run 4: run starts the count', '2026-10-23', { current: undefined, run: 4 }, 4, 2, ['2026-10-01']],
    ['a missing lastStudyDay passes through like null', '2026-10-26', { lastStudyDay: undefined }, 5, 2, ['2026-10-01']],
    ['three trailing misses break the streak', '2026-10-26', {}, 0, 0, ['2026-10-01']],
    [
      'generated trailing date is not duplicated',
      '2026-10-24',
      { frozenDays: ['2026-10-01', '2026-10-23'], freezesLeft: 1 },
      5,
      1,
      ['2026-10-01', '2026-10-23'],
    ],
  ];

  it.each(cases)('%s', (_label, today, override, current, freezesLeft, frozenDays) => {
    const result = liveStreak({ ...BASE, ...override }, today);
    expect(result.current).toBe(current);
    expect(result.freezesLeft).toBe(freezesLeft);
    expect(result.frozenDays).toEqual(frozenDays);
  });

  const savedCases: [string, string, Partial<Streak>, number, number, number][] = [
    ['saved today, no trailing misses: current + 1', '2026-10-23', {}, 6, 2, 9],
    ['saved today, two trailing misses: bank spent, current + 1', '2026-10-25', {}, 6, 0, 9],
    ['saved today, three trailing misses: broken bank starts a run of 1', '2026-10-26', {}, 1, 0, 9],
    ['saved today at the record: longest rises with current', '2026-10-23', { current: 9 }, 10, 2, 10],
  ];

  it.each(savedCases)('%s', (_label, today, override, current, freezesLeft, longest) => {
    const result = liveStreak({ ...BASE, ...override }, today, true);
    expect(result.current).toBe(current);
    expect(result.freezesLeft).toBe(freezesLeft);
    expect(result.longest).toBe(longest);
  });

  it('passes a streak without freezes through unchanged', () => {
    const legacy: Streak = { current: 5, longest: 9, lastStudyDay: '2026-10-22', studyDays: 20 };
    expect(liveStreak(legacy, '2026-10-26')).toBe(legacy);
  });
});
