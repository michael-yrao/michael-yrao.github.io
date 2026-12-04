import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { AuthService } from '../auth/auth.service';
import { WORKER_API_URL } from '../data/site-links';
import { Tier, TierService } from './tier.service';

const TOKEN = 'ghu_secret';
const URL = `${WORKER_API_URL}practice/tier`;

function setup(isSignedIn: boolean): { service: TierService; httpMock: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: AuthService,
        useValue: {
          isSignedIn: () => isSignedIn,
          login: () => (isSignedIn ? 'someone' : null),
          getToken: () => Promise.resolve(isSignedIn ? TOKEN : null),
        },
      },
    ],
  });
  return { service: TestBed.inject(TierService), httpMock: TestBed.inject(HttpTestingController) };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('TierService', () => {
  it('signed out is free and sends no request', async () => {
    const { service, httpMock } = setup(false);

    await service.load();

    expect(service.tier()).toBe('free');
    httpMock.expectNone(URL);
  });

  it.each<{ name: string; reply: { body: object; status: number }; expected: Tier }>([
    { name: 'the Worker says pro', reply: { body: { tier: 'pro' }, status: 200 }, expected: 'pro' },
    { name: 'the Worker says free', reply: { body: { tier: 'free' }, status: 200 }, expected: 'free' },
    { name: 'the request fails', reply: { body: {}, status: 500 }, expected: 'free' },
  ])('signed in, $name: $expected, asked once with the bearer token', async ({ reply, expected }) => {
    const { service, httpMock } = setup(true);

    const loading = service.load();
    await tick(); // the token arrives before the request
    const req = httpMock.expectOne(URL);
    req.flush(reply.body, { status: reply.status, statusText: 'reply' });
    await loading;
    await service.load();

    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(service.tier()).toBe(expected);
    httpMock.expectNone(URL);
  });
});
