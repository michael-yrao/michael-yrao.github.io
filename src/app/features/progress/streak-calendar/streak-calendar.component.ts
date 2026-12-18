import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';

import { SessionClock } from '../../../core/clock/session-clock.service';
import { ProblemProgress } from '../../../core/models/progress.model';
import { shortMonthDay } from '../../../core/utils/local-date';
import { ProgressViewStateService } from '../progress-view-state.service';
import {
  HeatCell,
  HeatLevel,
  MonthBlock,
  YearStats,
  buildYear,
  repCountsByDay,
  yearStats,
  yearsWithData,
} from './year-heatmap';

interface DayRow {
  readonly lcNumber: number;
  readonly title: string;
  readonly url: string | null;
  readonly glyph: string | null;
}

const YEAR_SLICE_END = 4;
const LEGEND_LEVELS: readonly HeatLevel[] = [0, 1, 2, 3, 4];

function problemsText(count: number): string {
  return count === 1 ? '1 problem' : `${count} problems`;
}

/**
 * The study-day heatmap: a LeetCode-style year of month blocks, shaded by how many
 * problems were practiced each day. Built from `problems[].repDates`; before those load it
 * falls back to `studyDays[]` (one problem per day) so the first paint still shows on/off.
 * Clicking a day with problems lists them under the grid.
 */
@Component({
  selector: 'app-streak-calendar',
  templateUrl: './streak-calendar.component.html',
  styleUrls: ['./streak-calendar.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StreakCalendarComponent {
  readonly today = inject(SessionClock).today;
  private readonly viewState = inject(ProgressViewStateService);

  readonly studyDays = input.required<string[]>();
  readonly frozenDays = input<string[]>([]);
  readonly problems = input<ProblemProgress[] | null | undefined>(null);

  readonly legendLevels = LEGEND_LEVELS;
  readonly selectedDate = signal<string | null>(null);

  // From the counts' own dates, not `studyDays` (the summary caps that list), so a year
  // the problems still cover keeps its select entry.
  readonly years = computed(() => yearsWithData([...this.counts().keys()], this.today()));
  readonly year = computed(
    () => this.viewState.heatmapYear() ?? Number(this.today().slice(0, YEAR_SLICE_END)),
  );

  private readonly counts = computed<ReadonlyMap<string, number>>(() => {
    const problems = this.problems();
    if (problems?.length) return repCountsByDay(problems);
    return new Map(this.studyDays().map((date) => [date, 1]));
  });
  private readonly frozenSet = computed(() => new Set(this.frozenDays()));

  readonly months = computed<MonthBlock[]>(() =>
    buildYear(this.year(), this.counts(), this.frozenSet(), this.today()),
  );
  readonly stats = computed<YearStats>(() =>
    yearStats(this.year(), this.counts(), this.frozenSet(), this.today()),
  );
  readonly header = computed(() => {
    const { problems, activeDays, maxStreak } = this.stats();
    const days = `${activeDays} active ${activeDays === 1 ? 'day' : 'days'} · max streak ${maxStreak}`;
    // Without problems the counts are one per study day, so the problem total is unknown.
    if (!this.problems()?.length) return days;
    return `${problemsText(problems)} in ${this.year()} · ${days}`;
  });
  readonly hasFrozenCell = computed(() =>
    this.months().some((m) => m.weeks.some((week) => week.some((cell) => cell?.frozen))),
  );

  readonly dayRows = computed<DayRow[]>(() => {
    const date = this.selectedDate();
    if (!date) return [];
    return (this.problems() ?? [])
      .filter((p) => p.repDates.includes(date))
      .sort((a, b) => a.lcNumber - b.lcNumber)
      .map((p) => ({
        lcNumber: p.lcNumber,
        title: p.title,
        url: p.url ?? null,
        glyph: p.timeline.find((point) => point.date === date)?.comfort ?? null,
      }));
  });

  setYear(value: string): void {
    this.viewState.heatmapYear.set(Number(value));
    this.selectedDate.set(null);
  }

  selectCell(cell: HeatCell): void {
    if (cell.isFuture || cell.count === 0 || !this.problems()?.length) return;
    this.selectedDate.update((current) => (current === cell.date ? null : cell.date));
  }

  titleFor(cell: HeatCell): string {
    const date = `${shortMonthDay(cell.date)}, ${cell.date.slice(0, YEAR_SLICE_END)}`;
    if (cell.isFuture) return date;
    // Without problems the count is one per study day, so the number is unknown.
    if (cell.count > 0 && !this.problems()?.length) return `Studied on ${date}`;
    if (cell.count > 0) return `${problemsText(cell.count)} on ${date}`;
    if (cell.frozen) return `Freeze used on ${date}`;
    return `No problems on ${date}`;
  }
}
