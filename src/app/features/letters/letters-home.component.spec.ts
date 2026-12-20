import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { CorrespondencesResponse } from './letters-contract';
import { LETTERS_SESSION_KEY } from './letters-session.service';
import { LettersHomeComponent, handleFromName } from './letters-home.component';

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
    expect(text(fixture)).toContain('Sign in with a passkey');
    expect(text(fixture)).toContain('Sign in with GitHub');
  });

  it('lists the people I write to, with their unread count, and makes an invite link', async () => {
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
    expect(text(fixture)).toContain('Alice');
    expect(fixture.nativeElement.querySelector('.person__unread')?.textContent).toBe('2');

    const component = fixture.componentInstance;
    component.openInvite('new-account');
    await component.createInvite('Carol', 'carol');
    expect(component.inviteUrl()).toMatch(/\/letter\/invite\/a{64}$/);
  });

  it('suggests a handle from a name', () => {
    expect(handleFromName('  Zoë  Ann ')).toBe('zoe-ann');
  });
});
