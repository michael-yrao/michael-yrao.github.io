import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { TodayBoardComponent } from './today-board.component';
import { endNoteMeaning } from './board-rows';
import { SOLUTION_LINK_MODE_STORAGE_KEY } from '../solution-link-mode';
import { SolutionLinkModeService } from '../solution-link-mode.service';
import { ProblemProgress, Schedule, ScheduleItem, WorkloadDay } from '../../../core/models/progress.model';
import { LoadStatus, ProgressService } from '../../../core/services/progress.service';
import { EngineService } from '../../../core/engine/engine.service';
import { TodaySessionService } from '../../../core/today-session/today-session.service';
import { NO_ENGINE_RUN } from '../../../core/engine/engine-status';
import { of } from 'rxjs';
import { FIXED_TODAY, useFixedClock } from '../../../core/clock/testing';
import { addDaysISO, currentWeekStart, shortMonthDay, weekdayShort } from '../../../core/utils/local-date';

useFixedClock();

// Filled bars of each comfort mark inside `host`, read from the mark's `data-level`, in DOM order (🔴 → 1, 🟢 with s2 or no note → 5).
function filledBars(host: Element): number[] {
  return Array.from(host.querySelectorAll('app-comfort-mark')).map((mark) =>
    Number(mark.querySelector('svg')?.getAttribute('data-level') ?? 0),
  );
}

// The `data-name` of the first icon inside `host` (the status badge, a link), or null.
function iconName(host: Element | null | undefined): string | null {
  return host?.querySelector('app-icon svg')?.getAttribute('data-name') ?? null;
}

// Every fixture below reads the persisted link mode on construction — clear it after each
// test so one test's GitHub-mode click never leaks into the next test's fixture.
afterEach(() => localStorage.removeItem(SOLUTION_LINK_MODE_STORAGE_KEY));

// Reuses the SAME local-date functions the component uses (not a hand-rolled
// `toISOString()`, which is UTC and can be off by a day) so "today" — and now "the current
// week" — in the fixture always matches whatever the component computes, regardless of the
// machine's timezone or the date the test actually runs on. `weekOf` must be the CURRENT
// week's Monday: the component now looks a schedule up by its own `weekOf` against
// `currentWeekStart(todayISO())` (see `weeksByStart`/`displayedSchedule`), so a fixture with
// a stale, hardcoded `weekOf` would silently miss that lookup and render a synthetic empty
// week instead of this fixture's own days.
function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    weekOf: currentWeekStart(FIXED_TODAY),
    days: [
      {
        date: FIXED_TODAY,
        weekday: 'Today',
        label: 'Test day',
        units: 5,
        items: [
          // 9999 is deliberately unregistered — the "no viz route" row must never gain a page.
          { lcNumber: 9999, title: 'Unvisualized Problem', technique: 'Backtracking',
            startComfort: '🔴', difficulty: 'Medium', done: false },
          { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS',
            startComfort: '🟢', difficulty: 'Easy', done: true },
        ],
      },
    ],
    ...overrides,
  };
}

// A full 7-day week (today + 6 other, non-today, dates) — for exercising the selector strip
// and expanded mode, where a single-day fixture can't distinguish "today's day" from
// "some other day".
function makeWeekSchedule(): Schedule {
  const otherDates = ['2020-01-06', '2020-01-07', '2020-01-08', '2020-01-09', '2020-01-10', '2020-01-11'];
  return makeSchedule({
    days: [
      ...otherDates.slice(0, 3).map((date, i) => ({
        date,
        weekday: `Day${i}`,
        label: null,
        units: 1,
        items: [{ lcNumber: 200 + i, title: `Problem ${i}`, technique: 'Sliding Window',
          startComfort: null, difficulty: null, done: false }],
      })),
      {
        date: FIXED_TODAY,
        weekday: 'Today',
        label: 'Test day',
        units: 5,
        items: [
          { lcNumber: 9999, title: 'Unvisualized Problem', technique: 'Backtracking',
            startComfort: '🔴', difficulty: 'Medium', done: false },
          { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS',
            startComfort: '🟢', difficulty: 'Easy', done: true },
        ],
      },
      ...otherDates.slice(3).map((date, i) => ({
        date,
        weekday: `Day${i + 3}`,
        label: null,
        units: 1,
        items: [] as Schedule['days'][number]['items'],
      })),
    ],
  });
}

// A minimal ProblemProgress, for the trend-panel tests below — only lcNumber/title vary per
// test; the rest just needs to be a valid, renderable ProblemTimelineComponent input.
function makeProblemProgress(overrides: Partial<ProblemProgress> = {}): ProblemProgress {
  return {
    lcNumber: 100,
    title: 'Same Tree',
    comfort: '🟢',
    level: 2,
    streak: 2,
    repDates: ['2026-09-01'],
    timeline: [{ date: '2026-09-01', comfort: '🟢', level: 2 }],
    ...overrides,
  };
}

function createFixture(
  schedule: Schedule | null | undefined,
  effortCeiling?: number,
  effortFloor?: number,
  details?: ProblemProgress[] | null,
  detailsStatus?: LoadStatus,
  detailsError?: string | null,
  workload?: WorkloadDay[],
) {
  // RouterLink (the status badge's walkthrough link, rendered when a schedule item's
  // lcNumber has a visualizer route) needs an injectable ActivatedRoute the moment it's
  // actually instantiated in the DOM — an empty route config is enough, nothing navigates here.
  TestBed.configureTestingModule({
    imports: [TodayBoardComponent],
    providers: [provideRouter([])],
  });
  const fixture = TestBed.createComponent(TodayBoardComponent);
  fixture.componentRef.setInput('schedule', schedule);
  if (effortCeiling !== undefined) fixture.componentRef.setInput('effortCeiling', effortCeiling);
  if (effortFloor !== undefined) fixture.componentRef.setInput('effortFloor', effortFloor);
  if (details !== undefined) fixture.componentRef.setInput('details', details);
  if (detailsStatus !== undefined) fixture.componentRef.setInput('detailsStatus', detailsStatus);
  if (detailsError !== undefined) fixture.componentRef.setInput('detailsError', detailsError);
  if (workload !== undefined) fixture.componentRef.setInput('workload', workload);
  fixture.detectChanges();
  return fixture;
}

describe('TodayBoardComponent', () => {
  it("renders today's items (default-selected day) and a correct N of M done count", () => {
    const fixture = createFixture(makeSchedule());

    const head = fixture.nativeElement.querySelector('.today-board__count');
    expect(head?.textContent).toContain('1 of 2 done');

    const rows = fixture.nativeElement.querySelectorAll('.today-board__row');
    expect(rows.length).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('Unvisualized Problem');
    expect(fixture.nativeElement.textContent).toContain('Same Tree');

    // The done row and the not-done row are distinguishable in the DOM.
    const doneRows = fixture.nativeElement.querySelectorAll('.today-board__row--done');
    expect(doneRows.length).toBe(1);
    expect(doneRows[0].textContent).toContain('Same Tree');
  });

  it("lists an earlier day's undone row under today, without counting it", () => {
    const schedule = makeSchedule();
    const missedDay = {
      date: currentWeekStart(FIXED_TODAY),
      weekday: 'Monday',
      label: null,
      units: 1,
      items: [{ lcNumber: 300, title: 'Missed Row', technique: 'Arrays', startComfort: null, difficulty: null, done: false }],
    };
    const fixture = createFixture({ ...schedule, days: [missedDay, ...schedule.days] });

    const rows = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.today-board__row'));
    const missed = rows.find((row) => row.textContent?.includes('#300'));
    expect(missed?.classList.contains('today-board__row--missed')).toBe(true);
    expect(iconName(missed?.querySelector('.today-board__status'))).toBe('redo');
    expect(fixture.nativeElement.querySelector('.today-board__count')?.textContent).toContain('1 of 2 done');
  });

  it("shows the placement key when only a missed row carried onto today is a placement", () => {
    const schedule = makeSchedule();
    const missedDay = {
      date: currentWeekStart(FIXED_TODAY),
      weekday: 'Monday',
      label: null,
      units: 1,
      items: [{ lcNumber: 300, title: 'Missed Row', technique: 'Arrays', startComfort: null, difficulty: null, done: false,
        kind: 'placement' as const }],
    };
    const fixture = createFixture({ ...schedule, days: [missedDay, ...schedule.days] });

    expect(fixture.nativeElement.querySelector('.today-board__held')).not.toBeNull();
  });

  it.each([
    // 9001-9003 are unregistered, so the row takes the plain-span badge (no walkthrough route).
    { state: 'done', lcNumber: 9001, done: true, isPending: false, icon: 'check' },
    { state: 'pending', lcNumber: 9002, done: false, isPending: true, icon: 'half' },
    { state: 'open', lcNumber: 9003, done: false, isPending: false, icon: 'circle' },
  ])('draws a $state row with icon $icon and its state class', ({ lcNumber, done, isPending, icon }) => {
    const schedule = makeSchedule({
      days: [
        {
          date: FIXED_TODAY,
          weekday: 'Today',
          label: null,
          units: 1,
          items: [{ lcNumber, title: 'Row', technique: 'Arrays', startComfort: null, difficulty: null, done }],
        },
      ],
    });
    const fixture = createFixture(schedule);
    fixture.componentRef.setInput('pending', new Set([9002]));
    fixture.detectChanges();

    const row: HTMLElement = fixture.nativeElement.querySelector('.today-board__row');
    expect(row.classList.contains('today-board__row--done')).toBe(done);
    expect(row.classList.contains('today-board__row--pending')).toBe(isPending);
    expect(iconName(row.querySelector('.today-board__status'))).toBe(icon);
  });

  it.each([
    { state: 'summary-unrated done row', lcNumber: 9011, done: true, unrated: true, label: 'logged — rating pending', key: 'unknown' },
    { state: 'provisional pending open row', lcNumber: 9012, done: false, unrated: false, label: 'logged — rating pending', key: 'unknown' },
    { state: 'refused open row', lcNumber: 9013, done: false, unrated: false, label: 'not recorded — tests failed', key: null },
  ])('labels a $state', ({ lcNumber, done, unrated, label, key }) => {
    const schedule = makeSchedule({
      days: [
        {
          date: FIXED_TODAY,
          weekday: 'Today',
          label: null,
          units: 1,
          items: [
            { lcNumber, title: 'Row', technique: 'Arrays', startComfort: null, difficulty: null, done, ...(unrated ? { unrated } : {}) },
          ],
        },
      ],
      weekOf: currentWeekStart(FIXED_TODAY),
    });
    const fixture = createFixture(schedule);
    fixture.componentRef.setInput('pending', new Set([9012]));
    fixture.componentRef.setInput('provisional', new Set([9012]));
    fixture.componentRef.setInput('refused', new Map([[9013, 'tests failed']]));
    fixture.detectChanges();

    const mark: HTMLElement = fixture.nativeElement.querySelector('.today-board__mark');
    const svg = mark.querySelector('app-comfort-mark svg');
    expect((svg ?? mark).getAttribute('aria-label')).toBe(label);
    expect(svg?.getAttribute('data-key') ?? null).toBe(key);
    expect(fixture.nativeElement.textContent).not.toContain('❔');
  });

  // ── The technique-naming day label is dropped from the board (recognition-gate spoiler) ─
  it('renders no day-label element or text in the collapsed view, even though the fixture carries one', () => {
    const fixture = createFixture(makeSchedule());

    expect(fixture.nativeElement.querySelector('.today-board__label')).toBeFalsy();
    expect(fixture.nativeElement.textContent).not.toContain('Test day');
  });

  it('renders no day-label element or text anywhere after expanding the week', () => {
    const fixture = createFixture(makeWeekSchedule());

    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector(
      '.today-board__expand-toggle',
    );
    toggle.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today-board__day-label')).toBeFalsy();
    expect(fixture.nativeElement.textContent).not.toContain('Test day');
  });

  it('shows M of M when every item for the selected day is done', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = schedule.days[0].items.map((item) => ({ ...item, done: true }));

    const fixture = createFixture(schedule);

    const head = fixture.nativeElement.querySelector('.today-board__count');
    expect(head?.textContent).toContain('2 of 2 done');
    expect(fixture.nativeElement.querySelectorAll('.today-board__row--done').length).toBe(2);
  });

  it('shows "Nothing scheduled." when the selected day exists but has no items', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelectorAll('.today-board__row').length).toBe(0);
    const hint = fixture.nativeElement.querySelector('.today-board__hint');
    expect(hint?.textContent).toContain('Nothing scheduled.');
  });

  // ── Day-selector strip ────────────────────────────────────────────────────────────
  it('renders one selector button per day, marks today, and marks the effective day active', () => {
    const fixture = createFixture(makeWeekSchedule());

    const buttons = fixture.nativeElement.querySelectorAll('.today-board__day-btn');
    expect(buttons.length).toBe(7);

    const todayBtn = fixture.nativeElement.querySelector('.today-board__day-btn--today');
    expect(todayBtn).toBeTruthy();

    const activeBtn = fixture.nativeElement.querySelector('.today-board__day-btn--active');
    expect(activeBtn).toBeTruthy();
    expect(activeBtn.getAttribute('aria-pressed')).toBe('true');
    // Today has no explicit selection yet, so today's own button is both today and active.
    expect(activeBtn).toBe(todayBtn);
  });

  it('clicking a different day button switches the selected day and its item list', () => {
    const fixture = createFixture(makeWeekSchedule());

    const buttons: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__day-btn'),
    );
    // First button is a non-today day seeded with "Problem 0".
    buttons[0].click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Problem 0');
    expect(fixture.nativeElement.querySelector('.today-board__count')?.textContent).toContain('0 of 1 done');
    expect(buttons[0].classList.contains('today-board__day-btn--active')).toBe(true);
  });

  // ── Expand/collapse ───────────────────────────────────────────────────────────────
  it('starts collapsed, showing only the selected day', () => {
    const fixture = createFixture(makeWeekSchedule());

    expect(fixture.nativeElement.querySelectorAll('.today-board__day').length).toBe(0);
    expect(fixture.nativeElement.querySelector('.today-board__expand-toggle')?.textContent).toContain(
      'Expand week',
    );
  });

  it('expanding renders all 7 days stacked, each with its own header', () => {
    const fixture = createFixture(makeWeekSchedule());

    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');
    toggle.click();
    fixture.detectChanges();

    const dayBlocks = fixture.nativeElement.querySelectorAll('.today-board__day');
    expect(dayBlocks.length).toBe(7);
    expect(toggle.textContent).toContain('Collapse');

    const badge = fixture.nativeElement.querySelector('.today-board__badge');
    expect(badge?.textContent).toContain('Today');

    // A day seeded with zero items shows its own "Nothing scheduled." hint inline.
    expect(fixture.nativeElement.textContent).toContain('Nothing scheduled.');
  });

  it('collapsing after expanding returns to the single selected-day view', () => {
    const fixture = createFixture(makeWeekSchedule());
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');

    toggle.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.today-board__day').length).toBe(7);

    toggle.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.today-board__day').length).toBe(0);
  });

  it('shows no week total and no per-day counts before expanding', () => {
    const fixture = createFixture(makeWeekSchedule());

    expect(fixture.nativeElement.querySelector('.today-board__day-count')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.today-board__week-head')).toBeFalsy();
  });

  it("shows a week total ('N of M done this week') above the stacked days once expanded", () => {
    // makeWeekSchedule(): 3 seeded-undone days (1 item each) + today (1 done, 1 undone) +
    // 3 empty days -> 5 grouped rows total, 1 done.
    const fixture = createFixture(makeWeekSchedule());

    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');
    toggle.click();
    fixture.detectChanges();

    const weekHead = fixture.nativeElement.querySelector('.today-board__week-head .today-board__count');
    expect(weekHead?.textContent).toContain('1 of 5 done this week');
  });

  it("shows each day's own 'N of M done' count in its header once expanded", () => {
    const fixture = createFixture(makeWeekSchedule());

    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');
    toggle.click();
    fixture.detectChanges();

    const dayCounts = fixture.nativeElement.querySelectorAll('.today-board__day-count');
    expect(dayCounts.length).toBe(7);

    const todayBlock = fixture.nativeElement.querySelector('.today-board__day--today');
    expect(todayBlock.querySelector('.today-board__day-count')?.textContent).toContain('1 of 2 done');

    const dayBlocks = fixture.nativeElement.querySelectorAll('.today-board__day');
    // First seeded (non-today, non-empty) day: 1 undone item.
    expect(dayBlocks[0].querySelector('.today-board__day-count')?.textContent).toContain('0 of 1 done');
    // A day seeded with zero items.
    expect(dayBlocks[4].querySelector('.today-board__day-count')?.textContent).toContain('0 of 0 done');
  });

  it("counts a complexity-gate row as ONE item in both the day header and the week total", () => {
    const gateItems: ScheduleItem[] = [
      { lcNumber: 226, title: 'Re-ask A', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity' },
      { lcNumber: 211, title: 'Re-ask B', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity' },
      { lcNumber: 778, title: 'Re-ask C', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity' },
      { lcNumber: 42, title: 'Trapping Rain Water', technique: 'Two Pointers', startComfort: null,
        difficulty: null, done: false },
    ];
    const base = makeWeekSchedule();
    const schedule: Schedule = {
      ...base,
      days: base.days.map((d) => (d.date === FIXED_TODAY ? { ...d, items: gateItems } : d)),
    };

    const fixture = createFixture(schedule);
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');
    toggle.click();
    fixture.detectChanges();

    // 3 complexity items collapse into 1 gate row + 1 normal row = 2 items for today.
    const todayBlock = fixture.nativeElement.querySelector('.today-board__day--today');
    expect(todayBlock.querySelector('.today-board__day-count')?.textContent).toContain('0 of 2 done');

    // Week total: 3 seeded-undone days (1 row each) + today's 2 rows + 3 empty days = 5 rows,
    // none done — the gate counted as 1 item, not 3.
    const weekHead = fixture.nativeElement.querySelector('.today-board__week-head .today-board__count');
    expect(weekHead?.textContent).toContain('0 of 5 done this week');
  });

  // ── Round 2: the workload bar + per-item difficulty tag ──────────────────────────
  it('renders "{units} / {ceiling} units · Moderate" between the floor and 0.9x ceiling', () => {
    // units=5, ceiling=8, floor=3 -> 5 is above the floor and below 0.9*8=7.2 -> Moderate.
    const fixture = createFixture(makeSchedule(), 8, 3);

    const label = fixture.nativeElement.querySelector('.today-board__workload-label');
    expect(label?.textContent).toContain('5 / 8 units · Moderate');
    const fill = fixture.nativeElement.querySelector('.today-board__workload-fill--moderate');
    expect(fill).toBeTruthy();
  });

  it('bands as Heavy at >= 0.9x ceiling', () => {
    // units=5, ceiling=5 -> 5 >= 0.9*5=4.5 -> Heavy.
    const fixture = createFixture(makeSchedule(), 5, 3);

    const label = fixture.nativeElement.querySelector('.today-board__workload-label');
    expect(label?.textContent).toContain('Heavy');
    expect(fixture.nativeElement.querySelector('.today-board__workload-fill--heavy')).toBeTruthy();
  });

  it('bands as Over when done exceeds the ceiling even though planned only equals it', () => {
    // planned=8 (== ceiling -> Heavy alone), done=9 > ceiling 8 -> Over.
    const workload: WorkloadDay[] = [{ date: FIXED_TODAY, planned: 8, done: 9, built: 9, partial: false }];
    const fixture = createFixture(makeSchedule(), 8, 3, undefined, undefined, undefined, workload);

    const label = fixture.nativeElement.querySelector('.today-board__workload-label');
    expect(label?.textContent).toContain('Over');
    expect(fixture.nativeElement.querySelector('.today-board__workload-fill--over')).toBeTruthy();
  });

  it('bands as Light at or below the floor', () => {
    // units=5, ceiling=20, floor=5 -> 5 <= floor -> Light.
    const fixture = createFixture(makeSchedule(), 20, 5);

    const label = fixture.nativeElement.querySelector('.today-board__workload-label');
    expect(label?.textContent).toContain('Light');
    expect(fixture.nativeElement.querySelector('.today-board__workload-fill--light')).toBeTruthy();
  });

  it('draws the dimmed planned fill always, and a solid done fill only when the day has a matching workload entry with done > 0', () => {
    const movedItem: ScheduleItem = {
      lcNumber: 202, title: 'Moved Problem', technique: null, startComfort: null, difficulty: null,
      done: false, deferredTo: '2099-01-01',
    };
    const cases: {
      dayUnits: number;
      extraItems: ScheduleItem[];
      workload: WorkloadDay[] | undefined;
      expectedLabel: string;
      expectedFillCount: number;
    }[] = [
      {
        dayUnits: 7.7,
        extraItems: [],
        workload: [{ date: FIXED_TODAY, planned: 7.7, done: 7.3, built: 7.7, partial: false }],
        expectedLabel: '7.3 of 7.7 units done · ceiling 8 · Heavy',
        expectedFillCount: 2, // the dimmed planned fill + the solid done fill on top of it.
      },
      {
        dayUnits: 7.7,
        extraItems: [],
        workload: undefined,
        expectedLabel: '7.7 / 8 units · Heavy', // unchanged: no matching entry -> no done fill.
        expectedFillCount: 1, // just the dimmed planned fill.
      },
      {
        // A started day whose header dropped to built (3.8) after a row moved off: Y and the band
        // read from the entry's frozen planned (7.7), not the lowered header.
        dayUnits: 3.8,
        extraItems: [movedItem],
        workload: [{ date: FIXED_TODAY, planned: 7.7, done: 3.8, built: 3.8, partial: false }],
        expectedLabel: '3.8 of 7.7 units done · ceiling 8 · Heavy',
        expectedFillCount: 2,
      },
    ];

    for (const { dayUnits, extraItems, workload, expectedLabel, expectedFillCount } of cases) {
      TestBed.resetTestingModule();
      const schedule = makeSchedule();
      schedule.days[0].units = dayUnits; // 7.7 / 8 = 96.25% >= 90% -> Heavy, in every case.
      schedule.days[0].items = [...schedule.days[0].items, ...extraItems];

      const fixture = createFixture(schedule, 8, undefined, undefined, undefined, undefined, workload);

      const label = fixture.nativeElement.querySelector('.today-board__workload-label');
      expect(label?.textContent).toContain(expectedLabel);
      expect(fixture.nativeElement.querySelectorAll('.today-board__workload-fill').length).toBe(expectedFillCount);
      // The planned fill carries the dimmed-band class unconditionally, whether or not a done
      // fill is drawn on top of it.
      expect(fixture.nativeElement.querySelectorAll('.today-board__workload-fill--planned').length).toBe(1);
    }
  });

  it('renders no workload bar when the day has no board (empty/no-board day -> no bar)', () => {
    const fixture = createFixture(null, 8, 3);

    expect(fixture.nativeElement.querySelector('.today-board__workload-bar')).toBeFalsy();
  });

  it('renders no workload bar when effortCeiling is not provided', () => {
    const fixture = createFixture(makeSchedule());

    expect(fixture.nativeElement.querySelector('.today-board__workload-bar')).toBeFalsy();
  });

  it("shows each item's difficulty tag next to the comfort glyph", () => {
    const fixture = createFixture(makeSchedule());

    expect(fixture.nativeElement.querySelector('.tag--medium')?.textContent).toContain('Medium');
    expect(fixture.nativeElement.querySelector('.tag--easy')?.textContent).toContain('Easy');
  });

  it('omits the difficulty tag when difficulty is null (an untracked number)', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 39, title: 'Combination Sum', technique: 'Backtracking',
        startComfort: null, difficulty: null, done: false },
    ];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelector('.tag--easy, .tag--medium, .tag--hard')).toBeFalsy();
  });

  // ── PART 2: the technique tag is gone — difficulty tag is followed straight by links ─
  it('renders the difficulty tag immediately after the title, with no technique tag at all', () => {
    const fixture = createFixture(makeSchedule());

    const row = fixture.nativeElement.querySelector('.today-board__row');
    const children = Array.from(row.children) as HTMLElement[];
    const titleIndex = children.findIndex((el) => el.classList.contains('today-board__title'));
    const difficultyEl = children[titleIndex + 1];
    expect(difficultyEl.classList.contains('tag--medium')).toBe(true);
    expect(difficultyEl.textContent).toContain('Medium');

    // Comfort then links follow the difficulty tag — no technique tag in between.
    expect(children[titleIndex + 2].classList.contains('today-board__comfort')).toBe(true);
    const linksEl = children[titleIndex + 3];
    expect(linksEl.classList.contains('today-board__links')).toBe(true);
    expect(children.length).toBe(titleIndex + 4);

    expect(row.textContent).not.toContain('Backtracking');
  });

  it('renders no technique tag anywhere, even though items carry a technique field', () => {
    const fixture = createFixture(makeSchedule());

    const rows = fixture.nativeElement.querySelectorAll('.today-board__row');
    for (const row of Array.from(rows) as HTMLElement[]) {
      expect(row.textContent).not.toContain('Backtracking');
      expect(row.textContent).not.toContain('Tree-DFS');
    }
  });

  // ── Round 4 item 2: units explainer is a custom, instant popover (not the native `title`
  // tooltip, which is slow and invisible on touch) ─────────────────────────────────
  it('renders an info affordance with a custom popover bubble (not a native title tooltip)', () => {
    const fixture = createFixture(makeSchedule(), 8, 3);

    const info: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__info');
    expect(info).toBeTruthy();
    expect(info.getAttribute('title')).toBeFalsy();

    const bubble = fixture.nativeElement.querySelector('.today-board__info-bubble');
    expect(bubble).toBeTruthy();
    expect(bubble.textContent).toContain('effort load');
    expect(bubble.textContent).toContain('daily ceiling');
    expect(info.getAttribute('aria-describedby')).toBe(bubble.id);
  });

  // jsdom has no :hover / :focus-visible, so this covers the signal-driven `--open` state only.
  it.each([
    { name: 'a click opens', act: ['click'], isOpen: true },
    { name: 'a second click closes', act: ['click', 'click'], isOpen: false },
    { name: 'a pointerdown outside closes', act: ['click', 'outside'], isOpen: false },
    { name: 'Escape closes', act: ['click', 'escape'], isOpen: false },
  ])('info bubble: $name', ({ act, isOpen }) => {
    const fixture = createFixture(makeSchedule(), 8, 3);
    const info: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__info');
    const wrap = () => fixture.nativeElement.querySelector('.today-board__info-wrap');

    for (const step of act) {
      if (step === 'click') info.click();
      if (step === 'outside') document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      if (step === 'escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();
    }

    expect(wrap()?.classList.contains('today-board__info-wrap--open')).toBe(isOpen);
  });

  it('renders no info affordance when there is no workload bar', () => {
    const fixture = createFixture(null, 8, 3);

    expect(fixture.nativeElement.querySelector('.today-board__info')).toBeFalsy();
  });

  // ── The leading status badge replaces the check + the after-title glyph ────────────
  it("renders the boxed status link with the check icon as the row's FIRST child, for a done row with a registered walkthrough route", () => {
    const fixture = createFixture(makeSchedule()); // lcNumber 100 (Same Tree) has a real route, done: true

    expect(fixture.nativeElement.textContent).not.toContain('Visualize');

    const badge: HTMLAnchorElement = fixture.nativeElement.querySelector('.today-board__status--link');
    expect(badge).toBeTruthy();
    expect(badge.tagName).toBe('A');
    expect(badge.textContent).not.toContain('</>');
    expect(iconName(badge)).toBe('check');
    expect(badge.title).toBe('Solution walkthrough');
    expect(badge.getAttribute('aria-label')).toBe('Solution walkthrough for #100, done');

    const row = badge.closest('.today-board__row')!;
    const children = Array.from(row.children) as HTMLElement[];
    expect(children[0]).toBe(badge);
    // A done row WITH a route keeps the link form (a done row with NO route falls back to
    // the span instead — covered by the two tests below).
    expect(row.classList.contains('today-board__row--done')).toBe(true);

    // LeetCode still holds its own separate arrow, never the status badge.
    const lcLink: HTMLAnchorElement = row.querySelector('.problem-title__arrow')!;
    expect(lcLink.contains(badge)).toBe(false);
    expect(iconName(lcLink)).toBe('external');
    expect(lcLink.getAttribute('aria-label')).toBe('External');
  });

  it('renders a plain SPAN status badge (○, aria-label "not done") for a not-done row with no registered walkthrough route', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 39, title: 'Combination Sum', technique: 'Backtracking',
        startComfort: null, difficulty: null, done: false },
    ];

    const fixture = createFixture(schedule);

    const badge: HTMLElement = fixture.nativeElement.querySelector('.today-board__status');
    expect(badge.tagName).toBe('SPAN');
    expect(iconName(badge)).toBe('circle');
    expect(badge.getAttribute('aria-label')).toBe('not done');
    expect(fixture.nativeElement.querySelector('.today-board__status--link')).toBeFalsy();
  });

  it('renders a plain SPAN status badge (✓, aria-label "done") for a done row with no registered walkthrough route', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 39, title: 'Combination Sum', technique: 'Backtracking',
        startComfort: null, difficulty: null, done: true },
    ];

    const fixture = createFixture(schedule);

    const badge: HTMLElement = fixture.nativeElement.querySelector('.today-board__status');
    expect(badge.tagName).toBe('SPAN');
    expect(iconName(badge)).toBe('check');
    expect(badge.getAttribute('aria-label')).toBe('done');
    expect(fixture.nativeElement.querySelector('.today-board__status--link')).toBeFalsy();
  });

  it.each([
    { lcNumber: 39, isPracticed: true },
    { lcNumber: 40, isPracticed: false },
  ])('draws the external arrow on every row, and links the title to practice only for a practiced number', ({ lcNumber, isPracticed }) => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber, title: 'Combination Sum', technique: null, startComfort: null,
        difficulty: null, url: 'https://leetcode.com/problems/combination-sum/', done: false },
    ];
    const fixture = createFixture(schedule);
    fixture.componentRef.setInput('practiceNumbers', new Set([39]));
    fixture.detectChanges();

    const run: HTMLAnchorElement | null = fixture.nativeElement.querySelector('a.problem-title__link');
    const external = fixture.nativeElement.querySelector('a.problem-title__arrow');
    expect(external).toBeTruthy();
    if (isPracticed) {
      expect(run?.getAttribute('href')).toBe('/practice/39');
      return;
    }
    expect(run).toBeFalsy();
  });

  // ── Round 5: kind === 'new' / 'probe' chips; the 'moved' tag renders no marker ──────
  it("renders a 'new' chip after the title for kind === 'new', with no difficulty tag when difficulty is null", () => {
    // The real regenerated-contract row: url IS present for a 🆕 row (gamify.py reads the
    // row's own [LC] link) — a missing url never means "untracked" for one of these.
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 39, title: 'Combination Sum', technique: null, startComfort: null,
        difficulty: null, url: 'https://leetcode.com/problems/combination-sum/',
        done: false, kind: 'new', tags: ['new'] },
    ];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelector('.tag--new')?.textContent).toContain('new');
    expect(fixture.nativeElement.querySelector('.tag--easy, .tag--medium, .tag--hard')).toBeFalsy();
    expect(fixture.nativeElement.textContent).toContain('#39');
    const lcLink: HTMLAnchorElement = fixture.nativeElement.querySelector('.problem-title__arrow');
    expect(iconName(lcLink)).toBe('external');
    expect(lcLink.getAttribute('aria-label')).toBe('External');
  });

  it('renders the status badge as a GitHub solution-file link when the row has no walkthrough route but has a `file` and a repo ref', () => {
    // 9999 is deliberately unregistered — see makeSchedule()'s own comment.
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 9999, title: 'Unvisualized Problem', technique: 'Backtracking', startComfort: null,
        difficulty: null, done: false, file: 'dsa/leetcode/backtracking/9999_unvisualized_problem.py' },
    ];
    const fixture = createFixture(schedule);
    fixture.componentRef.setInput('repoRef', { owner: 'someone', repo: 'their-log', branch: 'dev' });
    fixture.detectChanges();

    const badge: HTMLAnchorElement = fixture.nativeElement.querySelector('.today-board__status');
    expect(badge.tagName).toBe('A');
    expect(badge.classList.contains('today-board__status--github')).toBe(true);
    expect(iconName(badge)).toBe('circle');
    expect(badge.getAttribute('href')).toBe(
      'https://github.com/someone/their-log/blob/dev/dsa/leetcode/backtracking/9999_unvisualized_problem.py',
    );
    expect(badge.getAttribute('title')).toBe('Solution on GitHub');
    expect(badge.getAttribute('aria-label')).toBe('Solution source for #9999 on GitHub, not done');
    expect(badge.getAttribute('target')).toBe('_blank');
  });

  it('renders the status badge as a GitHub link with ✓ for a DONE row with no walkthrough route', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 9999, title: 'Unvisualized Problem', technique: 'Backtracking', startComfort: null,
        difficulty: null, done: true, file: 'dsa/leetcode/backtracking/9999_unvisualized_problem.py' },
    ];
    const fixture = createFixture(schedule);
    fixture.componentRef.setInput('repoRef', { owner: 'someone', repo: 'their-log', branch: 'dev' });
    fixture.detectChanges();

    const badge: HTMLAnchorElement = fixture.nativeElement.querySelector('.today-board__status');
    expect(badge.tagName).toBe('A');
    expect(iconName(badge)).toBe('check');
    expect(badge.getAttribute('aria-label')).toBe('Solution source for #9999 on GitHub, done');
  });

  it('renders a plain SPAN status badge (no GitHub link) when the row has a `file` but no repo ref is known yet', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 9999, title: 'Unvisualized Problem', technique: 'Backtracking', startComfort: null,
        difficulty: null, done: false, file: 'dsa/leetcode/backtracking/9999_unvisualized_problem.py' },
    ];
    const fixture = createFixture(schedule);   // repoRef left at its null default

    const badge: HTMLElement = fixture.nativeElement.querySelector('.today-board__status');
    expect(badge.tagName).toBe('SPAN');
    expect(fixture.nativeElement.querySelector('.today-board__status--link')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.today-board__status--github')).toBeFalsy();
  });

  it('keeps the walkthrough link (never the GitHub fallback) for a row with a registered viz route, even with a `file` and a repo ref', () => {
    const schedule = makeSchedule(); // lcNumber 100 (Same Tree) has a real route
    schedule.days[0].items[1] = { ...schedule.days[0].items[1], file: 'dsa/leetcode/trees/100_same_tree.py' };
    const fixture = createFixture(schedule);
    fixture.componentRef.setInput('repoRef', { owner: 'someone', repo: 'their-log', branch: 'dev' });
    fixture.detectChanges();

    const badge: HTMLAnchorElement = fixture.nativeElement.querySelector('.today-board__status--link');
    expect(badge).toBeTruthy();
    expect(iconName(badge)).toBe('check');
    expect(fixture.nativeElement.querySelector('.today-board__status--github')).toBeFalsy();
  });

  // ── `github` link mode must never remove a link: GitHub wins when the row has a GitHub
  // URL; otherwise it falls back to the walkthrough (when one exists); otherwise the plain
  // span — never the "no link at all" gap the old always-null vizRoute() left in github mode.
  it('in `github` link mode, picks GitHub when a GitHub URL exists, falls back to the walkthrough when it does not, and falls back further to the plain span when neither exists', () => {
    const repoRef = { owner: 'someone', repo: 'their-log', branch: 'dev' };
    // lcNumber 100 (Same Tree) has a real registered walkthrough route; 9999 does not (see
    // makeSchedule()'s own comment).
    const walkthroughItem = (overrides: Partial<ScheduleItem>): ScheduleItem => ({
      lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🟢',
      difficulty: 'Easy', done: true, ...overrides,
    });
    const noWalkthroughItem = (overrides: Partial<ScheduleItem>): ScheduleItem => ({
      lcNumber: 9999, title: 'Unvisualized Problem', technique: 'Backtracking', startComfort: '🔴',
      difficulty: 'Medium', done: false, ...overrides,
    });

    const cases = [
      {
        label: 'walkthrough + file + repo ref -> GitHub link',
        item: walkthroughItem({ file: 'dsa/leetcode/trees/100_same_tree.py' }),
        assert: (row: HTMLElement) => {
          const badge = row.querySelector('.today-board__status--github');
          expect(badge).toBeTruthy();
          expect(badge!.textContent).not.toContain('</>');
          expect(row.querySelector('.today-board__status--link:not(.today-board__status--github)')).toBeFalsy();
        },
      },
      {
        label: 'walkthrough but no file -> walkthrough link',
        item: walkthroughItem({}),
        assert: (row: HTMLElement) => {
          const badge = row.querySelector('.today-board__status--link');
          expect(badge).toBeTruthy();
          expect(badge!.classList.contains('today-board__status--github')).toBe(false);
          expect(iconName(badge)).toBe('check');
        },
      },
      {
        label: 'neither walkthrough nor GitHub URL -> plain span',
        item: noWalkthroughItem({}),
        assert: (row: HTMLElement) => {
          const badge = row.querySelector('.today-board__status')!;
          expect(badge.tagName).toBe('SPAN');
          expect(row.querySelector('.today-board__status--link')).toBeFalsy();
        },
      },
    ];

    for (const { item, assert } of cases) {
      // Each case builds its own TestBed module (createFixture() configures one from scratch),
      // so the prior iteration's module must be torn down first.
      TestBed.resetTestingModule();
      const schedule = makeSchedule();
      schedule.days[0].items = [item];
      const fixture = createFixture(schedule);
      fixture.componentRef.setInput('repoRef', repoRef);
      // The mode now lives on the shared, page-header-level service — not a button on this
      // board — so a test sets it directly through that service.
      TestBed.inject(SolutionLinkModeService).set('github');
      fixture.detectChanges();

      const row: HTMLElement = fixture.nativeElement.querySelector('.today-board__row');
      assert(row);
    }
  });

  it("renders an ordinary row with no chips when tags are present but kind is absent (older/plain contract rows)", () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 42, title: 'Trapping Rain Water', technique: 'Two Pointers', startComfort: '🟢',
        difficulty: 'Hard', done: false, tags: ['protected', 'backfill'] },
    ];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelector('.tag--new')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.tag--probe')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.today-board__moved')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.tag--hard')?.textContent).toContain('Hard');
  });

  it("renders a 'probe' chip for kind === 'probe', and no moved marker even when tags include 'moved'", () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 200, title: 'Number of Islands', technique: 'Graph-DFS', startComfort: '🟡',
        difficulty: 'Medium', done: false, kind: 'probe', tags: ['probe', 'moved'] },
    ];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelector('.tag--probe')?.textContent).toContain('probe');
    expect(fixture.nativeElement.querySelector('.today-board__moved')).toBeFalsy();
    expect(fixture.nativeElement.textContent).not.toContain('→');
  });

  // ── Round 7: a `deferredTo` row (not done) renders as "moved" ──────────────────────
  it('renders ↷ with no chip and no line-through for a moved row, with "4 of 5 done · 1 moved"', () => {
    const schedule = makeSchedule();
    const tomorrow = addDaysISO(FIXED_TODAY, 1);
    schedule.days[0].items = [
      { lcNumber: 1, title: 'A', technique: null, startComfort: null, difficulty: null, done: true },
      { lcNumber: 2, title: 'B', technique: null, startComfort: null, difficulty: null, done: true },
      { lcNumber: 3, title: 'C', technique: null, startComfort: null, difficulty: null, done: true },
      { lcNumber: 4, title: 'D', technique: null, startComfort: null, difficulty: null, done: true },
      // Deliberately not done, deferred off this day to tomorrow (a later date -> the ↷ form).
      { lcNumber: 202, title: 'Moved Problem', technique: null, startComfort: null, difficulty: null,
        done: false, deferredTo: tomorrow },
    ];

    const fixture = createFixture(schedule);

    const movedRow: HTMLElement = fixture.nativeElement.querySelector('.today-board__row--moved');
    expect(movedRow).toBeTruthy();
    // No line-through: only `.today-board__row--done` carries that rule, and this row isn't it.
    expect(movedRow.classList.contains('today-board__row--done')).toBe(false);

    const badge = movedRow.querySelector('.today-board__status');
    expect(iconName(badge)).toBe('redo');
    expect(badge?.getAttribute('aria-label')).toBe(`Moved to ${weekdayShort(tomorrow)} ${shortMonthDay(tomorrow)}`);

    expect(movedRow.querySelector('.today-board__moved')).toBeFalsy();

    const count = fixture.nativeElement.querySelector('.today-board__count');
    expect(count?.textContent?.replace(/\s+/g, ' ').trim()).toContain('4 of 5 done · 1 moved');
  });

  // ── Round 5: consecutive kind === 'complexity' items collapse into one gate row ─────
  it("collapses 3 consecutive kind === 'complexity' items into one 'Complexity gate' row with a numbers-only subtitle", () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 226, title: 'Re-ask A', technique: 'Complexity', startComfort: null,
        difficulty: null, done: true, kind: 'complexity', tags: ['probe'] },
      { lcNumber: 211, title: 'Re-ask B', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity', tags: ['probe'] },
      { lcNumber: 778, title: 'Re-ask C', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity', tags: ['probe'] },
    ];

    const fixture = createFixture(schedule);

    const rows = fixture.nativeElement.querySelectorAll('.today-board__row');
    expect(rows.length).toBe(1); // 3 items collapsed into ONE row

    const gateRow = rows[0] as HTMLElement;
    expect(gateRow.classList.contains('today-board__row--gate')).toBe(true);
    expect(gateRow.querySelector('.today-board__title')?.textContent).toBe('Complexity gate');
    expect(gateRow.querySelector('.today-board__gate-sub')?.textContent).toBe('3 re-asks · 226 · 211 · 778');
    // No links on the gate row — the re-ask answers live off the board by design.
    expect(gateRow.querySelector('.today-board__links')).toBeFalsy();
    expect(gateRow.querySelector('a')).toBeFalsy();

    // Not all done -> the gate itself reads not-done.
    expect(gateRow.classList.contains('today-board__row--done')).toBe(false);
    expect(iconName(gateRow.querySelector('.today-board__status'))).toBe('circle');

    // The gate counts as ONE item toward both doneCount and totalCount.
    expect(fixture.nativeElement.querySelector('.today-board__count')?.textContent).toContain('0 of 1 done');
  });

  it("marks the collapsed gate row done only once every member item is done", () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 226, title: 'Re-ask A', technique: 'Complexity', startComfort: null,
        difficulty: null, done: true, kind: 'complexity' },
      { lcNumber: 211, title: 'Re-ask B', technique: 'Complexity', startComfort: null,
        difficulty: null, done: true, kind: 'complexity' },
    ];

    const fixture = createFixture(schedule);

    const gateRow = fixture.nativeElement.querySelector('.today-board__row--gate')!;
    expect(gateRow.classList.contains('today-board__row--done')).toBe(true);
    expect(iconName(gateRow.querySelector('.today-board__status'))).toBe('check');
    expect(fixture.nativeElement.querySelector('.today-board__count')?.textContent).toContain('1 of 1 done');
  });

  it("shows a partial 'N of M done' line on the gate row when some, but not all, members are done", () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      {
        lcNumber: 226,
        title: 'Re-ask A',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: true,
        kind: 'complexity',
      },
      {
        lcNumber: 211,
        title: 'Re-ask B',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: false,
        kind: 'complexity',
      },
      {
        lcNumber: 778,
        title: 'Re-ask C',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: false,
        kind: 'complexity',
      },
    ];

    const fixture = createFixture(schedule);

    const gateRow = fixture.nativeElement.querySelector('.today-board__row--gate')!;
    const progressLine = gateRow.querySelector('.today-board__gate-progress');
    expect(progressLine).toBeTruthy();
    expect(progressLine!.textContent).toContain('1 of 3 done');
  });

  it('shows no partial-progress line on the gate row when 0 members are done', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      {
        lcNumber: 226,
        title: 'Re-ask A',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: false,
        kind: 'complexity',
      },
      {
        lcNumber: 211,
        title: 'Re-ask B',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: false,
        kind: 'complexity',
      },
      {
        lcNumber: 778,
        title: 'Re-ask C',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: false,
        kind: 'complexity',
      },
    ];

    const fixture = createFixture(schedule);

    const gateRow = fixture.nativeElement.querySelector('.today-board__row--gate')!;
    expect(gateRow.querySelector('.today-board__gate-progress')).toBeFalsy();
  });

  it('shows no partial-progress line on the gate row when all members are done', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      {
        lcNumber: 226,
        title: 'Re-ask A',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: true,
        kind: 'complexity',
      },
      {
        lcNumber: 211,
        title: 'Re-ask B',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: true,
        kind: 'complexity',
      },
      {
        lcNumber: 778,
        title: 'Re-ask C',
        technique: 'Complexity',
        startComfort: null,
        difficulty: null,
        done: true,
        kind: 'complexity',
      },
    ];

    const fixture = createFixture(schedule);

    const gateRow = fixture.nativeElement.querySelector('.today-board__row--gate')!;
    expect(gateRow.querySelector('.today-board__gate-progress')).toBeFalsy();
  });

  // ── The rep's earned outcome (endComfort/endNote/nextReview) ───────────────────────
  it('shows the earned outcome (start→end glyph pair only, no inline note) as a BUTTON, with the note code, its meaning, and the next-review date all moved into the popover bubble', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🟢', startNote: 's0',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's2', nextReview: '2026-10-21' },
    ];

    const fixture = createFixture(schedule);

    const outcome: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__outcome');
    expect(outcome).toBeTruthy();
    expect(outcome.tagName).toBe('BUTTON');
    expect(filledBars(outcome)).toEqual([3, 5]); // start 🟢 s0 → ring (3); without startNote it would read 5
    expect(outcome.textContent).toContain('→');
    // The note code no longer sits inline on the row — only the popover bubble carries it.
    expect(outcome.textContent).not.toContain('s2');
    expect(fixture.nativeElement.querySelector('.today-board__comfort')).toBeFalsy();

    const bubble = fixture.nativeElement.querySelector('.today-board__outcome-bubble');
    expect(bubble).toBeTruthy();
    expect(bubble.textContent).toContain('s2');
    expect(bubble.textContent).toContain('clean streak 2');
    expect(bubble.textContent).toContain('next Oct 21');
    expect(outcome.getAttribute('aria-describedby')).toBe(bubble.id);
    // The fixture's own title ("Same Tree") carries a space — the id must not, or
    // aria-describedby (a whitespace-separated id list) points at nothing.
    expect(bubble.id).not.toMatch(/\s/);

    // The aria-label stays short (just the raw note code) — the meaning and the date live in
    // the bubble alone, reached via aria-describedby, so a screen reader hears each once.
    expect(outcome.getAttribute('aria-label')).toContain('s2');
    expect(outcome.getAttribute('aria-label')).not.toContain('clean streak');
    expect(outcome.getAttribute('aria-label')).not.toContain('next review');
    expect(fixture.nativeElement.querySelector('.tag--next')).toBeFalsy();
  });

  it('toggles the outcome popover open/closed on click (tap support — no hover on touch)', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's2', nextReview: '2026-10-21' },
    ];

    const fixture = createFixture(schedule);
    const outcome: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__outcome');
    const wrap = () => fixture.nativeElement.querySelector('.today-board__outcome-wrap');

    expect(wrap()?.classList.contains('today-board__outcome-wrap--open')).toBe(false);

    outcome.click();
    fixture.detectChanges();
    expect(wrap()?.classList.contains('today-board__outcome-wrap--open')).toBe(true);

    outcome.click();
    fixture.detectChanges();
    expect(wrap()?.classList.contains('today-board__outcome-wrap--open')).toBe(false);
  });

  it('opening a second row\'s outcome popover closes the first (one open at a time)', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's2', nextReview: '2026-10-21' },
      { lcNumber: 101, title: 'Same Tree Two', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's2', nextReview: '2026-11-03' },
    ];

    const fixture = createFixture(schedule);
    const buttons: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__outcome'),
    );
    const wraps = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.today-board__outcome-wrap')) as HTMLElement[];

    buttons[0].click();
    fixture.detectChanges();
    expect(wraps()[0].classList.contains('today-board__outcome-wrap--open')).toBe(true);
    expect(wraps()[1].classList.contains('today-board__outcome-wrap--open')).toBe(false);

    buttons[1].click();
    fixture.detectChanges();
    expect(wraps()[0].classList.contains('today-board__outcome-wrap--open')).toBe(false);
    expect(wraps()[1].classList.contains('today-board__outcome-wrap--open')).toBe(true);
  });

  it('keys the outcome popover by day + row: the same problem done on two different days gets distinct bubble ids, and opening one does not open the other (expanded week view)', () => {
    const schedule = makeSchedule({
      days: [
        {
          date: '2020-01-06',
          weekday: 'Monday',
          label: null,
          units: 1,
          items: [
            { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
              difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's2', nextReview: '2026-10-21' },
          ],
        },
        {
          date: '2020-01-13',
          weekday: 'Monday',
          label: null,
          units: 1,
          items: [
            { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
              difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's2', nextReview: '2026-11-04' },
          ],
        },
      ],
    });

    const fixture = createFixture(schedule);
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');
    toggle.click();
    fixture.detectChanges();

    const bubbles: HTMLElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__outcome-bubble'),
    );
    expect(bubbles.length).toBe(2);
    expect(bubbles[0].id).not.toBe(bubbles[1].id);

    const buttons: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__outcome'),
    );
    const wraps = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.today-board__outcome-wrap')) as HTMLElement[];

    buttons[0].click();
    fixture.detectChanges();
    expect(wraps()[0].classList.contains('today-board__outcome-wrap--open')).toBe(true);
    expect(wraps()[1].classList.contains('today-board__outcome-wrap--open')).toBe(false);
  });

  it('renders the outcome as a plain SPAN, with no wrap or bubble, when endComfort is set but there is no date and no note', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: null, nextReview: null },
    ];

    const fixture = createFixture(schedule);

    const outcome: HTMLElement = fixture.nativeElement.querySelector('.today-board__outcome');
    expect(outcome.tagName).toBe('SPAN');
    expect(fixture.nativeElement.querySelector('.today-board__outcome-wrap')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.today-board__outcome-bubble')).toBeFalsy();
  });

  it('opens the popover on a note alone (no nextReview): the bubble shows the note\'s meaning with no "next" line', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 'prov', nextReview: null },
    ];

    const fixture = createFixture(schedule);

    const outcome: HTMLElement = fixture.nativeElement.querySelector('.today-board__outcome');
    expect(outcome.tagName).toBe('BUTTON');
    expect(fixture.nativeElement.querySelector('.today-board__outcome-wrap')).toBeTruthy();

    const bubble = fixture.nativeElement.querySelector('.today-board__outcome-bubble');
    expect(bubble.textContent).toContain('provisional clean');
    expect(bubble.textContent).not.toContain('next');
  });

  it('shows an unknown note code raw in the bubble, with no meaning and no " · " separator', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: 's7', nextReview: null },
    ];

    const fixture = createFixture(schedule);

    const outcome: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__outcome');
    const bubble = fixture.nativeElement.querySelector('.today-board__outcome-bubble');
    expect(bubble.textContent).toContain('s7');
    expect(bubble.textContent).not.toContain('·');
    expect(outcome.getAttribute('aria-label')).toContain('s7');
  });

  it('renders as today (plain comfort span, no outcome, no next tag) for a done row carrying none of the new outcome fields (older contract)', () => {
    const fixture = createFixture(makeSchedule());

    expect(fixture.nativeElement.querySelector('.today-board__outcome')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.tag--next')).toBeFalsy();
    const doneRow = fixture.nativeElement.querySelector('.today-board__row--done');
    expect(doneRow.querySelector('.today-board__comfort svg')?.getAttribute('aria-label')).toBe('Comfort: clean');

    // The existing children-count assertion for the not-done row still holds unmodified.
    const row = fixture.nativeElement.querySelector('.today-board__row');
    const children = Array.from(row.children) as HTMLElement[];
    const titleIndex = children.findIndex((el) => el.classList.contains('today-board__title'));
    expect(children[titleIndex + 1].classList.contains('tag--medium')).toBe(true);
    const linksEl = children[titleIndex + 3];
    expect(linksEl.classList.contains('today-board__links')).toBe(true);
    expect(children.length).toBe(titleIndex + 4);
  });

  it('renders no note line in the bubble when endNote is null, but still shows the next-review date', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 100, title: 'Same Tree', technique: 'Tree-DFS', startComfort: '🔴',
        difficulty: 'Easy', done: true, endComfort: '🟢', endNote: null, nextReview: '2026-10-21' },
    ];

    const fixture = createFixture(schedule);

    const outcome = fixture.nativeElement.querySelector('.today-board__outcome');
    expect(outcome).toBeTruthy();
    expect(filledBars(outcome)).toEqual([1, 5]);
    expect(outcome.textContent).toContain('→');

    const bubble = fixture.nativeElement.querySelector('.today-board__outcome-bubble');
    expect(bubble.querySelector('b')).toBeFalsy();
    expect(bubble.textContent).toContain('next Oct 21');
  });

  it('renders no next-rep tag on a not-done row even when nextReview would otherwise be absent', () => {
    const fixture = createFixture(makeSchedule());

    const notDoneRow = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__row'),
    ).find((row) => !(row as HTMLElement).classList.contains('today-board__row--done')) as HTMLElement;
    expect(notDoneRow.querySelector('.tag--next')).toBeFalsy();
  });

  it('does not collapse a lone (non-consecutive) complexity item — it renders as a normal row', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: 226, title: 'Re-ask A', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity' },
      { lcNumber: 39, title: 'Combination Sum', technique: 'Backtracking', startComfort: '🔴',
        difficulty: 'Medium', done: false },
    ];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelector('.today-board__row--gate')).toBeFalsy();
    expect(fixture.nativeElement.querySelectorAll('.today-board__row').length).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('Re-ask A');
  });
});

// ── The bug this feature fixes: the board must resolve to the VIEWER's own current week, not
// whatever week the summary happens to carry (the summary can be stale by the time it's read) —
// and while that week's history is in flight the strip and navigation still render (the week store, not
// this board, makes the one history request). ─────────────────────────────────────────────────
describe('TodayBoardComponent — current-week resolution', () => {
  // Mirrors createFixture(), but subscribes to `historyRequest` BEFORE the first `detectChanges()`.
  function createFixtureCountingRequests(schedule: Schedule | null) {
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [provideRouter([])],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', schedule);
    let requests = 0;
    fixture.componentInstance.historyRequest.subscribe(() => requests++);
    fixture.detectChanges();
    return { fixture, getRequests: () => requests };
  }

  type FixturePair = ReturnType<typeof createFixtureCountingRequests>;

  function expectTodayActive(fixture: FixturePair['fixture']): void {
    const todayBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__day-btn--today');
    const activeBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__day-btn--active');
    expect(todayBtn).toBeTruthy();
    expect(activeBtn).toBe(todayBtn);
  }

  const today = FIXED_TODAY;
  const currentWeekOf = currentWeekStart(today);
  const currentWeekDates = Array.from({ length: 7 }, (_, i) => addDaysISO(currentWeekOf, i));
  const weekSchedule = makeWeekSchedule();
  const lastWeekOf = addDaysISO(currentWeekOf, -7);
  const lastWeekSchedule: Schedule = {
    weekOf: lastWeekOf,
    days: [
      {
        date: lastWeekOf,
        weekday: 'Monday',
        label: null,
        units: 5,
        items: [{ lcNumber: 300, title: 'Stale Problem', technique: null,
          startComfort: null, difficulty: null, done: false }],
      },
    ],
  };
  // What `history()` delivers once it resolves for the last-week-summary case: the current
  // week's OWN real entry, dated today so `expectTodayActive` can tell it apart from the
  // synthetic fallback.
  const currentWeekFromHistory: Schedule = {
    weekOf: currentWeekOf,
    days: [
      {
        date: today,
        weekday: 'Today',
        label: null,
        units: 3,
        items: [{ lcNumber: 400, title: 'Fetched Problem', technique: null,
          startComfort: null, difficulty: null, done: false }],
      },
    ],
  };

  const cases: ReadonlyArray<[string, Schedule | null, (pair: FixturePair) => void]> = [
    [
      'the summary holds the current week: renders it directly, no historyRequest',
      weekSchedule,
      ({ fixture, getRequests }) => {
        expect(fixture.componentInstance.days().map((d) => d.date)).toEqual(weekSchedule.days.map((d) => d.date));
        expectTodayActive(fixture);
        expect(getRequests()).toBe(0);
      },
    ],
    [
      "the summary holds last week (history never resolves): the strip still shows 7 day buttons " +
        "over a skeleton, then renders the fetched current week; the board itself emits no request",
      lastWeekSchedule,
      ({ fixture, getRequests }) => {
        expect(fixture.nativeElement.querySelectorAll('.today-board__day-btn').length).toBe(7);
        expect(fixture.nativeElement.querySelector('.today-board__skeleton')).toBeTruthy();

        fixture.componentRef.setInput('historyStatus', 'ready');
        fixture.componentRef.setInput('history', [currentWeekFromHistory]);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('Fetched Problem');
        expectTodayActive(fixture);
        expect(getRequests()).toBe(0);
      },
    ],
    [
      'no summary at all: falls back to the synthetic empty current week once history resolves ' +
        'empty (the 404 case)',
      null,
      ({ fixture, getRequests }) => {
        fixture.componentRef.setInput('historyStatus', 'ready');
        fixture.componentRef.setInput('history', []);
        fixture.detectChanges();

        expect(fixture.componentInstance.days().map((d) => d.date)).toEqual(currentWeekDates);
        expectTodayActive(fixture);
        expect(getRequests()).toBe(0);

        const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__expand-toggle');
        toggle.click();
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelectorAll('.today-board__row').length).toBe(0);
        const hints: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.today-board__hint'));
        expect(hints.length).toBe(7);
        for (const hint of hints) expect(hint.textContent).toContain('Nothing scheduled.');
      },
    ],
  ];

  it('resolves to the current week from the summary or from history, with the strip always drawn', () => {
    for (const [, schedule, verify] of cases) {
      TestBed.resetTestingModule();
      verify(createFixtureCountingRequests(schedule));
    }
  });
});

describe('TodayBoardComponent — week navigation', () => {
  it('steps between known weeks with no fetch, asks for a week it does not have, and disables ◀/▶ at the known edges', () => {
    const today = FIXED_TODAY;
    const currentWeekOf = currentWeekStart(today);
    const lastWeekOf = addDaysISO(currentWeekOf, -7);

    // A minimal one-day week — enough to prove which week resolved and, for case (e), which
    // day within it defaulted to selected.
    function weekWithOneItem(weekOf: string): Schedule {
      return {
        weekOf,
        days: [
          {
            date: weekOf,
            weekday: 'Monday',
            label: null,
            units: 1,
            items: [{ lcNumber: 500, title: 'Archived Problem', technique: null,
              startComfort: null, difficulty: null, done: false }],
          },
        ],
      };
    }

    function prevBtnOf(fixture: ReturnType<typeof createFixture>): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.today-board__week-nav-btn[aria-label="Previous week"]');
    }

    // (a) ◀ to a week the summary already carries: no historyRequest.
    TestBed.resetTestingModule();
    let fixture = createFixture(weekWithOneItem(lastWeekOf));
    let requests = 0;
    fixture.componentInstance.historyRequest.subscribe(() => requests++);
    prevBtnOf(fixture).click();
    fixture.detectChanges();
    expect(requests).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Archived Problem');

    // (b) ◀ to a week nobody has yet (no schedule, history not loaded): emits historyRequest
    // exactly once.
    TestBed.resetTestingModule();
    fixture = createFixture(null);
    requests = 0;
    fixture.componentInstance.historyRequest.subscribe(() => requests++);
    prevBtnOf(fixture).click();
    fixture.detectChanges();
    expect(requests).toBe(1);

    // (d) ◀ is disabled once history is ready and the displayed week is the earliest one known.
    TestBed.resetTestingModule();
    fixture = createFixture(null);
    fixture.componentRef.setInput('history', [weekWithOneItem(lastWeekOf)]);
    fixture.detectChanges();
    prevBtnOf(fixture).click();
    fixture.detectChanges();
    expect(prevBtnOf(fixture).disabled).toBe(true);

    // (e) A past week defaults to its first day (today is never in a genuinely past week).
    TestBed.resetTestingModule();
    fixture = createFixture(weekWithOneItem(lastWeekOf));
    prevBtnOf(fixture).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.effectiveDate()).toBe(lastWeekOf);

    // (f) ◀ to a week nobody has yet, then the history fetch it triggered comes back an
    // error (`history` stays null): the week body shows the Retry icon (the strip stays),
    // and Retry re-emits historyRequest.
    TestBed.resetTestingModule();
    fixture = createFixture(null);
    requests = 0;
    fixture.componentInstance.historyRequest.subscribe(() => requests++);
    prevBtnOf(fixture).click();
    fixture.componentRef.setInput('historyStatus', 'error');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.today-board__day-btn').length).toBe(7);

    const retryBtn: HTMLButtonElement = fixture.nativeElement.querySelector('button[aria-label="Retry"]');
    retryBtn.click();
    fixture.detectChanges();
    expect(requests).toBe(2); // the initial ◀ fetch, plus this Retry
  });

  describe('▶ on the current week', () => {
    const currentWeekOf = currentWeekStart(FIXED_TODAY);
    const nextWeekOf = addDaysISO(currentWeekOf, 7);

    function emptyWeekOf(weekOf: string): Schedule {
      return { weekOf, days: [] };
    }

    function nextBtnOf(fixture: ReturnType<typeof createFixture>): HTMLButtonElement {
      return fixture.nativeElement.querySelector('.today-board__week-nav-btn[aria-label="Next week"]');
    }

    const cases: ReadonlyArray<[string, Schedule[] | null, LoadStatus, boolean]> = [
      ['history not loaded, status idle: enabled', null, 'idle', true],
      ['history loaded with no later week: disabled', [emptyWeekOf(addDaysISO(currentWeekOf, -7))], 'ready', false],
      ['history loaded with a later week: enabled', [emptyWeekOf(nextWeekOf)], 'ready', true],
      ['status error, history null, no later week: disabled', null, 'error', false],
    ];

    it('is enabled only while the boundary is unknown or a later week exists', () => {
      for (const [label, history, status, isEnabled] of cases) {
        TestBed.resetTestingModule();
        const fixture = createFixture(emptyWeekOf(currentWeekOf));
        fixture.componentRef.setInput('historyStatus', status);
        fixture.componentRef.setInput('history', history);
        fixture.detectChanges();
        expect(nextBtnOf(fixture).disabled, label).toBe(!isEnabled);
      }
    });

    it('requests history and moves forward 7 days when pressed before history has loaded', () => {
      TestBed.resetTestingModule();
      const fixture = createFixture(emptyWeekOf(currentWeekOf));
      let requests = 0;
      fixture.componentInstance.historyRequest.subscribe(() => requests++);
      nextBtnOf(fixture).click();
      fixture.detectChanges();
      expect(requests).toBe(1);
      expect(fixture.componentInstance.displayedWeekOf()).toBe(nextWeekOf);
    });
  });
});

// ── Trend panel: a small rising-bars icon button (beside ↗) opens an inline
// <app-problem-timeline> beneath the row; the title itself is plain text. ────────────────
describe('TodayBoardComponent — trend panel', () => {
  it("the title is no toggle; the row's history button carries the Comfort-history tooltip/aria-label and toggles the panel (aria-expanded, .today-board__trend, one trend emit); clicking again collapses it with no further emit", () => {
    const fixture = createFixture(makeSchedule());
    const emitted: ScheduleItem[] = [];
    fixture.componentInstance.trend.subscribe((item) => emitted.push(item));

    const titles: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.today-board__title'));
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.every((t) => t.querySelector('button') === null)).toBe(true);

    const btns: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('.today-board__trend-btn'));
    const btn = btns[1]; // Same Tree, lcNumber 100
    expect(btn.getAttribute('title')).toBe('Comfort history');
    expect(btn.getAttribute('aria-label')).toBe('Comfort history for #100');
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    btn.click();
    fixture.detectChanges();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(fixture.nativeElement.querySelector('.today-board__trend')).toBeTruthy();
    expect(emitted.length).toBe(1);

    btn.click();
    fixture.detectChanges();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.nativeElement.querySelector('.today-board__trend')).toBeFalsy();
    expect(emitted.length).toBe(1); // collapsing never re-emits
  });

  it('shows "Loading history…" while details are null (idle/loading)', () => {
    const fixture = createFixture(makeSchedule(), undefined, undefined, null, 'loading', null);

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__trend-btn');
    btn.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today-board__trend')?.textContent).toContain('Loading history…');
  });

  it('shows the error text and a Retry button that re-emits trend when detailsStatus is error', () => {
    const fixture = createFixture(makeSchedule(), undefined, undefined, null, 'error', 'boom went the fetch');
    const emitted: ScheduleItem[] = [];
    fixture.componentInstance.trend.subscribe((item) => emitted.push(item));

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__trend-btn');
    btn.click();
    fixture.detectChanges();
    expect(emitted.length).toBe(1); // the open itself already emits once

    const panel = fixture.nativeElement.querySelector('.today-board__trend')!;
    expect(panel.textContent).toContain('boom went the fetch');
    const retry: HTMLButtonElement = panel.querySelector('button')!;
    retry.click();
    fixture.detectChanges();

    expect(emitted.length).toBe(2);
  });

  it('mounts app-problem-timeline for a ready, matching lcNumber', () => {
    const problem = makeProblemProgress({ lcNumber: 100, title: 'Same Tree' });
    const fixture = createFixture(makeSchedule(), undefined, undefined, [problem], 'ready', null);

    const btns: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__trend-btn'),
    );
    const sameTreeBtn = btns.find((b) => b.getAttribute('aria-label') === 'Comfort history for #100')!;
    sameTreeBtn.click();
    fixture.detectChanges();

    const panel = sameTreeBtn.closest('.today-board__row')!.querySelector('.today-board__trend')!;
    expect(panel.querySelector('app-problem-timeline')).toBeTruthy();
  });

  it('shows a "comfort history · N reps" caption above the chart, using the matched problem\'s rep count', () => {
    const problem = makeProblemProgress({
      lcNumber: 100,
      title: 'Same Tree',
      repDates: ['2026-08-01', '2026-08-15', '2026-09-01'],
    });
    const fixture = createFixture(makeSchedule(), undefined, undefined, [problem], 'ready', null);

    const btns: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__trend-btn'),
    );
    const sameTreeBtn = btns.find((b) => b.getAttribute('aria-label') === 'Comfort history for #100')!;
    sameTreeBtn.click();
    fixture.detectChanges();

    const panel = sameTreeBtn.closest('.today-board__row')!.querySelector('.today-board__trend')!;
    expect(panel.querySelector('.today-board__hint')?.textContent).toBe('comfort history · 3 reps');
  });

  it('shows "No rep history yet" when details are ready but nothing matches the row\'s lcNumber', () => {
    const fixture = createFixture(makeSchedule(), undefined, undefined, [], 'ready', null);

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.today-board__trend-btn');
    btn.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today-board__trend')?.textContent).toContain('No rep history yet');
  });

  it("picks the ProblemProgress whose title matches the row when two entries share the same lcNumber (method variants)", () => {
    const schedule = makeSchedule();
    const item = schedule.days[0].items[1]; // Same Tree, lcNumber 100
    const variantA = makeProblemProgress({ lcNumber: 100, title: 'Same Tree (Recursive)' });
    const variantB = makeProblemProgress({ lcNumber: 100, title: item.title });

    const fixture = createFixture(schedule, undefined, undefined, [variantA, variantB], 'ready', null);

    expect(fixture.componentInstance.problemFor(item)).toBe(variantB);
  });

  it('selecting another day and returning to the original closes an open trend panel', () => {
    const fixture = createFixture(makeWeekSchedule());

    const trendBtns: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__trend-btn'),
    );
    const sameTreeBtn = trendBtns.find((b) => b.getAttribute('aria-label') === 'Comfort history for #100')!;
    sameTreeBtn.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.today-board__trend')).toBeTruthy();

    const todayBtn = fixture.nativeElement.querySelector('.today-board__day-btn--today') as HTMLButtonElement;
    const otherDayBtn = (
      Array.from(fixture.nativeElement.querySelectorAll('.today-board__day-btn')) as HTMLButtonElement[]
    ).find((b) => b !== todayBtn)!;

    otherDayBtn.click();
    fixture.detectChanges();
    todayBtn.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today-board__trend')).toBeFalsy();
  });

  it('opening a second row\'s trend panel closes the first (one open at a time)', () => {
    const fixture = createFixture(makeSchedule());
    const btns: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.today-board__trend-btn'),
    );
    expect(btns.length).toBe(2);

    btns[0].click();
    fixture.detectChanges();
    expect(btns[0].getAttribute('aria-expanded')).toBe('true');

    btns[1].click();
    fixture.detectChanges();
    expect(btns[0].getAttribute('aria-expanded')).toBe('false');
    expect(btns[1].getAttribute('aria-expanded')).toBe('true');
    expect(fixture.nativeElement.querySelectorAll('.today-board__trend').length).toBe(1);
  });

  it('renders no history button for a gate row or a row with a null lcNumber', () => {
    const schedule = makeSchedule();
    schedule.days[0].items = [
      { lcNumber: null, title: 'No-number row', technique: null, startComfort: null,
        difficulty: null, done: false },
      { lcNumber: 226, title: 'Re-ask A', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity' },
      { lcNumber: 211, title: 'Re-ask B', technique: 'Complexity', startComfort: null,
        difficulty: null, done: false, kind: 'complexity' },
    ];

    const fixture = createFixture(schedule);

    expect(fixture.nativeElement.querySelector('.today-board__trend-btn')).toBeFalsy();
    const gateTitle = fixture.nativeElement.querySelector('.today-board__row--gate .today-board__title');
    expect(gateTitle.tagName).toBe('SPAN');
  });
});

// No `core/utils/local-date.spec.ts` file exists yet, so `shortMonthDay` is tested here
// alongside its one caller.
describe('shortMonthDay', () => {
  it('renders a two-digit day unchanged', () => {
    expect(shortMonthDay('2026-10-21')).toBe('Oct 21');
  });

  it('strips a leading zero from a single-digit day', () => {
    expect(shortMonthDay('2026-01-05')).toBe('Jan 5');
  });

  it('returns non-matching input unchanged (fail-visible, not silent)', () => {
    expect(shortMonthDay('not-a-date')).toBe('not-a-date');
    expect(shortMonthDay('')).toBe('');
  });
});

describe('endNoteMeaning', () => {
  it('maps s0 and prov to the same provisional-clean meaning', () => {
    expect(endNoteMeaning('s0')).toBe(endNoteMeaning('prov'));
    expect(endNoteMeaning('prov')).toContain('provisional clean');
  });

  it('maps s1 and s2 to distinct clean-streak meanings', () => {
    expect(endNoteMeaning('s1')).toContain('clean streak 1');
    expect(endNoteMeaning('s2')).toContain('clean streak 2');
    expect(endNoteMeaning('s1')).not.toBe(endNoteMeaning('s2'));
  });

  it('maps dropped to its own meaning', () => {
    expect(endNoteMeaning('dropped')).toContain('dropped from the tracker');
  });

  it('returns null for an unknown or empty note (fail-visible: shown raw by the template)', () => {
    expect(endNoteMeaning('s7')).toBeNull();
    expect(endNoteMeaning('')).toBeNull();
  });

  it('returns null for an inherited Object property name, never the prototype method itself', () => {
    // endNote is external input ("anything else the E cell carried") — a plain object also
    // answers to `toString`/`constructor`/`__proto__`, which a naive lookup would return.
    expect(endNoteMeaning('toString')).toBeNull();
    expect(endNoteMeaning('constructor')).toBeNull();
  });
});

describe('TodayBoardComponent setup CTA', () => {
  it.each<{ name: string; isOwnRepo: boolean; history: Schedule[]; hasLink: boolean }>([
    { name: 'own repo with no schedule and empty history links to /start', isOwnRepo: true, history: [], hasLink: true },
    {
      name: 'own repo with no current schedule but archived weeks has no CTA',
      isOwnRepo: true,
      history: [makeSchedule()],
      hasLink: false,
    },
    {
      name: "someone else's repo with no schedule has no CTA",
      isOwnRepo: false,
      history: [],
      hasLink: false,
    },
  ])('$name', ({ isOwnRepo, history, hasLink }) => {
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [
        provideRouter([]),
        { provide: EngineService, useValue: { status$: () => of(NO_ENGINE_RUN) } },
        { provide: ProgressService, useValue: { refresh: () => undefined, repoRef: signal(null), data: signal(null), pendingStatus: signal('ready') } },
      ],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', null);
    fixture.componentRef.setInput('history', history);
    fixture.componentRef.setInput('isOwnRepo', isOwnRepo);
    fixture.detectChanges();
    const link = fixture.nativeElement.querySelector('a[href="/start"]');
    expect(link !== null).toBe(hasLink);
  });
});

describe('TodayBoardComponent isCurrentWeekMissing', () => {
  it.each<{ name: string; historyStatus: LoadStatus; weekStarts?: string[]; isMissing: boolean }>([
    { name: 'false while the current week loads', historyStatus: 'loading', isMissing: false },
    { name: 'false when its history failed', historyStatus: 'error', isMissing: false },
    { name: 'true when the index confirms a gap', historyStatus: 'idle', weekStarts: [addDaysISO(currentWeekStart(FIXED_TODAY), -7)], isMissing: true },
  ])('$name', ({ historyStatus, weekStarts, isMissing }) => {
    const fixture = createFixture(null);
    fixture.componentRef.setInput('historyStatus', historyStatus);
    if (weekStarts) fixture.componentRef.setInput('weekStarts', weekStarts);
    fixture.detectChanges();
    expect(fixture.componentInstance.isCurrentWeekMissing()).toBe(isMissing);
  });
});

describe('TodayBoardComponent engine menu', () => {
  it.each<{ name: string; isOwnRepo: boolean; count: number }>([
    { name: 'owner has the menu inside the week navigation', isOwnRepo: true, count: 1 },
    { name: 'visitor has neither', isOwnRepo: false, count: 0 },
  ])('$name', ({ isOwnRepo, count }) => {
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [
        provideRouter([]),
        { provide: EngineService, useValue: { status$: () => of(NO_ENGINE_RUN), versions: async () => null } },
        { provide: ProgressService, useValue: { refresh: () => undefined, repoRef: signal(null), data: signal(null), pendingStatus: signal('ready') } },
      ],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', makeSchedule());
    fixture.componentRef.setInput('isOwnRepo', isOwnRepo);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.today-board__week-nav app-engine-menu').length).toBe(count);
  });
});

describe('TodayBoardComponent approve control', () => {
  function createApprovable(isDraft: boolean, isOwnRepo: boolean, approveWeek = async () => true) {
    const refresh = vi.fn();
    // Stands in for EngineService's session-wide record: a successful approve marks the week.
    const approved = signal<ReadonlySet<string>>(new Set());
    const approve = vi.fn(async (_ref: unknown, weekOf: string) => {
      const isApproved = await approveWeek();
      if (isApproved) approved.update((weeks) => new Set(weeks).add(weekOf));
      return isApproved;
    });
    const isWeekApproved = (_ref: unknown, weekOf: string): boolean => approved().has(weekOf);
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [
        provideRouter([]),
        {
          provide: EngineService,
          useValue: { status$: () => of(NO_ENGINE_RUN), versions: async () => null, approveWeek: approve, isWeekApproved },
        },
        {
          provide: ProgressService,
          useValue: { refresh, repoRef: signal(null), data: signal(null), hasSavedToday: signal(false), pendingStatus: signal('ready') },
        },
      ],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', makeSchedule(isDraft ? { isDraft: true } : {}));
    fixture.componentRef.setInput('isOwnRepo', isOwnRepo);
    fixture.componentRef.setInput('repoRef', { owner: 'alice', repo: 'cse-progress', branch: 'main' });
    fixture.detectChanges();
    const button = (): HTMLButtonElement | null =>
      fixture.nativeElement.querySelector('button[aria-label="Approve this week"]');
    return { fixture, button, approve, refresh };
  }

  it.each<{ name: string; isDraft: boolean; isOwnRepo: boolean; isShown: boolean }>([
    { name: 'own repo and draft shows it', isDraft: true, isOwnRepo: true, isShown: true },
    { name: 'own repo and not draft hides it', isDraft: false, isOwnRepo: true, isShown: false },
    { name: 'not own repo and draft hides it', isDraft: true, isOwnRepo: false, isShown: false },
  ])('$name', ({ isDraft, isOwnRepo, isShown }) => {
    const { button } = createApprovable(isDraft, isOwnRepo);
    expect(button() !== null).toBe(isShown);
  });

  it('a click approves once, then hides the control and refreshes', async () => {
    const { fixture, button, approve, refresh } = createApprovable(true, true);
    button()?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(approve).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(button()).toBeNull();
  });

  // The bug: the approval lived on the board, so a tab switch rebuilt it over the still-draft summary
  // (cse-progress regenerates after the approve commit) and the check came back.
  it('a board rebuilt after the approve, over the same stale draft, keeps the control hidden', async () => {
    const { fixture, button } = createApprovable(true, true);
    button()?.click();
    await fixture.whenStable();
    fixture.destroy();

    const rebuilt = TestBed.createComponent(TodayBoardComponent);
    rebuilt.componentRef.setInput('schedule', makeSchedule({ isDraft: true }));
    rebuilt.componentRef.setInput('isOwnRepo', true);
    rebuilt.componentRef.setInput('repoRef', { owner: 'alice', repo: 'cse-progress', branch: 'main' });
    rebuilt.detectChanges();

    expect(rebuilt.nativeElement.querySelector('button[aria-label="Approve this week"]')).toBeNull();
  });

  it('a failed approve keeps the control', async () => {
    const { fixture, button, refresh } = createApprovable(true, true, async () => false);
    button()?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(refresh).not.toHaveBeenCalled();
    expect(button()).not.toBeNull();
  });
});

describe('TodayBoardComponent rebuildWeekOf', () => {
  const untouchedItem: ScheduleItem = { lcNumber: 9999, title: 'Untouched', technique: 'Backtracking', startComfort: '🔴', difficulty: 'Medium', done: false };

  it.each<{
    name: string;
    isDraft: boolean;
    isOwnRepo: boolean;
    hasSavedToday: boolean;
    pendingStatus?: 'ready' | 'failed';
    item: Partial<ScheduleItem>;
    isOffered: boolean;
  }>([
    { name: 'an untouched draft offers its week', isDraft: true, isOwnRepo: true, hasSavedToday: false, item: {}, isOffered: true },
    { name: 'a done item withholds it', isDraft: true, isOwnRepo: true, hasSavedToday: false, item: { done: true }, isOffered: false },
    { name: 'an unrated item withholds it', isDraft: true, isOwnRepo: true, hasSavedToday: false, item: { unrated: true }, isOffered: false },
    { name: 'not a draft withholds it', isDraft: false, isOwnRepo: true, hasSavedToday: false, item: {}, isOffered: false },
    { name: 'not your repo withholds it', isDraft: true, isOwnRepo: false, hasSavedToday: false, item: {}, isOffered: false },
    { name: 'a save today withholds it', isDraft: true, isOwnRepo: true, hasSavedToday: true, item: {}, isOffered: false },
    { name: 'a failed saved-attempt read withholds it', isDraft: true, isOwnRepo: true, hasSavedToday: false, pendingStatus: 'failed', item: {}, isOffered: false },
  ])('$name', ({ isDraft, isOwnRepo, hasSavedToday, pendingStatus = 'ready', item, isOffered }) => {
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [
        provideRouter([]),
        { provide: EngineService, useValue: { status$: () => of(NO_ENGINE_RUN), versions: async () => null } },
        {
          provide: ProgressService,
          useValue: {
            refresh: vi.fn(),
            repoRef: signal(null),
            data: signal(null),
            hasSavedToday: signal(hasSavedToday),
            pendingStatus: signal(pendingStatus),
          },
        },
      ],
    });
    const base = makeSchedule();
    const schedule = makeSchedule({
      ...(isDraft ? { isDraft: true } : {}),
      days: [{ ...base.days[0], items: [{ ...untouchedItem, ...item }] }],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', schedule);
    fixture.componentRef.setInput('isOwnRepo', isOwnRepo);
    fixture.detectChanges();
    const rebuildWeekOf = (fixture.componentInstance as unknown as { rebuildWeekOf(): string | null }).rebuildWeekOf();
    expect(rebuildWeekOf).toBe(isOffered ? schedule.weekOf : null);
  });
});

describe('TodayBoardComponent run-through control', () => {
  function createWithSession(session: { queue: number[]; active: boolean; doneCount: number }, isOwnRepo = true) {
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [
        provideRouter([]),
        { provide: EngineService, useValue: { status$: () => of(NO_ENGINE_RUN), versions: async () => null } },
        { provide: ProgressService, useValue: { refresh: () => undefined, pendingStatus: signal('ready') } },
        {
          provide: TodaySessionService,
          useValue: {
            queue: () => session.queue,
            active: () => session.active,
            doneCount: () => session.doneCount,
            contains: () => false,
            start: () => undefined,
            resume: () => undefined,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', makeWeekSchedule());
    fixture.componentRef.setInput('isOwnRepo', isOwnRepo);
    fixture.detectChanges();
    return fixture;
  }

  const runButton = (fixture: ReturnType<typeof createWithSession>): HTMLButtonElement | null =>
    fixture.nativeElement.querySelector('.today-board__week-nav button[aria-label$=" today"], .today-board__week-nav button[aria-label="Today done"]');

  it.each<{ name: string; queue: number[]; active: boolean; doneCount: number; label: string | null; isDisabled: boolean }>([
    { name: 'play before a run starts', queue: [1, 2], active: false, doneCount: 0, label: 'Start today', isDisabled: false },
    { name: 'resume while a run is active', queue: [1, 2], active: true, doneCount: 1, label: 'Resume today', isDisabled: false },
    { name: 'a disabled check when all are done', queue: [1, 2], active: false, doneCount: 2, label: 'Today done', isDisabled: true },
    { name: 'hidden with an empty queue', queue: [], active: false, doneCount: 0, label: null, isDisabled: false },
  ])('shows $name', ({ queue, active, doneCount, label, isDisabled }) => {
    const button = runButton(createWithSession({ queue, active, doneCount }));
    expect(button?.getAttribute('aria-label') ?? null).toBe(label);
    if (button) expect(button.disabled).toBe(isDisabled);
  });

  it('a run item on today is a button that starts the run at it; the same problem on another day stays a link', () => {
    const startAt = vi.fn();
    TestBed.configureTestingModule({
      imports: [TodayBoardComponent],
      providers: [
        provideRouter([]),
        { provide: EngineService, useValue: { status$: () => of(NO_ENGINE_RUN), versions: async () => null } },
        { provide: ProgressService, useValue: { refresh: () => undefined, pendingStatus: signal('ready') } },
        {
          provide: TodaySessionService,
          useValue: { queue: () => [39], active: () => false, doneCount: () => 0, contains: (n: number) => n === 39, startAt },
        },
      ],
    });
    const base = makeSchedule();
    const item = { lcNumber: 39, title: 'Combination Sum', technique: null, startComfort: null, difficulty: null, done: false };
    const schedule = makeSchedule({
      days: [
        { ...base.days[0], items: [item] },
        { ...base.days[0], date: '2020-01-06', items: [item] },
      ],
    });
    const fixture = TestBed.createComponent(TodayBoardComponent);
    fixture.componentRef.setInput('schedule', schedule);
    fixture.componentRef.setInput('isOwnRepo', true);
    fixture.componentRef.setInput('practiceNumbers', new Set([39]));
    fixture.detectChanges();

    const button: HTMLButtonElement | null = fixture.nativeElement.querySelector('button.problem-title__link');
    expect(button).not.toBeNull();
    button?.click();
    expect(startAt).toHaveBeenCalledWith(39);

    fixture.componentInstance.selectDay('2020-01-06');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button.problem-title__link')).toBeNull();
    expect(fixture.nativeElement.querySelector('a.problem-title__link')?.getAttribute('href')).toBe('/practice/39');
  });

  it('is hidden when the selected day is not today', () => {
    const fixture = createWithSession({ queue: [1], active: false, doneCount: 0 });
    fixture.componentInstance.selectDay('2020-01-06');
    fixture.detectChanges();
    expect(runButton(fixture)).toBeNull();
  });
});
