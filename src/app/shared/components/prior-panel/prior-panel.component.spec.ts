import { prunedToggles } from './prior-panel.component';

const set = (...numbers: number[]): ReadonlySet<number> => new Set(numbers);

describe('prunedToggles', () => {
  const rows: { name: string; toggled: number[]; before: number[]; after: number[]; want: number[] }[] = [
    { name: 'a flip is dropped when the box then removes its number', toggled: [1], before: [1, 2], after: [2], want: [] },
    { name: 'a flip on an untouched number survives', toggled: [3], before: [1, 2], after: [2], want: [3] },
    { name: 'a flip is dropped when the box re-adds its number', toggled: [1], before: [2], after: [1, 2], want: [] },
  ];

  for (const row of rows) {
    it(row.name, () => {
      expect([...prunedToggles(set(...row.toggled), set(...row.before), set(...row.after))]).toEqual(row.want);
    });
  }
});
