import { TestBed } from '@angular/core/testing';

import { FIXED_TODAY, useFixedClock } from '../../../core/clock/testing';
import { WorkloadChartComponent, DAILY_WINDOW_DAYS, fillDailyGaps } from './workload-chart.component';
import { WorkloadDay } from '../../../core/models/progress.model';
import { addDaysISO, weekStartISO } from '../../../core/utils/local-date';

// A day far enough in the past that it can never collide with the fixed clock's "today".
const BASE_DATE = '2020-01-01';

function makeDay(overrides: Partial<WorkloadDay> = {}): WorkloadDay {
  return { date: BASE_DATE, planned: 5, done: 4, built: 5, partial: false, ...overrides };
}

function createFixture(workload: WorkloadDay[], ceiling: number | null = null, floor: number | null = null) {
  TestBed.configureTestingModule({ imports: [WorkloadChartComponent] });
  const fixture = TestBed.createComponent(WorkloadChartComponent);
  fixture.componentRef.setInput('workload', workload);
  fixture.componentRef.setInput('ceiling', ceiling);
  fixture.componentRef.setInput('floor', floor);
  fixture.detectChanges();
  return fixture;
}

function clickWeeklyToggle(fixture: { nativeElement: HTMLElement; detectChanges: () => void }): void {
  const buttons = Array.from(
    fixture.nativeElement.querySelectorAll('.wlchart__toggle'),
  ) as HTMLButtonElement[];
  const weekly = buttons.find((b) => b.textContent?.trim() === 'Weekly')!;
  weekly.click();
  fixture.detectChanges();
}

useFixedClock();

describe('WorkloadChartComponent', () => {
  it('renders one bar per entry, capped to the last DAILY_WINDOW_DAYS days of entries', () => {
    const extraDays = 4;
    const workload = Array.from({ length: DAILY_WINDOW_DAYS + extraDays }, (_, i) =>
      makeDay({ date: addDaysISO(BASE_DATE, i) }),
    );
    const fixture = createFixture(workload);

    expect(fixture.nativeElement.querySelectorAll('.wlchart__bar').length).toBe(DAILY_WINDOW_DAYS);
  });

  it("bands a done bar's fill by workloadBand against the given ceiling/floor", () => {
    // ceiling 8, floor 3: 2 <= floor -> Light; 5 is between floor and 0.9*8=7.2 -> Moderate;
    // 7.5 >= 7.2 -> Heavy; 9 > 8 -> Over.
    const workload = [
      makeDay({ date: addDaysISO(BASE_DATE, 0), done: 2 }),
      makeDay({ date: addDaysISO(BASE_DATE, 1), done: 5 }),
      makeDay({ date: addDaysISO(BASE_DATE, 2), done: 7.5 }),
      makeDay({ date: addDaysISO(BASE_DATE, 3), done: 9 }),
    ];
    const fixture = createFixture(workload, 8, 3);

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars[0].querySelector('.wlchart__done')?.getAttribute('fill')).toBe('var(--color-easy)');
    expect(bars[1].querySelector('.wlchart__done')?.getAttribute('fill')).toBe('var(--color-medium)');
    expect(bars[2].querySelector('.wlchart__done')?.getAttribute('fill')).toBe('var(--color-hard)');
    expect(bars[3].querySelector('.wlchart__done')?.getAttribute('fill')).toBe('var(--color-over)');
  });

  it('renders no done bar (planned outline only) for a day later than today', () => {
    const workload = [
      makeDay({ date: addDaysISO(FIXED_TODAY, -1), done: 4 }),
      makeDay({ date: addDaysISO(FIXED_TODAY, 1), planned: 6, done: 0 }),
    ];
    const fixture = createFixture(workload, 8, 3);

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars[0].querySelector('.wlchart__done')).toBeTruthy();
    expect(bars[2].querySelector('.wlchart__done')).toBeFalsy();
    expect(bars[2].querySelector('.wlchart__planned')).toBeTruthy();
  });

  it('fillDailyGaps adds an empty entry for a missing date between two entries', () => {
    const first = makeDay({ date: BASE_DATE });
    const last = makeDay({ date: addDaysISO(BASE_DATE, 2) });

    const filled = fillDailyGaps([first, last], DAILY_WINDOW_DAYS);

    expect(filled.map((d) => d.date)).toEqual([BASE_DATE, addDaysISO(BASE_DATE, 1), last.date]);
    expect(filled[1]).toEqual({ date: addDaysISO(BASE_DATE, 1), planned: null, done: 0, built: 0, partial: false });
  });

  it('draws a stub for a day with nothing planned or done', () => {
    const workload = [
      makeDay({ date: BASE_DATE }),
      makeDay({ date: addDaysISO(BASE_DATE, 2) }),
    ];
    const fixture = createFixture(workload);

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars[1].querySelector('.wlchart__empty')).toBeTruthy();
    expect(bars[0].querySelector('.wlchart__empty')).toBeFalsy();
  });

  it('the weekly toggle groups 14 daily entries into 2 bars whose <title> sums are right', () => {
    // A Monday derived from weekStartISO itself (not a memorized calendar fact), so 14
    // consecutive days from it split into exactly 2 Mon-Sun ISO weeks.
    const monday = weekStartISO(BASE_DATE);
    const workload = Array.from({ length: 14 }, (_, i) =>
      makeDay({ date: addDaysISO(monday, i), planned: i + 1, done: 0.5 }),
    );
    // Week 1 (i=0..6): planned 1+2+...+7 = 28, done 0.5*7 = 3.5.
    // Week 2 (i=7..13): planned 8+9+...+14 = 77, done 0.5*7 = 3.5.
    const fixture = createFixture(workload);

    clickWeeklyToggle(fixture);

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars.length).toBe(2);
    expect(bars[0].querySelector('title')?.textContent).toContain('planned 28');
    expect(bars[0].querySelector('title')?.textContent).toContain('done 3.5');
    expect(bars[1].querySelector('title')?.textContent).toContain('planned 77');
    expect(bars[1].querySelector('title')?.textContent).toContain('done 3.5');
  });

  it('keeps the daily view intrinsic width legible (under 1000 units) for a full 56-bar window', () => {
    const workload = Array.from({ length: DAILY_WINDOW_DAYS }, (_, i) =>
      makeDay({ date: addDaysISO(BASE_DATE, i) }),
    );
    const fixture = createFixture(workload);

    const svg = fixture.nativeElement.querySelector('svg')!;
    expect(Number(svg.getAttribute('width'))).toBeLessThan(1000);
    // The intrinsic width/height match the viewBox — 1 viewBox unit = 1 CSS px, so the
    // labels never get scaled down by a shrink-to-fit `width: 100%` SVG.
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${svg.getAttribute('width')} ${svg.getAttribute('height')}`);
  });

  it('shows the four band names (Light/Moderate/Heavy/Over) in the legend when a ceiling is given', () => {
    const workload = [makeDay({ date: addDaysISO(BASE_DATE, 0) })];
    const fixture = createFixture(workload, 8, 3);

    const legendText = fixture.nativeElement.querySelector('.wlchart__legend')?.textContent ?? '';
    expect(legendText).toContain('Light');
    expect(legendText).toContain('Moderate');
    expect(legendText).toContain('Heavy');
    expect(legendText).toContain('Over');
    expect(legendText).not.toContain('no ceiling known');
  });

  it('shows the "no ceiling known" swatch instead, when no ceiling is given', () => {
    const workload = [makeDay({ date: addDaysISO(BASE_DATE, 0) })];
    const fixture = createFixture(workload); // ceiling defaults to null

    const legendText = fixture.nativeElement.querySelector('.wlchart__legend')?.textContent ?? '';
    expect(legendText).toContain('no ceiling known');
  });

  it('rounds a fractional weekly ceiling to 1dp (8.1 * 7 -> tick "56.7", legend "ceiling 56.7 units/week")', () => {
    const workload = [makeDay({ date: addDaysISO(BASE_DATE, 0) })];
    const fixture = createFixture(workload, 8.1, 3);

    clickWeeklyToggle(fixture);

    const tick = fixture.nativeElement.querySelector('.wlchart__ceiling-tick')?.textContent;
    expect(tick).toBe('56.7');
    const legendText = fixture.nativeElement.querySelector('.wlchart__legend')?.textContent ?? '';
    expect(legendText).toContain('ceiling 56.7 units/week');
  });

  it('paints the ceiling line and tick AFTER the bars, so over-ceiling bars never hide them', () => {
    // A 12-unit day against a ceiling of 8: the bar tops out above the ceiling line, which SVG
    // paints in document order — the line/tick must come after every bar group in the DOM.
    const workload = [makeDay({ date: addDaysISO(BASE_DATE, 0), planned: 12, done: 12 })];
    const fixture = createFixture(workload, 8, 3);

    const svg: SVGElement = fixture.nativeElement.querySelector('svg');
    const children = Array.from(svg.children);
    const lastBarIndex = children.map((c) => c.classList.contains('wlchart__bar')).lastIndexOf(true);
    const lineIndex = children.findIndex((c) => c.classList.contains('wlchart__ceiling'));
    const tickIndex = children.findIndex((c) => c.classList.contains('wlchart__ceiling-tick'));
    expect(lineIndex).toBeGreaterThan(lastBarIndex);
    expect(tickIndex).toBeGreaterThan(lastBarIndex);
  });

  it('places the ceiling tick outside the bars, in the right gutter, and names the line in the legend', () => {
    const workload = Array.from({ length: 3 }, (_, i) => makeDay({ date: addDaysISO(BASE_DATE, i) }));
    const fixture = createFixture(workload, 8, 3);

    const tick = fixture.nativeElement.querySelector('.wlchart__ceiling-tick')!;
    const component = fixture.componentInstance;
    const lastBarIndex = workload.length - 1;
    const lastBarRightEdge = component.xFor(lastBarIndex) + component.barWidth();
    expect(Number(tick.getAttribute('x'))).toBeGreaterThan(lastBarRightEdge);

    const legendText = fixture.nativeElement.querySelector('.wlchart__legend')?.textContent ?? '';
    expect(legendText).toContain('ceiling 8 units/day');
  });

  it('sets a summarizing aria-label on the svg (role="img")', () => {
    const workload = [makeDay({ date: addDaysISO(BASE_DATE, 0), planned: 6, done: 5 })];
    const fixture = createFixture(workload);

    const svg = fixture.nativeElement.querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    const label = svg?.getAttribute('aria-label');
    expect(label).toContain('Daily workload, last 1 days');
    expect(label).toContain('planned 6');
    expect(label).toContain('done 5');
  });

  it('renders the "Nothing to chart yet" hint and no chart for an empty input', () => {
    const fixture = createFixture([]);

    expect(fixture.nativeElement.querySelector('.wlchart-empty')?.textContent).toContain(
      'Nothing to chart yet',
    );
    expect(fixture.nativeElement.querySelector('svg')).toBeFalsy();
  });
});
