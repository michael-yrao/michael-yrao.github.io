import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { LettersSessionResponse } from './letters-contract';
import { LETTERS_SESSION_KEY, LettersSessionService, PasskeyBrowser, parseStoredSession } from './letters-session.service';

const FUTURE = '2999-01-01T00:00:00.000Z';
const SESSION: LettersSessionResponse = {
  token: 'letters-token',
  expiresAt: FUTURE,
  me: { handle: 'alice', displayName: 'Alice', ink: 'forest' },
  canInvite: false,
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function setup(githubSignedIn = false): LettersSessionService {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AuthService,
        useValue: { isSignedIn: signal(githubSignedIn), getToken: async () => (githubSignedIn ? 'gh-token' : null), signIn: vi.fn() },
      },
    ],
  });
  return TestBed.inject(LettersSessionService);
}

describe('parseStoredSession', () => {
  it('accepts a whole, unexpired session and refuses the rest', () => {
    expect(parseStoredSession(SESSION)).toEqual(SESSION);
    expect(parseStoredSession({ ...SESSION, expiresAt: '2000-01-01T00:00:00Z' })).toBeNull();
    expect(parseStoredSession({ ...SESSION, token: '' })).toBeNull();
    expect(parseStoredSession({ ...SESSION, me: { handle: 'x' } })).toBeNull();
    // Stored before inks existed, or an ink the site no longer has: read as not chosen.
    expect(parseStoredSession({ ...SESSION, me: { handle: 'a', displayName: 'A' } })?.me.ink).toBeNull();
    expect(parseStoredSession({ ...SESSION, me: { handle: 'a', displayName: 'A', ink: 'glitter' } })?.me.ink).toBeNull();
    expect(parseStoredSession('nope')).toBeNull();
  });
});

describe('LettersSessionService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('mints a letters session from the GitHub sign-in, once, and stores it', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => reply(SESSION));
    vi.stubGlobal('fetch', fetchMock);
    const service = setup(true);
    const [first, second] = await Promise.all([service.ensure(), service.ensure()]);
    expect(first && second).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('letters/session/github');
    expect(service.me()).toEqual(SESSION.me);
    expect(JSON.parse(localStorage.getItem(LETTERS_SESSION_KEY) ?? '{}').token).toBe('letters-token');
  });

  it('stays signed out without GitHub or a stored session', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await setup(false).ensure()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs in with a passkey, sending the browser answer back with the challenge id', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('passkey/options') ? reply({ challengeId: 'c1', options: { challenge: 'x' } }) : reply(SESSION),
    );
    vi.stubGlobal('fetch', fetchMock);
    const service = setup();
    const browser: PasskeyBrowser = {
      startAuthentication: vi.fn(async () => ({ id: 'cred' })),
      startRegistration: vi.fn(),
    };
    service.passkeyBrowser = async () => browser;
    expect(await service.passkeySignIn()).toBe(true);
    const verify = fetchMock.mock.calls.find(([url]) => String(url).endsWith('passkey/verify'));
    expect(JSON.parse(String(verify?.[1]?.body))).toEqual({ challengeId: 'c1', response: { id: 'cred' } });
    expect(service.session()?.token).toBe('letters-token');
  });

  it('reports a cancelled passkey prompt as a failed sign-in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ challengeId: 'c1', options: {} })));
    const service = setup();
    service.passkeyBrowser = async () => ({
      startAuthentication: async () => {
        throw new Error('NotAllowedError');
      },
      startRegistration: vi.fn(),
    });
    expect(await service.passkeySignIn()).toBe(false);
  });

  it('sends the bearer and signs out on a 401', async () => {
    localStorage.setItem(LETTERS_SESSION_KEY, JSON.stringify(SESSION));
    const fetchMock = vi.fn<typeof fetch>(async () => reply({ error: 'signed-out' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    const service = setup();
    expect(service.me()?.handle).toBe('alice');
    await service.request('correspondences');
    const init = fetchMock.mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer letters-token');
    expect(service.session()).toBeNull();
    expect(localStorage.getItem(LETTERS_SESSION_KEY)).toBeNull();
  });

  it('changes the ink and keeps the answer in the stored session; a refusal changes nothing', async () => {
    localStorage.setItem(LETTERS_SESSION_KEY, JSON.stringify(SESSION));
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === 'PUT'
        ? reply({ me: { ...SESSION.me, ink: JSON.parse(String(init.body)).ink }, canInvite: false })
        : reply({ me: { ...SESSION.me, ink: 'teal' }, canInvite: false }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const service = setup();
    expect(await service.setInk('plum')).toBe(true);
    expect(service.me()?.ink).toBe('plum');
    expect(JSON.parse(localStorage.getItem(LETTERS_SESSION_KEY)!).me.ink).toBe('plum');
    await service.refreshMe();
    expect(service.me()?.ink).toBe('teal');
    fetchMock.mockImplementation(async () => reply({ error: 'invalid-ink' }, 400));
    expect(await service.setInk('plum')).toBe(false);
    expect(service.me()?.ink).toBe('teal');
  });
});
