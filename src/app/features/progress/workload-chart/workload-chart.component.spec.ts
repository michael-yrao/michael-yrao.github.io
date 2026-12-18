import { TestBed } from '@angular/core/testing';

import { FIXED_TODAY, useFixedClock } from '../../../core/clock/testing';
import { WorkloadChartComponent, DAILY_BAR_SPACING, MONTH_GAP, fillYear } from './workload-chart.component';
import { WorkloadDay } from '../../../core/models/progress.model';
import { addDaysISO, daysBetweenISO, weekStartISO } from '../../../core/utils/local-date';

// Jan 1 of the fixed clock's year: the daily view's first bar, so entry N is bar N.
const BASE_DATE = '2026-01-01';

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

function clickToggle(
  fixture: { nativeElement: HTMLElement; detectChanges: () => void },
  name: 'Daily' | 'Weekly',
): void {
  const buttons = Array.from(
    fixture.nativeElement.querySelectorAll('.wlchart__toggle'),
  ) as HTMLButtonElement[];
  buttons.find((b) => b.textContent?.trim() === name)!.click();
  fixture.detectChanges();
}

useFixedClock();

describe('WorkloadChartComponent', () => {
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
    clickToggle(fixture, 'Daily');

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
    clickToggle(fixture, 'Daily');

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    const past = bars[daysBetweenISO(BASE_DATE, addDaysISO(FIXED_TODAY, -1))];
    const future = bars[daysBetweenISO(BASE_DATE, addDaysISO(FIXED_TODAY, 1))];
    expect(past.querySelector('.wlchart__done')).toBeTruthy();
    expect(future.querySelector('.wlchart__done')).toBeFalsy();
    expect(future.querySelector('.wlchart__planned')).toBeTruthy();
  });

  describe('fillYear', () => {
    const entry = makeDay({ date: '2026-03-05' });
    const otherYear = makeDay({ date: '2025-12-31' });
    const cases: { name: string; actual: () => unknown; expected: unknown }[] = [
      {
        name: '2026 runs Jan 1 to Dec 31 in 365 entries',
        actual: () => {
          const days = fillYear([], 2026);
          return [days.length, days[0].date, days[days.length - 1].date];
        },
        expected: [365, '2026-01-01', '2026-12-31'],
      },
      { name: '2028 has 366 entries', actual: () => fillYear([], 2028).length, expected: 366 },
      {
        name: 'a date with no entry is the empty entry',
        actual: () => fillYear([entry], 2026).find((d) => d.date === '2026-03-06'),
        expected: { date: '2026-03-06', planned: null, done: 0, built: 0, partial: false },
      },
      {
        name: 'an entry from another year is excluded',
        actual: () => fillYear([otherYear, entry], 2026).filter((d) => d.planned !== null).map((d) => d.date),
        expected: ['2026-03-05'],
      },
    ];
    it.each(cases)('$name', ({ actual, expected }) => {
      expect(actual()).toEqual(expected);
    });
  });

  it('draws a stub for a day with nothing planned or done', () => {
    const workload = [
      makeDay({ date: BASE_DATE }),
      makeDay({ date: addDaysISO(BASE_DATE, 2) }),
    ];
    const fixture = createFixture(workload);
    clickToggle(fixture, 'Daily');

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars[1].querySelector('.wlchart__empty')).toBeTruthy();
    expect(bars[0].querySelector('.wlchart__empty')).toBeFalsy();
  });

  it('the weekly toggle groups 14 daily entries into 2 bars whose <title> sums are right', () => {
    // A Monday derived from weekStartISO itself (not a memorized calendar fact), so 14
    // consecutive days from it split into exactly 2 Mon-Sun ISO weeks.
    // The first full 2026 week (the week of Jan 1 is partial, so it is bar 0).
    const monday = addDaysISO(weekStartISO(BASE_DATE), 7);
    const workload = Array.from({ length: 14 }, (_, i) =>
      makeDay({ date: addDaysISO(monday, i), planned: i + 1, done: 0.5 }),
    );
    // Week 1 (i=0..6): planned 1+2+...+7 = 28, done 0.5*7 = 3.5.
    // Week 2 (i=7..13): planned 8+9+...+14 = 77, done 0.5*7 = 3.5.
    const fixture = createFixture(workload);

    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars[1].querySelector('title')?.textContent).toContain('planned 28');
    expect(bars[1].querySelector('title')?.textContent).toContain('done 3.5');
    expect(bars[2].querySelector('title')?.textContent).toContain('planned 77');
    expect(bars[2].querySelector('title')?.textContent).toContain('done 3.5');
  });

  it('groups the weekly view by year: the first week sums only Jan 1-4, the last starts Dec 28', () => {
    const workload = [
      makeDay({ date: '2025-12-30', planned: 9, done: 9 }),
      makeDay({ date: '2026-01-01', planned: 2, done: 1 }),
      makeDay({ date: '2026-01-04', planned: 3, done: 1 }),
    ];
    const fixture = createFixture(workload);

    const titles = Array.from<Element>(fixture.nativeElement.querySelectorAll('.wlchart__bar title')).map(
      (t) => t.textContent ?? '',
    );
    expect(titles[0]).toContain('2025-12-29 · planned 5 · done 2');
    expect(titles[titles.length - 1]).toContain('2026-12-28');
  });

  it('labels weekly bars with the month on the first in-year Monday of each month only', () => {
    const fixture = createFixture([makeDay({ date: BASE_DATE })]);

    const bars = Array.from<Element>(fixture.nativeElement.querySelectorAll('.wlchart__bar'));
    const labelOf = (bar: Element): string | undefined => bar.querySelector('.wlchart__label')?.textContent ?? undefined;
    const janBar = bars.findIndex((b) => b.querySelector('title')?.textContent?.startsWith('2026-01-05'));
    const labels = bars.map(labelOf).filter((l) => l !== undefined);

    expect(labelOf(bars[0])).toBeUndefined();
    expect(labelOf(bars[janBar])).toBe('Jan');
    expect(labels).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  });

  it('adds MONTH_GAP before February and labels its first bar', () => {
    const fixture = createFixture([makeDay({ date: BASE_DATE })]);
    clickToggle(fixture, 'Daily');
    const component = fixture.componentInstance;
    const jan31 = daysBetweenISO(BASE_DATE, '2026-01-31');
    const feb1 = jan31 + 1;

    expect(component.xFor(feb1)).toBe(component.xFor(jan31) + DAILY_BAR_SPACING + MONTH_GAP);
    const bars = fixture.nativeElement.querySelectorAll('.wlchart__bar');
    expect(bars[feb1].querySelector('.wlchart__label')?.textContent).toBe('Feb');
  });

  describe('year select', () => {
    const select = (fixture: ReturnType<typeof createFixture>): HTMLSelectElement =>
      fixture.nativeElement.querySelector('select[aria-label="Year"]');

    it('is present with one option when all data is in one year', () => {
      const fixture = createFixture([makeDay({ date: BASE_DATE })]);

      expect(select(fixture).options.length).toBe(1);
    });

    it('names the chosen older year in the aria summary, keeping the view', () => {
      const fixture = createFixture([makeDay({ date: '2025-03-01' }), makeDay({ date: BASE_DATE })]);
      expect(select(fixture).options.length).toBe(2);
      clickToggle(fixture, 'Daily');

      select(fixture).value = '2025';
      select(fixture).dispatchEvent(new Event('change'));
      fixture.detectChanges();

      const label = fixture.nativeElement.querySelector('svg').getAttribute('aria-label');
      expect(label).toBe('Daily workload, 2025: planned 5 units, done 4');
    });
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
    clickToggle(fixture, 'Daily');

    const tick = fixture.nativeElement.querySelector('.wlchart__ceiling-tick')!;
    const component = fixture.componentInstance;
    const lastBarIndex = component.bars().length - 1;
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
    expect(label).toBe('Weekly workload, 2026: planned 6 units, done 5');
  });

  it('renders the "Nothing to chart yet" hint and no chart for an empty input', () => {
    const fixture = createFixture([]);

    expect(fixture.nativeElement.querySelector('.wlchart-empty')?.textContent).toContain(
      'Nothing to chart yet',
    );
    expect(fixture.nativeElement.querySelector('svg')).toBeFalsy();
  });
});
