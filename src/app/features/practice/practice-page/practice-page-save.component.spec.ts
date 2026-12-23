import { Component, Provider, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FIXED_NOW, useFixedClock } from '../../../core/clock/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { vi } from 'vitest';

import { SESSION_KEY } from '../../../core/auth/auth.service';
import { WORKER_API_URL } from '../../../core/data/site-links';
import { createMemoryStorage } from '../../../core/memory-storage.testing';
import { PracticeData, PracticeProblem } from '../../../core/models/practice.model';
import { PythonRunnerService } from '../../../core/runner/python-runner.service';
import { CaseVerdict, RunState } from '../../../core/runner/runner.model';
import { CONTENT_REPO } from '../../../core/services/github-file.service';
import { PracticeService } from '../../../core/services/practice.service';
import { BigOService } from '../../../core/services/big-o.service';
import { ComplexityAnalyzerService } from '../../../core/services/complexity-analyzer.service';
import { ShowcaseService } from '../../../core/services/showcase.service';
import { TodaySessionService } from '../../../core/today-session/today-session.service';
import { CodeEditorComponent } from '../../../shared/components/code-editor/code-editor.component';
import { PracticePageComponent } from './practice-page.component';

const OWNER = CONTENT_REPO.owner;
const TABS_KEY = `po-practice-tabs:${OWNER}/${CONTENT_REPO.repo}:90`;
const SAVE_BUTTON = 'Save to GitHub';
const REMOTE_SAVED_AT = '2026-10-10T12:00:00.000Z';
const REMOTE_CODE = 'remote code\n';
const REMOTE_FILE = `# po-attempt: {"complete":false,"rating":null,"tests":null,"complexity":null,"savedAt":"${REMOTE_SAVED_AT}"}\n${REMOTE_CODE}`;
const POOL = ['O(1)', 'O(n)', 'O(n log n)'];
const REFERENCE_ENTRY = { time: 'O(n)', space: 'O(1)', whyTime: 'one pass', whySpace: 'two counters' };
const WHY = 'one pass over the input';
const ENTRY_WITH_CHOICES = {
  ...REFERENCE_ENTRY,
  variables: { n: 'length of nums', k: 'subset size' },
  timeChoices: ['O(n)', 'O(n²)'],
  spaceChoices: ['O(1)', 'O(k)'],
};

const PROBLEM: PracticeProblem = {
  number: 90,
  title: 'Subsets II',
  url: 'https://leetcode.com/problems/subsets-ii/',
  statement: 'Return all subsets.',
  stub: 'stub\n',
  entry: { className: 'Solution', method: 'subsetsWithDup' },
  compare: 'unordered-nested',
  cases: [
    { args: [[1, 2]], expected: [[1], [2]], example: true },
    { args: [[3]], expected: [[3]], example: true },
    { args: [[4]], expected: [[4]], example: false },
  ],
};

function runOf(verdicts: readonly CaseVerdict[]): RunState {
  return {
    status: 'done',
    runError: null,
    results: verdicts.map((verdict, index) => ({
      index,
      verdict,
      outcome: { status: 'ok', hasJson: true, gotJson: null, gotRepr: 'None', stdout: '' },
    })),
  };
}

const setTextSpy = vi.fn();
const runSpy = vi.fn();
const analyzeSpy = vi.fn();
const analyzerLoadSpy = vi.fn();
const analyzerModules = signal<readonly { name: string; source: string }[] | null>(null);

@Component({ selector: 'app-code-editor', template: '' })
class StubEditorComponent {
  readonly initialText = input.required<string>();
  readonly textChange = output<string>();
  setText(text: string): void {
    setTextSpy(text);
  }
  setErrorLine(): void {}
}

function signIn(login: string): void {
  localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ token: 'ghu_secret', login, expiresAt: null, refreshToken: null, refreshExpiresAt: null }),
  );
}

function render(
  extraProviders: readonly Provider[] = [],
  entry: object | null = REFERENCE_ENTRY,
  routeNumber = '90',
  problemOverrides: Partial<PracticeProblem> = {},
): {
  fixture: ComponentFixture<PracticePageComponent>;
  httpMock: HttpTestingController;
} {
  const params = convertToParamMap({ number: routeNumber });
  const query = convertToParamMap({});
  const problem: PracticeProblem = { ...PROBLEM, number: Number(routeNumber), ...problemOverrides };
  const data: PracticeData = { schemaVersion: 1, generatedAt: '2026-10-01', problems: [problem] };
  TestBed.configureTestingModule({
    imports: [PracticePageComponent],
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: TodaySessionService, useValue: { active: () => false, contains: () => false, isRunning: () => false, handoff: () => null, ownWeek: () => null } },
      ...extraProviders,
      {
        provide: PracticeService,
        useValue: {
          status: signal('ready'),
          error: signal(null),
          data: signal(data),
          ref: signal(CONTENT_REPO),
          load: vi.fn(),
          problemFor: () => problem,
        },
      },
      { provide: ShowcaseService, useValue: { data: signal(null), load: vi.fn(), entryFor: () => null } },
      {
        provide: BigOService,
        useValue: { status: signal('ready'), load: vi.fn(), pool: () => POOL, entryFor: () => entry },
      },
      { provide: PythonRunnerService, useValue: { run: runSpy, analyze: analyzeSpy } },
      { provide: ComplexityAnalyzerService, useValue: { load: analyzerLoadSpy, modules: analyzerModules } },
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(params), queryParamMap: of(query), snapshot: { paramMap: params, queryParamMap: query } },
      },
    ],
  });
  TestBed.overrideComponent(PracticePageComponent, {
    remove: { imports: [CodeEditorComponent] },
    add: { imports: [StubEditorComponent] },
  });
  const fixture = TestBed.createComponent(PracticePageComponent);
  fixture.detectChanges();
  return { fixture, httpMock: TestBed.inject(HttpTestingController) };
}

function buttonByText(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);
}

function clickRun(fixture: ComponentFixture<PracticePageComponent>, isSample: boolean): void {
  const root: HTMLElement = fixture.nativeElement;
  const run = isSample ? root.querySelector<HTMLButtonElement>('button[aria-label="Run"]') : buttonByText(root, 'Run all');
  run!.click();
  fixture.detectChanges();
}

/** The rep panel hides the toolbar while it shows; close it to reach Save to GitHub. */
function closeRepPanel(fixture: ComponentFixture<PracticePageComponent>): void {
  fixture.nativeElement.querySelector('.rep__close').click();
  fixture.detectChanges();
}

function reopenRepPanel(fixture: ComponentFixture<PracticePageComponent>): void {
  fixture.nativeElement.querySelector('button[aria-label="Complete rep"]').click();
  fixture.detectChanges();
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

function headerOf(content: string): unknown {
  return JSON.parse(content.split('\n', 1)[0].replace('# po-attempt: ', ''));
}

/** The open complete-rep panel: both bounds with a why, then Check. */
function fillAndCheck(fixture: ComponentFixture<PracticePageComponent>): void {
  const root: HTMLElement = fixture.nativeElement;
  const rows = Array.from(root.querySelectorAll('.rep__row'));
  const chipIn = (row: Element, label: string): HTMLButtonElement =>
    Array.from(row.querySelectorAll<HTMLButtonElement>('.rep__chip')).find((b) => b.textContent?.trim() === label)!;
  chipIn(rows[0], 'O(n)').click();
  chipIn(rows[1], 'O(1)').click();
  for (const input of Array.from(root.querySelectorAll<HTMLTextAreaElement>('.rep__why-input'))) {
    input.value = WHY;
    input.dispatchEvent(new Event('input'));
  }
  fixture.detectChanges();
  buttonByText(root, 'Check')!.click();
  fixture.detectChanges();
}

/** The open complete-rep panel: both bounds with a why, Check, a rating, Save rep. */
function rateAndSave(fixture: ComponentFixture<PracticePageComponent>): void {
  const root: HTMLElement = fixture.nativeElement;
  fillAndCheck(fixture);
  root.querySelector<HTMLInputElement>('input[type="radio"]')!.click();
  fixture.detectChanges();
  buttonByText(root, 'Save rep')!.click();
}

useFixedClock();

describe('PracticePageComponent save to GitHub', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    setTextSpy.mockClear();
    runSpy.mockReset();
    analyzeSpy.mockReset();
    analyzerLoadSpy.mockReset();
    analyzerModules.set(null);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    { name: 'signed out', login: null },
    { name: 'signed in as another user', login: 'visitor' },
  ])('$name: no save buttons', ({ login }) => {
    if (login !== null) signIn(login);
    const { fixture, httpMock } = render();
    const root: HTMLElement = fixture.nativeElement;

    expect(buttonByText(root, SAVE_BUTTON)).toBeUndefined();
    httpMock.expectNone(`${WORKER_API_URL}practice/latest`);
  });

  it.each([
    {
      name: 'Complete dialog, Check, rating, Save rep',
      isComplete: true,
      expected: {
        complete: true,
        rating: 'clean',
        complexity: { time: 'O(n)', space: 'O(1)', whyTime: WHY, whySpace: WHY },
      },
    },
    { name: 'Save to GitHub', isComplete: false, expected: { complete: false, rating: null, complexity: null } },
  ])('$name posts a header with the expected complexity and rating', async ({ isComplete, expected }) => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const { fixture, httpMock } = render();
    const root: HTMLElement = fixture.nativeElement;
    await tick();
    httpMock.expectOne(`${WORKER_API_URL}practice/latest`).flush({}, { status: 404, statusText: 'none' });
    clickRun(fixture, false);

    if (isComplete) rateAndSave(fixture);
    else {
      closeRepPanel(fixture);
      buttonByText(root, SAVE_BUTTON)!.click();
    }
    await tick(); // the token arrives before the request
    const req = httpMock.expectOne(`${WORKER_API_URL}practice/save`);
    req.flush({ ok: true });
    await tick();
    fixture.detectChanges();

    expect(headerOf(req.request.body.content)).toMatchObject(expected);
    if (isComplete) expect(root.textContent).toContain('Marked complete · 🟢 · O(n) / O(1)');
  });

  it.each([
    { name: 'in the session, save succeeds', isInSession: true, status: 200, isAdvanced: true },
    { name: 'in the session, save fails', isInSession: true, status: 500, isAdvanced: false },
    { name: 'not in the session, save succeeds', isInSession: false, status: 200, isAdvanced: false },
  ])('Save rep, $name: advances is $isAdvanced', async ({ isInSession, status, isAdvanced }) => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const todaySession = { active: () => false, isRunning: () => false, handoff: () => null, ownWeek: () => null, contains: vi.fn(() => isInSession), markCompleted: vi.fn(), advanceFrom: vi.fn() };
    const { fixture, httpMock } = render([{ provide: TodaySessionService, useValue: todaySession }]);
    await tick();
    httpMock.expectOne(`${WORKER_API_URL}practice/latest`).flush({}, { status: 404, statusText: 'none' });
    clickRun(fixture, false);

    rateAndSave(fixture);
    await tick(); // the token arrives before the request
    httpMock.expectOne(`${WORKER_API_URL}practice/save`).flush({ ok: true }, { status, statusText: 'reply' });
    await tick();

    expect(todaySession.markCompleted).toHaveBeenCalledTimes(isAdvanced ? 1 : 0);
    expect(todaySession.advanceFrom).toHaveBeenCalledTimes(isAdvanced ? 1 : 0);
    if (isAdvanced) expect(todaySession.advanceFrom).toHaveBeenCalledWith(90);
  });

  it.each([
    { name: 'a full pass', verdicts: ['pass', 'pass', 'pass'], isSample: false, editBeforeResult: false, editAfterResult: false, isOpen: true },
    { name: 'a partial pass', verdicts: ['pass', 'pass', 'fail'], isSample: false, editBeforeResult: false, editAfterResult: false, isOpen: false },
    { name: 'a sample run that passed every sampled case', verdicts: ['pass', 'pass'], isSample: true, editBeforeResult: false, editAfterResult: false, isOpen: false },
    { name: 'a pass on stale code', verdicts: ['pass', 'pass', 'pass'], isSample: false, editBeforeResult: true, editAfterResult: false, isOpen: false },
    { name: 'a full pass followed by an edit', verdicts: ['pass', 'pass', 'pass'], isSample: false, editBeforeResult: false, editAfterResult: true, isOpen: false },
  ] as const)('$name: the complete-rep panel opens is $isOpen', ({ verdicts, isSample, editBeforeResult, editAfterResult, isOpen }) => {
    signIn(OWNER);
    const result = new Subject<RunState>();
    runSpy.mockReturnValue(result);
    const { fixture } = render();
    const root: HTMLElement = fixture.nativeElement;

    clickRun(fixture, isSample);
    if (editBeforeResult) fixture.componentInstance.onTextChange('changed while running');
    result.next(runOf(verdicts));
    fixture.detectChanges();
    if (editAfterResult) {
      fixture.componentInstance.onTextChange('changed after the pass');
      fixture.detectChanges();
    }

    expect(root.querySelector('app-complete-rep-panel') !== null).toBe(isOpen);
    expect(root.querySelector('.practice__problem app-code-viewer') !== null).toBe(isOpen);
    expect(root.querySelector('.practice__problem app-practice-description') !== null).toBe(!isOpen);
    expect(root.querySelector('app-code-editor')!.closest('[hidden]') !== null).toBe(isOpen);
    expect(root.querySelector('.practice__toolbar') !== null).toBe(!isOpen);
    if (isOpen) {
      expect(root.querySelector('app-variant-bar')).toBeNull();
      expect(root.querySelector('app-approach-compare')).toBeNull();
    }
  });

  it.each([
    { name: 'every small and large case passed', verdicts: ['pass', 'pass', 'pass', 'pass', 'pass'], isSample: false, isOpen: true },
    { name: 'the large cases missing from the tally', verdicts: ['pass', 'pass', 'pass'], isSample: false, isOpen: false },
    { name: 'a large case that timed out', verdicts: ['pass', 'pass', 'pass', 'pass', 'time-limit'], isSample: false, isOpen: false },
    { name: 'a sample run that passed', verdicts: ['pass', 'pass'], isSample: true, isOpen: false },
  ] as const)('a problem with large cases, $name: the complete-rep panel opens is $isOpen', ({ verdicts, isSample, isOpen }) => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(verdicts)));
    const stress = { gen: 'g', cases: [{ seed: 1, n: 9, expected: 1, inputHash: `sha256:${'a'.repeat(64)}` }, { seed: 2, n: 9, expected: 1, inputHash: `sha256:${'a'.repeat(64)}` }] };
    const { fixture } = render([], REFERENCE_ENTRY, '90', { stress, stressBudgetMs: 3000 });

    clickRun(fixture, isSample);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('app-complete-rep-panel') !== null).toBe(isOpen);
  });

  it.each([
    { name: 'no entry', entry: null, time: POOL, space: POOL, legend: [] },
    { name: 'an entry without choices', entry: REFERENCE_ENTRY, time: POOL, space: POOL, legend: [] },
    {
      name: 'an entry with choices and variables',
      entry: ENTRY_WITH_CHOICES,
      time: ['O(n)', 'O(n²)'],
      space: ['O(1)', 'O(k)'],
      legend: ['n length of nums', 'k subset size'],
    },
  ])('the rep panel, $name: rows offer the matching labels and the legend shows', ({ entry, time, space, legend }) => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const { fixture } = render([], entry);
    const root: HTMLElement = fixture.nativeElement;

    clickRun(fixture, false);

    const chipsOf = (row: Element): (string | undefined)[] =>
      Array.from(row.querySelectorAll('.rep__chip')).map((c) => c.textContent?.trim());
    const rows = Array.from(root.querySelectorAll('.rep__row'));
    expect(rows.map(chipsOf)).toEqual([time, space]);
    expect(
      Array.from(root.querySelectorAll('.rep__legend-item')).map(
        (i) => `${i.querySelector('dt')?.textContent} ${i.querySelector('dd')?.textContent}`,
      ),
    ).toEqual(legend);
  });

  // 20 is a problem with a static walkthrough, so the hint card's Solution link exists until a rep hides it.
  it.each([
    { name: 'no pass', step: 'none', isShown: true },
    { name: 'the rep panel open', step: 'panel', isShown: false },
    { name: 'the panel closed on an unsaved pass', step: 'closed', isShown: false },
    { name: 'a saved complete rep', step: 'saved', isShown: true },
  ] as const)('the Solution tab with $name: shown is $isShown', async ({ step, isShown }) => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const { fixture, httpMock } = render([], REFERENCE_ENTRY, '20');
    const root: HTMLElement = fixture.nativeElement;
    await tick();
    httpMock.expectOne(`${WORKER_API_URL}practice/latest`).flush({}, { status: 404, statusText: 'none' });
    if (step !== 'none') clickRun(fixture, false);
    if (step === 'closed') closeRepPanel(fixture);
    if (step === 'saved') {
      rateAndSave(fixture);
      await tick(); // the token arrives before the request
      httpMock.expectOne(`${WORKER_API_URL}practice/save`).flush({ ok: true });
      await tick();
      fixture.detectChanges();
    }

    await fixture.whenStable();
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('.hint__toggle')?.click();
    fixture.detectChanges();

    expect(root.querySelector('a.hint__solution') !== null).toBe(isShown);
  });

  it.each([
    { tier: 'pro', analyzes: 1, grades: 1 },
    { tier: 'free', analyzes: 0, grades: 0 },
  ])('on the $tier tier the analyzer runs $analyzes time(s) after a pass and Check sends $grades grade request(s)', async ({ tier, analyzes, grades }) => {
    signIn(OWNER);
    analyzerModules.set([{ name: 'm', source: 'x = 1' }]);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    analyzeSpy.mockReturnValue(of({ time: 'O(n)', space: 'O(1)' }));
    const { fixture, httpMock } = render();
    await tick();
    httpMock.expectOne(`${WORKER_API_URL}practice/latest`).flush({}, { status: 404, statusText: 'none' });
    httpMock.expectOne(`${WORKER_API_URL}practice/tier`).flush({ tier });
    await tick();
    fixture.detectChanges();

    clickRun(fixture, false);
    expect(analyzeSpy).toHaveBeenCalledTimes(analyzes);
    expect(analyzerLoadSpy).toHaveBeenCalledTimes(analyzes);
    fillAndCheck(fixture);
    await tick(); // the token arrives before the request

    const requests = httpMock.match(`${WORKER_API_URL}practice/grade`);
    expect(requests.length).toBe(grades);
    if (grades > 0) {
      expect(requests[0].request.body).toMatchObject({
        entry: 'subsetsWithDup',
        stated: { time: 'O(n)', space: 'O(1)', whyTime: WHY, whySpace: WHY },
        reference: REFERENCE_ENTRY,
        analyzer: { time: 'O(n)', space: 'O(1)' },
        pool: POOL,
      });
      requests[0].flush({ time: { bound: 'O(n)', notes: [] }, space: { bound: 'O(1)', notes: [] } });
    }
  });

  it('a grade reply that lands after the panel was closed and reopened is dropped; the newer Check draws its notes', async () => {
    signIn(OWNER);
    analyzerModules.set([{ name: 'm', source: 'x = 1' }]);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    analyzeSpy.mockReturnValue(of({ time: 'O(n)', space: 'O(1)' }));
    const { fixture, httpMock } = render();
    await tick();
    httpMock.expectOne(`${WORKER_API_URL}practice/latest`).flush({}, { status: 404, statusText: 'none' });
    httpMock.expectOne(`${WORKER_API_URL}practice/tier`).flush({ tier: 'pro' });
    await tick();
    fixture.detectChanges();
    const gradeOf = (text: string): object => ({
      time: { bound: 'O(n)', notes: [{ line: 1, endLine: 1, text }] },
      space: { bound: 'O(1)', notes: [] },
    });
    const marks = (): string[] =>
      Array.from<Element>(fixture.nativeElement.querySelectorAll('.code-line__mark')).map((mark) => mark.textContent ?? '');

    clickRun(fixture, false);
    fillAndCheck(fixture);
    await tick();
    closeRepPanel(fixture);
    reopenRepPanel(fixture);
    fillAndCheck(fixture);
    await tick();
    const [older, newer] = httpMock.match(`${WORKER_API_URL}practice/grade`);
    older.flush(gradeOf('stale'));
    await tick();
    fixture.detectChanges();

    expect(marks()).toEqual([]);

    newer.flush(gradeOf('fresh'));
    await tick();
    fixture.detectChanges();

    expect(marks()).toEqual(['fresh']);
  });

  it('closing the rep panel restores the statement and editor, and the head button reopens it', () => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const { fixture } = render();
    const root: HTMLElement = fixture.nativeElement;
    const reopen = (): HTMLButtonElement | null => root.querySelector('button[aria-label="Complete rep"]');
    clickRun(fixture, false);
    expect(reopen()).toBeNull();

    root.querySelector<HTMLButtonElement>('.rep__close')!.click();
    fixture.detectChanges();

    expect(root.querySelector('app-practice-description')).not.toBeNull();
    expect(root.querySelector('app-code-editor')!.closest('[hidden]')).toBeNull();
    expect(reopen()).not.toBeNull();

    reopen()!.click();
    fixture.detectChanges();

    expect(root.querySelector('app-complete-rep-panel')).not.toBeNull();
    expect(reopen()).toBeNull();
  });

  it('the header Description and Code tabs flip the left pane, and reopening the rep panel resets it to the code', () => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const { fixture } = render();
    const root: HTMLElement = fixture.nativeElement;
    const clickTab = (label: 'Description' | 'Code'): void => {
      const tab = Array.from(root.querySelectorAll<HTMLButtonElement>('.practice-header__tabs button')).find(
        (button) => button.textContent?.trim() === label,
      );
      tab!.click();
      fixture.detectChanges();
    };
    clickRun(fixture, false);
    expect(root.querySelector('.practice__problem app-code-viewer')).not.toBeNull();

    clickTab('Description');

    expect(root.querySelector('.practice__problem app-practice-description')).not.toBeNull();
    expect(root.querySelector('.practice__problem app-code-viewer')).toBeNull();
    expect(root.querySelector('app-complete-rep-panel')).not.toBeNull();

    clickTab('Code');

    expect(root.querySelector('.practice__problem app-code-viewer')).not.toBeNull();

    clickTab('Description');
    closeRepPanel(fixture);
    reopenRepPanel(fixture);

    expect(root.querySelector('.practice__problem app-code-viewer')).not.toBeNull();
  });

  it.each([
    { name: 'an automatic open shows the effect, then drops it', isReopened: false },
    { name: 'a reopen after the effect expired does not bring it back', isReopened: true },
  ])('pass effect: $name', ({ isReopened }) => {
    const PASS_EFFECT_MS = 2000;
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    try {
      signIn(OWNER);
      runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
      const { fixture } = render();
      const root: HTMLElement = fixture.nativeElement;
      const isPassed = (): boolean => root.querySelector('.practice__problem--passed') !== null;

      clickRun(fixture, false);
      expect(isPassed()).toBe(true);

      vi.advanceTimersByTime(PASS_EFFECT_MS);
      fixture.detectChanges();
      expect(isPassed()).toBe(false);

      if (isReopened) {
        closeRepPanel(fixture);
        reopenRepPanel(fixture);
        expect(isPassed()).toBe(false);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  const LEAVE_ROWS: readonly {
    readonly name: string;
    readonly hasPass: boolean;
    readonly isConfirmed: boolean;
    readonly isConfirmAsked: boolean;
    readonly canLeave: boolean;
    readonly isSent: boolean;
  }[] = [
    { name: 'unsaved pass, confirm OK', hasPass: true, isConfirmed: true, isConfirmAsked: true, canLeave: true, isSent: true },
    { name: 'unsaved pass, confirm cancel', hasPass: true, isConfirmed: false, isConfirmAsked: true, canLeave: false, isSent: false },
    { name: 'no pass', hasPass: false, isConfirmed: true, isConfirmAsked: false, canLeave: true, isSent: false },
  ];

  it.each(LEAVE_ROWS)('leaving, $name', async ({ hasPass, isConfirmed, isConfirmAsked, canLeave, isSent }) => {
    signIn(OWNER);
    if (hasPass) runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(isConfirmed);
    const { fixture, httpMock } = render();
    if (hasPass) clickRun(fixture, false);

    const leaving = fixture.componentInstance.confirmLeave();
    await tick(); // the token arrives before the request
    const saves = httpMock.match(`${WORKER_API_URL}practice/save`);
    saves.forEach((req) => req.flush({ ok: true }));

    expect(await leaving).toBe(canLeave);
    expect(confirmSpy).toHaveBeenCalledTimes(isConfirmAsked ? 1 : 0);
    expect(saves).toHaveLength(isSent ? 1 : 0);
    if (isSent) {
      expect(headerOf(saves[0].request.body.content)).toMatchObject({
        complete: true,
        rating: null,
        tests: '3/3',
        complexity: null,
      });
    }
  });

  it.each([
    {
      name: 'a complete save',
      act: async (fixture: ComponentFixture<PracticePageComponent>, httpMock: HttpTestingController) => {
        rateAndSave(fixture);
        await tick();
        httpMock.expectOne(`${WORKER_API_URL}practice/save`).flush({ ok: true });
      },
    },
    {
      name: 'a provisional save',
      act: async (fixture: ComponentFixture<PracticePageComponent>, httpMock: HttpTestingController) => {
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const leaving = fixture.componentInstance.confirmLeave();
        await tick();
        httpMock.expectOne(`${WORKER_API_URL}practice/save`).flush({ ok: true });
        await leaving;
      },
    },
  ])('Save to GitHub is hidden after $name', async ({ act }) => {
    signIn(OWNER);
    runSpy.mockReturnValue(of(runOf(['pass', 'pass', 'pass'])));
    const { fixture, httpMock } = render();
    clickRun(fixture, false);
    closeRepPanel(fixture);
    expect(buttonByText(fixture.nativeElement, SAVE_BUTTON)).toBeDefined();
    reopenRepPanel(fixture);

    await act(fixture, httpMock);
    await tick();
    fixture.nativeElement.querySelector('.rep__close')?.click(); // the toolbar hides while the panel shows
    fixture.detectChanges();

    expect(buttonByText(fixture.nativeElement, SAVE_BUTTON)).toBeUndefined();
  });

  it('owner on a problem with no pick: the editor shows at once and Run is enabled', () => {
    signIn(OWNER);
    const { fixture } = render();
    const root: HTMLElement = fixture.nativeElement;

    expect(root.querySelector('app-code-editor')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('button[aria-label="Run"]')!.disabled).toBe(false);
  });

  it.each([
    { name: 'remote newer than the draft: loaded', draftSavedAt: Date.parse(REMOTE_SAVED_AT) - 1, isLoaded: true },
    { name: 'draft newer than the remote: kept', draftSavedAt: Date.parse(REMOTE_SAVED_AT) + 1, isLoaded: false },
  ])('reload, $name', async ({ draftSavedAt, isLoaded }) => {
    signIn(OWNER);
    localStorage.setItem(TABS_KEY, JSON.stringify({ texts: ['my draft'], active: 0, savedAt: draftSavedAt }));
    const { fixture, httpMock } = render();

    await tick(); // the token arrives before the request
    httpMock.expectOne(`${WORKER_API_URL}practice/latest`).flush({ path: 'p.py', content: REMOTE_FILE });
    await tick();
    fixture.detectChanges();

    if (isLoaded) expect(setTextSpy).toHaveBeenCalledWith(REMOTE_CODE);
    else expect(setTextSpy).not.toHaveBeenCalled();
  });
});
