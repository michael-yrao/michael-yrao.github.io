import { Provider, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { GOOGLE_CLIENT, GoogleIdentityLoader } from './letter-google-button.component';
import {
  MESSAGE_BAD_HANDLE,
  MESSAGE_GOOGLE_NEW,
  MESSAGE_HANDLE_TAKEN,
  MESSAGE_NEEDS_NAME,
  LetterInviteComponent,
} from './letter-invite.component';
import { InvitePreviewResponse } from './letters-contract';
import { LETTERS_SESSION_KEY, LettersSessionService } from './letters-session.service';
import { fakeGoogle } from './testing/fake-google';

const TOKEN = 'b'.repeat(64);
const MICHAEL = { handle: 'michael', displayName: 'Michael', ink: null };
const PREVIEW: InvitePreviewResponse = { kind: 'correspond', from: MICHAEL, displayName: 'Zoë Ann', handle: '', expiresAt: '2999-01-01T00:00:00Z' };

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

type Answer = (init: RequestInit | undefined) => Response;

/** The Worker as the invite page sees it, keyed `METHOD path`; anything else is a 404. */
function worker(answers: Record<string, Answer>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('letters/')[1]}`;
    return answers[key]?.(init) ?? reply({ error: 'not-found' }, 404);
  });
}

async function setup(extra: Provider[] = []): Promise<{ fixture: ComponentFixture<LetterInviteComponent>; navigate: ReturnType<typeof vi.fn> }> {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { isSignedIn: signal(false), getToken: async () => null, signIn: vi.fn() } },
      // After provideRouter, which brings its own ActivatedRoute.
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: TOKEN }) } } },
      ...extra,
    ],
  });
  const navigate = vi.fn(async () => true);
  TestBed.inject(Router).navigateByUrl = navigate;
  TestBed.inject(LettersSessionService).passkeyBrowser = async () => ({
    startRegistration: async () => ({ id: 'cred-new' }),
    startAuthentication: async () => ({ id: 'cred-old' }),
  });
  const fixture = TestBed.createComponent(LetterInviteComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return { fixture, navigate };
}

function text(fixture: ComponentFixture<LetterInviteComponent>): string {
  return ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
}

describe('LetterInviteComponent', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('lets someone new choose their own name and handle, starting from the suggestion, then saves a passkey', async () => {
    const fetchMock = worker({
      [`GET invite/${TOKEN}`]: () => reply(PREVIEW),
      [`POST invite/${TOKEN}/register-options`]: () => reply({ challengeId: 'c1', options: {} }),
      [`POST invite/${TOKEN}/redeem`]: () =>
        reply({ session: { token: 't', expiresAt: '2999-01-01T00:00:00Z', me: { handle: 'zo', displayName: 'Zo', ink: null }, canInvite: false }, with: MICHAEL }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { fixture, navigate } = await setup();
    const component = fixture.componentInstance;
    expect(text(fixture)).toContain('Dear Zoë Ann, write to me?');
    expect(text(fixture)).toContain('Already write letters here?');
    // The handle follows the name until it is edited.
    expect(component.handle()).toBe('zoe-ann');
    component.onName('Zo');
    expect(component.handle()).toBe('zo');

    component.onName('  ');
    await component.savePasskey();
    expect(component.problem()).toBe(MESSAGE_NEEDS_NAME);
    component.onName('Zo');
    component.onHandle('Not A Handle');
    await component.savePasskey();
    expect(component.problem()).toBe(MESSAGE_BAD_HANDLE);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('register-options'))).toBe(false);

    component.onHandle('zo');
    await component.savePasskey();
    const options = fetchMock.mock.calls.find(([url]) => String(url).endsWith('register-options'));
    expect(JSON.parse(String(options?.[1]?.body))).toEqual({ displayName: 'Zo', handle: 'zo' });
    expect(navigate).toHaveBeenCalledWith('/letter/michael');
    expect(JSON.parse(localStorage.getItem(LETTERS_SESSION_KEY) ?? '{}').me.handle).toBe('zo');
  });

  it('says so when the handle is taken, before any passkey is made', async () => {
    vi.stubGlobal(
      'fetch',
      worker({
        [`GET invite/${TOKEN}`]: () => reply(PREVIEW),
        [`POST invite/${TOKEN}/register-options`]: () => reply({ error: 'handle-taken' }, 409),
      }),
    );
    const { fixture } = await setup();
    await fixture.componentInstance.savePasskey();
    fixture.detectChanges();
    expect(text(fixture)).toContain(MESSAGE_HANDLE_TAKEN);
  });

  it('lets someone signed in accept as themselves, with no form for a new account', async () => {
    localStorage.setItem(LETTERS_SESSION_KEY, JSON.stringify({ token: 't', expiresAt: '2999-01-01T00:00:00Z', me: { handle: 'carol', displayName: 'Carol', ink: null }, canInvite: false }));
    const fetchMock = worker({
      [`GET invite/${TOKEN}`]: () => reply(PREVIEW),
      [`POST invite/${TOKEN}/redeem`]: () => reply({ session: null, with: MICHAEL }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { fixture, navigate } = await setup();
    expect(text(fixture)).toContain('Accept as Carol');
    expect(text(fixture)).toContain('Not Carol? Sign out');
    expect((fixture.nativeElement as HTMLElement).querySelector('form.newcomer')).toBeNull();
    await fixture.componentInstance.accept();
    const redeem = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/redeem'));
    expect(redeem?.[1]?.body).toBeUndefined();
    expect(navigate).toHaveBeenCalledWith('/letter/michael');
  });

  it('opens the invite with Google: a new Google account needs the name and handle, which go with it', async () => {
    const fake = fakeGoogle();
    const bodies: unknown[] = [];
    const fetchMock = worker({
      [`GET invite/${TOKEN}`]: () => reply({ ...PREVIEW, displayName: '' }),
      'POST google/options': () => reply({ challengeId: 'g1', nonce: 'n1' }),
      [`POST invite/${TOKEN}/redeem`]: (init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(body);
        if (body['handle'] === undefined) return reply({ error: 'invalid-profile' }, 400);
        return reply({ session: { token: 't', expiresAt: '2999-01-01T00:00:00Z', me: { handle: 'zo', displayName: 'Zo', ink: null }, canInvite: false }, with: MICHAEL });
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    const { fixture, navigate } = await setup([
      { provide: GOOGLE_CLIENT, useValue: 'client-1' },
      { provide: GoogleIdentityLoader, useValue: { load: async () => fake.google } },
    ]);
    // The button draws once the card is up: after its own render, Google's script and a nonce.
    for (let turn = 0; turn < 3; turn++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
    expect(text(fixture)).toContain('Continue with Google');
    const component = fixture.componentInstance;

    // Nothing typed yet: the Google account might already open letters, so it is tried without a profile.
    await component.withGoogle({ challengeId: 'g1', credential: 'token-a' });
    expect(bodies[0]).toEqual({ google: { challengeId: 'g1', credential: 'token-a' } });
    expect(component.problem()).toBe(MESSAGE_GOOGLE_NEW);

    component.onName('Zo');
    await component.withGoogle({ challengeId: 'g2', credential: 'token-b' });
    expect(bodies[1]).toEqual({ google: { challengeId: 'g2', credential: 'token-b' }, displayName: 'Zo', handle: 'zo' });
    expect(navigate).toHaveBeenCalledWith('/letter/michael');
  });
});
