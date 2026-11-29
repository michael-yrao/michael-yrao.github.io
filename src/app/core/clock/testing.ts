import { afterEach, beforeEach, vi } from 'vitest';

/** The session date every progress, practice and today-session spec runs on: a Wednesday, so a
 *  spec never depends on the real date, time or weekday. Build fixtures from this constant. */
export const FIXED_TODAY = '2026-10-21';

/** Midday local time on `FIXED_TODAY`: past the session rollover in every timezone. */
export const FIXED_NOW = new Date(2026, 9, 21, 12, 0);

/** Pins `Date` to `FIXED_NOW` for each test in the calling spec file, so `SessionClock` (and any
 *  `new Date()`) reads `FIXED_TODAY`. Call once at the top level of the spec. A spec that installs
 *  its own full fake timers calls `vi.setSystemTime(FIXED_NOW)` after doing so. */
export function useFixedClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIXED_NOW);
  });
  afterEach(() => vi.useRealTimers());
}
