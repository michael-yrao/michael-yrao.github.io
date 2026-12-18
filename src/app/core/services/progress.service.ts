import { Injectable, Signal, computed, effect, signal, untracked } from '@angular/core';
import { Observable, catchError, map, of, throwError } from 'rxjs';

import {
  ProgressData,
  ProgressSummary,
  ProblemProgress,
  Schedule,
  ScheduleHistory,
  TrophyGraduateSummary,
  WorkloadDay,
  PROGRESS_SCHEMA_VERSION,
} from '../models/progress.model';
import { contractVersionProblem } from '../contracts/contract-version';
import { isRecord } from '../contracts/is-record';
import { isProgressFull, isProgressSummary } from '../progress/progress-validation';
import {
  GitHubFileService,
  RepoRef,
  LoadStatus,
  DEFAULT_REPO,
  DEFAULT_BRANCH,
  DEMO_REPO,
  parseRepoSlug,
  sameRef,
  httpErrorMessage,
  invalidSlugMessage,
} from './github-file.service';
import { PendingAttemptsService, PendingStatus } from './pending-attempts.service';
import { WeekState, weekBodies, weekIndex, weekState } from '../progress/schedule-weeks';
import { SessionClock } from '../clock/session-clock.service';

// The dashboard renders any repo that follows the cse-coach schema. This is the default
// when no ?repo= is given; ?repo=owner/name overrides it for any PUBLIC repo. Re-exported
// from github-file.service.ts, the single place the slug is spelled out, so existing
// importers of ProgressService keep compiling.
export { DEFAULT_REPO, DEFAULT_BRANCH };
export type { RepoRef, LoadStatus };

// Landing fetches SUMMARY_FILE only (a few KB, no `problems[]`) — instant, cheap, no
// per-problem components. DETAILS_FILE (the full 144 KB contract) is fetched only when the
// learner opts into "Explore problems".
//
// The contract files moved from the repo root into `dashboard/` on 2026-09-21. We prefer
// the new location and fall back to the legacy root path on a 404 (see fetchFile$), so an
// older cse-progress checkout — or a ?repo= adopter that hasn't relocated — still renders.
const SUMMARY_FILE = 'dashboard/progress-summary.json';
const DETAILS_FILE = 'dashboard/progress.json';
const LEGACY_SUMMARY_FILE = 'progress-summary.json';
const LEGACY_DETAILS_FILE = 'progress.json';

// The Overview board's past-week navigation fetches this only when it steps back past the
// week the summary already carries — a separate, opt-in file (like DETAILS_FILE) rather than
// riding the summary, since a week's schedule runs ~17 KB and history can span months of
// weeks. Never lived at the repo root, so unlike SUMMARY_FILE/DETAILS_FILE there is no legacy
// fallback path.
const HISTORY_FILE = 'dashboard/schedule-history.json';

const NOT_FOUND_STATUS = 404;

// While a saved attempt waits for its fold, re-fetch the summary this often, this many times.
const PENDING_POLL_MS = 90_000;
const PENDING_POLL_MAX = 8;

// What a fetch failure is fetching, for httpErrorMessage()'s wording.
const PROGRESS_WHAT = 'progress';

/** `'empty'`: a fresh repo with no contract files yet (both the summary and the details 404). */
export type ProgressStatus = LoadStatus | 'empty';

// Marker the summary fetch emits when both contract files 404 on a non-forced load.
const FRESH_REPO = Symbol('fresh-repo');

/** A double 404 on a non-forced load is a fresh repo, not an error; a forced refresh keeps `refreshError`. */
function isFreshRepo(err: { status?: number } | null, isForced: boolean): boolean {
  return !isForced && err?.status === NOT_FOUND_STATUS;
}

/** Derive the lightweight summary from a full contract — the client-side mirror of
 *  cse-progress's `gamify.py::summary_of()`. Used when `progress-summary.json` 404s (an
 *  adopter on an older gamify.py that only emits progress.json, or the transient window
 *  before a repo regenerates) so the landing still renders off progress.json alone. */
export function summaryFromFull(full: ProgressData): ProgressSummary {
  const trophyCase = full.trophyCase;
  const graduated: TrophyGraduateSummary[] = (trophyCase?.graduated ?? []).map((p) => ({
    lcNumber: p.lcNumber,
    title: p.title,
    difficulty: p.difficulty,
  }));
  const { problems: _problems, trophyCase: _trophyCase, ...rest } = full;
  return { ...rest, trophyCase: { graduated, retired: trophyCase?.retired ?? [] } };
}

/**
 * Fetches the cse-coach progress contract from a public GitHub repo.
 *
 * Primary source is the GitHub Contents API with `Accept: application/vnd.github.raw`
 * (Cache-Control max-age=60), NOT raw.githubusercontent (max-age=300). The reason is the
 * Refresh button: a user-initiated refresh has to return current data, and a click against
 * raw's 5-minute CDN copy would do nothing. On a 403 (the API's 60/hr anonymous limit) we
 * fall back to raw so the page still renders. Phase 2 (GitHub login) lifts the limit to
 * 5000/hr. All state is signals so the page stays declarative.
 *
 * Two tiers, on purpose (see progress-summary.json in cse-progress/scripts/gamify.py):
 *   - `data` / `status` — the lightweight summary (aggregates only). Loaded on every
 *     navigation via `loadSummary()`. This is what the landing renders.
 *   - `details` / `detailsStatus` — the full `problems[]` array. Loaded only on explicit
 *     opt-in via `loadDetails()`, once per repo (or on a forced refresh).
 */
@Injectable({ providedIn: 'root' })
export class ProgressService {
  readonly status = signal<ProgressStatus>('idle');
  readonly error = signal<string | null>(null);
  readonly data = signal<ProgressSummary | null>(null);
  readonly source = signal<RepoRef | null>(null);
  // A forced refresh keeps the current dashboard on screen (no blanking) and just spins the
  // button; refreshError surfaces a failed refresh inline without tearing down good data.
  readonly refreshing = signal(false);
  readonly refreshError = signal<string | null>(null);

  readonly details = signal<ProblemProgress[] | null>(null);
  /** The full, uncapped `workload[]` from progress.json (the summary's copy is windowed);
   *  null until details load, or when the file has none. */
  readonly detailsWorkload = signal<WorkloadDay[] | null>(null);
  readonly detailsStatus = signal<LoadStatus>('idle');
  /** The repo `details` were loaded from; null until a load succeeds. */
  readonly detailsSource = signal<RepoRef | null>(null);
  readonly detailsError = signal<string | null>(null);
  readonly detailsRefreshing = signal(false);

  // The Overview board's archived weeks — opt-in, fired only when the board steps back past
  // the week the summary already carries (see TodayBoardComponent.prevWeek()). `null` until
  // that first fetch resolves; ready() then always holds an array, even an empty one (an
  // adopter on an older gamify.py with no history file yet — see loadHistory()'s 404 handling).
  readonly history = signal<Schedule[] | null>(null);
  readonly historyStatus = signal<LoadStatus>('idle');

  // Monotonic request ids: a slow earlier fetch must not overwrite a newer one (the ?repo
  // param can change, and there is no HttpClient cancellation on a bare subscribe). Summary,
  // details and history are independent request streams, so each gets its own sequence.
  private seq = 0;
  private detailsSeq = 0;
  private historySeq = 0;

  // The pending-mark poll: at most one timer, and a budget a user-triggered load refills.
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollsLeft = PENDING_POLL_MAX;

  /** Today's open rows that already have a complete attempt file saved (not yet folded). */
  readonly pending: Signal<ReadonlySet<number>>;
  /** The subset of `pending` that is saved but not yet rated. */
  readonly provisional: Signal<ReadonlySet<number>>;
  /** Today's refused saves: problem number -> reason. */
  readonly refused: Signal<ReadonlyMap<number, string>>;
  /** Any finished attempt is saved in today's folder, folded or not. */
  readonly hasSavedToday: Signal<boolean>;
  /** Whether the saved-attempt listing was read: `failed` means unknown, never "nothing saved". */
  readonly pendingStatus: Signal<PendingStatus>;

  /** The one week store: every week body on hand (history, the summary's `weeks`, its legacy `schedule`). */
  readonly weekBodies = computed(() => weekBodies(this.data(), this.history()));
  /** Every week start that exists, or null while that is unknown. */
  readonly weekIndex = computed(() => weekIndex(this.data()?.weekStarts, this.history(), this.weekBodies()));
  /** The current session week's state, on the session clock. */
  readonly currentWeek = computed(() => this.weekFor(this.clock.weekOf()));

  /** True when the pending lookup ran while today's week was still loading, so it must run again once it lands. */
  private isPendingLookupStale = false;

  readonly repoSlug = computed(() => {
    const s = this.source();
    return s ? `${s.owner}/${s.repo}` : null;
  });

  /** The active repo WITH its branch — what a per-row `src` link needs (`fileUrl`), since a
   *  progress.json `file` path is relative to whichever repo/branch the page is rendering,
   *  never to the gold standard. Null until a slug has been parsed. */
  readonly repoRef = this.source.asReadonly();

  constructor(
    private readonly github: GitHubFileService,
    private readonly pendingAttempts: PendingAttemptsService,
    private readonly clock: SessionClock,
  ) {
    this.pending = pendingAttempts.pending;
    this.provisional = pendingAttempts.provisional;
    this.refused = pendingAttempts.refused;
    this.hasSavedToday = pendingAttempts.hasSavedToday;
    this.pendingStatus = pendingAttempts.status;
    // The contract's rollover hour, when the summary carries one, drives the session clock.
    effect(() => {
      const hour = this.data()?.sessionRolloverHour;
      if (hour !== undefined) untracked(() => clock.rolloverHour.set(hour));
    });
    // The store's one history request: the summary alone cannot answer for the current week.
    effect(() => {
      if (this.status() !== 'ready' || this.currentWeek().kind !== 'loading') return;
      if (this.historyStatus() === 'idle') untracked(() => this.loadHistory());
    });
  }

  /** The state of the week starting `weekOf`, read from the one store. */
  weekFor(weekOf: string): WeekState {
    return weekState(this.weekBodies(), this.weekIndex(), this.historyStatus(), weekOf);
  }

  /** Reads today's saved attempts again, the way a summary load does. */
  recheckPending(): void {
    const ref = this.source();
    if (ref) this.trackPending(ref, this.seq);
  }

  /** Parse "owner/name" or "owner/name@branch"; empty/missing input falls back to the
   *  default repo, but a malformed slug (not exactly owner/name[@branch], every part
   *  non-empty) returns `null` instead of silently substituting the default — the caller
   *  decides how to surface that (see `loadSummary`'s null-ref branch). Delegates to
   *  `parseRepoSlug`, the single implementation shared with `GitHubFileService`. */
  parseRepo(raw: string | null | undefined): RepoRef | null {
    return parseRepoSlug(raw, DEMO_REPO);
  }

  /** Fetch a logical contract file, preferring its `dashboard/` location and falling back
   *  to the legacy repo-root path ONLY on a genuine 404 (the files moved into `dashboard/`
   *  on 2026-09-21). A non-404 from the primary — a 403 rate-limit, offline, etc. —
   *  propagates unchanged rather than masquerading as "not found", so the caller's own
   *  404 handling (summary → full-contract derivation) stays correct. */
  private fetchFile$<T>(ref: RepoRef, primary: string, legacy: string, bust: boolean): Observable<T> {
    return this.github.fetch$<T>(ref, primary, bust).pipe(
      catchError((err) =>
        err?.status === NOT_FOUND_STATUS ? this.github.fetch$<T>(ref, legacy, bust) : throwError(() => err),
      ),
    );
  }

  /** Re-fetch the repo currently shown, bypassing caches. Used by the Refresh button.
   *  Always re-loads the summary; re-loads details and history too, but only if they were
   *  opened. */
  refresh(): void {
    const cur = this.source();
    if (!cur) return;
    this.loadSummary(`${cur.owner}/${cur.repo}@${cur.branch}`, true);
    if (this.detailsStatus() === 'ready') this.loadDetails(true);
    if (this.historyStatus() === 'ready') this.loadHistory(true);
  }

  /** Load the lightweight aggregate summary (progress-summary.json). This is what the
   *  landing renders and what the effect calls on every ?repo change. */
  loadSummary(raw: string | null | undefined, force = false): void {
    this.runSummaryLoad(raw, force, false);
  }

  /** `isPoll` marks the pending-mark re-fetch: it keeps the poll budget a user load would reset. */
  private runSummaryLoad(raw: string | null | undefined, force: boolean, isPoll: boolean): void {
    const ref = this.parseRepo(raw);
    if (!ref) {
      this.failInvalidSlug(raw);
      return;
    }
    // Skip a redundant reload of the repo already shown (the effect can fire twice with the
    // same value). A forced refresh always proceeds; a retry (not ready) always proceeds.
    const cur = this.source();
    if (!force && sameRef(cur, ref) && this.status() === 'ready') {
      return;
    }

    const mine = ++this.seq;
    if (!isPoll) this.resetPoll();
    // Idempotent write: only replace `source` when the repo actually changed. `parseRepo`
    // builds a NEW RepoRef object on every call, so an unconditional `source.set(ref)` here
    // would look like a change to anything tracking `source` (e.g. an effect calling this
    // method) even when the repo is identical — defense in depth alongside the `untracked`
    // wrap at the call site in progress-page.component.ts.
    if (!sameRef(cur, ref)) this.source.set(ref);
    if (force) {
      // Keep the current dashboard visible; just spin the button.
      this.refreshing.set(true);
      this.refreshError.set(null);
    } else {
      this.status.set('loading');
      this.error.set(null);
    }

    this.fetchFile$<unknown>(ref, SUMMARY_FILE, LEGACY_SUMMARY_FILE, force)
      .pipe(
        catchError((err) => {
          // A genuine 404 on the summary in BOTH locations (not "the whole repo is
          // unreachable") means this repo hasn't regenerated progress-summary.json yet —
          // fall back to the full contract and derive the aggregates client-side, so the
          // landing still works. Any other failure (403 rate-limit, network, etc.) keeps
          // the normal error path.
          if (err?.status !== NOT_FOUND_STATUS) return of(this.toError(err));
          // A body that isn't a full contract passes through untouched so invalidReason()
          // below names the right problem (version, or no valid data).
          return this.fetchFile$<unknown>(ref, DETAILS_FILE, LEGACY_DETAILS_FILE, force).pipe(
            map((full) => (isProgressFull(full) ? summaryFromFull(full) : full)),
            catchError((fallbackErr) =>
              of(isFreshRepo(fallbackErr, force) ? FRESH_REPO : this.toError(fallbackErr)),
            ),
          );
        }),
      )
      .subscribe((result) => {
        if (mine !== this.seq) return; // a newer loadSummary() superseded this response
        this.refreshing.set(false);

        if (result === FRESH_REPO) {
          this.status.set('empty');
          this.error.set(null);
          this.data.set(null);
          return;
        }

        if (result instanceof Error) {
          if (force) {
            // A failed refresh must not tear down good data already on screen.
            this.refreshError.set(result.message);
          } else {
            this.status.set('error');
            this.error.set(result.message);
            this.data.set(null);
          }
          return;
        }
        const invalid = this.invalidReason(result, ref);
        if (invalid) {
          if (force) {
            this.refreshError.set(invalid);
          } else {
            this.status.set('error');
            this.error.set(invalid);
            this.data.set(null);
          }
          return;
        }
        this.data.set(result as ProgressSummary);
        this.status.set('ready');
        this.trackPending(ref, mine);
      });
  }

  /** Looks up today's saved-but-unfolded attempts, then keeps polling the summary while any remain. */
  private trackPending(ref: RepoRef, requestId: number): void {
    const today = this.clock.today();
    this.isPendingLookupStale = this.currentWeek().kind === 'loading';
    void this.pendingAttempts
      .load(ref, today, this.openNumbersFor(today))
      .then((pending) => this.schedulePoll(ref, requestId, pending));
  }

  /** Lc numbers of the day's rows that are not yet done. */
  private openNumbersFor(isoDate: string): ReadonlySet<number> {
    const week = this.currentWeek();
    const day = week.kind === 'ready' ? week.week.days.find((d) => d.date === isoDate) : undefined;
    const open = (day?.items ?? []).filter((item) => !item.done && item.lcNumber !== null);
    return new Set(open.map((item) => item.lcNumber as number));
  }

  /** Once today's week lands from history, repeats the lookup that ran without its open rows. */
  private recheckStaleLookup(): void {
    if (!this.isPendingLookupStale || this.status() !== 'ready') return;
    this.isPendingLookupStale = false;
    this.recheckPending();
  }

  private schedulePoll(ref: RepoRef, requestId: number, pending: ReadonlySet<number>): void {
    if (requestId !== this.seq || pending.size === 0 || this.pollsLeft <= 0) return;
    this.clearPollTimer();
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.pollsLeft--;
      this.runSummaryLoad(`${ref.owner}/${ref.repo}@${ref.branch}`, true, true);
    }, PENDING_POLL_MS);
  }

  /** A user-triggered load starts the poll over: full budget, no timer outstanding. */
  private resetPoll(): void {
    this.pollsLeft = PENDING_POLL_MAX;
    this.clearPollTimer();
  }

  private clearPollTimer(): void {
    if (this.pollTimer === null) return;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  /** Load the full contract's `problems[]` (progress.json) for the repo currently shown.
   *  Explicit opt-in only — never called from the navigation effect. A details error never
   *  blanks the (already-loaded) summary. */
  loadDetails(force = false): void {
    const ref = this.source();
    if (!ref) return;
    const isReadyForRef = this.detailsStatus() === 'ready' && sameRef(this.detailsSource(), ref);
    if (!force && isReadyForRef) return;

    const mine = ++this.detailsSeq;
    const wasReady = isReadyForRef;
    if (force && wasReady) {
      this.detailsRefreshing.set(true);
    } else {
      this.detailsStatus.set('loading');
      this.detailsError.set(null);
    }

    this.fetchFile$<ProgressData>(ref, DETAILS_FILE, LEGACY_DETAILS_FILE, force)
      .pipe(catchError((err) => of(this.toError(err))))
      .subscribe((result) => {
        if (mine !== this.detailsSeq) return; // a newer loadDetails() superseded this response
        this.detailsRefreshing.set(false);

        if (result instanceof Error) {
          this.detailsError.set(result.message);
          if (!wasReady) this.detailsStatus.set('error');
          return;
        }
        if (!Array.isArray(result.problems)) {
          this.detailsError.set(`${ref.owner}/${ref.repo} has no problems[] in progress.json.`);
          if (!wasReady) this.detailsStatus.set('error');
          return;
        }
        this.details.set(result.problems);
        this.detailsWorkload.set(Array.isArray(result.workload) ? result.workload : null);
        this.detailsSource.set(ref);
        this.detailsStatus.set('ready');
      });
  }

  /** Load the archived schedule weeks (schedule-history.json) for the repo currently shown.
   *  Explicit opt-in only, fired by the Overview board's ◀ once it steps back to a week it
   *  doesn't already have — never called from the navigation effect. Fetched with no legacy
   *  fallback path (see `HISTORY_FILE`). A 404 means an adopter on an older gamify.py with no
   *  history file yet: that's success (an empty history), not an error; any other failure
   *  is. */
  loadHistory(force = false): void {
    const ref = this.source();
    if (!ref) return;
    if (!force && this.historyStatus() === 'ready') return;

    const mine = ++this.historySeq;
    this.historyStatus.set('loading');

    this.github
      .fetch$<ScheduleHistory>(ref, HISTORY_FILE, force)
      .pipe(
        map((full) => full.weeks),
        catchError((err) => (err?.status === NOT_FOUND_STATUS ? of([]) : throwError(() => err))),
      )
      .subscribe({
        next: (weeks) => {
          if (mine !== this.historySeq) return; // a newer loadHistory() superseded this response
          if (!Array.isArray(weeks)) {
            this.historyStatus.set('error');
            return;
          }
          this.history.set(weeks);
          this.historyStatus.set('ready');
          this.recheckStaleLookup();
        },
        error: () => {
          if (mine !== this.historySeq) return;
          this.historyStatus.set('error');
        },
      });
  }

  /** A malformed `?repo=` (`parseRepo` returned `null`) is a fatal, non-retryable input
   *  error — no fetch attempted. Clears `source` so the header doesn't keep showing the
   *  previous, still-valid repo's slug next to a message that no longer describes it. */
  private failInvalidSlug(raw: string | null | undefined): void {
    this.seq++; // invalidate any in-flight fetch from a previously valid repo
    this.clearPollTimer();
    this.source.set(null);
    this.status.set('error');
    this.error.set(invalidSlugMessage(raw));
    this.data.set(null);
  }

  /** null when the payload is a usable, compatible contract; else a human reason. */
  private invalidReason(result: unknown, ref: RepoRef): string | null {
    const noValidData = `${ref.owner}/${ref.repo} has no valid progress data — is it a cse-coach repo?`;
    if (!isRecord(result)) return noValidData;
    const versionProblem = contractVersionProblem(result, PROGRESS_SCHEMA_VERSION, PROGRESS_WHAT);
    if (versionProblem) return versionProblem;
    return isProgressSummary(result) ? null : noValidData;
  }

  /** Turn an HttpErrorResponse into a human message (rate-limit / missing / offline). Text
   *  comes from the shared `httpErrorMessage`, unchanged from before the B2 extraction. */
  private toError(err: { status?: number }): Error {
    return new Error(httpErrorMessage(err, PROGRESS_WHAT));
  }
}
