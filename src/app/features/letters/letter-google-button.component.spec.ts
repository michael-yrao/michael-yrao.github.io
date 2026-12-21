import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { GOOGLE_CLIENT, GoogleIdentityLoader, LetterGoogleButtonComponent } from './letter-google-button.component';
import { GoogleCredential } from './letters-contract';
import { fakeGoogle } from './testing/fake-google';

async function setup(clientId: string, fake: ReturnType<typeof fakeGoogle>) {
  let nonce = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      nonce += 1;
      return new Response(JSON.stringify({ challengeId: `c${nonce}`, nonce: `n${nonce}` }));
    }),
  );
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { isSignedIn: signal(false), getToken: async () => null } },
      { provide: GOOGLE_CLIENT, useValue: clientId },
      { provide: GoogleIdentityLoader, useValue: { load: async () => fake.google } },
    ],
  });
  const fixture = TestBed.createComponent(LetterGoogleButtonComponent);
  const emitted: GoogleCredential[] = [];
  fixture.componentInstance.credential.subscribe((value) => emitted.push(value));
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  return { fixture, emitted };
}

describe('LetterGoogleButtonComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("draws Google's button with a nonce from the Worker, and takes a fresh nonce after each press", async () => {
    const fake = fakeGoogle();
    const { fixture, emitted } = await setup('client-1', fake);
    expect(fake.configs.map((config) => [config.client_id, config.nonce])).toEqual([['client-1', 'n1']]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Continue with Google');

    fake.press('token-a');
    expect(emitted).toEqual([{ challengeId: 'c1', credential: 'token-a' }]);
    await new Promise((resolve) => setTimeout(resolve));
    // The next press carries the next nonce, so a token is never good twice.
    expect(fake.configs.at(-1)?.nonce).toBe('n2');
    fake.press('token-b');
    expect(emitted.at(-1)).toEqual({ challengeId: 'c2', credential: 'token-b' });
  });

  it('shows nothing and loads nothing while no client id is set', async () => {
    const fake = fakeGoogle();
    const { fixture } = await setup('', fake);
    expect(fake.configs).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toBe('');
  });
});
