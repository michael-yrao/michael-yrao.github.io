import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { CorrespondencesResponse } from './letters-contract';
import { LETTERS_SESSION_KEY } from './letters-session.service';
import { LettersHomeComponent, handleFromName, stackOf, waitingLine } from './letters-home.component';

const LIST: CorrespondencesResponse = {
  correspondences: [
    { with: { handle: 'alice', displayName: 'Alice' }, lastSentAt: '2026-12-01T00:00:00Z', sentCount: 3, unreadCount: 2 },
  ],
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

async function setup(): Promise<ComponentFixture<LettersHomeComponent>> {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { isSignedIn: signal(false), getToken: async () => null, signIn: vi.fn() } },
      provideRouter([]),
    ],
  });
  const fixture = TestBed.createComponent(LettersHomeComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return fixture;
}

function text(fixture: ComponentFixture<LettersHomeComponent>): string {
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}

describe('LettersHomeComponent', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('offers passkey and GitHub sign-in when signed out', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const fixture = await setup();
    expect(text(fixture)).toContain('Open with your passkey');
    expect(text(fixture)).toContain('sign in with GitHub');
  });

  it('shows an envelope for each person I write to, sealed while letters wait, and makes an invite link', async () => {
    localStorage.setItem(
      LETTERS_SESSION_KEY,
      JSON.stringify({ token: 't', expiresAt: '2999-01-01T00:00:00Z', me: { handle: 'michael', displayName: 'Michael' }, canInvite: true }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('invites') ? reply({ token: 'a'.repeat(64), expiresAt: '2026-12-27T00:00:00Z' }) : reply(LIST),
      ),
    );
    const fixture = await setup();
    expect(text(fixture)).toContain('Michael.');
    expect(text(fixture)).toContain('2 letters are waiting for you.');
    const envelope = fixture.nativeElement.querySelector('a.envelope') as HTMLAnchorElement;
    expect(envelope.getAttribute('href')).toBe('/letter/alice');
    expect(envelope.classList).toContain('envelope--sealed');
    expect(envelope.dataset['stack']).toBe('2');
    expect(envelope.querySelector('.envelope__waiting')?.getAttribute('aria-label')).toBe('2 unread');
    expect(envelope.querySelector('.envelope__seal')?.textContent?.trim()).toBe('A');

    const component = fixture.componentInstance;
    component.openInvite('new-account');
    await component.createInvite('Carol', 'carol');
    expect(component.inviteUrl()).toMatch(/\/letter\/invite\/a{64}$/);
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
