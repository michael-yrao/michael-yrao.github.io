import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { ProgressPageComponent } from './progress-page.component';
import { ProgressTab } from './progress-derivations';
import { By } from '@angular/platform-browser';
import { AuthService } from '../../../core/auth/auth.service';
import { ProvisionalRepService } from '../../../core/services/provisional-rep.service';
import { ProgressService } from '../../../core/services/progress.service';
import { PracticeService } from '../../../core/services/practice.service';
import { TodayBoardComponent } from '../today-board/today-board.component';
import { TechniqueListComponent } from '../technique-list/technique-list.component';
import { RoadmapCoverageComponent } from '../roadmap-coverage/roadmap-coverage.component';
import { DEMO_REPO, RepoRef } from '../../../core/services/github-file.service';
import { ProgressSummary, ProblemProgress, Comfort, RetiredProblem, Schedule, WorkloadDay } from '../../../core/models/progress.model';
import { FIXED_TODAY, useFixedClock } from '../../../core/clock/testing';
import { addDaysISO, currentWeekStart, shortMonthDay, weekdayShort } from '../../../core/utils/local-date';
import { SOLUTION_LINK_MODE_STORAGE_KEY } from '../solution-link-mode';

// A minimal, valid summary — enough for the 'ready' branch of every tab, including the two
// instant drills (techniques/studyDays ride the summary, no fetch) and the overview-first
// landing's lead tile (schedule rides the summary too). The schedule's matching day uses the
// SAME local-date function the component uses, so "today" always lines up with whatever
// date the test actually runs on. `techniques` mixes a started 'core' entry with two
// not-started entries (one above the intermediate/advanced line, one below) so the honest-
// denominator breadth bar has something real to tier.
function makeSummary(): ProgressSummary {
  return {
    schemaVersion: 1,
    generatedAt: '2026-09-20',
    totals: { problems: 2, reps: 10 },
    pipeline: {
      blank: 0,
      shaky: 0,
      clean: { s0: 0, s1: 0, s2plus: 1, total: 1 },
      graduated: 1,
      retired: 0,
    },
    difficulty: { Easy: 1, Medium: 1, Hard: 0 },
    streak: {
      current: 3,
      longest: 5,
      lastStudyDay: '2026-09-20',
      studyDays: 10,
      freezes: 1,
      freezesLeft: 1,
      freezeMax: 2,
      frozenDays: ['2026-09-19'],
    },
    coverage: { total: 56, started: 40, noGreen: 2, thin: 3, variantGaps: 1 },
    trophyCase: {
      graduated: [{ lcNumber: 206, title: 'Reverse Linked List', difficulty: 'Easy' }],
      retired: [],
    },
    techniques: [
      {
        name: 'Bellman-Ford',
        family: 'advanced_graphs',
        tier: 'core',
        started: true,
        minProblems: 3,
        problemCount: 1,
        plannedTotal: 3,
        problems: [787],
        bestComfort: '🟢',
        hasGreen: true,
        thin: true,
        hasVariantGap: false,
      },
      {
        name: 'Frequency Counting',
        family: 'arrays_and_hash',
        tier: 'core',
        started: true,
        minProblems: 2,
        problemCount: 2,
        problems: [49, 242],
        bestComfort: '🎓',
        hasGreen: true,
        thin: false,
        hasVariantGap: false,
      },
      {
        name: 'Knapsack',
        family: 'dynamic_programming',
        tier: 'dp',
        started: false,
        minProblems: 3,
        problemCount: 0,
        problems: [],
        bestComfort: null,
        hasGreen: false,
        thin: false,
        hasVariantGap: false,
      },
      {
        name: 'Segment Tree Beats',
        family: 'expansion',
        tier: 'tier3',
        started: false,
        minProblems: 3,
        problemCount: 0,
        problems: [],
        bestComfort: null,
        hasGreen: false,
        thin: false,
        hasVariantGap: false,
      },
    ],
    studyDays: ['2026-09-18', '2026-09-19', '2026-09-20'],
    // `weekOf` must be the CURRENT week's Monday: the board now looks a schedule up by its
    // own `weekOf` against the viewer's actual "today" (see TodayBoardComponent's
    // weeksByStart/displayedSchedule) rather than always rendering whatever it's handed, so a
    // stale hardcoded `weekOf` here would silently miss that lookup and fall back to a
    // synthetic empty week instead of this fixture's own day (dated `FIXED_TODAY` below).
    schedule: {
      weekOf: currentWeekStart(FIXED_TODAY),
      days: [
        {
          date: FIXED_TODAY,
          weekday: 'Today',
          label: 'Test day',
          units: 5,
          items: [
            {
              lcNumber: 22,
              title: 'Generate Parentheses',
              technique: 'Backtracking',
              startComfort: '🔴',
              difficulty: 'Medium',
              done: false,
            },
            {
              lcNumber: 100,
              title: 'Same Tree',
              technique: 'Tree-DFS',
              startComfort: '🟢',
              difficulty: 'Easy',
              done: true,
            },
          ],
        },
      ],
    },
    effortCeiling: 8,
    effortFloor: 3,
    probes: {
      total: 8,
      cleanRate: 0.5,
      items: [
        { date: '2026-09-01', lcNumber: 1, title: 'Two Sum', technique: 'Hash Map', result: '🟢' },
        {
          date: '2026-09-08',
          lcNumber: 200,
          title: 'Number of Islands',
          technique: 'Graph-DFS',
          result: '🔴',
        },
      ],
    },
  };
}

// A stub with real signals (so the component's `readonly x = this.progress.x` field
// assignments and template bindings behave exactly as against the real service), but no
// HTTP: loadSummary/loadDetails/refresh are spies that never populate `details` or change
// `detailsStatus`, so the Problems tab's idle branch (and its manual "Explore problems"
// button) stays visible throughout unless a test explicitly flips the stub's signals.
// parseRepo is a pure method (it never touches `this`), so the stub below calls the real
// prototype method instead of reimplementing its parsing rule (a real instance needs an
// injection context for its effect).

function makeProgressServiceStub() {
  return {
    status: signal<'idle' | 'loading' | 'ready' | 'error' | 'empty'>('ready'),
    error: signal<string | null>(null),
    data: signal<ProgressSummary | null>(makeSummary()),
    repoSlug: signal<string | null>('michael-yrao/cse-progress'),
    repoRef: signal<RepoRef | null>(DEMO_REPO),
    refreshing: signal(false),
    pending: signal<ReadonlySet<number>>(new Set()),
    provisional: signal<ReadonlySet<number>>(new Set()),
    refused: signal<ReadonlyMap<number, string>>(new Map()),
    hasSavedToday: signal(false),
    pendingStatus: signal('ready'),
    refreshError: signal<string | null>(null),

    detailsStatus: signal<'idle' | 'loading' | 'ready' | 'error'>('idle'),
    detailsError: signal<string | null>(null),
    detailsRefreshing: signal(false),
    details: signal<ProblemProgress[] | null>(null),
    detailsWorkload: signal<WorkloadDay[] | null>(null),

    history: signal<Schedule[] | null>(null),
    historyStatus: signal<'idle' | 'loading' | 'ready' | 'error'>('idle'),

    loadSummary: vi.fn(),
    loadDetails: vi.fn(),
    loadHistory: vi.fn(),
    refresh: vi.fn(),
    // Delegates to the REAL ProgressService.parseRepo (a pure method — it never touches the
    // HttpClient it's constructed with) rather than reimplementing its parsing rule here, so
    // the repo-picker tests exercise the actual validation the component calls, not a copy
    // of it that could drift out of sync.
    parseRepo: (raw: string | null | undefined) => ProgressService.prototype.parseRepo.call(null, raw),
  };
}

function makeActivatedRouteStub() {
  const paramMap = convertToParamMap({});
  return { queryParamMap: of(paramMap), snapshot: { queryParamMap: paramMap } };
}

// A trivial catch-all route target — every RouterLink this page renders (vizRoute links,
// the problem__status--link badge) needs SOMETHING to resolve to, or a real click on one throws an
// uncaught NG04002 ("cannot match any routes") that Vitest reports as an unhandled error
// even though the assertions themselves still pass.
@Component({ selector: 'app-blank-route-stub', template: '' })
class BlankRouteStubComponent {}

// Round 2 replaced the single "Full breakdown" toggle with a segmented tablist. Every test
// below that touches pipeline/gauges/difficulty/techniques/activity/Explore needs this
// called first to switch off the Overview tab.
function clickTab(
  fixture: { nativeElement: HTMLElement; detectChanges: () => void },
  tab: ProgressTab,
): void {
  const btn: HTMLButtonElement = fixture.nativeElement.querySelector(`#tab-${tab}`)!;
  btn.click();
  fixture.detectChanges();
}

// The technique list is hidden on the Mastery tab until the roadmap card's toggle opens it.
function openTechniqueList(fixture: { nativeElement: HTMLElement; detectChanges: () => void }): void {
  const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.technique-toggle button')!;
  btn.click();
  fixture.detectChanges();
  // The list starts folded; open every group so its rows render.
  const expandAll = fixture.nativeElement.querySelector('.tech-viewbar__toggle-all') as HTMLButtonElement | null;
  // The button flips, and open state persists across specs: click only while it offers "Expand all".
  if (expandAll?.getAttribute('aria-label') === 'Expand all') expandAll.click();
  fixture.detectChanges();
}

// The shared `#problemRowTpl` now renders only in Activity's "Needs attention" list: open it.
// The caller sets `details` (rows due on or before today) and `detailsStatus: 'ready'` first.
function openAttentionRows(fixture: { nativeElement: HTMLElement; detectChanges: () => void }): void {
  clickTab(fixture, 'activity');
  const drill: HTMLButtonElement = fixture.nativeElement.querySelector('.gauge__drill')!;
  drill.click();
  fixture.detectChanges();
}

useFixedClock();

describe('ProgressPageComponent', () => {
  let progress: ReturnType<typeof makeProgressServiceStub>;

  // The Settings-panel test below sets the shared SolutionLinkModeService to 'github' — clear
  // its persisted key after each test so that choice never leaks into a later test's fixture.
  afterEach(() => localStorage.removeItem(SOLUTION_LINK_MODE_STORAGE_KEY));

  beforeEach(() => {
    progress = makeProgressServiceStub();
    TestBed.configureTestingModule({
      imports: [ProgressPageComponent],
      providers: [
        { provide: ProgressService, useValue: progress },
        // The page also loads the practice contract; keep it off the (absent) HttpClient.
        {
          provide: PracticeService,
          useValue: {
            data: signal(null),
            indexNumbers: signal(null),
            ref: signal(null),
            indexRef: signal(null),
            load: vi.fn(),
            loadIndex: vi.fn(),
          },
        },
        { provide: ProvisionalRepService, useValue: { resendPending: vi.fn() } },
        { provide: ActivatedRoute, useValue: makeActivatedRouteStub() },
        // A real (empty) router — RouterLink (vizRoute links) needs a working Router, not
        // just a navigate() stub.
        provideRouter([{ path: '**', component: BlankRouteStubComponent }]),
      ],
    });
  });

  it('renders zero app-problem-timeline elements on the landing (summary-only, no details loaded)', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const timelines = fixture.nativeElement.querySelectorAll('app-problem-timeline');
    expect(timelines.length).toBe(0);
  });

  it('renders no <h1> in the ready state (the nav already says "Progress")', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('h1')).toBeFalsy();
  });

  it('an app-today-board trend emission calls the stubbed loadDetails()', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const title: HTMLButtonElement = fixture.nativeElement.querySelector(
      'app-today-board .today-board__trend-btn',
    );
    expect(title).toBeTruthy();
    title.click();
    fixture.detectChanges();

    expect(progress.loadDetails).toHaveBeenCalled();
  });

  it('loads the summary (not details) on init', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(progress.loadSummary).toHaveBeenCalled();
    expect(progress.loadDetails).not.toHaveBeenCalled();
  });

  // ── Overview-first landing: Today's board is the lead tile; everything else lives in a
  // tab, Overview selected by default. ────────────────────────────────────────────────
  it("renders Today's board on the landing with the correct done count, no details fetch", () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const board = fixture.nativeElement.querySelector('app-today-board');
    expect(board).toBeTruthy();
    expect(board!.textContent).toContain('1 of 2 done');
    expect(board!.textContent).toContain('Generate Parentheses');
    expect(board!.textContent).toContain('Same Tree');
    expect(progress.loadDetails).not.toHaveBeenCalled();
  });

  it('shows only the Overview tab content by default — pipeline/gauges/difficulty live elsewhere', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-segmented-bar')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.gauge')).toBeFalsy();
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);

    const overviewTab: HTMLButtonElement = fixture.nativeElement.querySelector('#tab-overview');
    expect(overviewTab.getAttribute('aria-selected')).toBe('true');
    const masteryTab: HTMLButtonElement = fixture.nativeElement.querySelector('#tab-mastery');
    expect(masteryTab.getAttribute('aria-selected')).toBe('false');
  });

  // ── Overview's growth-area toggle: Schedule for DSA, a coming-soon card otherwise ──
  it('shows the Schedule card for DSA and, after selecting another area, the coming-soon card instead', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today-board-card')).toBeTruthy();
    expect(fixture.nativeElement.textContent).not.toContain('Coming soon');

    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('app-growth-areas .growth-toggle__btn'),
    ) as HTMLButtonElement[];
    const systemDesignBtn = buttons.find((b) => b.textContent?.trim() === 'System Design');
    expect(systemDesignBtn).toBeTruthy();
    systemDesignBtn!.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.today-board-card')).toBeFalsy();
    expect(fixture.nativeElement.textContent).toContain('Coming soon');
  });

  // ── Round 4: the pipeline, difficulty, and breadth bars all render through the ONE
  // shared <app-segmented-bar> component instead of three bespoke markups. Round 5: the
  // breadth bar and the technique list now live in the SAME Mastery tab as the pipeline —
  // three bars total, pipeline+difficulty sharing one card, breadth in its own. ──────────
  it('difficulty mix is folded into the Mastery pipeline card, sharing the segmented-bar component', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');

    const bars = fixture.nativeElement.querySelectorAll('app-segmented-bar');
    expect(bars.length).toBe(2); // pipeline + difficulty (same card)
    const pipelineCard = bars[0].closest('.card');
    expect(pipelineCard).toBeTruthy();
    expect(pipelineCard!.contains(bars[1])).toBe(true);
    // No separate "Difficulty mix" h2 card heading — only the inline h3 inside the pipeline card.
    const h2s = Array.from(fixture.nativeElement.querySelectorAll('h2')) as HTMLElement[];
    expect(h2s.some((h) => h.textContent === 'Difficulty mix')).toBe(false);
  });

  it('Mastery (with the technique list folded in) and Activity tabs reveal their content on selection', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    clickTab(fixture, 'mastery');
    expect(fixture.nativeElement.querySelector('app-segmented-bar')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-roadmap-coverage')).toBeTruthy();

    clickTab(fixture, 'activity');
    expect(fixture.nativeElement.querySelector('app-streak-calendar')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.gauge')).toBeTruthy();
  });

  it('orders the Activity tab as calendar, then gauge', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    const panel = fixture.nativeElement.querySelector('#panel-activity')!;
    const order = ['app-streak-calendar', '.gauge'];
    const indices = order.map((sel) =>
      Array.from(panel.querySelectorAll('*')).findIndex((el) => (el as HTMLElement).matches(sel)),
    );
    expect(indices.every((i) => i >= 0)).toBe(true);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it('renders the hero streak with no freeze mark for an old-shape streak (restDayAllowance, no freeze fields)', () => {
    const { freezes, freezesLeft, freezeMax, frozenDays, ...rest } = makeSummary().streak;
    progress.data.set({ ...makeSummary(), streak: { ...rest, restDayAllowance: 1 } });
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.hero__num').textContent).toContain(String(rest.current));
    expect(fixture.nativeElement.querySelector('.hero__freezes')).toBeNull();
  });

  it('renders the Workload card on the Activity tab when the summary carries workload, first and before the calendar', () => {
    progress.data.set({
      ...makeSummary(),
      workload: [{ date: '2026-09-20', planned: 6, done: 5, built: 6, partial: false }],
    });
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    const panel = fixture.nativeElement.querySelector('#panel-activity')!;
    const headings = Array.from(panel.querySelectorAll('h2')) as HTMLElement[];
    expect(headings.some((h) => h.textContent === 'Workload')).toBe(true);
    expect(fixture.nativeElement.querySelector('app-workload-chart')).toBeTruthy();

    const firstCardHeading = panel.querySelector('.card h2') as HTMLElement;
    expect(firstCardHeading.textContent).toBe('Workload');
    const workloadIndex = headings.findIndex((h) => h.textContent === 'Workload');
    const calendarIndex = headings.findIndex((h) => h.textContent === 'Study-day calendar');
    expect(calendarIndex).toBeGreaterThan(workloadIndex);
  });

  it('omits the Workload card on the Activity tab when the summary carries no workload', () => {
    // makeSummary() carries no `workload` field at all — the same "an older contract
    // predating it still renders identically" case the model's own doc comment describes.
    progress.data.set(makeSummary());
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    const headings = Array.from(fixture.nativeElement.querySelectorAll('#panel-activity h2')) as HTMLElement[];
    expect(headings.some((h) => h.textContent === 'Workload')).toBe(false);
    expect(fixture.nativeElement.querySelector('app-workload-chart')).toBeFalsy();
  });

  it('switching to the Activity tab fetches details automatically', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    clickTab(fixture, 'activity');

    expect(progress.loadDetails).toHaveBeenCalled();
  });

  it('mounts exactly one timeline once a row is expanded', () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);

    const row: HTMLButtonElement = fixture.nativeElement.querySelector('.problem__row');
    row.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(1);
  });

  // ── Round 5: .problem__row is a role="button" div (an <a> can't nest inside a real
  // <button>), so its Enter/Space keyboard activation is hand-rolled and needs its own
  // regression coverage — a native <button> wouldn't need this. ──────────────────────
  it('expands and collapses on Enter and Space, same as a native button would', () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const row: HTMLElement = fixture.nativeElement.querySelector('.problem__row');
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);

    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(1);

    row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);
  });

  it('an Enter keydown on the problem__status link does not expand the row (stopPropagation)', () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const glyph: HTMLAnchorElement = fixture.nativeElement.querySelector('.problem__status--link');
    expect(glyph).toBeTruthy();
    glyph.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);
  });

  it('clicking the problem__status link inside the row does not toggle the row (stopPropagation)', () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const glyph: HTMLAnchorElement = fixture.nativeElement.querySelector('.problem__status--link');
    expect(glyph).toBeTruthy();
    glyph.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);
  });

  it("a Problems row's textContent never contains the technique category (recognition-gate spoiler)", () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const row: HTMLElement = fixture.nativeElement.querySelector('.problem__row');
    expect(row.textContent).not.toContain('linked-list');
  });

  it('a Problems row renders the LC number with a leading #', () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const row: HTMLElement = fixture.nativeElement.querySelector('.problem__row');
    expect(row.querySelector('.problem__num')!.textContent).toContain('#206');
  });

  it('the title arrow lives inside the row and does not toggle it on click (stopPropagation)', () => {
    const problem: ProblemProgress = {
      lcNumber: 206,
      title: 'Reverse Linked List',
      url: 'https://leetcode.com/problems/reverse-linked-list/',
      difficulty: 'Easy',
      category: 'linked-list',
      comfort: '🎓',
      level: 3,
      streak: 3,
      nextReview: '2026-10-01',
      repDates: ['2026-09-01'],
      timeline: [{ date: '2026-09-01', comfort: '🎓', level: 3 }],
    };
    progress.detailsStatus.set('ready');
    progress.details.set([problem]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const row: HTMLElement = fixture.nativeElement.querySelector('.problem__row');
    const link: HTMLAnchorElement = row.querySelector('.problem-title__arrow')!;
    expect(link).toBeTruthy();
    expect(row.contains(link)).toBe(true);

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);
  });

  // The `src` link — the learner's own solution file (progress.json's additive `file`) on GitHub.
  function problemWithFile(file: string | null | undefined, comfort: Comfort = '🔴'): ProblemProgress {
    return {
      lcNumber: 39,
      title: 'Combination Sum',
      url: 'https://leetcode.com/problems/combination-sum/',
      difficulty: 'Medium',
      category: 'backtracking',
      comfort,
      level: 0,
      streak: 0,
      nextReview: '2026-09-26',
      repDates: ['2026-09-23'],
      timeline: [{ date: '2026-09-23', comfort, level: 0 }],
      ...(file === undefined ? {} : { file }),
    };
  }

  it('renders the status badge as a GitHub solution-file link (always ○, no comfort encoding) when the row has no walkthrough route, in the ACTIVE repo/branch (not the gold standard)', () => {
    progress.repoRef.set({ owner: 'someone', repo: 'their-log', branch: 'dev' });
    progress.detailsStatus.set('ready');
    progress.details.set([
      problemWithFile('dsa/leetcode/backtracking/39_combination_sum.py', '🔴'),
      { ...problemWithFile('dsa/leetcode/backtracking/40_combination_sum_ii.py', '🎓'), lcNumber: 40, title: 'Combination Sum II' },
    ]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const rows = Array.from(fixture.nativeElement.querySelectorAll('.problem__row')) as HTMLElement[];
    const row39 = rows.find((r) => r.querySelector('.problem__num')?.textContent?.trim() === '#39')!;
    const row40 = rows.find((r) => r.querySelector('.problem__num')?.textContent?.trim() === '#40')!;

    const src39: HTMLAnchorElement = row39.querySelector('.problem__status--github')!;
    expect(src39).toBeTruthy();
    expect(src39.textContent?.trim()).toBe('○'); // 🔴 — no comfort encoding
    expect(src39.getAttribute('href')).toBe(
      'https://github.com/someone/their-log/blob/dev/dsa/leetcode/backtracking/39_combination_sum.py',
    );
    expect(src39.getAttribute('aria-label')).toBe('Solution source for #39 on GitHub');
    // Never labelled "Visualize"/"View solution" — it's a personal practice file, not a walkthrough.
    expect(src39.getAttribute('title')).toBe('Solution on GitHub');

    const src40: HTMLAnchorElement = row40.querySelector('.problem__status--github')!;
    expect(src40.textContent?.trim()).toBe('○'); // 🎓 — still ○, no comfort encoding
    expect(src40.getAttribute('aria-label')).toBe('Solution source for #40 on GitHub');

    // Clicking it opens GitHub, never the timeline (stopPropagation, same as ↗).
    src39.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(row39.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);
  });

  it('renders no GitHub status-badge link (plain spacer) when the contract has no file for the row (null) or predates the field (undefined), but keeps the title arrow', () => {
    progress.repoRef.set({ owner: 'someone', repo: 'their-log', branch: 'dev' });
    progress.detailsStatus.set('ready');
    progress.details.set([
      problemWithFile(null),
      { ...problemWithFile(undefined), lcNumber: 40, title: 'Combination Sum II' },
    ]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    expect(fixture.nativeElement.querySelectorAll('.problem__row').length).toBe(2);
    expect(fixture.nativeElement.querySelectorAll('.problem__status--github').length).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('.problem__status--spacer').length).toBe(2);
    // ...and the LeetCode link is unaffected.
    expect(fixture.nativeElement.querySelectorAll('.problem-title__arrow').length).toBe(2);
  });

  it('keeps the `</>` walkthrough link (never the GitHub fallback) for a row with a registered viz route, even with a `file` and a repo ref', () => {
    progress.repoRef.set({ owner: 'someone', repo: 'their-log', branch: 'dev' });
    progress.detailsStatus.set('ready');
    // lcNumber 206 (Reverse Linked List) has a real registered viz route.
    progress.details.set([
      { ...problemWithFile('dsa/leetcode/linked-list/206_reverse_linked_list.py'), lcNumber: 206, title: 'Reverse Linked List' },
    ]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const row: HTMLElement = fixture.nativeElement.querySelector('.problem__row');
    const badge: HTMLAnchorElement = row.querySelector('.problem__status--link')!;
    expect(badge).toBeTruthy();
    expect(badge.textContent).toContain('</>');
    expect(row.querySelector('.problem__status--github')).toBeFalsy();
  });

  // ── The header's ⚙ Settings panel — the ONE Solution Links mode, shared by every problem
  // list on the page (SolutionLinkModeService). ──────────────────────────────────────────
  it('opening Settings and choosing GitHub renders the GitHub link instead of the walkthrough link for a Problems-tab row with a registered route, a file, and a repo ref', () => {
    progress.repoRef.set({ owner: 'someone', repo: 'their-log', branch: 'dev' });
    progress.detailsStatus.set('ready');
    // lcNumber 206 (Reverse Linked List) has a real registered viz route.
    progress.details.set([
      { ...problemWithFile('dsa/leetcode/linked-list/206_reverse_linked_list.py'), lcNumber: 206, title: 'Reverse Linked List' },
    ]);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    openAttentionRows(fixture);

    const settingsBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.settings-menu__btn');
    settingsBtn.click();
    fixture.detectChanges();

    const githubOption = Array.from(
      fixture.nativeElement.querySelectorAll('.settings-menu__option'),
    ).find((b) => (b as HTMLElement).textContent?.trim() === 'GitHub') as HTMLButtonElement;
    githubOption.click();
    fixture.detectChanges();

    const row: HTMLElement = fixture.nativeElement.querySelector('.problem__row');
    const badge: HTMLAnchorElement = row.querySelector('.problem__status--github')!;
    expect(badge).toBeTruthy();
    expect(badge.textContent?.trim()).toBe('○');
    expect(row.textContent).not.toContain('</>');
  });

  it('passes the active repo ref down to <app-today-board> so board rows can build their own status-badge links', () => {
    const ref = { owner: 'someone', repo: 'their-log', branch: 'dev' };
    progress.repoRef.set(ref);
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const board = fixture.debugElement.query(By.directive(TodayBoardComponent));
    expect(board).toBeTruthy();
    expect((board.componentInstance as TodayBoardComponent).repoRef()).toEqual(ref);
  });

  it('passes the active repo ref down to <app-technique-list> so its rows can build their own GitHub fallback links', () => {
    const ref = { owner: 'someone', repo: 'their-log', branch: 'dev' };
    progress.repoRef.set(ref);
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');
    openTechniqueList(fixture);

    const list = fixture.debugElement.query(By.directive(TechniqueListComponent));
    expect(list).toBeTruthy();
    expect((list.componentInstance as TechniqueListComponent).repoRef()).toEqual(ref);
  });

  // ── Mastery tab (round 5 — folded in from the removed Techniques tab): the technique
  // list + the honest, tiered denominator live alongside the pipeline. ────────────────
  it('renders the technique list on the Mastery tab, with no details fetch', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');
    openTechniqueList(fixture);

    expect(fixture.nativeElement.querySelectorAll('app-technique-list').length).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Bellman-Ford');
    expect(progress.loadDetails).not.toHaveBeenCalled();
  });

  it('renders the roadmap coverage card on the Mastery tab with the fixture\'s level rows', () => {
    // Fixture: 2 started 'core', 1 not-started 'dp' (Intermediate), 1 not-started 'tier3' (Advanced).
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');

    const card = fixture.debugElement.query(By.directive(RoadmapCoverageComponent));
    expect(card).toBeTruthy();
    expect((card.componentInstance as RoadmapCoverageComponent).rows()).toEqual([
      {
        key: 'core',
        label: 'Core',
        started: 2,
        total: 2,
        tiles: [
          { name: 'Bellman-Ford', started: true },
          { name: 'Frequency Counting', started: true },
        ],
      },
      { key: 'intermediate', label: 'Intermediate', started: 0, total: 1, tiles: [{ name: 'Knapsack', started: false }] },
      { key: 'advanced', label: 'Advanced', started: 0, total: 1, tiles: [{ name: 'Segment Tree Beats', started: false }] },
    ]);
  });

  it('the pipeline bar carries an axis; the difficulty bar is the same bar without one', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');

    const bars = fixture.nativeElement.querySelectorAll('app-segmented-bar');
    const [pipelineBar, difficultyBar] = Array.from(bars) as HTMLElement[];

    expect(pipelineBar.querySelector('.segbar__axis')).toBeTruthy();
    expect(difficultyBar.querySelector('.segbar__axis')).toBeFalsy();
    expect(difficultyBar.querySelector('.segbar__legend')).toBeTruthy();
  });

  it('the technique list is hidden until the roadmap card reveals it (toggle or tile), and shown when there is no roadmap card', () => {
    Element.prototype.scrollIntoView = vi.fn(); // jsdom has no layout
    const open = (fixture: ComponentFixture<ProgressPageComponent>): void => {
      clickTab(fixture, 'mastery');
    };
    const toggle = (fixture: ComponentFixture<ProgressPageComponent>) =>
      fixture.nativeElement.querySelector(
        '.technique-toggle button[aria-controls="technique-list-card"]',
      ) as HTMLButtonElement | null;
    const labelOf = (fixture: ComponentFixture<ProgressPageComponent>) =>
      toggle(fixture)?.getAttribute('aria-label');
    const listOf = (fixture: ComponentFixture<ProgressPageComponent>) =>
      fixture.debugElement.query(By.directive(TechniqueListComponent));

    // default: closed
    let fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    open(fixture);
    expect(listOf(fixture)).toBeFalsy();
    expect(labelOf(fixture)).toBe('Show techniques');
    expect(toggle(fixture)?.getAttribute('aria-expanded')).toBe('false');

    // toggle click: open
    toggle(fixture)!.click();
    fixture.detectChanges();
    expect(listOf(fixture)).toBeTruthy();
    expect(labelOf(fixture)).toBe('Hide techniques');
    expect(toggle(fixture)?.getAttribute('aria-expanded')).toBe('true');

    // tile select while closed: list shown with focus set
    fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    open(fixture);
    (fixture.nativeElement.querySelector('app-roadmap-coverage .roadmap__tile') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(listOf(fixture)).toBeTruthy();
    expect((listOf(fixture).componentInstance as TechniqueListComponent).focus()?.name).toBe('Bellman-Ford');

    // no roadmap levels: list shown, no toggle
    progress.data.set({ ...makeSummary(), techniques: [] });
    fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    open(fixture);
    expect(listOf(fixture)).toBeTruthy();
    expect(toggle(fixture)).toBeNull();
  });

  it('the streak calendar is not present until the Activity tab is opened', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('app-streak-calendar').length).toBe(0);

    clickTab(fixture, 'activity');

    expect(fixture.nativeElement.querySelectorAll('app-streak-calendar').length).toBe(1);
  });

  // ── The heavy drills (pipeline / difficulty) open the Practice list; the on-schedule drill
  // expands inline. ───────────────────────────────────────────────────────────────────
  it("clicking a pipeline tier opens the Practice list on the viewer's own rows, keeping ?repo=", () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');

    const seg: HTMLButtonElement = fixture.nativeElement.querySelector('.segbar__seg.seg-grad');
    expect(seg).toBeTruthy();
    seg.click();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(
      ['/practice'],
      expect.objectContaining({ queryParams: { difficulty: null, comfort: 'graduated', mine: 1 },
        queryParamsHandling: 'merge' }),
    );
  });

  it('clicking "Needs attention" fetches details and expands the list inline, without switching tabs', () => {
    const overdue: ProblemProgress = {
      ...problemWithFile(undefined),
      lcNumber: 39,
      nextReview: addDaysISO(FIXED_TODAY, -1),
    };
    const notYetDue: ProblemProgress = {
      ...problemWithFile(undefined),
      lcNumber: 40,
      title: 'Combination Sum II',
      nextReview: addDaysISO(FIXED_TODAY, 1),
    };
    // The rows are loaded, so the drill renders and the gauge counts from them.
    progress.details.set([overdue, notYetDue]);
    progress.detailsStatus.set('ready');
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    const attentionBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.gauge__drill');
    expect(attentionBtn).toBeTruthy();
    progress.loadDetails.mockClear();
    attentionBtn.click();
    fixture.detectChanges();

    expect(attentionBtn.getAttribute('aria-expanded')).toBe('true');
    // Stays on Activity — no more jump to the Problems tab.
    expect(fixture.nativeElement.querySelector('#tab-activity').getAttribute('aria-selected')).toBe(
      'true',
    );
    const attentionList = fixture.nativeElement.querySelector('.gauge__attention')!;
    const rows = attentionList.querySelectorAll('.problem');
    expect(rows.length).toBe(1);
    expect(attentionList.textContent).toContain('1d overdue');

    // The gauge counts from the SAME loaded rows with the SAME local `today` the list uses.
    const gaugeSub = fixture.nativeElement.querySelector('.gauge .card__sub');
    expect(gaugeSub?.textContent).toContain('1 overdue · 0 due today · 2 active');
    expect(attentionBtn.textContent).toContain('Needs attention (1)');
    expect(fixture.nativeElement.querySelector('.gauge__big')?.textContent).toContain('50%');

    // Clicking again collapses it.
    attentionBtn.click();
    fixture.detectChanges();
    expect(attentionBtn.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.nativeElement.querySelector('.gauge__attention')).toBeFalsy();
  });

  it('hides the "Needs attention" drill when nothing is overdue or due', () => {
    progress.details.set([
      { ...problemWithFile(undefined), lcNumber: 40, nextReview: addDaysISO(FIXED_TODAY, 1) },
    ]);
    progress.detailsStatus.set('ready');
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    expect(fixture.nativeElement.querySelector('.gauge__drill')).toBeFalsy();
  });

  // Bug fix: the gauge read the generation-time snapshot until the rows loaded.
  it('shows the gauge as unknown, with no counts line, until the rows load', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    expect(fixture.nativeElement.querySelector('.gauge__big').textContent.trim()).toBe('—');
    expect(fixture.nativeElement.querySelector('.gauge .card__sub')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('.gauge__drill')).toBeFalsy();
  });

  // The warn threshold comes from the contract's `onScheduleTarget` (a fraction), else 90.
  it.each([
    { name: 'a target of 0.8 does not warn at 85%', target: 0.8, isWarned: false },
    { name: 'no target falls back to 90 and warns at 85%', target: undefined, isWarned: true },
  ])('$name', ({ target, isWarned }) => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      ...problemWithFile(undefined),
      lcNumber: 100 + i,
      nextReview: i < 3 ? addDaysISO(FIXED_TODAY, -1) : addDaysISO(FIXED_TODAY, 5),
    }));
    progress.data.set({ ...makeSummary(), onScheduleTarget: target });
    progress.details.set(rows);
    progress.detailsStatus.set('ready');
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'activity');

    const big = fixture.nativeElement.querySelector('.gauge__big');
    expect(big.textContent.trim()).toBe('85%');
    expect(big.classList.contains('gauge__warn')).toBe(isWarned);
  });

  it('never renders the summary warnings', () => {
    progress.data.set({ ...makeSummary(), warnings: ['a partial input'] });
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.progress__warn')).toBeFalsy();
  });

  // Bug fix: the calendar read a bare date and the gauge a midnight-based one,
  // while the board read the session date, so 00:00-05:00 split one page across two days.
  describe('every "today" on the page names the session date', () => {
    afterEach(() => vi.useRealTimers());

    const cases: { name: string; now: Date; session: string }[] = [
      { name: '02:00 is still the previous day', now: new Date(2026, 9, 26, 2, 0), session: '2026-10-25' },
      { name: '06:00 is the new day', now: new Date(2026, 9, 26, 6, 0), session: '2026-10-26' },
    ];

    it.each(cases)('$name', ({ now, session }) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(now);
      const day = (date: string) => ({ date, weekday: weekdayShort(date), label: 'Day', units: 1, items: [] });
      progress.data.set({
        ...makeSummary(),
        schedule: {
          weekOf: currentWeekStart(session),
          days: [day(addDaysISO(session, -1)), day(session), day(addDaysISO(session, 1))],
        },
      });
      progress.details.set([
        { ...problemWithFile(undefined), lcNumber: 39, nextReview: session },
        { ...problemWithFile(undefined), lcNumber: 40, title: 'Combination Sum II', nextReview: addDaysISO(session, 1) },
      ]);
      progress.detailsStatus.set('ready');
      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();

      const todayButton = fixture.nativeElement.querySelector('.today-board__day-btn--today');
      expect(todayButton.textContent.trim()).toBe(`${weekdayShort(session)} ${session.slice(8, 10)}`);

      openAttentionRows(fixture);
      const calendarToday = fixture.nativeElement.querySelector('.streak-cal__cell--today');
      expect(calendarToday.getAttribute('title')).toContain(`${shortMonthDay(session)}, ${session.slice(0, 4)}`);
      expect(fixture.nativeElement.querySelector('.gauge .card__sub').textContent).toContain(
        '0 overdue · 1 due today · 2 active',
      );
      const rows = fixture.nativeElement.querySelectorAll('.gauge__attention .problem');
      expect(rows.length).toBe(1);
      expect(rows[0].textContent).toContain('due today');
    });
  });

  it('clicking a difficulty count opens the Practice list on the viewer\'s rows of that difficulty', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');

    const diffBtn: HTMLButtonElement = fixture.nativeElement.querySelector(
      '.difficulty-inline .segbar__legend-btn',
    );
    expect(diffBtn).toBeTruthy();
    diffBtn.click();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(
      ['/practice'],
      expect.objectContaining({ queryParams: { difficulty: 'Easy', comfort: null, mine: 1 },
        queryParamsHandling: 'merge' }),
    );
  });

  // ── 🏆 Retired drills like every other tier: the Practice list merges the summary's retired
  // list in as 🏆 rows. Without a list (older contract) the segment is an inert, non-button span. ──
  const retiredCases: { name: string; retired: RetiredProblem[]; expectedComfort: string | null }[] = [
    {
      name: 'a retired list: clicking Retired opens the Practice list on the 🏆 rows',
      retired: [{ lcNumber: 56, title: 'Merge Intervals', retiredOn: '2026-04-17' }],
      expectedComfort: 'retired',
    },
    { name: 'no retired list: Retired is not a button', retired: [], expectedComfort: null },
  ];

  it.each(retiredCases)('$name', ({ retired, expectedComfort }) => {
    progress.data.set({
      ...makeSummary(),
      pipeline: { ...makeSummary().pipeline, retired: 2 },
      trophyCase: { graduated: [], retired },
    });

    const fixture = TestBed.createComponent(ProgressPageComponent);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');

    const retiredSeg: HTMLElement = fixture.nativeElement.querySelector('.segbar__seg.seg-retired');
    expect(retiredSeg).toBeTruthy();

    if (expectedComfort === null) {
      expect(retiredSeg.tagName).not.toBe('BUTTON');
      return;
    }

    retiredSeg.click();
    fixture.detectChanges();

    expect(navigate).toHaveBeenCalledWith(
      ['/practice'],
      expect.objectContaining({ queryParams: { difficulty: null, comfort: expectedComfort, mine: 1 } }),
    );
  });

  // ── Keyboard nav: the tablist is a real roving-tabindex control ─────────────────────
  it('ArrowRight on the active tab moves selection to the next tab', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const overviewTab: HTMLButtonElement = fixture.nativeElement.querySelector('#tab-overview');
    overviewTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#tab-mastery').getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('ArrowLeft on the first tab wraps to the last tab (Activity, round 5)', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const overviewTab: HTMLButtonElement = fixture.nativeElement.querySelector('#tab-overview');
    overviewTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#tab-activity').getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  // ── Exactly 3 tabs — Techniques folded into Mastery; Problems and Recognition re-homed ──
  it('renders exactly 3 tabs in a fixed order', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const tabs = fixture.nativeElement.querySelectorAll('[role="tab"]');
    expect(Array.from(tabs).map((t) => (t as HTMLElement).id)).toEqual([
      'tab-overview',
      'tab-mastery',
      'tab-activity',
    ]);
  });

  // ── Round 3: technique minProblems + click-to-expand-problems wiring (round 5: now on
  // the Mastery tab) ───────────────────────────────────────────────────────────────────
  it("shows each technique's done/planned ratio on the Mastery tab (explicit plannedTotal, and the problemCount-only fallback)", () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');
    openTechniqueList(fixture);

    const ratios = Array.from(fixture.nativeElement.querySelectorAll('.tech-row__ratio')).map(
      (el) => (el as HTMLElement).textContent,
    );
    // Bellman-Ford: problemCount 1, explicit plannedTotal 3 -> 1/3.
    expect(ratios).toContain('1/3');
    // Frequency Counting: problemCount 2, no plannedTotal/planned -> falls back to
    // problemCount alone (older-contract fallback), coincidentally still 2/2.
    expect(ratios).toContain('2/2');
  });

  it('expanding a technique row calls onTechniqueExpand, which fetches details via loadDetails()', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();
    clickTab(fixture, 'mastery');
    openTechniqueList(fixture);

    const row: HTMLButtonElement = fixture.nativeElement.querySelector('.tech-row__toggle');
    expect(row).toBeTruthy();
    row.click();
    fixture.detectChanges();

    expect(progress.loadDetails).toHaveBeenCalled();
  });

  // ── Round 5: loading state is a skeleton, not text ──────────────────────────────────
  it('shows a skeleton (2 tiles + 1 card) while loading, not the text "Loading progress…"', () => {
    progress.status.set('loading');
    progress.data.set(null);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Loading progress…');
    expect(fixture.nativeElement.querySelectorAll('.skeleton__tile').length).toBe(2);
    expect(fixture.nativeElement.querySelectorAll('.skeleton__card').length).toBe(1);
  });

  it('owner: renders the empty-state card, not the error panel, when the repo is fresh', () => {
    TestBed.inject(AuthService).session.set({
      token: 't',
      login: DEMO_REPO.owner,
      expiresAt: null,
      refreshToken: null,
      refreshExpiresAt: null,
    });
    progress.status.set('empty');
    progress.data.set(null);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Your repo is ready. Answer four questions');
    expect(fixture.nativeElement.querySelector('.progress__error')).toBeFalsy();
  });

  it("signed out: an empty repo reads as private or missing, with no setup link", () => {
    progress.status.set('empty');
    progress.data.set(null);

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("This board is private or doesn't exist.");
    expect(fixture.nativeElement.textContent).not.toContain('Set up my track');
  });

  // ── Round 5: the generated-at line moved into the Refresh button ───────────────────
  it('removes the standalone "Generated" line', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.progress__gen')).toBeFalsy();
    expect(fixture.nativeElement.textContent).not.toContain('Generated 2026-09-20');
  });

  it('shows a visible "as of <date>" label beside the Refresh button, not just in its title', () => {
    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    const asOf = fixture.nativeElement.querySelector('.progress__asof');
    expect(asOf).toBeTruthy();
    expect(asOf!.textContent).toContain('as of 2026-09-20'); // makeSummary()'s generatedAt
  });

  describe('access link for an own repo the App cannot see', () => {
    const OWN_SLUG = 'ada/cse-progress';
    const cases = [
      { name: 'own repo loaded and unlisted', slug: OWN_SLUG, status: 'ready', listed: ['ada/other'], access: true, choose: false },
      { name: 'own repo listed, any case', slug: OWN_SLUG, status: 'ready', listed: ['Ada/CSE-Progress'], access: false, choose: false },
      { name: 'someone else repo unlisted', slug: 'bob/cse-progress', status: 'ready', listed: ['ada/other'], access: false, choose: false },
      { name: 'no repos and own repo not loaded', slug: OWN_SLUG, status: 'error', listed: [], access: false, choose: true },
    ];

    it.each(cases)('$name', async ({ slug, status, listed, access, choose }) => {
      const auth = TestBed.inject(AuthService);
      auth.session.set({ token: 't', login: 'ada', expiresAt: null, refreshToken: null, refreshExpiresAt: null });
      vi.spyOn(auth, 'repos').mockResolvedValue(listed);
      const [owner, repo] = slug.split('/');
      progress.repoSlug.set(slug);
      progress.repoRef.set({ ...DEMO_REPO, owner, repo });
      progress.status.set(status as 'ready' | 'error');
      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const link = fixture.nativeElement.querySelector('.progress__access') as HTMLAnchorElement | null;
      expect(link !== null).toBe(access);
      if (link) {
        expect(link.textContent).toContain(`Allow Progressive Overflow to save to ${slug}`);
        expect(link.getAttribute('href')).toBe(auth.installUrl);
      }
      const chooseText = 'Choose what to study to get your own repo';
      expect((fixture.nativeElement.textContent as string).includes(chooseText)).toBe(choose);
    });
  });

  // ── Round 6: header "change" control + inline repo picker ──────────────────────────
  describe('default-repo notice + repo picker', () => {
    it('renders neither the removed default-repo notice nor a "Get the coach" link anywhere', () => {
      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.progress__notice')).toBeFalsy();
      expect(fixture.nativeElement.querySelector('a[href="/coach"]')).toBeFalsy();
    });

    it('the header "change" control reveals the picker, and a second click hides it', () => {
      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.progress__picker-row')).toBeFalsy();

      const change: HTMLButtonElement =
        fixture.nativeElement.querySelector('.progress__repo-change');
      expect(change).toBeTruthy();
      change.click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.progress__picker-row')).toBeTruthy();

      change.click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.progress__picker-row')).toBeFalsy();
    });

    it('the "change" control is absent while the page is in the error state', () => {
      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.progress__repo-change')).toBeTruthy();

      progress.status.set('error');
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.progress__repo-change')).toBeFalsy();
    });

    it('submitting a valid "owner/name" navigates with the repo queryParam', () => {
      const fixture = TestBed.createComponent(ProgressPageComponent);
      const router = TestBed.inject(Router);
      const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      fixture.detectChanges();

      const change: HTMLButtonElement =
        fixture.nativeElement.querySelector('.progress__repo-change');
      change.click();
      fixture.detectChanges();

      const input: HTMLInputElement = fixture.nativeElement.querySelector('.repo-picker__input');
      input.value = 'someone/else';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const form: HTMLFormElement = fixture.nativeElement.querySelector('.repo-picker');
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();

      expect(navigateSpy).toHaveBeenCalledWith(
        [],
        expect.objectContaining({ queryParams: { repo: 'someone/else' } }),
      );
      expect(fixture.nativeElement.querySelector('.progress__hint')).toBeFalsy();
      // A successful submit also closes the picker it was opened from.
      expect(fixture.nativeElement.querySelector('.progress__picker-row')).toBeFalsy();
    });

    it('a malformed ?repo= renders the error state AND the repo picker (not just the hint)', () => {
      progress.status.set('error');
      progress.error.set("'nope' isn't a repo slug — use owner/name or owner/name@branch.");
      progress.data.set(null);
      progress.repoSlug.set(null);
      TestBed.overrideProvider(ActivatedRoute, {
        useValue: {
          queryParamMap: of(convertToParamMap({ repo: 'nope' })),
          snapshot: { queryParamMap: convertToParamMap({ repo: 'nope' }) },
        },
      });

      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();

      const errorBlock = fixture.nativeElement.querySelector('.progress__error');
      expect(errorBlock).toBeTruthy();
      expect(errorBlock.textContent).toContain("isn't a repo slug");
      expect(errorBlock.querySelector('button')?.textContent).toContain('Retry');
      expect(errorBlock.querySelector('.repo-picker__input')).toBeTruthy();
      expect(errorBlock.querySelector('.repo-picker__submit')).toBeTruthy();
    });

    it('submitting an invalid entry from the error state shows exactly one hint, not two', () => {
      progress.status.set('error');
      progress.error.set("'nope' isn't a repo slug — use owner/name or owner/name@branch.");
      progress.data.set(null);
      progress.repoSlug.set(null);
      TestBed.overrideProvider(ActivatedRoute, {
        useValue: {
          queryParamMap: of(convertToParamMap({ repo: 'nope' })),
          snapshot: { queryParamMap: convertToParamMap({ repo: 'nope' }) },
        },
      });

      const fixture = TestBed.createComponent(ProgressPageComponent);
      fixture.detectChanges();

      const errorBlock = fixture.nativeElement.querySelector('.progress__error');
      const input: HTMLInputElement = errorBlock.querySelector('.repo-picker__input');
      input.value = 'still-not-valid';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const form: HTMLFormElement = errorBlock.querySelector('.repo-picker');
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();

      expect(errorBlock.querySelectorAll('.progress__hint').length).toBe(1);
    });

    it('submitting an invalid entry shows the error hint and does not navigate', () => {
      const fixture = TestBed.createComponent(ProgressPageComponent);
      const router = TestBed.inject(Router);
      const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      fixture.detectChanges();

      const change: HTMLButtonElement =
        fixture.nativeElement.querySelector('.progress__repo-change');
      change.click();
      fixture.detectChanges();

      const input: HTMLInputElement = fixture.nativeElement.querySelector('.repo-picker__input');
      input.value = 'not-a-valid-slug';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const form: HTMLFormElement = fixture.nativeElement.querySelector('.repo-picker');
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();

      expect(navigateSpy).not.toHaveBeenCalled();
      const hint = fixture.nativeElement.querySelector('.progress__hint');
      expect(hint?.textContent).toContain('?repo=owner/name');
    });
  });
});

// Regression test for the effect-loop bug: the constructor's
// `effect(() => this.progress.loadSummary(this.repoParam()))` used to read `loadSummary`
// INLINE inside the effect's reactive tracking. loadSummary reads `source`/`status` (making
// the effect depend on them) and then writes a brand-new `source` object on every call — a
// write that always looks like a change, re-triggering the effect. A stub with a fake
// `loadSummary()` (as used above) can never exercise this: the bug is in the REAL signal
// read/write interplay inside ProgressService, so this test wires up the actual
// ProgressService against a counting HttpClient double instead.
//
// The HTTP response deliberately NEVER resolves during the test: the loop only manifests
// while `status` is still 'loading' (the skip-check's `this.status() === 'ready'` reads
// false), which needs a real, sustained gap between issuing the request and it resolving —
// a synchronous `of()` mock resolves before the effect can ever re-run and masks the bug
// entirely. Angular flushes dirty effects synchronously as part of change detection, so with
// the request permanently pending, a real loop cascades entirely within the single
// `detectChanges()` call below — no fakeAsync/tick needed, and nothing to await. Each
// HttpClient.get() past CALL_CAP throws synchronously with a clear message, so a real loop
// fails fast instead of spinning forever.
const CALL_CAP = 5;
const PRACTICE_FILE = 'dashboard/practice.json';
const PRACTICE_INDEX_FILE = 'dashboard/practice-index.json';
const MANIFEST_FILE = 'dashboard/manifest.json';
const SUMMARY_FILE = 'dashboard/progress-summary.json';

/** The summary fetch under test, by its path; the manifest, practice files and the attempt-folder listing ride along. */
const isSummaryUrl = (url: string) => url.includes(SUMMARY_FILE);

function makeCountingHttp() {
  const calls: string[] = [];
  return {
    calls,
    get: (url: string) => {
      calls.push(url);
      if (url.includes(MANIFEST_FILE)) return throwError(() => ({ status: 404 }));
      if (calls.length > CALL_CAP) {
        throw new Error(
          `Effect loop regression: HttpClient.get() called ${calls.length} times for a ` +
            `stable ?repo param (expected 1). URLs: ${calls.join(', ')}`,
        );
      }
      return new Observable(); // never emits, never completes — status can never reach 'ready'
    },
  };
}

describe('ProgressPageComponent — effect loop regression (real ProgressService)', () => {
  it('fetches the summary exactly once for a stable repo param (no infinite effect loop)', () => {
    const http = makeCountingHttp();
    TestBed.configureTestingModule({
      imports: [ProgressPageComponent],
      providers: [
        ProgressService,
        { provide: HttpClient, useValue: http },
        { provide: ActivatedRoute, useValue: makeActivatedRouteStub() },
        provideRouter([{ path: '**', component: BlankRouteStubComponent }]),
      ],
    });

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges(); // constructs the effect and flushes it (synchronously, to stability)

    // The practice contract's own fetch is counted apart: it is not the summary under test.
    expect(http.calls.filter(isSummaryUrl).length).toBe(1);
  });
});

// Smoke test: mount with the REAL ProgressService (not a stub — see the regression test above
// for why a fake loadSummary() can't catch a wiring bug) against a call-capped counting
// HttpClient double that DOES resolve (unlike the never-emitting double above), so this
// asserts the OTHER half of the effect-loop lesson: not just "bounded call count" but "the
// landing actually renders DOM and mounting/wiring the drill-through additions throws
// nothing." Synchronous `of()` is safe here specifically because we are not testing loop
// timing — see the never-emitting double above for why timing-sensitive assertions need an
// unresolved response instead.
function makeResolvingCountingHttp() {
  const calls: string[] = [];
  const payload = makeSummary();
  return {
    calls,
    get: (url: string) => {
      calls.push(url);
      if (url.includes(MANIFEST_FILE)) return throwError(() => ({ status: 404 }));
      if (calls.length > CALL_CAP) {
        throw new Error(
          `Effect loop regression: HttpClient.get() called ${calls.length} times for a ` +
            `stable ?repo param (expected 1). URLs: ${calls.join(', ')}`,
        );
      }
      return of(payload);
    },
  };
}

describe('ProgressPageComponent — smoke test (real ProgressService, resolving HTTP)', () => {
  it('renders the landing DOM with a bounded fetch count and throws nothing', () => {
    const http = makeResolvingCountingHttp();
    TestBed.configureTestingModule({
      imports: [ProgressPageComponent],
      providers: [
        ProgressService,
        { provide: HttpClient, useValue: http },
        { provide: ActivatedRoute, useValue: makeActivatedRouteStub() },
        provideRouter([{ path: '**', component: BlankRouteStubComponent }]),
      ],
    });

    const fixture = TestBed.createComponent(ProgressPageComponent);
    expect(() => fixture.detectChanges()).not.toThrow();

    expect(fixture.nativeElement.querySelectorAll('.hero').length).toBeGreaterThan(0);
    expect(fixture.nativeElement.querySelectorAll('app-problem-timeline').length).toBe(0);
    expect(http.calls.length).toBeLessThanOrEqual(CALL_CAP);
    expect(http.calls.filter(isSummaryUrl).length).toBe(1);
  });
});

describe('ProgressPageComponent — practice index (real PracticeService)', () => {
  it('takes practiceNumbers from the index and never requests dashboard/practice.json', () => {
    const calls: string[] = [];
    const http = {
      get: (url: string) => {
        calls.push(url);
        if (url.includes(MANIFEST_FILE)) return throwError(() => ({ status: 404 }));
        if (url.includes(PRACTICE_INDEX_FILE)) {
          return of({ schemaVersion: 1, generatedAt: '2026-10-06', numbers: [1, 42] });
        }
        return of(makeSummary());
      },
    };
    TestBed.configureTestingModule({
      imports: [ProgressPageComponent],
      providers: [
        ProgressService,
        { provide: HttpClient, useValue: http },
        { provide: ActivatedRoute, useValue: makeActivatedRouteStub() },
        provideRouter([{ path: '**', component: BlankRouteStubComponent }]),
      ],
    });

    const fixture = TestBed.createComponent(ProgressPageComponent);
    fixture.detectChanges();

    expect([...fixture.componentInstance.practiceNumbers()]).toEqual([1, 42]);
    expect(calls.some((url) => url.includes(PRACTICE_FILE))).toBe(false);
  });
});
