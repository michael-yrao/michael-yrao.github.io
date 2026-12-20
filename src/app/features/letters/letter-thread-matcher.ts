import { UrlMatchResult, UrlSegment } from '@angular/router';

const HANDLE_SEGMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NUMBER_SEGMENT = /^[1-9]\d{0,5}$/;

/**
 * Matches `letter/:person` and `letter/:person/:number` as ONE route, so moving between the thread
 * and a letter keeps the thread component (and an open draft) instead of building a new one.
 */
export function letterThreadMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  const [root, person, number, ...rest] = segments;
  if (root?.path !== 'letter' || person === undefined || rest.length > 0) return null;
  if (!HANDLE_SEGMENT.test(person.path) || person.path === 'invite') return null;
  if (number !== undefined && !NUMBER_SEGMENT.test(number.path)) return null;
  const posParams: Record<string, UrlSegment> = { person };
  if (number !== undefined) posParams['number'] = number;
  return { consumed: segments, posParams };
}

