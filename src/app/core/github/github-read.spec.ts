import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AuthService } from '../auth/auth.service';
import { GithubRead, GithubReadService } from './github-read';

const URL = 'https://api.github.com/repos/ada/cse-progress/contents/x';
const BODY = { hello: 'world' };

type Answer = { readonly status: number; readonly body?: unknown } | 'network-error';

interface ReadCase {
  readonly name: string;
  readonly isSignedIn: boolean;
  /** The answers to successive requests, in order. */
  readonly answers: readonly Answer[];
  readonly expected: GithubRead<unknown>;
  /** The Authorization header each request is expected to carry. */
  readonly authorizations: readonly (string | null)[];
}

function answer(req: TestRequest, outcome: Answer): void {
  if (outcome === 'network-error') {
    req.error(new ProgressEvent('error'));
    return;
  }
  if (outcome.status === 200) {
    req.flush(outcome.body ?? null);
    return;
  }
  req.flush(null, { status: outcome.status, statusText: 'x' });
}

describe('GithubReadService.get', () => {
  it.each<ReadCase>([
    {
      name: 'signed in and 200 is ok',
      isSignedIn: true,
      answers: [{ status: 200, body: BODY }],
      expected: { kind: 'ok', body: BODY },
      authorizations: ['Bearer tok'],
    },
    {
      name: 'signed in, 401, then anonymous 200 is ok after exactly two requests',
      isSignedIn: true,
      answers: [{ status: 401 }, { status: 200, body: BODY }],
      expected: { kind: 'ok', body: BODY },
      authorizations: ['Bearer tok', null],
    },
    {
      name: 'signed out and 404 is not-found',
      isSignedIn: false,
      answers: [{ status: 404 }],
      expected: { kind: 'not-found' },
      authorizations: [null],
    },
    {
      name: 'signed out and 403 is forbidden, with no retry',
      isSignedIn: false,
      answers: [{ status: 403 }],
      expected: { kind: 'forbidden' },
      authorizations: [null],
    },
    {
      name: 'a 500 is failed with its status',
      isSignedIn: false,
      answers: [{ status: 500 }],
      expected: { kind: 'failed', status: 500 },
      authorizations: [null],
    },
    {
      name: 'a network error is failed with no status',
      isSignedIn: false,
      answers: ['network-error'],
      expected: { kind: 'failed', status: null },
      authorizations: [null],
    },
  ])('$name', async ({ isSignedIn, answers, expected, authorizations }) => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isSignedIn: () => isSignedIn, getToken: async () => (isSignedIn ? 'tok' : null) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const results: GithubRead<unknown>[] = [];
    TestBed.inject(GithubReadService)
      .get<unknown>(URL, { headers: { Accept: 'application/vnd.github.raw' } })
      .subscribe((read) => results.push(read));

    const seen: (string | null)[] = [];
    for (const outcome of answers) {
      const req = await vi.waitFor(() => http.expectOne(URL));
      seen.push(req.request.headers.get('Authorization'));
      expect(req.request.headers.get('Accept')).toBe('application/vnd.github.raw');
      answer(req, outcome);
    }

    expect(results).toEqual([expected]);
    expect(seen).toEqual(authorizations);
    http.verify();
  });
});
