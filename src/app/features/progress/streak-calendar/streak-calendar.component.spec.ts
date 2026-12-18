import { TestBed } from '@angular/core/testing';

import { StreakCalendarComponent } from './streak-calendar.component';
import { FIXED_TODAY, useFixedClock } from '../../../core/clock/testing';
import { Comfort, ProblemProgress } from '../../../core/models/progress.model';
import { addDaysISO } from '../../../core/utils/local-date';

useFixedClock();

const THREE_PROBLEMS = 3;

function problem(lcNumber: number, repDates: string[], comfort: Comfort | null = '🟢'): ProblemProgress {
  return {
    lcNumber,
    title: `Problem ${lcNumber}`,
    url: `https://example.test/${lcNumber}`,
    comfort: '🟢',
    level: 2,
    streak: 1,
    repDates,
    timeline: repDates.map((date) => ({ date, comfort, level: 2 })),
  };
}

function create(inputs: { studyDays: string[]; frozenDays?: string[]; problems?: ProblemProgress[] }) {
  const fixture = TestBed.createComponent(StreakCalendarComponent);
  fixture.componentRef.setInput('studyDays', inputs.studyDays);
  if (inputs.frozenDays) fixture.componentRef.setInput('frozenDays', inputs.frozenDays);
  if (inputs.problems) fixture.componentRef.setInput('problems', inputs.problems);
  fixture.detectChanges();
  return fixture;
}

function cellFor(fixture: ReturnType<typeof create>, date: string): HTMLButtonElement {
  const buttons = Array.from<HTMLButtonElement>(
    fixture.nativeElement.querySelectorAll('button.streak-cal__cell'),
  );
  return buttons.find((b) => b.getAttribute('title')?.includes(shortTitleDate(date)))!;
}

// 'Oct 18, 2026' for an ISO date in the fixed-clock year.
function shortTitleDate(date: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}`;
}

describe('StreakCalendarComponent hover titles', () => {
  const none = addDaysISO(FIXED_TODAY, -6);
  const one = addDaysISO(FIXED_TODAY, -5);
  const three = addDaysISO(FIXED_TODAY, -4);
  const frozen = addDaysISO(FIXED_TODAY, -3);
  const future = addDaysISO(FIXED_TODAY, 1);
  const problems = [
    problem(1, [one, three]),
    problem(2, [three]),
    problem(3, [three]),
  ];

  const cases: { name: string; date: string; title: string; isFallback?: boolean }[] = [
    { name: 'studied day without problems loaded', date: one, title: `Studied on ${shortTitleDate(one)}`, isFallback: true },
    { name: 'none', date: none, title: `No problems on ${shortTitleDate(none)}` },
    { name: 'one', date: one, title: `1 problem on ${shortTitleDate(one)}` },
    { name: 'three', date: three, title: `${THREE_PROBLEMS} problems on ${shortTitleDate(three)}` },
    { name: 'frozen', date: frozen, title: `Freeze used on ${shortTitleDate(frozen)}` },
    { name: 'future', date: future, title: shortTitleDate(future) },
  ];

  it.each(cases)('titles a $name day', ({ date, title, isFallback }) => {
    const fixture = create({
      studyDays: [one, three],
      frozenDays: [frozen],
      problems: isFallback ? undefined : problems,
    });
    const cell = cellFor(fixture, date);

    expect(cell.getAttribute('title')).toBe(title);
    expect(cell.getAttribute('aria-label')).toBe(title);
  });
});

describe('StreakCalendarComponent year select', () => {
  it('is present with one option when all data is in one year', () => {
    const fixture = create({ studyDays: [addDaysISO(FIXED_TODAY, -1)] });

    expect(fixture.nativeElement.querySelectorAll('select[aria-label="Year"] option').length).toBe(1);
    // No problems input: the problem total is unknown, so the header omits it.
    expect(fixture.nativeElement.querySelector('.streak-cal__stats').textContent).toBe(
      '1 active day · max streak 1',
    );
  });

  it('lists a previous year that only the problems cover, not studyDays', () => {
    const fixture = create({
      studyDays: [FIXED_TODAY],
      problems: [problem(1, ['2025-06-01', FIXED_TODAY])],
    });
    const options = Array.from<HTMLOptionElement>(
      fixture.nativeElement.querySelectorAll('select[aria-label="Year"] option'),
    );

    expect(options.map((o) => o.textContent?.trim())).toEqual(['2026', '2025']);
  });

  it('lets the older year be chosen, rendering that year header', () => {
    const fixture = create({
      studyDays: ['2025-03-01', FIXED_TODAY],
      problems: [problem(1, ['2025-03-01', FIXED_TODAY])],
    });
    const select: HTMLSelectElement = fixture.nativeElement.querySelector('select[aria-label="Year"]');

    expect(select).toBeTruthy();
    select.value = '2025';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.streak-cal__stats').textContent).toContain('in 2025');
  });
});

describe('StreakCalendarComponent day drill', () => {
  it('lists the day\'s problems with glyph and link, and closes on a second click', () => {
    const day = addDaysISO(FIXED_TODAY, -2);
    const fixture = create({
      studyDays: [day],
      problems: [problem(20, [day], '🟡'), problem(3, [day], null)],
    });
    const cell = cellFor(fixture, day);

    cell.click();
    fixture.detectChanges();

    const rows = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.streak-cal__day li'));
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '3. Problem 3',
      '🟡20. Problem 20',
    ]);
    expect(rows[1].querySelector('a')?.getAttribute('href')).toBe('https://example.test/20');
    expect(cell.getAttribute('aria-pressed')).toBe('true');

    cell.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.streak-cal__day')).toBeNull();
  });
});
