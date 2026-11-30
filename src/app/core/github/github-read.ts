import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, from, map, of, switchMap } from 'rxjs';

import { AuthService } from '../auth/auth.service';

/** The outcome of one GitHub read; a status the caller cannot act on is `failed`, never a thrown error. */
export type GithubRead<T> =
  | { readonly kind: 'ok'; readonly body: T }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly status: number | null };

export interface GithubReadOptions {
  /** Sent on every request of the read, beside the token's `Authorization`. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly responseType?: 'json' | 'text';
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
// A stale or revoked user token must not hide public content; a private repo still 404s anonymously.
const TOKEN_REJECTED_STATUSES: readonly number[] = [HTTP_UNAUTHORIZED, HTTP_FORBIDDEN];

/** The status of a failed request; null for a network error (status 0) or anything that is not an HTTP answer. */
function statusOf(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status > 0 ? status : null;
}

function failureOf<T>(err: unknown): GithubRead<T> {
  const status = statusOf(err);
  if (status === HTTP_NOT_FOUND) return { kind: 'not-found' };
  if (status === HTTP_FORBIDDEN) return { kind: 'forbidden' };
  return { kind: 'failed', status };
}

/** An error carrying the read's status, for callers that surface a failed read as an error. */
export function readError(result: Exclude<GithubRead<unknown>, { kind: 'ok' }>): HttpErrorResponse {
  if (result.kind === 'not-found') return new HttpErrorResponse({ status: HTTP_NOT_FOUND });
  if (result.kind === 'forbidden') return new HttpErrorResponse({ status: HTTP_FORBIDDEN });
  return new HttpErrorResponse({ status: result.status ?? 0 });
}

/** The one GitHub reader: the signed-in token when there is one, retried once anonymously when GitHub rejects it. */
@Injectable({ providedIn: 'root' })
export class GithubReadService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  get<T>(url: string, options: GithubReadOptions = {}): Observable<GithubRead<T>> {
    if (!this.auth.isSignedIn()) return this.request$<T>(url, options, null);
    return from(this.auth.getToken()).pipe(
      switchMap((token) => (token === null ? this.request$<T>(url, options, null) : this.authed$<T>(url, options, token))),
    );
  }

  private authed$<T>(url: string, options: GithubReadOptions, token: string): Observable<GithubRead<T>> {
    return this.request$<T>(url, options, token).pipe(
      switchMap((result) =>
        result.kind === 'forbidden' || (result.kind === 'failed' && TOKEN_REJECTED_STATUSES.includes(result.status ?? 0))
          ? this.request$<T>(url, options, null)
          : of(result),
      ),
    );
  }

  private request$<T>(url: string, options: GithubReadOptions, token: string | null): Observable<GithubRead<T>> {
    const base = new HttpHeaders(options.headers ?? {});
    const headers = token === null ? base : base.set('Authorization', `Bearer ${token}`);
    const responseType = (options.responseType ?? 'json') as 'json';
    return this.http.get<T>(url, { headers, responseType }).pipe(
      map((body): GithubRead<T> => ({ kind: 'ok', body })),
      catchError((err) => of(failureOf<T>(err))),
    );
  }
}
