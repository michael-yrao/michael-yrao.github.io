import { UrlMatchResult, UrlSegment } from '@angular/router';

const HANDLE_SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Matches `letter/:person` and `letter/:person/:name` as ONE route, so moving between the thread
 * and a letter keeps the thread component (and an open draft) instead of building a new one. The
 * name is the letter's slug (`the-lake-in-march`); the thread resolves it against its letters.
 */
export function letterThreadMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  const [root, person, name, ...rest] = segments;
  if (root?.path !== 'letter' || person === undefined || rest.length > 0) return null;
  if (!HANDLE_SEGMENT.test(person.path) || person.path === 'invite') return null;
  if (name !== undefined && name.path.trim() === '') return null;
  const posParams: Record<string, UrlSegment> = { person };
  if (name !== undefined) posParams['name'] = name;
  return { consumed: segments, posParams };
}
