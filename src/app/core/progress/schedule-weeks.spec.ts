import { Schedule } from '../models/progress.model';
import { LoadStatus } from '../services/github-file.service';
import { WeekState, weekBodies, weekIndex, weekState } from './schedule-weeks';

const THIS_WEEK = '2026-11-30';
const GAP_WEEK = '2026-11-23';
const LAST_WEEK = '2026-11-16';

function week(weekOf: string): Schedule {
  return { weekOf, days: [] };
}

describe('weekState', () => {
  it.each<{
    name: string;
    summary: { weeks?: unknown; schedule?: Schedule | null } | null;
    history: Schedule[] | null;
    weekStarts?: unknown;
    status: LoadStatus;
    weekOf: string;
    expected: WeekState['kind'];
  }>([
    { name: 'ready from the summary weeks', summary: { weeks: [week(THIS_WEEK)] }, history: null, status: 'idle', weekOf: THIS_WEEK, expected: 'ready' },
    { name: 'ready from the legacy schedule', summary: { schedule: week(THIS_WEEK) }, history: null, status: 'idle', weekOf: THIS_WEEK, expected: 'ready' },
    { name: 'ready from history', summary: { schedule: null }, history: [week(THIS_WEEK)], status: 'ready', weekOf: THIS_WEEK, expected: 'ready' },
    {
      name: 'missing: a gap week the index does not list',
      summary: { schedule: week(THIS_WEEK) },
      history: [week(LAST_WEEK)],
      weekStarts: [LAST_WEEK, THIS_WEEK],
      status: 'ready',
      weekOf: GAP_WEEK,
      expected: 'missing',
    },
    { name: 'loading: index unknown, history loading', summary: { schedule: null }, history: null, status: 'loading', weekOf: THIS_WEEK, expected: 'loading' },
    { name: 'failed: index unknown, history failed', summary: { schedule: null }, history: null, status: 'error', weekOf: THIS_WEEK, expected: 'failed' },
    { name: 'malformed weeks count as absent', summary: { weeks: 'nope', schedule: null }, history: null, status: 'idle', weekOf: THIS_WEEK, expected: 'loading' },
    { name: 'one malformed week voids the whole list', summary: { weeks: [week(THIS_WEEK), { weekOf: 7 }] }, history: null, status: 'idle', weekOf: THIS_WEEK, expected: 'loading' },
  ])('$name', ({ summary, history, weekStarts, status, weekOf, expected }) => {
    const bodies = weekBodies(summary, history);
    const index = weekIndex(weekStarts, history, bodies);
    expect(weekState(bodies, index, status, weekOf).kind).toBe(expected);
  });
});
