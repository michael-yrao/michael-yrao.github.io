// Owns which week the today board shows: the weeks on hand, ◀/▶ stepping, and the lazy archived-history request.
import { Signal, WritableSignal, computed, inject } from '@angular/core';

import { SessionClock } from '../../../core/clock/session-clock.service';
import { Schedule } from '../../../core/models/progress.model';
import { WeekState, weekBodies, weekIndex, weekState } from '../../../core/progress/schedule-weeks';
import { LoadStatus } from '../../../core/services/progress.service';
import { addDaysISO } from '../../../core/utils/local-date';
import { emptyWeek } from './board-rows';

const DAYS_PER_WEEK = 7;

export interface WeekNavigationDeps {
  readonly schedule: Signal<Schedule | null | undefined>;
  /** The summary's optional `weeks` and `weekStarts` (see `ProgressSummary`). */
  readonly weeks: Signal<unknown>;
  readonly weekStarts: Signal<unknown>;
  readonly history: Signal<Schedule[] | null>;
  readonly historyStatus: Signal<LoadStatus>;
  /** Which week is on screen — null means "the current week". Owned by the view-state service
   *  so it survives the Overview tab's destroy/recreate; this class only writes it. */
  readonly viewWeekOf: WritableSignal<string | null>;
  /** The explicit day pick — dropped whenever the week changes. */
  readonly selectedDate: WritableSignal<string | null>;
  /** Asks the page to fetch the archived weeks (the `historyRequest` output). */
  readonly requestHistory: () => void;
  /** Called after every week change so the caller can close its open popovers. */
  readonly onWeekChange: () => void;
}

/** Must be constructed in an injection context (it injects the session clock). */
export class WeekNavigation {
  private readonly clock = inject(SessionClock);
  readonly todayISO = this.clock.today;
  readonly currentWeekOf = this.clock.weekOf;

  /** Every week the board currently has data for, keyed by its own `weekOf` — the live
   *  summary plus whatever archived weeks history has delivered. The summary wins on a
   *  matching `weekOf` (it's the freshest export); history only fills in weeks the summary
   *  doesn't carry. The same rule `ProgressService` applies (`schedule-weeks.ts`). */
  readonly weeksByStart = computed<ReadonlyMap<string, Schedule>>(() =>
    weekBodies({ weeks: this.deps.weeks(), schedule: this.deps.schedule() }, this.deps.history()),
  );

  /** Every week start that exists, or null while that is still unknown. */
  readonly weekIndex = computed(() => weekIndex(this.deps.weekStarts(), this.deps.history(), this.weeksByStart()));

  readonly sortedWeekStarts = computed(() => this.weekIndex() ?? []);

  /** The state of one week: ready, a confirmed gap, still loading, or failed to load. */
  stateOf(weekOf: string): WeekState {
    return weekState(this.weeksByStart(), this.weekIndex(), this.deps.historyStatus(), weekOf);
  }

  readonly currentState = computed(() => this.stateOf(this.currentWeekOf()));
  readonly displayedState = computed(() => this.stateOf(this.displayedWeekOf()));

  /** Whether the archived-weeks fetch has resolved at least once — `history` stays `null`
   *  until then (loading or never requested), and is always an array (possibly empty)
   *  afterward, per `ProgressService.loadHistory()`'s 404-is-success handling. */
  readonly historyLoaded = computed(() => this.deps.history() !== null);

  readonly displayedWeekOf = computed(() => this.deps.viewWeekOf() ?? this.currentWeekOf());

  /** The week actually on screen: a real entry from `weeksByStart` when one exists, else a
   *  synthetic empty week, so the strip and navigation always render. Whether that empty week
   *  means a gap, a load in flight or a failed load is `displayedState`'s to say. */
  readonly displayedSchedule = computed<Schedule>(() => {
    const weekOf = this.displayedWeekOf();
    return this.weeksByStart().get(weekOf) ?? emptyWeek(weekOf);
  });

  /** ◀ is enabled until history has loaded and confirmed there's nothing earlier than the
   *  displayed week — before that we don't yet know the boundary, so a click can still fetch. */
  readonly canGoPrev = computed(() => {
    if (!this.historyLoaded()) return true;
    const weeks = this.sortedWeekStarts();
    return weeks.length > 0 && weeks[0] < this.displayedWeekOf();
  });

  /** ▶ is enabled toward "now" whenever the displayed week is in the past (every week up to and
   *  including the current one is always resolvable, real or synthetic), and toward a later week
   *  already on hand. Before history has loaded (and unless its fetch failed) we don't yet know
   *  whether a later week exists, so — like `canGoPrev` — it stays enabled and a click can fetch. */
  readonly canGoNext = computed(() => {
    const displayed = this.displayedWeekOf();
    if (displayed < this.currentWeekOf()) return true;
    if (!this.historyLoaded() && this.deps.historyStatus() !== 'error') return true;
    return this.sortedWeekStarts().some((w) => w > displayed);
  });

  constructor(private readonly deps: WeekNavigationDeps) {}

  /** Steps the board back one calendar week. Always moves (even into a week not yet on hand —
   *  see `displayedSchedule`'s gap/loading handling); when the target isn't in `weeksByStart`
   *  and history hasn't loaded yet, also asks the page to fetch it. A week that's still a gap
   *  once history HAS loaded is simply shown empty, never re-requested. */
  prevWeek(): void {
    const target = addDaysISO(this.displayedWeekOf(), -DAYS_PER_WEEK);
    const alreadyKnown = this.weeksByStart().has(target);
    this.setViewWeek(target);
    if (!alreadyKnown && !this.historyLoaded()) this.deps.requestHistory();
  }

  /** Steps the board forward one calendar week (`canGoNext` guards that at the template). Mirrors
   *  `prevWeek()`: when the target isn't in `weeksByStart` and history hasn't loaded yet, also asks
   *  the page to fetch it; a week still absent once history HAS loaded is shown empty, never
   *  re-requested. */
  nextWeek(): void {
    if (!this.canGoNext()) return;
    const target = addDaysISO(this.displayedWeekOf(), DAYS_PER_WEEK);
    const alreadyKnown = this.weeksByStart().has(target);
    this.setViewWeek(target);
    if (!alreadyKnown && !this.historyLoaded()) this.deps.requestHistory();
  }

  /** The failed week body's Retry button — just re-requests history, same
   *  idempotent `loadHistory()` `prevWeek()` already triggers. */
  retryHistory(): void {
    this.deps.requestHistory();
  }

  /** Moving to a different week always drops the explicit day pick (a day selected in the old
   *  week may not exist, or mean the same thing, in the new one) and lets the caller close any
   *  open popover, same as selecting a day or toggling expand. */
  private setViewWeek(weekOf: string): void {
    this.deps.viewWeekOf.set(weekOf);
    this.deps.selectedDate.set(null);
    this.deps.onWeekChange();
  }
}
