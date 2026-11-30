import { isRecord } from '../contracts/is-record';
import { Schedule } from '../models/progress.model';
import type { LoadStatus } from '../services/github-file.service';

/** What the site knows about one week: its body, or why it has none. `missing` is a confirmed gap;
 *  `loading` and `failed` mean the answer is not known yet, never "nothing". */
export type WeekState =
  | { readonly kind: 'ready'; readonly week: Schedule }
  | { readonly kind: 'missing' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' };

function isSchedule(value: unknown): value is Schedule {
  return isRecord(value) && typeof value['weekOf'] === 'string' && Array.isArray(value['days']);
}

/** The summary's optional `weeks`; a malformed list (not an array of schedules) counts as absent. */
function validWeeks(weeks: unknown): readonly Schedule[] {
  return Array.isArray(weeks) && weeks.every(isSchedule) ? weeks : [];
}

/** The summary's optional `weekStarts`; anything but an array of strings counts as absent (null). */
function validWeekStarts(weekStarts: unknown): readonly string[] | null {
  const isValid = Array.isArray(weekStarts) && weekStarts.every((start) => typeof start === 'string');
  return isValid ? weekStarts : null;
}

/** Every week body on hand, by `weekOf`: loaded history first, then the summary's `weeks`, then its legacy
 *  `schedule` (the freshest export wins on a matching `weekOf`). */
export function weekBodies(
  summary: { readonly weeks?: unknown; readonly schedule?: Schedule | null } | null | undefined,
  history: readonly Schedule[] | null,
): ReadonlyMap<string, Schedule> {
  const all = [...(history ?? []), ...validWeeks(summary?.weeks), ...(summary?.schedule ? [summary.schedule] : [])];
  return new Map(all.map((week) => [week.weekOf, week]));
}

/** Every week start that exists, sorted: the summary's `weekStarts`, else loaded history's; null while neither
 *  is known. The bodies on hand always count, so a body can never be missing from its own index. */
export function weekIndex(
  weekStarts: unknown,
  history: readonly Schedule[] | null,
  bodies: ReadonlyMap<string, Schedule>,
): readonly string[] | null {
  const base = validWeekStarts(weekStarts) ?? history?.map((week) => week.weekOf) ?? null;
  if (base === null) return null;
  return [...new Set([...base, ...bodies.keys()])].sort();
}

/** The state of one week. A body wins; else a known index says whether the week exists at all; else the history
 *  request's status says whether the answer is coming (`loading`) or lost (`failed`). */
export function weekState(
  bodies: ReadonlyMap<string, Schedule>,
  index: readonly string[] | null,
  history: LoadStatus,
  weekOf: string,
): WeekState {
  const week = bodies.get(weekOf);
  if (week) return { kind: 'ready', week };
  if (index !== null && !index.includes(weekOf)) return { kind: 'missing' };
  if (history === 'error') return { kind: 'failed' };
  if (history === 'ready') return { kind: 'missing' };
  return { kind: 'loading' };
}
