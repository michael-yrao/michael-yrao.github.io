import { Provider, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { CorrespondencesResponse } from './letters-contract';
import { LETTERS_SESSION_KEY } from './letters-session.service';
import { fakeGoogle } from './testing/fake-google';
import { GOOGLE_CLIENT, GoogleIdentityLoader } from './letter-google-button.component';
import { LettersHomeComponent, MESSAGE_GOOGLE_NO_ACCOUNT, stackOf, waitingLine } from './letters-home.component';
import { handleFromName } from './letters-view';

const LIST: CorrespondencesResponse = {
  correspondences: [
    {
      with: { handle: 'alice', displayName: 'Alice', ink: null },
      lastSentAt: '2026-12-01T00:00:00Z',
      sentCount: 3,
      unreadCount: 2,
      envelope: 'kraft',
    },
  ],
};

const MICHAEL = { handle: 'michael', displayName: 'Michael', ink: null };

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function signIn(): void {
  localStorage.setItem(
    LETTERS_SESSION_KEY,
    JSON.stringify({ token: 't', expiresAt: '2999-01-01T00:00:00Z', me: MICHAEL, canInvite: true }),
  );
}

type Answer = (init: RequestInit | undefined) => Response;

/** The Worker as the home page sees it; `overrides` are keyed `METHOD path`. */
function worker(overrides: Record<string, Answer> = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('letters/')[1]}`;
    const override = overrides[key];
    if (override !== undefined) return override(init);
    if (key === 'GET me') return reply({ me: MICHAEL, canInvite: true });
    if (key === 'POST invites') return reply({ token: 'a'.repeat(64), expiresAt: '2026-12-27T00:00:00Z' });
    return reply(LIST);
  });
}

async function setup(extra: Provider[] = []): Promise<ComponentFixture<LettersHomeComponent>> {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { isSignedIn: signal(false), getToken: async () => null, signIn: vi.fn() } },
      provideRouter([]),
      ...extra,
    ],
  });
  const fixture = TestBed.createComponent(LettersHomeComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return fixture;
}

async function settle(fixture: ComponentFixture<LettersHomeComponent>): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }
}

function text(fixture: ComponentFixture<LettersHomeComponent>): string {
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}

describe('LettersHomeComponent', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('offers a passkey when signed out, and no GitHub: that is the owner\'s, through the site', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const fixture = await setup();
    expect(text(fixture)).toContain('Open with your passkey');
    expect(text(fixture)).not.toContain('GitHub');
  });

  it('signs in with Google when a client id is set, and says so when that Google account opens no letters', async () => {
    const fake = fakeGoogle();
    let known = false;
    vi.stubGlobal(
      'fetch',
      worker({
        'POST google/options': () => reply({ challengeId: 'c1', nonce: 'n1' }),
        'POST session/google': () =>
          known ? reply({ token: 't2', expiresAt: '2999-01-01T00:00:00Z', me: MICHAEL, canInvite: true }) : reply({ error: 'no-account' }, 403),
        'GET me': () => reply({ me: MICHAEL, canInvite: true, google: true }),
      }),
    );
    const fixture = await setup([
      { provide: GOOGLE_CLIENT, useValue: 'client-1' },
      { provide: GoogleIdentityLoader, useValue: { load: async () => fake.google } },
    ]);
    expect(text(fixture)).toContain('Continue with Google');
    fake.press('token-a');
    await settle(fixture);
    expect(text(fixture)).toContain(MESSAGE_GOOGLE_NO_ACCOUNT);
    known = true;
    fake.press('token-b');
    await settle(fixture);
    expect(JSON.parse(localStorage.getItem(LETTERS_SESSION_KEY) ?? '{}').token).toBe('t2');
    // Signed in, the desk says Google opens these letters, with a way to stop.
    expect(text(fixture)).toContain('Google opens your letters too.');
  });

  it('shows an envelope for each person I write to, sealed while letters wait, and makes an invite link', async () => {
    signIn();
    vi.stubGlobal('fetch', worker());
    const fixture = await setup();
    expect(text(fixture)).toContain('Michael.');
    expect(text(fixture)).toContain('2 letters are waiting for you.');
    const envelope = fixture.nativeElement.querySelector('a.envelope') as HTMLAnchorElement;
    expect(envelope.getAttribute('href')).toBe('/letter/alice');
    expect(envelope.classList).toContain('envelope--sealed');
    expect(envelope.dataset['stack']).toBe('2');
    expect(envelope.dataset['envelope']).toBe('kraft');
    expect(envelope.querySelector('.envelope__waiting')?.getAttribute('aria-label')).toBe('2 unread');
    expect(envelope.querySelector('.envelope__seal')?.textContent?.trim()).toBe('A');

    const component = fixture.componentInstance;
    component.openInvite('correspond');
    await component.createInvite(' Carol ');
    expect(component.inviteUrl()).toMatch(/\/letter\/invite\/a{64}$/);
    // One kind of invite: the name is only a suggestion, and no handle is chosen for them.
    const made = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('invites'));
    expect(JSON.parse(String(made?.[1]?.body))).toEqual({ kind: 'correspond', displayName: 'Carol', handle: '' });
  });

  it('puts a person in the envelope I choose for them, and puts it back when the Worker refuses', async () => {
    signIn();
    const fetchMock = worker();
    vi.stubGlobal('fetch', fetchMock);
    const fixture = await setup();
    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('button.envelope-choice')!.click();
    fixture.detectChanges();
    const swatches = [...element.querySelectorAll<HTMLButtonElement>('button.swatch')];
    expect(swatches.map((swatch) => swatch.dataset['envelope'])).toEqual(['cream', 'kraft', 'airmail', 'blush', 'sage', 'slate', 'night', 'linen']);
    expect(swatches[1]!.getAttribute('aria-checked')).toBe('true');
    swatches[4]!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    const put = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('with/alice/envelope') && init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ envelope: 'sage' });
    expect(element.querySelector<HTMLElement>('a.envelope')!.dataset['envelope']).toBe('sage');

    vi.stubGlobal('fetch', worker({ 'PUT with/alice/envelope': () => reply({ error: 'x' }, 500) }));
    await fixture.componentInstance.chooseEnvelope(fixture.componentInstance.correspondences()![0]!, 'night');
    fixture.detectChanges();
    expect(element.querySelector<HTMLElement>('a.envelope')!.dataset['envelope']).toBe('sage');
    expect(fixture.componentInstance.error()).toBe("Couldn't change the envelope.");
  });

  it('lets me choose the ink I write in', async () => {
    signIn();
    const fetchMock = worker({
      'PUT me': (init) => reply({ me: { ...MICHAEL, ink: JSON.parse(String(init?.body)).ink }, canInvite: true }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const fixture = await setup();
    expect(text(fixture)).toContain('Your ink was picked for you.');
    fixture.componentInstance.isInkOpen.set(true);
    fixture.detectChanges();
    const plum = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input[value="plum"]')!;
    plum.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    expect(fixture.componentInstance.letters.me()?.ink).toBe('plum');
    expect(JSON.parse(localStorage.getItem(LETTERS_SESSION_KEY)!).me.ink).toBe('plum');
    fixture.componentInstance.isInkOpen.set(false);
    fixture.detectChanges();
    expect(text(fixture)).toContain('You write in plum ink.');
    // The ink changing is not a new sign-in: the envelopes are not fetched again.
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('correspondences'))).toHaveLength(1);
  });

  it('words what is waiting and how thick a bundle is', () => {
    const entry = (unreadCount: number, sentCount = 1) => ({ ...LIST.correspondences[0]!, unreadCount, sentCount });
    expect(waitingLine([])).toBe('Your desk is clear.');
    expect(waitingLine([entry(0)])).toContain('Nothing new');
    expect(waitingLine([entry(1)])).toBe('A letter is waiting for you.');
    expect(waitingLine([entry(1), entry(2)])).toBe('3 letters are waiting for you.');
    expect([0, 1, 2, 5, 6, 40].map((sent) => stackOf(entry(0, sent)))).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it('suggests a handle from a name', () => {
    expect(handleFromName('  Zoë  Ann ')).toBe('zoe-ann');
  });
});
