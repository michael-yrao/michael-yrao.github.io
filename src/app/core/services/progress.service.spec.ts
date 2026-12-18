import { TestBed } from '@angular/core/testing';

import { FIXED_TODAY, useFixedClock } from '../clock/testing';
import { HttpClient } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';

import { ProgressService, DEFAULT_REPO, DEFAULT_BRANCH, summaryFromFull } from './progress.service';
import { PendingAttemptsService } from './pending-attempts.service';
import { SessionClock } from '../clock/session-clock.service';
import { ProgressData, ProgressSummary, Schedule } from '../models/progress.model';
import { SMALL_HOURS_CUTOFF, currentWeekStart } from '../utils/local-date';
import { MINIMAL_SUMMARY_BODY } from '../progress/progress-summary.fixture';

// A recording HttpClient stub: captures every get() and returns a valid minimal contract,
// so we can assert the request shape (API-first, Accept header) and the refresh behaviour
// without real network.
function makeHttp(payload: object = MINIMAL_SUMMARY_BODY) {
  const calls: { url: string; opts: any }[] = [];
  const http = {
    calls,
    get: (url: string, opts: any) => {
      if (url.includes('manifest.json')) return throwError(() => ({ status: 404 })); // unrecorded
      if (url.includes('dsa/attempts')) return of([]); // the pending lookup's listing: not what these tests count
      calls.push({ url, opts });
      return of(payload);
    },
  };
  return http;
}

useFixedClock();

describe('ProgressService', () => {
  let service: ProgressService;
  let http: ReturnType<typeof makeHttp>;

  beforeEach(() => {
    http = makeHttp();
    TestBed.configureTestingModule({
      providers: [ProgressService, { provide: HttpClient, useValue: http }],
    });
    service = TestBed.inject(ProgressService);
  });

  describe('parseRepo', () => {
    it('defaults to the owner repo when no repo is given', () => {
      const ref = service.parseRepo(null);
      expect(ref).not.toBeNull();
      expect(`${ref!.owner}/${ref!.repo}`).toBe(DEFAULT_REPO);
      expect(ref!.branch).toBe(DEFAULT_BRANCH);
    });

    it('also defaults on undefined and on the empty string', () => {
      expect(service.parseRepo(undefined)?.owner).toBe(DEFAULT_REPO.split('/')[0]);
      expect(service.parseRepo('')?.owner).toBe(DEFAULT_REPO.split('/')[0]);
    });

    it('parses owner/name and owner/name@branch', () => {
      expect(service.parseRepo('someone/their-repo')?.owner).toBe('someone');
      expect(service.parseRepo('someone/their-repo@dev')?.branch).toBe('dev');
    });

    it('returns null on a malformed slug instead of falling back to the default', () => {
      expect(service.parseRepo('nope')).toBeNull(); // no '/'
      expect(service.parseRepo('a/b/c')).toBeNull(); // extra '/'-part
      expect(service.parseRepo('/name')).toBeNull(); // empty owner
      expect(service.parseRepo('owner/')).toBeNull(); // empty name
      expect(service.parseRepo('owner/name@')).toBeNull(); // empty branch after '@'
      expect(service.parseRepo('owner/name@dev@extra')).toBeNull(); // more than one '@'
    });
  });

  describe('loadSummary on a malformed slug', () => {
    it('sets status/error and clears source, with no fetch attempted', () => {
      service.loadSummary('not-a-valid-slug');

      expect(service.status()).toBe('error');
      expect(service.error()).toBe(
        "'not-a-valid-slug' isn't a repo slug — use owner/name or owner/name@branch.",
      );
      expect(service.data()).toBeNull();
      expect(service.source()).toBeNull();
      expect(http.calls.length).toBe(0);
    });

    it('clears a previously-valid source so the header shows no stale slug', () => {
      service.loadSummary(null); // valid: seeds `source` with the default repo
      expect(service.source()).not.toBeNull();

      service.loadSummary('nope/a/b');

      expect(service.source()).toBeNull();
      expect(service.status()).toBe('error');
    });
  });

  describe('summaryFromFull', () => {
    const full = {
      ...MINIMAL_SUMMARY_BODY,
      generatedAt: '2026-11-30',
      streak: { current: 0, run: 5, longest: 9, studyDays: 3 },
      weeks: [{ weekOf: '2026-11-23', days: [] }],
      weekStarts: ['2026-11-23'],
      sessionRolloverHour: 4,
      trophyCase: {
        graduated: [{ lcNumber: 1, title: 'Two Sum', difficulty: 'Easy', timeline: ['x'] }],
        retired: [],
      },
    } as unknown as ProgressData;

    it('passes the new fields through, compacts the trophy case and drops problems', () => {
      const summary = summaryFromFull(full) as unknown as Record<string, unknown>;
      expect(summary['weeks']).toEqual((full as unknown as Record<string, unknown>)['weeks']);
      expect(summary['weekStarts']).toEqual(['2026-11-23']);
      expect(summary['sessionRolloverHour']).toBe(4);
      expect((summary['streak'] as { run: number }).run).toBe(5);
      expect(summary['problems']).toBeUndefined();
      expect(summary['trophyCase']).toEqual({
        graduated: [{ lcNumber: 1, title: 'Two Sum', difficulty: 'Easy' }],
        retired: [],
      });
    });
  });

  describe('session rollover hour', () => {
    const cases = [
      { name: 'a summary carrying the hour sets the clock', hour: 4, expected: 4 },
      { name: 'a summary without it keeps the default', hour: undefined, expected: SMALL_HOURS_CUTOFF },
    ];

    it.each(cases)('$name', ({ hour, expected }) => {
      service.data.set({ ...MINIMAL_SUMMARY_BODY, sessionRolloverHour: hour } as unknown as ProgressSummary);
      TestBed.tick();
      expect(TestBed.inject(SessionClock).rolloverHour()).toBe(expected);
    });
  });

  describe('fetch path', () => {
    it('hits the GitHub Contents API (not raw) with the raw media Accept header', () => {
      service.loadSummary(null);
      const call = http.calls[0];
      expect(call.url).toContain('api.github.com/repos/');
      expect(call.url).toContain('/contents/dashboard/progress-summary.json?ref=main');
      expect(call.opts.headers.get('Accept')).toBe('application/vnd.github.raw');
      expect(service.status()).toBe('ready');
    });

    it('skips a redundant reload of the repo already shown', () => {
      service.loadSummary(null);
      service.loadSummary(null); // same repo, already ready -> no new request
      expect(http.calls.length).toBe(1);
    });
  });

  describe('refresh', () => {
    it('bypasses the ready short-circuit and re-fetches with a cache-buster', () => {
      service.loadSummary(null);
      expect(http.calls.length).toBe(1);

      service.refresh();
      expect(http.calls.length).toBe(2);
      expect(http.calls[1].url).toContain('_='); // cache-buster query param
    });

    it('does not re-fetch details on refresh when details were never opened', () => {
      service.loadSummary(null);
      service.refresh();
      expect(http.calls.every((c) => c.url.includes('progress-summary.json'))).toBe(true);
    });
  });

  describe('loadDetails', () => {
    it('fetches progress.json for the current source once details are opted into', () => {
      service.loadSummary(null);
      service.loadDetails();
      const call = http.calls[http.calls.length - 1];
      expect(call.url).toContain('/contents/dashboard/progress.json?ref=main');
      expect(service.detailsStatus()).toBe('ready');
      expect(service.details()).toEqual([]);
    });

    const workloadDay = { date: '2026-01-02', planned: 4, done: 3, built: 4, partial: false };
    const workloadCases: { name: string; body: object; expected: unknown }[] = [
      { name: 'sets detailsWorkload from a payload with workload', body: { ...MINIMAL_SUMMARY_BODY, workload: [workloadDay] }, expected: [workloadDay] },
      { name: 'sets detailsWorkload to null from a payload without it', body: MINIMAL_SUMMARY_BODY, expected: null },
    ];
    it.each(workloadCases)('$name', ({ body, expected }) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [ProgressService, { provide: HttpClient, useValue: makeHttp(body) }],
      });
      const svc = TestBed.inject(ProgressService);
      svc.loadSummary(null);
      svc.loadDetails();
      expect(svc.detailsWorkload()).toEqual(expected);
    });

    it('is a no-op with nothing loaded (no source yet)', () => {
      service.loadDetails();
      expect(http.calls.length).toBe(0);
    });

    it('fetches details again for a new repo instead of keeping the previous repo as ready', () => {
      service.loadSummary('alice/a');
      service.loadDetails();
      expect(service.detailsSource()?.owner).toBe('alice');
      const before = http.calls.length;

      service.loadSummary('bob/b');
      service.loadDetails();

      expect(http.calls.length).toBe(before + 2); // summary + details for bob/b
      expect(http.calls[http.calls.length - 1].url).toContain('/repos/bob/b/contents/dashboard/progress.json');
      expect(service.detailsSource()?.owner).toBe('bob');
    });

    it('refetches details on refresh once they have been opened', () => {
      service.loadSummary(null);
      service.loadDetails();
      const before = http.calls.length;
      service.refresh();
      expect(http.calls.length).toBe(before + 2); // summary + details
    });
  });
});

// A repo on an older gamify.py (or mid-regeneration) has progress.json but no
// progress-summary.json yet. loadSummary() must fall back to the full contract and derive
// the aggregates client-side rather than showing the error card.
function makeFullPayload(): ProgressData {
  const problem = {
    lcNumber: 206,
    title: 'Reverse Linked List',
    url: 'https://leetcode.com/problems/reverse-linked-list/',
    difficulty: 'Easy' as const,
    category: 'linked-list',
    comfort: '🎓' as const,
    level: 3,
    streak: 3,
    nextReview: '2026-10-01',
    repDates: ['2026-01-01'],
    timeline: [],
  };
  return {
    schemaVersion: 1,
    generatedAt: '2026-09-20',
    totals: { problems: 1, reps: 3 },
    pipeline: { blank: 0, shaky: 0, clean: { s0: 0, s1: 0, s2plus: 1, total: 1 }, graduated: 1, retired: 0 },
    difficulty: { Easy: 1, Medium: 0, Hard: 0 },
    streak: { current: 2, longest: 4, lastStudyDay: '2026-09-20', studyDays: 5, freezes: 1, freezesLeft: 1, freezeMax: 2, frozenDays: ['2026-09-19'] },
    coverage: null,
    onSchedule: { totalActive: 1, dueToday: 0, overdue: 0 },
    trophyCase: { graduated: [problem], retired: [] },
    problems: [problem],
  };
}

function makeHttpMissingSummary() {
  const calls: { url: string; opts: any }[] = [];
  const full = makeFullPayload();
  const http = {
    calls,
    get: (url: string, opts: any) => {
      if (url.includes('manifest.json')) return throwError(() => ({ status: 404 })); // unrecorded
      calls.push({ url, opts });
      if (url.includes('progress-summary.json')) {
        return throwError(() => ({ status: 404 }));
      }
      return of(full);
    },
  };
  return http;
}

describe('ProgressService — missing progress-summary.json', () => {
  it('falls back to progress.json and derives the summary client-side on a 404', () => {
    const http = makeHttpMissingSummary();
    TestBed.configureTestingModule({
      providers: [ProgressService, { provide: HttpClient, useValue: http }],
    });
    const service = TestBed.inject(ProgressService);

    service.loadSummary(null);

    expect(service.status()).toBe('ready');
    expect(service.error()).toBeNull();
    const data = service.data();
    expect(data).toBeTruthy();
    expect((data as unknown as Record<string, unknown>)['problems']).toBeUndefined();
    expect(data?.streak.current).toBe(2);
    expect(data?.pipeline.graduated).toBe(1);
    expect(data?.trophyCase?.graduated).toEqual([
      { lcNumber: 206, title: 'Reverse Linked List', difficulty: 'Easy' },
    ]);
    // Both the summary attempt and the details fallback were requested.
    expect(http.calls.some((c) => c.url.includes('progress-summary.json'))).toBe(true);
    expect(http.calls.some((c) => c.url.includes('/contents/dashboard/progress.json'))).toBe(true);
  });

  it('a non-404 summary error does NOT fall back to progress.json', () => {
    const calls: { url: string }[] = [];
    const http = {
      get: (url: string) => {
        if (url.includes('manifest.json')) return throwError(() => ({ status: 404 })); // unrecorded
        calls.push({ url });
        return throwError(() => ({ status: 403 }));
      },
    };
    TestBed.configureTestingModule({
      providers: [ProgressService, { provide: HttpClient, useValue: http }],
    });
    const service = TestBed.inject(ProgressService);

    service.loadSummary(null);

    expect(service.status()).toBe('error');
    expect(calls.some((c) => c.url.includes('/contents/dashboard/progress.json'))).toBe(false);
  });

  const DOUBLE_404_ROWS = [
    { name: 'a fresh load is the empty state, not an error', isForced: false },
    { name: 'a forced refresh keeps the refreshError path', isForced: true },
  ];

  it.each(DOUBLE_404_ROWS)('summary and details both 404: $name', (row) => {
    const http = { get: () => throwError(() => ({ status: 404 })) };
    TestBed.configureTestingModule({
      providers: [ProgressService, { provide: HttpClient, useValue: http }],
    });
    const service = TestBed.inject(ProgressService);

    service.loadSummary(null, row.isForced);

    expect(service.status()).toBe(row.isForced ? 'idle' : 'empty');
    expect(service.error()).toBeNull();
    expect(service.refreshError() !== null).toBe(row.isForced);
  });

  it('a version-1 summary body missing totals surfaces the no-valid-data error', () => {
    const { totals: _omitted, ...withoutTotals } = MINIMAL_SUMMARY_BODY;
    const http = { get: () => of(withoutTotals) };
    TestBed.configureTestingModule({
      providers: [ProgressService, { provide: HttpClient, useValue: http }],
    });
    const service = TestBed.inject(ProgressService);

    service.loadSummary(null);

    expect(service.status()).toBe('error');
    expect(service.data()).toBeNull();
    expect(service.error()).toContain('has no valid progress data');
  });
});

// schedule-history.json never lived at the repo root, so a missing file is a genuine 404 —
// an adopter on an older gamify.py that hasn't generated it yet — never an error.
describe('ProgressService — loadHistory on a missing schedule-history.json', () => {
  it('maps a 404 to an empty, ready history with no error', () => {
    const summaryPayload = {
      schemaVersion: 1,
      streak: { current: 1 },
      pipeline: {},
      totals: {},
      problems: [],
    };
    const http = {
      get: (url: string) => {
        if (url.includes('schedule-history.json')) return throwError(() => ({ status: 404 }));
        return of(summaryPayload);
      },
    };
    TestBed.configureTestingModule({
      providers: [ProgressService, { provide: HttpClient, useValue: http }],
    });
    const service = TestBed.inject(ProgressService);

    service.loadSummary(null); // seeds `source`, which loadHistory() requires
    service.loadHistory();

    expect(service.history()).toEqual([]);
    expect(service.historyStatus()).toBe('ready');
    // The history 404 is handled entirely within loadHistory() — it never touches the
    // summary's own status/error.
    expect(service.status()).toBe('ready');
    expect(service.error()).toBeNull();
  });
});

// The week store: a summary with no `schedule` (a gap-day export) leaves the current week to history.
describe('ProgressService — the week store', () => {
  const currentWeekOf = currentWeekStart(FIXED_TODAY);
  const todaysWeek: Schedule = {
    weekOf: currentWeekOf,
    days: [
      {
        date: FIXED_TODAY,
        weekday: 'Wednesday',
        label: null,
        units: 2,
        items: [
          { lcNumber: 1, title: 'A', technique: null, startComfort: null, difficulty: null, done: false },
          { lcNumber: 2, title: 'B', technique: null, startComfort: null, difficulty: null, done: false },
          { lcNumber: 3, title: 'C', technique: null, startComfort: null, difficulty: null, done: true },
        ],
      },
    ],
  };

  function setup(history$: Observable<unknown>) {
    const urls: string[] = [];
    const http = {
      get: (url: string): Observable<unknown> => {
        urls.push(url);
        if (url.includes('schedule-history.json')) return history$;
        if (url.includes('dsa/attempts')) return of([]);
        return of(MINIMAL_SUMMARY_BODY);
      },
    };
    TestBed.configureTestingModule({ providers: [ProgressService, { provide: HttpClient, useValue: http }] });
    const service = TestBed.inject(ProgressService);
    const load = vi.spyOn(TestBed.inject(PendingAttemptsService), 'load');
    service.loadSummary(null);
    TestBed.tick();
    TestBed.tick();
    return { service, urls, load };
  }

  it('requests history once while the current week is unknown, and stays loading', () => {
    const { service, urls } = setup(new Observable(() => {}));
    expect(urls.filter((url) => url.includes('schedule-history.json')).length).toBe(1);
    expect(service.currentWeek().kind).toBe('loading');
  });

  it("a current week that arrives only through history gives the pending lookup today's open rows", () => {
    const { service, load } = setup(of({ weeks: [todaysWeek] }));
    expect(service.currentWeek().kind).toBe('ready');
    expect([...load.mock.calls.at(-1)![2]]).toEqual([1, 2]);
  });
});
