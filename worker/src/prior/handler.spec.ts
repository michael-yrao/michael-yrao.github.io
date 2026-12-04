import { describe, expect, it } from 'vitest';
import { handle, type PriorEnv } from './handler';

const ORIGIN = 'https://progressiveoverflow.com';
const ENV: PriorEnv = {
  GITHUB_CLIENT_ID: 'client-id',
  GITHUB_CLIENT_SECRET: 'client-secret',
  ALLOWED_ORIGINS: ORIGIN,
};
const API = 'https://api.github.com';
const REPO_URL = `${API}/repos/alice/cse-progress`;
const PRIOR_URL = `${REPO_URL}/contents/docs/foundations/dsa/mastery/prior.yml`;
const ALICE_REPO = { owner: { login: 'alice', type: 'User' } };

interface Call {
  readonly method: string;
  readonly url: string;
  readonly body: string | undefined;
}

type Script = Record<string, { status: number; body?: unknown }>;

function stubFetch(script: Script): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body as string | undefined });
    const answer = script[`${method} ${url}`] ?? { status: 599 };
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function githubScript(login: string): Script {
  return {
    [`GET ${API}/user`]: { status: 200, body: { login } },
    [`GET ${REPO_URL}`]: { status: 200, body: ALICE_REPO },
    [`GET ${PRIOR_URL}?ref=main`]: { status: 404 },
    [`PUT ${PRIOR_URL}`]: { status: 201, body: {} },
  };
}

const GOOD_BODY = { owner: 'alice', repo: 'cse-progress', branch: 'main', problems: [76, 23, 23] };

function saveRequest(
  overrides: { body?: Record<string, unknown>; origin?: string; method?: string; token?: boolean } = {},
): Request {
  const method = overrides.method ?? 'POST';
  return new Request('https://worker.example/prior/save', {
    method,
    headers: {
      Origin: overrides.origin ?? ORIGIN,
      ...(overrides.token === false ? {} : { Authorization: 'Bearer user-token' }),
    },
    body: method === 'POST' ? JSON.stringify({ ...GOOD_BODY, ...overrides.body }) : undefined,
  });
}

describe('prior handler /save', () => {
  const rows: ReadonlyArray<{
    name: string;
    request: Request;
    login: string;
    status: number;
    error?: string;
    putBody?: string;
  }> = [
    { name: 'no token', request: saveRequest({ token: false }), login: 'alice', status: 401, error: 'bad-token' },
    { name: 'missing owner', request: saveRequest({ body: { owner: undefined } }), login: 'alice', status: 400, error: 'invalid-request' },
    { name: 'bad branch', request: saveRequest({ body: { branch: 'a..b' } }), login: 'alice', status: 400, error: 'invalid-request' },
    { name: 'non-integer problem', request: saveRequest({ body: { problems: [1.5] } }), login: 'alice', status: 400, error: 'invalid-request' },
    { name: 'owner mismatch', request: saveRequest(), login: 'mallory', status: 403, error: 'not-owner' },
    { name: 'disallowed origin', request: saveRequest({ origin: 'https://evil.example' }), login: 'alice', status: 403, error: 'origin-not-allowed' },
    { name: 'GET', request: saveRequest({ method: 'GET' }), login: 'alice', status: 405, error: 'method-not-allowed' },
    { name: 'valid', request: saveRequest(), login: 'alice', status: 200, putBody: 'problems: [23, 76]\n' },
    { name: 'empty list', request: saveRequest({ body: { problems: [] } }), login: 'alice', status: 200, putBody: 'problems: []\n' },
  ];

  it.each(rows)('$name', async ({ request, login, status, error, putBody }) => {
    const { fetchImpl, calls } = stubFetch(githubScript(login));
    const response = await handle(request, ENV, fetchImpl);
    expect(response.status).toBe(status);
    const puts = calls.filter((call) => call.method === 'PUT');
    if (error !== undefined) {
      expect(await response.json()).toEqual({ error });
      expect(puts).toHaveLength(0);
      return;
    }
    expect(await response.json()).toEqual({ ok: true });
    expect(puts.map((call) => call.url)).toEqual([PRIOR_URL]);
    const content = (JSON.parse(puts[0]?.body ?? '{}') as { content: string }).content;
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(content), (c) => c.charCodeAt(0)));
    expect(decoded).toBe(putBody);
  });
});
