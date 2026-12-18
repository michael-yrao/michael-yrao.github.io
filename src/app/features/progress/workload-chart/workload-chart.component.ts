import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';

import { WorkloadDay } from '../../../core/models/progress.model';
import { SessionClock } from '../../../core/clock/session-clock.service';
import { addDaysISO, shortMonthDay, weekStartISO } from '../../../core/utils/local-date';
import { WorkloadBand, workloadBand } from '../../../core/utils/workload-band';
import { ChartView, ProgressViewStateService } from '../progress-view-state.service';
import { isoOf, yearsWithData } from '../streak-calendar/year-heatmap';

/** One rendered bar-pair (an outline "planned" rect layered under a solid "done" rect) — the
 *  same shape for both the daily and weekly series, so one template renders both. */
interface BarDatum {
  readonly key: string;
  readonly label: string;
  readonly dateLabel: string;
  readonly planned: number | null;
  readonly done: number;
  readonly partial: boolean;
  readonly isFuture: boolean;
  readonly band: WorkloadBand | null;
  /** Left edge in viewBox units — precomputed so month gaps shift every later bar. */
  readonly x: number;
}

const DAYS_PER_WEEK = 7;
const YEAR_SLICE_END = 4;
const MONTH_SLICE_START = 5;
const MONTH_SLICE_END = 7;
const DAY_SLICE_START = 8;
const FIRST_OF_MONTH = '01';
const MONTH_LABEL_LENGTH = 3;
const LAST_MONTH_INDEX = 11;
const LAST_DAY_OF_YEAR = 31;
/** Height (viewBox units) of the stub drawn for a day with nothing planned or done. */
export const EMPTY_STUB_HEIGHT = 2;
const EMPTY_STUB_RADIUS = 1;

// Per-view bar geometry (viewBox units). The daily view is a full year of bars in one row;
// the SVG renders at its intrinsic size inside an overflow-x scroll wrapper, so labels never
// shrink below their 7px design size.
const DAILY_BAR_WIDTH = 10;
export const DAILY_BAR_SPACING = 14;
/** Extra horizontal space before the first bar of each month except January (daily view). */
export const MONTH_GAP = 14;
const CENTER_DIVISOR = 2;
const DAILY_PAD_X = 32; // matches the component's padX
const WEEKLY_BAR_WIDTH = 10;
const WEEKLY_BAR_SPACING = 16; // 53 bars fit a desktop card without scrolling

const BAND_COLOR: Readonly<Record<WorkloadBand, string>> = {
  Light: 'var(--color-easy)',
  Moderate: 'var(--color-medium)',
  Heavy: 'var(--color-hard)',
  Over: 'var(--color-over)',
};
// A done bar with no known ceiling can't be banded — a neutral fill rather than an
// arbitrary guess at Light/Moderate/Heavy.
const UNBANDED_DONE_COLOR = 'var(--color-accent)';

const ROUND_TO_TENTH = 10;
function roundToTenth(n: number): number {
  return Math.round(n * ROUND_TO_TENTH) / ROUND_TO_TENTH;
}

/** Sums a bar list's planned/done, both rounded to 1dp (the contract's own precision) — the
 *  shared arithmetic behind both the aria-label summary and (indirectly) each weekly bar's
 *  own planned/done totals. */
function sumUnits(bars: readonly BarDatum[], pick: (b: BarDatum) => number): number {
  return roundToTenth(bars.reduce((sum, b) => sum + pick(b), 0));
}

/**
 * The Activity tab's workload chart — planned (schedule header) vs completed (struck rows,
 * re-priced under the CURRENT cse.config.yml) effort units for one selected year, either per
 * day (every calendar day) or per week (ISO weeks, Monday-start). Inline SVG, same bar-in-bar encoding as the Overview schedule card's own
 * workload bar (`workloadBand`): an outline planned bar with a solid done bar layered on top,
 * the done bar's fill naming its band (Light/Moderate/Heavy) exactly like that card's.
 *
 * No charting library — same house style as `problem-timeline.component.ts`.
 */
@Component({
  selector: 'app-workload-chart',
  templateUrl: './workload-chart.component.html',
  styleUrls: ['./workload-chart.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkloadChartComponent {
  readonly workload = input.required<WorkloadDay[]>();
  readonly ceiling = input<number | null>(null);
  readonly floor = input<number | null>(null);

  // Held on ProgressViewStateService (not a signal of this component's own) so the toggle
  // survives the Activity tab's `@if`-gated destroy/recreate on a tab switch.
  private readonly viewState = inject(ProgressViewStateService);
  private readonly clock = inject(SessionClock);
  readonly view = this.viewState.workloadView;

  setView(next: ChartView): void {
    this.view.set(next);
  }

  readonly year = computed(
    () => this.viewState.workloadYear() ?? Number(this.clock.today().slice(0, YEAR_SLICE_END)),
  );
  readonly years = computed(() =>
    yearsWithData(
      this.workload().map((day) => day.date),
      this.clock.today(),
    ),
  );

  setYear(value: string): void {
    this.viewState.workloadYear.set(Number(value));
  }

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  constructor() {
    // Opens the daily view with today's bar roughly centred; any other year opens at Jan.
    afterRenderEffect(() => {
      const el = this.scroller()?.nativeElement;
      const todayX = this.todayX();
      if (!el) return;
      el.scrollLeft = todayX == null ? 0 : Math.max(0, todayX - el.clientWidth / CENTER_DIVISOR);
    });
  }

  // ── Layout (viewBox units — fixed proportions like problem-timeline.component.ts) ──────
  readonly padX = DAILY_PAD_X;
  // The ceiling line no longer carries a label inside the plot, but it still needs a right
  // gutter of its own — outside the bars — for the axis tick that replaces that label.
  readonly padRight = 36;
  readonly padTop = 16;
  readonly plotH = 160;
  readonly labelGapY = 10;
  readonly labelRowH = 46;
  readonly H = this.padTop + this.plotH + this.labelRowH;
  private readonly minW = 640;
  // Horizontal offset from the ceiling line's right end to its tick text, and the tick's
  // vertical nudge (half an 8px glyph's cap height) to sit centred on the line.
  readonly tickGap = 4;
  readonly tickBaselineNudge = 3;

  // Bar width/spacing follow the CURRENT view (see the per-view constants above) — the
  // template and xFor()/width() all read these, never the per-view constants directly, so
  // there is exactly one place that decides "which view am I in".
  readonly barWidth = computed(() => (this.view() === 'daily' ? DAILY_BAR_WIDTH : WEEKLY_BAR_WIDTH));
  private readonly barSpacing = computed(() =>
    this.view() === 'daily' ? DAILY_BAR_SPACING : WEEKLY_BAR_SPACING,
  );

  private readonly dailyBars = computed<BarDatum[]>(() => {
    const today = this.clock.today();
    const ceiling = this.ceiling();
    const floor = this.floor();
    if (this.workload().length === 0) return [];
    return fillYear(this.workload(), this.year()).map((day, index) =>
      this.toBarDatum(day, dailyLabel(day.date), day.date > today, ceiling, floor, dailyX(day.date, index)),
    );
  });

  private readonly todayX = computed<number | null>(() => {
    if (this.view() !== 'daily') return null;
    const bar = this.bars().find((b) => b.key === this.clock.today());
    return bar ? bar.x + DAILY_BAR_WIDTH / CENTER_DIVISOR : null;
  });

  private readonly weeklyBars = computed<BarDatum[]>(() => {
    const ceiling = this.ceiling();
    const weeklyCeiling = ceiling != null ? ceiling * DAYS_PER_WEEK : null;
    const floor = this.floor();
    const weeklyFloor = floor != null ? floor * DAYS_PER_WEEK : null;
    if (this.workload().length === 0) return [];
    const year = this.year();
    const weeks = groupByWeek(fillYear(this.workload(), year));
    return weeks.map((week, index) =>
      this.toBarDatum(
        week,
        weeklyLabel(week.date, index > 0 ? weeks[index - 1].date : null, year),
        false,
        weeklyCeiling,
        weeklyFloor,
        this.padX + index * WEEKLY_BAR_SPACING,
      ),
    );
  });

  readonly bars = computed<BarDatum[]>(() => (this.view() === 'daily' ? this.dailyBars() : this.weeklyBars()));

  private toBarDatum(
    entry: WorkloadDay,
    label: string,
    isFuture: boolean,
    ceiling: number | null,
    floor: number | null,
    x: number,
  ): BarDatum {
    const band = !isFuture && ceiling != null && ceiling > 0 ? workloadBand(entry.done, ceiling, floor) : null;
    return {
      key: entry.date,
      label,
      dateLabel: entry.date,
      planned: entry.planned,
      done: entry.done,
      partial: entry.partial,
      isFuture,
      band,
      x,
    };
  }

  readonly width = computed(() => {
    const bars = this.bars();
    const lastX = bars.length ? bars[bars.length - 1].x : this.padX;
    return Math.max(this.minW, lastX + this.barSpacing() + this.padRight);
  });

  private readonly ceilingLine = computed<number | null>(() => {
    const c = this.ceiling();
    if (c == null) return null;
    return this.view() === 'daily' ? c : c * DAYS_PER_WEEK;
  });

  private readonly domainMax = computed(() => {
    const bars = this.bars();
    const plannedMax = Math.max(0, ...bars.map((b) => b.planned ?? 0));
    const doneMax = Math.max(0, ...bars.map((b) => b.done));
    return Math.max(this.ceilingLine() ?? 0, plannedMax, doneMax, 1);
  });

  readonly ceilingLineY = computed<number | null>(() => {
    const cl = this.ceilingLine();
    return cl == null ? null : this.yFor(cl);
  });

  // Rounded to 1dp — the weekly line is ceiling * 7, and floating multiplication (e.g. 8.1 *
  // 7) can otherwise print a value like "56.699999999999996". The tick is just the number
  // (it sits in a narrow axis gutter); the legend spells out what the number means.
  readonly ceilingTick = computed(() => {
    const cl = this.ceilingLine();
    return cl == null ? '' : `${roundToTenth(cl)}`;
  });

  readonly ceilingLegend = computed(() => {
    const cl = this.ceilingLine();
    if (cl == null) return '';
    const unit = this.view() === 'daily' ? 'units/day' : 'units/week';
    return `ceiling ${roundToTenth(cl)} ${unit}`;
  });

  readonly emptyStubHeight = EMPTY_STUB_HEIGHT;
  readonly emptyStubRadius = EMPTY_STUB_RADIUS;
  readonly emptyStubY = this.padTop + this.plotH - EMPTY_STUB_HEIGHT;

  isEmptyDay(bar: BarDatum): boolean {
    return !bar.planned && !bar.done;
  }

  xFor(index: number): number {
    return this.bars()[index].x;
  }

  yFor(value: number): number {
    return this.padTop + this.plotH - (this.plotH * value) / this.domainMax();
  }

  heightFor(value: number): number {
    return (this.plotH * value) / this.domainMax();
  }

  readonly labelY = this.padTop + this.plotH + this.labelGapY;

  colorFor(bar: BarDatum): string {
    return bar.band ? BAND_COLOR[bar.band] : UNBANDED_DONE_COLOR;
  }

  tooltipFor(bar: BarDatum): string {
    const plannedText = bar.planned == null ? 'none' : `${bar.planned}`;
    const doneText = bar.isFuture ? 'not yet due' : `${bar.done}${bar.partial ? ' (≈ partial pricing)' : ''}`;
    const bandText = bar.band ? ` · ${bar.band}` : '';
    return `${bar.dateLabel} · planned ${plannedText} · done ${doneText}${bandText}`;
  }

  readonly summary = computed(() => {
    const bars = this.bars();
    const label = this.view() === 'daily' ? 'Daily' : 'Weekly';
    const planned = sumUnits(bars, (b) => b.planned ?? 0);
    const done = sumUnits(bars, (b) => b.done);
    return `${label} workload, ${this.year()}: planned ${planned} units, done ${done}`;
  });
}

/** One entry per calendar day of `year` (Jan 1 to Dec 31). A date with no entry becomes an
 *  empty one (`planned: null`, nothing done or built); entries from other years are left out.
 *  Builds new objects and never mutates the input. */
export function fillYear(days: readonly WorkloadDay[], year: number): WorkloadDay[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const last = isoOf(year, LAST_MONTH_INDEX, LAST_DAY_OF_YEAR);
  const filled: WorkloadDay[] = [];
  for (let date = isoOf(year, 0, 1); date <= last; date = addDaysISO(date, 1)) {
    filled.push(byDate.get(date) ?? { date, planned: null, done: 0, built: 0, partial: false });
  }
  return filled;
}

/** The month abbreviation on a month's first day, else no label. */
function dailyLabel(date: string): string {
  return date.slice(DAY_SLICE_START) === FIRST_OF_MONTH ? shortMonthDay(date).slice(0, MONTH_LABEL_LENGTH) : '';
}

/** The month abbreviation on the first in-year week whose Monday starts a new month, else no label. */
function weeklyLabel(monday: string, previousMonday: string | null, year: number): string {
  if (Number(monday.slice(0, YEAR_SLICE_END)) !== year) return '';
  const month = monday.slice(MONTH_SLICE_START, MONTH_SLICE_END);
  const isNewMonth = previousMonday === null || previousMonday.slice(MONTH_SLICE_START, MONTH_SLICE_END) !== month;
  return isNewMonth ? shortMonthDay(monday).slice(0, MONTH_LABEL_LENGTH) : '';
}

/** Left edge of the `index`-th day bar: one `MONTH_GAP` per month already started after Jan. */
function dailyX(date: string, index: number): number {
  const monthsAfterJan = Number(date.slice(MONTH_SLICE_START, MONTH_SLICE_END)) - 1;
  return DAILY_PAD_X + index * DAILY_BAR_SPACING + monthsAfterJan * MONTH_GAP;
}

/** Groups daily entries into one summed `WorkloadDay` per ISO (Monday-start) week — nulls in
 *  `planned` count as 0 toward the week's sum, per the contract's own rule for a week that
 *  mixes header-less and header-bearing days. `partial` is true if ANY grouped day was. The
 *  synthetic entry's own `date` is the week's Monday (so `shortMonthDay` labels it), and
 *  `built` is carried as the same done+planned-agnostic sum for shape-completeness even
 *  though the chart itself never reads it. Always builds new objects — never mutates the
 *  input days or a prior accumulator. */
function groupByWeek(days: readonly WorkloadDay[]): WorkloadDay[] {
  const byWeek = new Map<string, WorkloadDay>();
  for (const day of days) {
    const weekStart = weekStartISO(day.date);
    const existing = byWeek.get(weekStart);
    const base = existing ?? { date: weekStart, planned: 0, done: 0, built: 0, partial: false };
    byWeek.set(weekStart, {
      date: weekStart,
      planned: roundToTenth((base.planned ?? 0) + (day.planned ?? 0)),
      done: roundToTenth(base.done + day.done),
      built: roundToTenth(base.built + day.built),
      partial: base.partial || day.partial,
    });
  }
  return Array.from(byWeek.values()).sort((a, b) => a.date.localeCompare(b.date));
}
