import { PriorProblem, parsePriorList } from './prior-list';

const PROBLEMS: readonly PriorProblem[] = [
  { number: 1, title: 'Two Sum', url: 'https://leetcode.com/problems/two-sum/' },
  { number: 15, title: '3Sum', url: 'https://leetcode.com/problems/3sum/' },
  { number: 20, title: 'Valid Parentheses', url: null },
];

describe('parsePriorList', () => {
  const cases = [
    { name: 'a plain number', text: '15', numbers: [15], unmatched: [] },
    { name: 'a #n token', text: '#20', numbers: [20], unmatched: [] },
    {
      name: 'a LeetCode slug link, with a tail and wrapping punctuation',
      text: '(https://leetcode.com/problems/two-sum/description/?envType=x).',
      numbers: [1],
      unmatched: [],
    },
    {
      name: 'an unknown slug and an unknown number are listed back',
      text: 'leetcode.com/problems/nope 999',
      numbers: [],
      unmatched: ['leetcode.com/problems/nope', '999'],
    },
    {
      name: 'duplicates are listed once, numbers ascending',
      text: '20, 1 #20 1 two-x two-x',
      numbers: [1, 20],
      unmatched: ['two-x'],
    },
  ];

  it.each(cases)('$name', ({ text, numbers, unmatched }) => {
    expect(parsePriorList(text, PROBLEMS)).toEqual({ numbers, unmatched });
  });
});
