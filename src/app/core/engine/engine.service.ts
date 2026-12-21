import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { Observable, firstValueFrom, map, of, tap } from 'rxjs';

import { AuthService } from '../auth/auth.service';
import { WORKER_API_URL } from '../data/site-links';
import { GithubRead, GithubReadService } from '../github/github-read';
import { RepoRef } from '../services/github-file.service';
import { ENGINE_STATUS_UNKNOWN, EngineStatus, NO_ENGINE_RUN, engineStatus, engineStep } from './engine-status';
import { EngineUpdate, EngineVersions, engineUpdate, engineVersions } from './engine-update';

export type BuildResult = 'dispatched' | 'refused' | 'no-config' | 'failed';

export const ENGINE_STATUS_TTL_MS = 60_000;

/** Waits `ms` milliseconds; specs provide a no-op. */
export const ENGINE_DELAY = new InjectionToken<(ms: number) => Promise<void>>('ENGINE_DELAY', {
  providedIn: 'root',
  factory: () => (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
});

const RUNS_URL_BASE = 'https://api.github.com/repos/';
const RUNS_URL_TAIL = '/actions/workflows/weekly-build.yml/runs?per_page=1';
const JOBS_URL_MIDDLE = '/actions/runs/';
const JOBS_URL_TAIL = '/jobs';
const BUILD_ROUTE = 'engine/weekly-build';
const UPDATE_ROUTE = 'engine/update';
const APPROVE_ROUTE = 'engine/approve-week';
const HTTP_FORBIDDEN = 403;
const HTTP_CONFLICT = 409;
// Defeats the browser's 60 s HTTP cache on the Actions API, so a poll never reads a pre-dispatch run.
const BUST_PARAM = '_';
const REFUSED_CODE = 'integration-refused';
const NO_CONFIG_CODE = 'no-config';
const NOT_DRAFT_CODE = 'not-draft';

interface CachedStatus {
  readonly at: number;
  readonly status: EngineStatus;
}

function slugOf(ref: RepoRef): string {
  return `${ref.owner}/${ref.repo}`.toLowerCase();
}

/** A read's status; only an answered read is cached. A 404 is no run (the private repo answers an anonymous read so); any other miss is unknown. */
function statusOfRead(read: GithubRead<unknown>): { readonly status: EngineStatus; readonly isCacheable: boolean } {
  if (read.kind === 'ok') return { status: engineStatus(read.body), isCacheable: true };
  if (read.kind === 'not-found') return { status: NO_ENGINE_RUN, isCacheable: false };
  return { status: ENGINE_STATUS_UNKNOWN, isCacheable: false };
}

function errorCodeOf(err: HttpErrorResponse): unknown {
  return (err.error as { error?: unknown } | null)?.error;
}

/** The Worker's answer for a week whose draft marker is already gone: the approval the click asks for already holds. */
function isAlreadyApproved(err: unknown): boolean {
  return err instanceof HttpErrorResponse && err.status === HTTP_CONFLICT && errorCodeOf(err) === NOT_DRAFT_CODE;
}

function buildFailure(err: unknown): BuildResult {
  if (!(err instanceof HttpErrorResponse)) return 'failed';
  const code = errorCodeOf(err);
  if (err.status === HTTP_FORBIDDEN && code === REFUSED_CODE) return 'refused';
  if (err.status === HTTP_CONFLICT && code === NO_CONFIG_CODE) return 'no-config';
  return 'failed';
}

/** Reads a repo's latest Actions run (with the user's token when signed in, anonymously otherwise) and asks the Worker to dispatch the weekly build. */
@Injectable({ providedIn: 'root' })
export class EngineService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly read = inject(GithubReadService);
  private cache: ReadonlyMap<string, CachedStatus> = new Map();
  // `slug@weekOf` of every week approved this session. It outlives the board (a tab switch rebuilds it) and
  // overrides the summary's `isDraft`, which stays stale until cse-progress regenerates after the approve commit.
  private readonly approvedWeeks = signal<ReadonlySet<string>>(new Set());

  /** True once this session approved the week starting `weekOf` in `ref`'s repo. */
  isWeekApproved(ref: RepoRef, weekOf: string): boolean {
    return this.approvedWeeks().has(`${slugOf(ref)}@${weekOf}`);
  }

  /** The newest run's status; a read inside the TTL is served from memory unless `bust`. */
  status$(ref: RepoRef, bust = false): Observable<EngineStatus> {
    const slug = slugOf(ref);
    const hit = this.cache.get(slug);
    if (!bust && hit !== undefined && Date.now() - hit.at < ENGINE_STATUS_TTL_MS) {
      return of(hit.status);
    }
    const bustParam = bust ? `&${BUST_PARAM}=${Date.now()}` : '';
    return this.read.get<unknown>(`${RUNS_URL_BASE}${ref.owner}/${ref.repo}${RUNS_URL_TAIL}${bustParam}`).pipe(
      map(statusOfRead),
      tap(({ status, isCacheable }) => {
        if (isCacheable) this.cache = new Map(this.cache).set(slug, { at: Date.now(), status });
      }),
      map(({ status }) => status),
    );
  }

  /** The name of the run's in-progress step; null when none or on any failure. Never cached. */
  step$(ref: RepoRef, runId: number): Observable<string | null> {
    return this.read
      .get<unknown>(
        `${RUNS_URL_BASE}${ref.owner}/${ref.repo}${JOBS_URL_MIDDLE}${runId}${JOBS_URL_TAIL}?${BUST_PARAM}=${Date.now()}`,
      )
      .pipe(map((read) => (read.kind === 'ok' ? engineStep(read.body) : null)));
  }

  /** Dispatches the weekly build; with `rebuildWeek` (a Monday) it discards and rebuilds that draft week. */
  async buildNextWeek(ref: RepoRef, rebuildWeek?: string): Promise<BuildResult> {
    const token = await this.auth.getToken();
    if (token === null) return 'failed';
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    try {
      await firstValueFrom(
        this.http.post<unknown>(
          `${WORKER_API_URL}${BUILD_ROUTE}`,
          { owner: ref.owner, repo: ref.repo, ...(rebuildWeek === undefined ? {} : { rebuildWeek }) },
          { headers },
        ),
      );
      return 'dispatched';
    } catch (err) {
      return buildFailure(err);
    }
  }

  /** Asks the Worker to remove the draft marker from the week starting `weekOf`; true once the week is approved,
   *  including when it already was (a second click on a board still showing the stale draft). */
  async approveWeek(ref: RepoRef, weekOf: string): Promise<boolean> {
    const token = await this.auth.getToken();
    if (token === null) return false;
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    try {
      await firstValueFrom(
        this.http.post<unknown>(
          `${WORKER_API_URL}${APPROVE_ROUTE}`,
          { owner: ref.owner, repo: ref.repo, weekOf },
          { headers },
        ),
      );
    } catch (err) {
      if (!isAlreadyApproved(err)) return false;
    }
    this.approvedWeeks.update((weeks) => new Set(weeks).add(`${slugOf(ref)}@${weekOf}`));
    return true;
  }

  /** Asks the Worker to update (or, on a dry run, to plan updating) the repo's engine files; null on any failure. */
  async update(ref: RepoRef, opts: { readonly dryRun: boolean }): Promise<EngineUpdate | null> {
    return this.postUpdate(ref, { dryRun: opts.dryRun }, engineUpdate);
  }

  /** The repo's and the template's engine versions only (a cheap Worker answer); null on any failure. */
  async versions(ref: RepoRef): Promise<EngineVersions | null> {
    return this.postUpdate(ref, { versionsOnly: true }, engineVersions);
  }

  private async postUpdate<T>(
    ref: RepoRef,
    extra: Readonly<Record<string, boolean>>,
    parse: (payload: unknown) => T | null,
  ): Promise<T | null> {
    const token = await this.auth.getToken();
    if (token === null) return null;
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    try {
      const body = await firstValueFrom(
        this.http.post<unknown>(
          `${WORKER_API_URL}${UPDATE_ROUTE}`,
          { owner: ref.owner, repo: ref.repo, ...extra },
          { headers },
        ),
      );
      return parse(body);
    } catch {
      return null;
    }
  }
}
