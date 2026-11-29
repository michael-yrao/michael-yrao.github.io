import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CLOCK_TICK_MS, SessionClock } from './session-clock.service';

describe('SessionClock', () => {
  afterEach(() => vi.useRealTimers());

  it('flips today() at the rollover after the minute tick and after a visibilitychange', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 25, 4, 59, 30)); // before the 05:00 rollover
    const clock = TestBed.inject(SessionClock);
    expect(clock.today()).toBe('2026-10-24');

    vi.advanceTimersByTime(CLOCK_TICK_MS); // 05:00:30, the tick re-reads the clock
    expect(clock.today()).toBe('2026-10-25');

    vi.setSystemTime(new Date(2026, 9, 26, 4, 59)); // timers frozen, as in a sleeping tab
    expect(clock.today()).toBe('2026-10-25');
    vi.setSystemTime(new Date(2026, 9, 26, 5, 1));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(clock.today()).toBe('2026-10-26');
    expect(clock.weekOf()).toBe('2026-10-26');
  });
});
