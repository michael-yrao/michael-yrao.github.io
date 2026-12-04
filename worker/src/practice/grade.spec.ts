import { describe, expect, it, vi } from 'vitest';
import { FALLBACK_BETA, GRADER_MODEL, type GraderReply } from './grade';
import { handle } from './handler';

const ORIGIN = 'https://progressiveoverflow.com';
const USER_URL = 'https://api.github.com/user';
const GRADE_URL = 'https://po-api.test/practice/grade';
const CODE = 'def f(xs):\n    return sorted(xs)\n';
const WHY = 'sorting dominates';
const GOOD_BODY = {
  code: CODE,
  entry: 'f',
  stated: { time: 'O(n)', space: 'O(1)', whyTime: WHY, whySpace: WHY },
  reference: { time: 'O(n log n)', space: 'O(n)', whyTime: WHY, whySpace: WHY },
  analyzer: null,
  pool: ['O(1)', 'O(n)', 'O(n log n)'],
};

function replyFor(time: unknown, space: unknown, stopReason: GraderReply['stop_reason'] = 'end_turn'): GraderReply {
  const content = [{ type: 'text', text: JSON.stringify({ time, space }) }];
  return { stop_reason: stopReason, content } as unknown as GraderReply;
}

const GOOD_AXIS = { bound: 'O(n log n)', notes: [] };

interface Setup {
  readonly isPro?: boolean;
  readonly isEnabled?: boolean;
  readonly hasKey?: boolean;
  readonly reply?: GraderReply;
}

async function post(body: unknown, setup: Setup = {}) {
  const create = vi.fn(async (_params: unknown) => setup.reply ?? replyFor(GOOD_AXIS, GOOD_AXIS));
  const env = {
    GITHUB_CLIENT_ID: 'id',
    GITHUB_CLIENT_SECRET: 'secret',
    ALLOWED_ORIGINS: ORIGIN,
    TIERS: { get: async () => (setup.isPro === false ? null : 'pro') } as unknown as KVNamespace,
    GRADER_ENABLED: setup.isEnabled === false ? undefined : 'true',
    ANTHROPIC_API_KEY: setup.hasKey === false ? undefined : 'sk-test',
    GRADE_REQUESTS: { limit: async () => ({ success: true }) },
  };
  const fetchImpl = (async (input: string | URL | Request) =>
    String(input) === USER_URL
      ? new Response(JSON.stringify({ login: 'Alice' }), { status: 200 })
      : new Response('{}', { status: 599 })) as typeof fetch;
  const request = new Request(GRADE_URL, {
    method: 'POST',
    headers: { Origin: ORIGIN, Authorization: 'Bearer t' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const response = await handle(request, env, fetchImpl, () => ({ create }));
  return { response, json: (await response.json()) as Record<string, unknown>, create };
}

describe('POST /practice/grade refusals', () => {
  const cases: [string, unknown, Setup, number, string][] = [
    ['free tier', GOOD_BODY, { isPro: false }, 403, 'pro-required'],
    ['switch unset', GOOD_BODY, { isEnabled: false }, 503, 'not-configured'],
    ['key missing', GOOD_BODY, { hasKey: false }, 503, 'not-configured'],
    ['bad body', { ...GOOD_BODY, pool: [] }, {}, 400, 'invalid-request'],
    ['refusal', GOOD_BODY, { reply: replyFor(GOOD_AXIS, GOOD_AXIS, 'refusal') }, 502, 'grader-unavailable'],
  ];
  it.each(cases)('%s', async (_name, body, setup, status, error) => {
    const { response, json, create } = await post(body, setup);
    expect(response.status).toBe(status);
    expect(json['error']).toBe(error);
    if (status !== 502) expect(create).not.toHaveBeenCalled();
  });
});

describe('POST /practice/grade success', () => {
  it('calls the client once with the model, fallback beta and default fallbacks', async () => {
    const { response, create } = await post(GOOD_BODY);
    expect(response.status).toBe(200);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      model: GRADER_MODEL,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
    });
  });

  const cleaning: [string, unknown, unknown, Record<string, unknown>][] = [
    ['out-of-pool bound is null', { bound: 'O(2^n)', notes: [] }, GOOD_AXIS, { bound: null, notes: [] }],
    [
      'note outside the code is dropped',
      { bound: 'O(n log n)', notes: [
        { line: 2, endLine: 2, text: 'sorted costs n log n' },
        { line: 2, endLine: 9, text: 'past the end' },
      ] },
      GOOD_AXIS,
      { bound: 'O(n log n)', notes: [{ line: 2, endLine: 2, text: 'sorted costs n log n' }] },
    ],
  ];
  it.each(cleaning)('%s', async (_name, time, space, expectedTime) => {
    const { json } = await post(GOOD_BODY, { reply: replyFor(time, space) });
    expect(json['time']).toEqual(expectedTime);
  });

  it('an analyzer label overrides the grader and fills the gap', async () => {
    const body = { ...GOOD_BODY, analyzer: { time: 'O(n)', space: null } };
    const { json } = await post(body, { reply: replyFor(GOOD_AXIS, GOOD_AXIS) });
    expect(json['time']).toEqual({ bound: 'O(n)', notes: [] });
    expect(json['space']).toEqual(GOOD_AXIS);
  });
});
