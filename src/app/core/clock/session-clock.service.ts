import { DestroyRef, Injectable, Signal, WritableSignal, computed, inject, signal } from '@angular/core';

import { SMALL_HOURS_CUTOFF, currentWeekStart, sessionDateISO } from '../utils/local-date';

/** How often the clock re-reads the wall time while a page stays open. */
export const CLOCK_TICK_MS = 60_000;

/** The one live source of "today" for the progress, practice and today-session paths: the study
 *  session's date (it rolls at `rolloverHour`, not at midnight) and the Monday of its week. It
 *  re-reads the wall clock every `CLOCK_TICK_MS` and when the tab becomes visible again, so a page
 *  left open across the rollover moves on its own. */
@Injectable({ providedIn: 'root' })
export class SessionClock {
  /** Local hours before this belong to the previous day's session. */
  readonly rolloverHour: WritableSignal<number> = signal(SMALL_HOURS_CUTOFF);

  private readonly now = signal(new Date());

  readonly today: Signal<string> = computed(() => sessionDateISO(this.now(), this.rolloverHour()));
  readonly weekOf: Signal<string> = computed(() => currentWeekStart(this.today()));

  constructor() {
    if (typeof document === 'undefined') return;
    const refresh = (): void => this.now.set(new Date());
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = setInterval(refresh, CLOCK_TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }
}
