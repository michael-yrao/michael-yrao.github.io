import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../crypto/snapshot';
import type {
  CorrespondencesResponse,
  InviteCreateResponse,
  InvitePreviewResponse,
  InviteRedeemResponse,
  LetterResponse,
  GoogleOptionsResponse,
  LettersMeResponse,
  LettersSessionResponse,
  PasskeyOptionsResponse,
  ThreadResponse,
} from './contract';
import { pairInks } from './contract';
import { GOOGLE_KEYS_URL } from './google';
import { handle, type LettersEnv } from './handler';
import type { Passkeys } from './passkey';
import { FakeD1 } from './testing/d1-fake';

const ORIGIN = 'https://progressiveoverflow.com';
const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const MS_PER_DAY = 86_400_000;
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const OWNER = 'michael-yrao';
const SECRET_PHRASE = 'the-orchard-at-dusk';

const ME = { id: 'acct-me', handle: 'michael', name: 'Michael', github: OWNER };
const ALICE = { id: 'acct-alice', handle: 'alice', name: 'Alice', github: null };
const BOB = { id: 'acct-bob', handle: 'bob', name: 'Bob', github: null };
type Person = typeof ME | typeof ALICE;

type LimiterMode = 'allow' | 'deny' | 'none';

function limiter(mode: LimiterMode) {
  return mode === 'none' ? undefined : { limit: async () => ({ success: mode === 'allow' }) };
}

/** Registration answers carry `ok`; sign-in answers carry `id` and `signature: 'good'`. */
const fakePasskeys: Passkeys = {
  async registrationOptions(relying, user) {
    return { challenge: `reg-${user.id}`, options: { rp: relying.rpId, user: user.name } };
  },
  async verifyRegistration(_relying, challenge, response) {
    const answer = response as { ok?: boolean; credentialId?: string; challenge?: string };
    if (answer.ok !== true || answer.challenge !== challenge) return null;
    return { credentialId: answer.credentialId ?? 'cred-new', publicKey: 'pk', counter: 0, transports: ['internal'] };
  },
  async authenticationOptions() {
    return { challenge: 'auth-challenge', options: { challenge: 'auth-challenge' } };
  },
  credentialIdOf(response) {
    const id = (response as { id?: unknown }).id;
    return typeof id === 'string' ? id : null;
  },
  async verifyAuthentication(_relying, challenge, response, passkey) {
    const answer = response as { signature?: string };
    return answer.signature === 'good' && challenge === 'auth-challenge' ? { newCounter: passkey.counter + 1 } : null;
  },
};

interface Setup {
  readonly db: FakeD1;
  readonly env: LettersEnv;
  readonly waited: Promise<unknown>[];
  call(method: string, path: string, options?: { as?: Person | string; body?: unknown; github?: string }): Promise<Response>;
  at: number;
  /** What Google's key endpoint answers with. */
  googleKeys: unknown;
}

function setup(overrides: Partial<LettersEnv> & { auth?: LimiterMode; writes?: LimiterMode } = {}): Setup {
  const db = new FakeD1();
  const created = new Date(NOW - MS_PER_DAY).toISOString();
  for (const person of [ME, ALICE, BOB]) {
    db.sqlite
      .prepare('INSERT INTO accounts (id, handle, display_name, github_login, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(person.id, person.handle, person.name, person.github, created);
  }
  // The only pair: me and Alice. Bob is a stranger to it.
  db.sqlite
    .prepare('INSERT INTO correspondences (id, account_a, account_b, created_at) VALUES (?, ?, ?, ?)')
    .run('pair-me-alice', ALICE.id, ME.id, created);
  const waited: Promise<unknown>[] = [];
  const env: LettersEnv = {
    GITHUB_CLIENT_ID: 'id',
    GITHUB_CLIENT_SECRET: 'secret',
    ALLOWED_ORIGINS: ORIGIN,
    INTERVIEWS: {} as KVNamespace,
    LETTERS: db.asD1(),
    LETTERS_KEY: KEY,
    OWNER_LOGIN: OWNER,
    LETTERS_AUTH: limiter(overrides.auth ?? 'allow'),
    LETTERS_WRITES: limiter(overrides.writes ?? 'allow'),
    ...overrides,
  };
  const state: Setup = {
    db,
    env,
    waited,
    at: NOW,
    googleKeys: { keys: [] },
    async call(method, path, options = {}) {
      const headers: Record<string, string> = { Origin: ORIGIN, 'cf-connecting-ip': '203.0.113.9' };
      if (typeof options.as === 'string') headers['Authorization'] = `Bearer ${options.as}`;
      else if (options.as !== undefined) headers['Authorization'] = `Bearer token-${options.as.handle}`;
      if (options.github !== undefined) headers['Authorization'] = `Bearer ${options.github}`;
      const request = new Request(`https://worker.example/letters/${path}`, {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      const githubLogin = options.github;
      const fetchImpl = (async (url: string) => {
        if (url === GOOGLE_KEYS_URL) return Response.json(state.googleKeys, { headers: { 'Cache-Control': 'public, max-age=3600' } });
        return githubLogin === undefined
          ? new Response('{}', { status: 401 })
          : new Response(JSON.stringify({ login: githubLogin }), { status: 200 });
      }) as typeof fetch;
      return handle(request, env, {
        fetchImpl,
        ctx: { waitUntil: (promise: Promise<unknown>) => void waited.push(promise) },
        now: () => state.at,
        passkeys: fakePasskeys,
      });
    },
  };
  return state;
}

async function signIn(state: Setup, ...people: Person[]): Promise<void> {
  for (const person of people) {
    const hash = await sha256Hex(`token-${person.handle}`);
    state.db.sqlite
      .prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hash, person.id, new Date(NOW).toISOString(), new Date(NOW + MS_PER_DAY).toISOString());
  }
}

let drafted = 0;

/** A new draft; with no title given it gets a name no other letter in the spec has. */
async function draft(state: Setup, as: Person, withHandle: string, body: string, title = `Letter ${++drafted}`): Promise<string> {
  const response = await state.call('POST', `with/${withHandle}/drafts`, { as, body: { title, body } });
  expect(response.status).toBe(200);
  return ((await response.json()) as LetterResponse).letter.id;
}

async function send(state: Setup, as: Person, id: string, timeZone?: unknown): Promise<Response> {
  return state.call('POST', `drafts/${id}/send`, { as, ...(timeZone === undefined ? {} : { body: { timeZone } }) });
}

async function thread(state: Setup, as: Person, withHandle: string): Promise<ThreadResponse> {
  const response = await state.call('GET', `with/${withHandle}`, { as });
  expect(response.status).toBe(200);
  return (await response.json()) as ThreadResponse;
}

describe('letters: gate and configuration', () => {
  it('refuses an origin that is not allow-listed', async () => {
    const state = setup();
    const response = await handle(
      new Request('https://worker.example/letters/me', { headers: { Origin: 'https://evil.example' } }),
      state.env,
      { fetchImpl: fetch, ctx: { waitUntil: () => undefined } },
    );
    expect(response.status).toBe(403);
  });

  it('answers 503 when the database or the key is not bound', async () => {
    expect((await setup({ LETTERS: undefined }).call('GET', 'me')).status).toBe(503);
    expect((await setup({ LETTERS_KEY: '' }).call('GET', 'me')).status).toBe(503);
  });

  it('answers 401 without a session, and for an expired one', async () => {
    const state = setup();
    expect((await state.call('GET', 'me')).status).toBe(401);
    await signIn(state, ALICE);
    expect((await state.call('GET', 'me', { as: ALICE })).status).toBe(200);
    state.at = NOW + 2 * MS_PER_DAY;
    expect((await state.call('GET', 'me', { as: ALICE })).status).toBe(401);
  });

  it('fails closed with 503 when a rate limiter is missing, and 429 when it refuses', async () => {
    expect((await setup({ auth: 'none' }).call('POST', 'passkey/options')).status).toBe(503);
    expect((await setup({ auth: 'deny' }).call('POST', 'passkey/options')).status).toBe(429);
    const state = setup({ writes: 'none' });
    await signIn(state, ME);
    expect((await state.call('POST', 'with/alice/drafts', { as: ME, body: { title: '', body: 'x' } })).status).toBe(503);
  });
});

describe('letters: GitHub sessions', () => {
  it('signs the owner in to their existing account', async () => {
    const state = setup();
    const response = await state.call('POST', 'session/github', { github: OWNER });
    const body = (await response.json()) as LettersSessionResponse;
    expect(body.me).toEqual({ handle: 'michael', displayName: 'Michael', ink: null });
    expect(body.canInvite).toBe(true);
    expect((await state.call('GET', 'me', { as: body.token })).status).toBe(200);
    // Only the token's hash is stored.
    expect(state.db.rowsOf('sessions').some((row) => row['token_hash'] === body.token)).toBe(false);
  });

  it('refuses every GitHub login but the owner, even once invites are open', async () => {
    expect((await setup().call('POST', 'session/github', { github: 'stranger' })).status).toBe(403);
    const open = setup({ LETTERS_OPEN_INVITES: 'true' });
    expect((await open.call('POST', 'session/github', { github: 'Stranger' })).status).toBe(403);
    expect(open.db.rowsOf('accounts')).toHaveLength(3);
    expect((await setup({ OWNER_LOGIN: '' }).call('POST', 'session/github', { github: OWNER })).status).toBe(403);
  });

  it("makes the owner's account on first sign-in, with a free handle when the login's is taken", async () => {
    const state = setup({ OWNER_LOGIN: 'alice' });
    const body = (await (await state.call('POST', 'session/github', { github: 'Alice' })).json()) as LettersSessionResponse;
    expect(body.me.handle).toBe('alice-2');
    expect(body.canInvite).toBe(true);
  });

  it('signs out one session, or every session', async () => {
    const state = setup();
    const first = (await (await state.call('POST', 'session/github', { github: OWNER })).json()) as LettersSessionResponse;
    const second = (await (await state.call('POST', 'session/github', { github: OWNER })).json()) as LettersSessionResponse;
    await state.call('POST', 'session/signout', { as: first.token });
    expect((await state.call('GET', 'me', { as: first.token })).status).toBe(401);
    expect((await state.call('GET', 'me', { as: second.token })).status).toBe(200);
    const third = (await (await state.call('POST', 'session/github', { github: OWNER })).json()) as LettersSessionResponse;
    await state.call('POST', 'session/signout?all=1', { as: third.token });
    expect((await state.call('GET', 'me', { as: second.token })).status).toBe(401);
  });
});

describe('letters: privacy between pairs', () => {
  it('shows a stranger 404 on every route of a pair they are not in', async () => {
    const state = setup();
    await signIn(state, ME, BOB);
    const id = await draft(state, ME, 'alice', 'Dear Alice.');
    await send(state, ME, id);
    expect((await state.call('GET', 'with/alice', { as: BOB })).status).toBe(404);
    expect((await state.call('GET', 'with/michael', { as: BOB })).status).toBe(404);
    expect((await state.call('POST', 'with/alice/drafts', { as: BOB, body: { title: '', body: 'x' } })).status).toBe(404);
    expect((await state.call('POST', `letters/${id}/read`, { as: BOB })).status).toBe(404);
    expect((await state.call('PUT', `drafts/${id}`, { as: BOB, body: { title: '', body: 'x' } })).status).toBe(404);
    expect((await state.call('POST', `drafts/${id}/send`, { as: BOB })).status).toBe(404);
    expect((await state.call('PUT', 'with/alice/envelope', { as: BOB, body: { envelope: 'kraft' } })).status).toBe(404);
  });

  it('keeps a draft visible to its author only', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const id = await draft(state, ME, 'alice', 'Not yet.');
    expect((await thread(state, ME, 'alice')).letters.map((letter) => letter.id)).toEqual([id]);
    expect((await thread(state, ALICE, 'michael')).letters).toEqual([]);
    expect((await state.call('PUT', `drafts/${id}`, { as: ALICE, body: { title: '', body: 'x' } })).status).toBe(404);
    expect((await state.call('DELETE', `drafts/${id}`, { as: ALICE })).status).toBe(404);
  });

  it('stores no plaintext title or body in D1', async () => {
    const state = setup();
    await signIn(state, ME);
    await draft(state, ME, 'alice', `Body ${SECRET_PHRASE}`, `Title ${SECRET_PHRASE}`);
    const stored = JSON.stringify(state.db.rowsOf('letters'));
    expect(stored).not.toContain(SECRET_PHRASE);
    expect((await thread(state, ME, 'alice')).letters[0]?.body).toBe(`Body ${SECRET_PHRASE}`);
  });
});

describe('letters: drafts and sending', () => {
  it('edits and deletes a draft, then refuses to edit a sent letter', async () => {
    const state = setup();
    await signIn(state, ME);
    const id = await draft(state, ME, 'alice', 'First try.');
    const edited = await state.call('PUT', `drafts/${id}`, { as: ME, body: { title: 'Hello', body: 'Second try.' } });
    expect(((await edited.json()) as LetterResponse).letter).toMatchObject({ title: 'Hello', body: 'Second try.', status: 'draft' });
    expect((await send(state, ME, id)).status).toBe(200);
    expect((await state.call('PUT', `drafts/${id}`, { as: ME, body: { title: '', body: 'Changed.' } })).status).toBe(404);
    expect((await state.call('DELETE', `drafts/${id}`, { as: ME })).status).toBe(404);
    const other = await draft(state, ME, 'alice', 'Throwaway.');
    expect((await state.call('DELETE', `drafts/${other}`, { as: ME })).status).toBe(204);
  });

  it('numbers letters in sending order across both people, and refuses an empty letter', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const mine = await draft(state, ME, 'alice', 'One.');
    const theirs = await draft(state, ALICE, 'michael', 'Two.');
    const empty = await draft(state, ME, 'alice', '   ', 'Nothing');
    expect((await send(state, ALICE, theirs)).status).toBe(200);
    const sent = (await (await send(state, ME, mine)).json()) as LetterResponse;
    expect(sent.letter).toMatchObject({ number: 2, status: 'sent', author: 'michael' });
    const refused = await send(state, ME, empty);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: 'empty-letter' });
    const seen = (await thread(state, ALICE, 'michael')).letters;
    expect(seen.map((letter) => [letter.number, letter.author])).toEqual([
      [1, 'alice'],
      [2, 'michael'],
    ]);
    expect(state.waited.length).toBe(2);
  });

  it('never gives two letters sent at once the same number', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const one = await draft(state, ME, 'alice', 'A.');
    const two = await draft(state, ALICE, 'michael', 'B.');
    await Promise.all([send(state, ME, one), send(state, ALICE, two)]);
    const numbers = (await thread(state, ME, 'alice')).letters.map((letter) => letter.number).sort();
    expect(numbers).toEqual([1, 2]);
  });

  it('marks a letter read for its recipient only, and counts unread letters', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const id = await draft(state, ME, 'alice', 'Read me.');
    await send(state, ME, id);
    const list = async (as: Person) =>
      ((await (await state.call('GET', 'correspondences', { as })).json()) as CorrespondencesResponse).correspondences;
    expect((await list(ALICE))[0]).toMatchObject({ with: { handle: 'michael' }, unreadCount: 1, sentCount: 1 });
    expect((await list(ME))[0]).toMatchObject({ with: { handle: 'alice' }, unreadCount: 0 });
    await state.call('POST', `letters/${id}/read`, { as: ME });
    expect((await list(ALICE))[0]?.unreadCount).toBe(1);
    await state.call('POST', `letters/${id}/read`, { as: ALICE });
    expect((await list(ALICE))[0]?.unreadCount).toBe(0);
  });
});

describe('letters: quotes', () => {
  async function withFirstLetter(): Promise<Setup> {
    const state = setup();
    await signIn(state, ME, ALICE);
    const id = await draft(state, ALICE, 'michael', 'The pears came early this year.\n\nWe ate them **all** by Sunday.', 'Pears');
    await send(state, ALICE, id);
    return state;
  }

  it('accepts a quote that is a real passage of the cited letter, emphasis and line breaks aside', async () => {
    const state = await withFirstLetter();
    const id = await draft(state, ME, 'alice', '> [Pears] We ate them all\n> by Sunday.\n\nOf course you did.');
    expect((await send(state, ME, id)).status).toBe(200);
    // The name is matched as a reference, not as typed: case and punctuation don't count.
    const again = await draft(state, ME, 'alice', '> [pears!] The pears came early');
    expect((await send(state, ME, again)).status).toBe(200);
  });

  it('refuses an altered quote, a quote of a letter that does not exist, and a quote of a draft', async () => {
    const state = await withFirstLetter();
    for (const body of ['> [Pears] The plums came early.', '> [Plums] The pears came early', '> [Unsent] Drafted words']) {
      if (body.startsWith('> [Unsent]')) await draft(state, ALICE, 'michael', 'Drafted words here.', 'Unsent');
      const id = await draft(state, ME, 'alice', body);
      const response = await send(state, ME, id);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ error: 'bad-quote' });
    }
  });

  it("refuses a quote of another pair's letter with the same name", async () => {
    const state = setup();
    await signIn(state, ME, BOB);
    state.db.sqlite
      .prepare('INSERT INTO correspondences (id, account_a, account_b, created_at) VALUES (?, ?, ?, ?)')
      .run('pair-me-bob', BOB.id, ME.id, new Date(NOW).toISOString());
    const bobs = await draft(state, BOB, 'michael', 'Only Bob wrote this.', 'Pears');
    expect((await send(state, BOB, bobs)).status).toBe(200);
    const id = await draft(state, ME, 'alice', '> [Pears] Only Bob wrote this.');
    expect((await send(state, ME, id)).status).toBe(422);
  });

  it('lets a quote with no citation through unchecked', async () => {
    const state = await withFirstLetter();
    const id = await draft(state, ME, 'alice', '> Some poem nobody here wrote.\n\nThought of you.');
    expect((await send(state, ME, id)).status).toBe(200);
  });
});

describe('letters: names', () => {
  it('refuses a name a link or a quote could not carry, or one in the dated form', async () => {
    const state = setup();
    await signIn(state, ME);
    for (const [title, error] of [
      ['2026.12.25-1', 'dated-name'],
      ['2026 12 25 3', 'dated-name'],
      ['See [this]', 'bad-name'],
      ['…', 'bad-name'],
      ['x'.repeat(121), 'long-name'],
    ] as const) {
      const response = await send(state, ME, await draft(state, ME, 'alice', 'Words.', title));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ error });
    }
  });

  it('refuses a second letter of the same name in a pair, case and punctuation aside, but not in another pair', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    state.db.sqlite
      .prepare('INSERT INTO correspondences (id, account_a, account_b, created_at) VALUES (?, ?, ?, ?)')
      .run('pair-me-bob', BOB.id, ME.id, new Date(NOW).toISOString());
    expect((await send(state, ALICE, await draft(state, ALICE, 'michael', 'One.', 'The lake'))).status).toBe(200);
    const clash = await send(state, ME, await draft(state, ME, 'alice', 'Two.', 'the LAKE!'));
    expect(clash.status).toBe(409);
    expect(await clash.json()).toMatchObject({ error: 'name-taken' });
    expect((await send(state, ME, await draft(state, ME, 'bob', 'Three.', 'The lake'))).status).toBe(200);
    // Drafts may share a name; only sending claims it.
    await draft(state, ME, 'alice', 'Four.', 'Same');
    expect((await send(state, ME, await draft(state, ME, 'alice', 'Five.', 'Same'))).status).toBe(200);
  });

  it('never lets two letters of one name sent at once both through', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const one = await draft(state, ME, 'alice', 'A.', 'Twice');
    const two = await draft(state, ALICE, 'michael', 'B.', 'twice');
    const statuses = (await Promise.all([send(state, ME, one), send(state, ALICE, two)])).map((response) => response.status);
    expect(statuses.sort()).toEqual([200, 409]);
  });

  it('keeps the name out of D1: only a keyed hash of it is stored', async () => {
    const state = setup();
    await signIn(state, ME);
    await send(state, ME, await draft(state, ME, 'alice', 'Body.', SECRET_PHRASE));
    const stored = JSON.stringify(state.db.rowsOf('letters'));
    expect(stored).not.toContain(SECRET_PHRASE);
    expect(state.db.rowsOf('letters')[0]?.['name_key']).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('letters: dated names', () => {
  const sent = async (response: Response) => {
    expect(response.status).toBe(200);
    return ((await response.json()) as LetterResponse).letter;
  };

  it("names a letter sent without one by the writer's date and its number among the pair's letters of that date", async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    // Noon UTC on December 20 is already December 21 in Kiritimati (UTC+14).
    const east = 'Pacific/Kiritimati';
    expect(await sent(await send(state, ME, await draft(state, ME, 'alice', 'One.', ''), east))).toMatchObject({
      title: '2026.12.21-1',
      writtenOn: '2026-12-21',
    });
    expect((await sent(await send(state, ME, await draft(state, ME, 'alice', 'Two.', ' '), east))).title).toBe('2026.12.21-2');
    // Both people's letters count, so the name needs no writer to be unique.
    expect((await sent(await send(state, ALICE, await draft(state, ALICE, 'michael', 'Three.', ''), east))).title).toBe('2026.12.21-3');
    // A named letter is called by its name, but it is still one of that day's letters.
    expect(await sent(await send(state, ME, await draft(state, ME, 'alice', 'Four.', 'Pears'), east))).toMatchObject({
      title: 'Pears',
      writtenOn: '2026-12-21',
    });
    expect((await sent(await send(state, ALICE, await draft(state, ALICE, 'michael', 'Five.', ''), east))).title).toBe('2026.12.21-5');
    expect((await sent(await send(state, ALICE, await draft(state, ALICE, 'michael', 'Six.', ''), 'UTC'))).title).toBe('2026.12.20-1');
  });

  it("dates a letter by the Worker's clock in the writer's time zone, and keeps the zone sealed with it", async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    // 02:30 UTC on December 21: still the evening of the 20th in New York, the morning of the 21st in Tokyo.
    state.at = Date.UTC(2026, 11, 21, 2, 30);
    expect(await sent(await send(state, ME, await draft(state, ME, 'alice', 'From New York.', ''), 'America/New_York'))).toMatchObject({
      title: '2026.12.20-1',
      writtenOn: '2026-12-20',
      timeZone: 'America/New_York',
    });
    const tokyo = await sent(await send(state, ALICE, await draft(state, ALICE, 'michael', 'From Tokyo.', 'Morning'), 'Asia/Tokyo'));
    expect(tokyo).toMatchObject({ writtenOn: '2026-12-21', timeZone: 'Asia/Tokyo' });
    // The reader sees the writer's zone, whichever side they are on.
    expect((await thread(state, ME, 'alice')).letters.map((letter) => letter.timeZone)).toEqual(['America/New_York', 'Asia/Tokyo']);
    // A zone is kept in its canonical spelling, UTC when the page sends none.
    expect((await sent(await send(state, ME, await draft(state, ME, 'alice', 'Lower case.', ''), 'asia/tokyo'))).timeZone).toBe('Asia/Tokyo');
    expect(await sent(await send(state, ME, await draft(state, ME, 'alice', 'None.', '')))).toMatchObject({ writtenOn: '2026-12-21', timeZone: 'UTC' });
    // The zone is sealed with the text, not stored where D1 can read it.
    expect(JSON.stringify(state.db.rowsOf('letters'))).not.toContain('Tokyo');
    // A draft has no zone until it is sent.
    await draft(state, ME, 'alice', 'Still writing.', '');
    expect((await thread(state, ME, 'alice')).letters.find((letter) => letter.status === 'draft')?.timeZone).toBeNull();
  });

  it('refuses a time zone that is not a real one', async () => {
    const state = setup();
    await signIn(state, ME);
    for (const zone of ['Mars/Olympus_Mons', '', 'x'.repeat(65), 12, null, '+05:00', '-23:59']) {
      const response = await send(state, ME, await draft(state, ME, 'alice', 'Bad.', ''), zone);
      expect(response.status, String(zone)).toBe(422);
      expect(await response.json()).toMatchObject({ error: 'bad-time-zone' });
    }
  });

  it('lets a reply quote a letter by its dated name, and only by the right one', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    await sent(await send(state, ME, await draft(state, ME, 'alice', 'The pears are ripe.', ''), 'UTC'));
    await sent(await send(state, ME, await draft(state, ME, 'alice', 'And the figs.', ''), 'UTC'));
    const right = '> [2026.12.20-2] the figs\n\nGood.';
    expect((await send(state, ALICE, await draft(state, ALICE, 'michael', right, ''))).status).toBe(200);
    const refused = await send(state, ALICE, await draft(state, ALICE, 'michael', '> [2026.12.20-1] the figs\n\nNo.', ''));
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: 'bad-quote', name: '2026.12.20-1' });
  });

  it('gives two letters without names sealed at once different numbers', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const one = await draft(state, ME, 'alice', 'A.', '');
    const two = await draft(state, ALICE, 'michael', 'B.', '');
    const letters = await Promise.all([send(state, ME, one, 'UTC'), send(state, ALICE, two, 'UTC')].map(async (r) => sent(await r)));
    expect(letters.map((letter) => letter.title).sort()).toEqual(['2026.12.20-1', '2026.12.20-2']);
  });

  it('keeps the dated name sealed like any name', async () => {
    const state = setup();
    await signIn(state, ME);
    await sent(await send(state, ME, await draft(state, ME, 'alice', 'Body.', ''), 'UTC'));
    expect(JSON.stringify(state.db.rowsOf('letters'))).not.toContain('2026.12.20-1');
  });
});

describe('letters: inks and envelopes', () => {
  it('lets a person choose their ink, seals each letter in the ink it was written in', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    // Before any choice, a letter is sealed in the ink picked for its writer in this pair, by the
    // same rule the site colours with, so choosing an ink later doesn't recolour it.
    await send(state, ME, await draft(state, ME, 'alice', 'Picked for me.'));
    const picked = pairInks({ handle: 'michael', ink: null }, { handle: 'alice', ink: null }).me;
    expect((await thread(state, ALICE, 'michael')).letters[0]?.ink).toBe(picked);
    const set = await state.call('PUT', 'me', { as: ME, body: { ink: 'teal' } });
    expect(((await set.json()) as { me: { ink: string } }).me.ink).toBe('teal');
    const first = await draft(state, ME, 'alice', 'In teal.');
    expect((await thread(state, ME, 'alice')).letters.find((letter) => letter.status === 'draft')?.ink).toBe('teal');
    await send(state, ME, first);
    await state.call('PUT', 'me', { as: ME, body: { ink: 'oxblood' } });
    await send(state, ME, await draft(state, ME, 'alice', 'In oxblood.'));
    const seen = await thread(state, ALICE, 'michael');
    expect(seen.letters.map((letter) => letter.ink)).toEqual([picked, 'teal', 'oxblood']);
    expect(seen.with.ink).toBe('oxblood');
    expect((await state.call('PUT', 'me', { as: ME, body: { ink: 'glitter' } })).status).toBe(400);
    await state.call('PUT', 'me', { as: ME, body: { ink: null } });
    expect((await thread(state, ALICE, 'michael')).with.ink).toBeNull();
  });

  it("keeps each person's envelope for a pair to themselves", async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const list = async (as: Person) =>
      ((await (await state.call('GET', 'correspondences', { as })).json()) as CorrespondencesResponse).correspondences[0];
    expect((await list(ME))?.envelope).toBeNull();
    expect((await state.call('PUT', 'with/alice/envelope', { as: ME, body: { envelope: 'airmail' } })).status).toBe(204);
    expect((await state.call('PUT', 'with/alice/envelope', { as: ME, body: { envelope: 'kraft' } })).status).toBe(204);
    expect((await list(ME))?.envelope).toBe('kraft');
    expect((await list(ALICE))?.envelope).toBeNull();
    expect((await state.call('PUT', 'with/alice/envelope', { as: ME, body: { envelope: 'velvet' } })).status).toBe(400);
    await state.call('PUT', 'with/alice/envelope', { as: ME, body: { envelope: null } });
    expect((await list(ME))?.envelope).toBeNull();
  });
});

const GOOGLE_CLIENT = 'client-123.apps.googleusercontent.com';

function base64Url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A stand-in for Google: an RSA key whose public half the Worker fetches, and a way to sign ID tokens with it. */
async function googleSigner(kid = 'key-1') {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return {
    keys: { keys: [{ kty: 'RSA', n: jwk.n, e: jwk.e, kid, alg: 'RS256', use: 'sig' }] },
    async sign(claims: Record<string, unknown>, headerKid = kid): Promise<string> {
      const head = base64Url(JSON.stringify({ alg: 'RS256', kid: headerKid, typ: 'JWT' }));
      const body = base64Url(JSON.stringify(claims));
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
      return `${head}.${body}.${base64Url(new Uint8Array(signature))}`;
    },
  };
}

describe('letters: Google sign-in', () => {
  type Signer = Awaited<ReturnType<typeof googleSigner>>;

  async function googleSetup(): Promise<{ state: Setup; google: Signer }> {
    const state = setup({ GOOGLE_CLIENT_ID: GOOGLE_CLIENT });
    const google = await googleSigner();
    state.googleKeys = google.keys;
    return { state, google };
  }

  /** A fresh nonce from the Worker, and a Google ID token carrying it (claims overridable). */
  async function credential(state: Setup, google: Signer, sub: string, claims: Record<string, unknown> = {}) {
    const options = (await (await state.call('POST', 'google/options')).json()) as GoogleOptionsResponse;
    const nowSeconds = Math.floor(state.at / 1000);
    const token = await google.sign({
      iss: 'https://accounts.google.com',
      aud: GOOGLE_CLIENT,
      sub,
      email: 'carol@example.com',
      name: 'Carol Example',
      iat: nowSeconds,
      exp: nowSeconds + 3600,
      nonce: options.nonce,
      ...claims,
    });
    return { challengeId: options.challengeId, credential: token };
  }

  async function invite(state: Setup): Promise<string> {
    const response = await state.call('POST', 'invites', { as: ME, body: { kind: 'correspond' } });
    return ((await response.json()) as InviteCreateResponse).token;
  }

  it('is off until a client id is set', async () => {
    const state = setup();
    await signIn(state, ME);
    expect((await state.call('POST', 'google/options')).status).toBe(503);
  });

  it('makes an account with Google from an invite, then signs in with Google, keeping only its id', async () => {
    const { state, google } = await googleSetup();
    await signIn(state, ME);
    const token = await invite(state);
    const redeemed = await state.call('POST', `invite/${token}/redeem`, {
      body: { google: await credential(state, google, 'google-carol'), displayName: 'Carol', handle: 'carol' },
    });
    expect(redeemed.status).toBe(200);
    const made = (await redeemed.json()) as InviteRedeemResponse;
    expect(made.session?.me).toEqual({ handle: 'carol', displayName: 'Carol', ink: null });
    expect(made.with?.handle).toBe('michael');
    // Google's id is kept; the email and name in the token never are.
    const stored = JSON.stringify(state.db.rowsOf('accounts'));
    expect(stored).toContain('google-carol');
    expect(stored).not.toContain('carol@example.com');
    expect(stored).not.toContain('Carol Example');

    const signedIn = await state.call('POST', 'session/google', { body: await credential(state, google, 'google-carol') });
    const session = (await signedIn.json()) as LettersSessionResponse;
    expect(session.me.handle).toBe('carol');
    expect(((await (await state.call('GET', 'me', { as: session.token })).json()) as LettersMeResponse).google).toBe(true);
    expect((await state.call('GET', 'with/michael', { as: session.token })).status).toBe(200);
  });

  it('says an account opens with Google only when it does', async () => {
    const { state, google } = await googleSetup();
    await signIn(state, BOB);
    const read = async () => ((await (await state.call('GET', 'me', { as: BOB })).json()) as LettersMeResponse).google;
    expect(await read()).toBe(false);
    await state.call('PUT', 'me/google', { as: BOB, body: await credential(state, google, 'google-bob') });
    expect(await read()).toBe(true);
  });

  it('never makes an account from a Google sign-in alone', async () => {
    const { state, google } = await googleSetup();
    const response = await state.call('POST', 'session/google', { body: await credential(state, google, 'google-nobody') });
    expect(response.status).toBe(403);
    expect(state.db.rowsOf('accounts')).toHaveLength(3);
  });

  it('accepts an invite as the account a Google account already opens, so it makes no second account', async () => {
    const { state, google } = await googleSetup();
    await signIn(state, ME, BOB);
    expect((await state.call('PUT', 'me/google', { as: BOB, body: await credential(state, google, 'google-bob') })).status).toBe(200);
    const accounts = state.db.rowsOf('accounts').length;
    const redeemed = await state.call('POST', `invite/${await invite(state)}/redeem`, {
      body: { google: await credential(state, google, 'google-bob'), displayName: 'Someone else', handle: 'someone-else' },
    });
    expect(((await redeemed.json()) as InviteRedeemResponse).session?.me.handle).toBe('bob');
    expect(state.db.rowsOf('accounts')).toHaveLength(accounts);
    expect((await state.call('GET', 'with/michael', { as: BOB })).status).toBe(200);
    // Your own invite, opened with your own Google, is still your own invite.
    await state.call('PUT', 'me/google', { as: ME, body: await credential(state, google, 'google-me') });
    const own = await state.call('POST', `invite/${await invite(state)}/redeem`, { body: { google: await credential(state, google, 'google-me') } });
    expect(own.status).toBe(409);
  });

  it('refuses a token that is not Google\'s, not for this site, stale, or made for another sign-in', async () => {
    const { state, google } = await googleSetup();
    await signIn(state, ALICE);
    await state.call('PUT', 'me/google', { as: ALICE, body: await credential(state, google, 'google-alice') });
    const attempt = async (body: unknown) => (await state.call('POST', 'session/google', { body })).status;
    expect(await attempt(await credential(state, google, 'google-alice'))).toBe(200);
    expect(await attempt(await credential(state, google, 'google-alice', { aud: 'someone-elses-client' }))).toBe(401);
    expect(await attempt(await credential(state, google, 'google-alice', { iss: 'https://evil.example' }))).toBe(401);
    expect(await attempt(await credential(state, google, 'google-alice', { exp: Math.floor(state.at / 1000) - 120 }))).toBe(401);
    expect(await attempt(await credential(state, google, 'google-alice', { iat: Math.floor(state.at / 1000) + 600 }))).toBe(401);
    expect(await attempt(await credential(state, google, 'google-alice', { nonce: 'a-nonce-the-worker-never-issued' }))).toBe(401);
    // Signed by a key that isn't Google's, under the name of Google's key.
    const impostor = await googleSigner();
    const forged = await credential(state, impostor, 'google-alice');
    expect(await attempt(forged)).toBe(401);
    // A challenge is good once: the same token can't be replayed.
    const once = await credential(state, google, 'google-alice');
    expect(await attempt(once)).toBe(200);
    expect(await attempt(once)).toBe(401);
    expect(await attempt({ challengeId: 'nope', credential: 'not.a.token' })).toBe(401);
  });

  it('adds Google to an account, refuses a Google account another uses, and keeps a way in when taking it off', async () => {
    const { state, google } = await googleSetup();
    await signIn(state, ME, ALICE, BOB);
    const added = await state.call('PUT', 'me/google', { as: ALICE, body: await credential(state, google, 'google-alice') });
    expect(((await added.json()) as LettersMeResponse).google).toBe(true);
    const taken = await state.call('PUT', 'me/google', { as: BOB, body: await credential(state, google, 'google-alice') });
    expect(taken.status).toBe(409);
    // Alice has no passkey here: Google is her only way in, so it stays.
    expect((await state.call('DELETE', 'me/google', { as: ALICE })).status).toBe(409);
    state.db.sqlite
      .prepare("INSERT INTO passkeys (credential_id, account_id, public_key, counter, transports, created_at) VALUES ('cred-a', ?, 'pk', 0, '[]', ?)")
      .run(ALICE.id, new Date(NOW).toISOString());
    const removed = await state.call('DELETE', 'me/google', { as: ALICE });
    expect(((await removed.json()) as LettersMeResponse).google).toBe(false);
    // The owner's GitHub is a way in too.
    await state.call('PUT', 'me/google', { as: ME, body: await credential(state, google, 'google-me') });
    expect((await state.call('DELETE', 'me/google', { as: ME })).status).toBe(200);
  });
});

describe('letters: invites and passkeys', () => {
  async function createInvite(state: Setup, as: Person, body: unknown): Promise<Response> {
    return state.call('POST', 'invites', { as, body });
  }

  async function inviteToken(state: Setup, as: Person, body: unknown): Promise<string> {
    const response = await createInvite(state, as, body);
    expect(response.status).toBe(200);
    return ((await response.json()) as InviteCreateResponse).token;
  }

  async function register(state: Setup, token: string, credentialId: string, profile?: unknown): Promise<Response> {
    const optionsResponse = await state.call('POST', `invite/${token}/register-options`, profile === undefined ? {} : { body: profile });
    if (optionsResponse.status !== 200) return optionsResponse;
    const options = (await optionsResponse.json()) as PasskeyOptionsResponse;
    // The fake answers with whatever challenge the Worker stored for this ceremony.
    const stored = state.db.rowsOf('challenges').find((row) => row['id'] === options.challengeId);
    return state.call('POST', `invite/${token}/redeem`, {
      body: { challengeId: options.challengeId, response: { ok: true, credentialId, challenge: stored?.['challenge'] } },
    });
  }

  it('lets someone new open a "write with me" invite, choose their own name and handle, and land in a pair', async () => {
    const state = setup();
    await signIn(state, ME);
    const token = await inviteToken(state, ME, { kind: 'correspond', displayName: 'Carol' });
    expect(state.db.rowsOf('invites').some((row) => row['token_hash'] === token)).toBe(false);

    const preview = (await (await state.call('GET', `invite/${token}`)).json()) as InvitePreviewResponse;
    expect(preview).toMatchObject({ kind: 'correspond', from: { handle: 'michael' }, displayName: 'Carol', handle: '' });

    // The suggested name is only a suggestion: the newcomer picks their own.
    const redeemed = (await (await register(state, token, 'cred-carol', { displayName: ' Caz ', handle: 'Caz-W' })).json()) as InviteRedeemResponse;
    expect(redeemed.with).toEqual({ handle: 'michael', displayName: 'Michael', ink: null });
    const session = redeemed.session as LettersSessionResponse;
    expect(session.me).toEqual({ handle: 'caz-w', displayName: 'Caz', ink: null });
    expect(session.canInvite).toBe(false);
    const list = (await (await state.call('GET', 'correspondences', { as: session.token })).json()) as CorrespondencesResponse;
    expect(list.correspondences.map((entry) => entry.with.handle)).toEqual(['michael']);

    // Single use.
    expect((await state.call('GET', `invite/${token}`)).status).toBe(404);
    expect((await register(state, token, 'cred-again', { displayName: 'Again', handle: 'again' })).status).toBe(404);
  });

  it('asks someone new for a usable name and a free handle before any passkey is made', async () => {
    const state = setup();
    await signIn(state, ME, BOB);
    const token = await inviteToken(state, ME, { kind: 'correspond' });
    for (const profile of [undefined, { displayName: '', handle: 'dan' }, { displayName: 'Dan', handle: 'invite' }, { displayName: 'D\u0007n', handle: 'dan' }]) {
      const response = await state.call('POST', `invite/${token}/register-options`, profile === undefined ? {} : { body: profile });
      expect(response.status, JSON.stringify(profile)).toBe(400);
    }
    expect((await state.call('POST', `invite/${token}/register-options`, { body: { displayName: 'Bob two', handle: 'bob' } })).status).toBe(409);
    expect(state.db.rowsOf('challenges')).toHaveLength(0);
  });

  it('binds the chosen name and handle to the passkey ceremony, so the redeem cannot swap them', async () => {
    const state = setup();
    await signIn(state, ME);
    const token = await inviteToken(state, ME, { kind: 'correspond' });
    const options = (await (await state.call('POST', `invite/${token}/register-options`, { body: { displayName: 'Dan', handle: 'dan' } })).json()) as PasskeyOptionsResponse;
    const stored = state.db.rowsOf('challenges').find((row) => row['id'] === options.challengeId);
    // The redeem body names no account at all: the handle comes from what the options were made for.
    const redeemed = (await (
      await state.call('POST', `invite/${token}/redeem`, {
        body: { challengeId: options.challengeId, response: { ok: true, credentialId: 'cred-dan', challenge: stored?.['challenge'] }, handle: 'mallory' },
      })
    ).json()) as InviteRedeemResponse;
    expect(redeemed.session?.me.handle).toBe('dan');
    // A challenge made for one invite doesn't redeem another.
    const other = await inviteToken(state, ME, { kind: 'correspond' });
    const second = (await (await state.call('POST', `invite/${token}/register-options`, { body: { displayName: 'Eve', handle: 'eve' } }))).status;
    expect(second).toBe(404);
    const otherOptions = (await (await state.call('POST', `invite/${other}/register-options`, { body: { displayName: 'Eve', handle: 'eve' } })).json()) as PasskeyOptionsResponse;
    const otherStored = state.db.rowsOf('challenges').find((row) => row['id'] === otherOptions.challengeId);
    const third = await inviteToken(state, ME, { kind: 'correspond' });
    const crossed = await state.call('POST', `invite/${third}/redeem`, {
      body: { challengeId: otherOptions.challengeId, response: { ok: true, credentialId: 'cred-eve', challenge: otherStored?.['challenge'] } },
    });
    expect(crossed.status).toBe(401);
  });

  it('refuses invites from a non-owner while invites are closed, and a suggested name that will not do', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    expect((await createInvite(state, ALICE, { kind: 'correspond', displayName: 'Dan' })).status).toBe(403);
    expect((await createInvite(state, ME, { kind: 'correspond', displayName: 'x'.repeat(81) })).status).toBe(400);
    expect((await createInvite(state, ME, { kind: 'new-account', displayName: 'Dan', handle: 'dan' })).status).toBe(400);
    const open = setup({ LETTERS_OPEN_INVITES: 'true' });
    await signIn(open, ALICE);
    expect((await createInvite(open, ALICE, { kind: 'correspond', displayName: 'Dan' })).status).toBe(200);
  });

  it('expires an invite after a week', async () => {
    const state = setup();
    await signIn(state, ME);
    const token = await inviteToken(state, ME, { kind: 'correspond', displayName: 'Carol' });
    state.at = NOW + 8 * MS_PER_DAY;
    expect((await state.call('GET', `invite/${token}`)).status).toBe(404);
  });

  it('lets someone signed in accept as themselves, so the invite never makes them a second account', async () => {
    const state = setup();
    await signIn(state, ME, BOB);
    const token = await inviteToken(state, ME, { kind: 'correspond', displayName: 'Robert' });
    const accounts = state.db.rowsOf('accounts').length;
    expect((await state.call('POST', `invite/${token}/redeem`)).status).toBe(401);
    expect((await state.call('POST', `invite/${token}/redeem`, { as: ME })).status).toBe(409);
    const redeemed = (await (await state.call('POST', `invite/${token}/redeem`, { as: BOB })).json()) as InviteRedeemResponse;
    expect(redeemed).toEqual({ session: null, with: { handle: 'michael', displayName: 'Michael', ink: null } });
    expect((await state.call('GET', 'with/michael', { as: BOB })).status).toBe(200);
    expect(state.db.rowsOf('accounts')).toHaveLength(accounts);
  });

  it('uses up an invite between two people who already write, and opens their letters', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    const token = await inviteToken(state, ME, { kind: 'correspond' });
    const redeemed = await state.call('POST', `invite/${token}/redeem`, { as: ALICE });
    expect(redeemed.status).toBe(200);
    expect(((await redeemed.json()) as InviteRedeemResponse).with?.handle).toBe('michael');
    expect(state.db.rowsOf('correspondences')).toHaveLength(1);
    expect((await state.call('GET', `invite/${token}`)).status).toBe(404);
  });

  it('adds a device to your own account, but not to someone else unless you are the owner', async () => {
    const state = setup();
    await signIn(state, ME, ALICE);
    expect((await createInvite(state, ALICE, { kind: 'add-device', handle: 'bob' })).status).toBe(404);
    const own = await inviteToken(state, ALICE, { kind: 'add-device', handle: 'alice' });
    const redeemed = (await (await register(state, own, 'cred-alice-laptop')).json()) as InviteRedeemResponse;
    expect(redeemed.with).toBeNull();
    expect(redeemed.session?.me.handle).toBe('alice');
    expect(await inviteToken(state, ME, { kind: 'add-device', handle: 'bob' })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('signs in with a registered passkey, once per challenge', async () => {
    const state = setup();
    await signIn(state, ME);
    const token = await inviteToken(state, ME, { kind: 'add-device', handle: 'alice' });
    await register(state, token, 'cred-alice');

    const options = (await (await state.call('POST', 'passkey/options')).json()) as PasskeyOptionsResponse;
    const answer = { challengeId: options.challengeId, response: { id: 'cred-alice', signature: 'good' } };
    const signedIn = (await (await state.call('POST', 'passkey/verify', { body: answer })).json()) as LettersSessionResponse;
    expect(signedIn.me.handle).toBe('alice');
    expect((await state.call('POST', 'passkey/verify', { body: answer })).status).toBe(401);
    expect(state.db.rowsOf('passkeys').find((row) => row['credential_id'] === 'cred-alice')?.['counter']).toBe(1);

    const again = (await (await state.call('POST', 'passkey/options')).json()) as PasskeyOptionsResponse;
    const forged = { challengeId: again.challengeId, response: { id: 'cred-alice', signature: 'forged' } };
    expect((await state.call('POST', 'passkey/verify', { body: forged })).status).toBe(401);
    const unknown = (await (await state.call('POST', 'passkey/options')).json()) as PasskeyOptionsResponse;
    const stranger = { challengeId: unknown.challengeId, response: { id: 'cred-nobody', signature: 'good' } };
    expect((await state.call('POST', 'passkey/verify', { body: stranger })).status).toBe(401);
  });
});
