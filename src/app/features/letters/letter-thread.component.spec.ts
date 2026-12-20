import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { letterThreadMatcher } from './letter-thread-matcher';
import { LetterThreadComponent } from './letter-thread.component';
import { Letter, ThreadResponse } from './letters-contract';
import { LETTERS_SESSION_KEY } from './letters-session.service';

const ME = { handle: 'michael', displayName: 'Michael' };
const ALICE = { handle: 'alice', displayName: 'Alice' };

function letter(overrides: Partial<Letter>): Letter {
  return {
    id: 'l1',
    number: 1,
    status: 'sent',
    author: 'alice',
    title: 'Pears',
    body: 'The pears came early.\n\nWe ate them all.',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    sentAt: '2026-12-01T00:00:00Z',
    readAt: null,
    ...overrides,
  };
}

const THREAD: ThreadResponse = {
  with: ALICE,
  me: ME,
  letters: [
    letter({}),
    letter({ id: 'l2', number: 2, author: 'michael', title: '', body: '> [1] We ate them all.\n\nOf course.', readAt: null }),
    letter({ id: 'd1', number: null, status: 'draft', author: 'michael', title: 'Unsent', body: 'Half a thought', sentAt: null }),
  ],
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

type Route = (init: RequestInit | undefined) => Response;

function routeFetch(overrides: Record<string, Route> = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('letters/')[1]}`;
    const override = overrides[key];
    if (override !== undefined) return override(init);
    if (key === 'GET with/alice') return reply(THREAD);
    return new Response(null, { status: 204 });
  });
}

interface Page {
  readonly harness: RouterTestingHarness;
  readonly component: LetterThreadComponent;
  readonly router: Router;
  readonly element: HTMLElement;
}

async function settle(page: Page): Promise<void> {
  await page.harness.fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  page.harness.detectChanges();
}

async function setup(url: string): Promise<Page> {
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { isSignedIn: signal(false), getToken: async () => null, signIn: vi.fn() } },
      provideRouter([{ matcher: letterThreadMatcher, component: LetterThreadComponent }]),
    ],
  });
  const harness = await RouterTestingHarness.create();
  const component = await harness.navigateByUrl(url, LetterThreadComponent);
  const page: Page = { harness, component, router: TestBed.inject(Router), element: harness.routeNativeElement as HTMLElement };
  await settle(page);
  return page;
}

function text(page: Page): string {
  return page.element.textContent ?? '';
}

describe('LetterThreadComponent', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      LETTERS_SESSION_KEY,
      JSON.stringify({ token: 't', expiresAt: '2999-01-01T00:00:00Z', me: ME, canInvite: true }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists the sent letters newest first, with my drafts and an unread mark', async () => {
    vi.stubGlobal('fetch', routeFetch());
    const page = await setup('/letter/alice');
    const items = [...page.element.querySelectorAll('a.item')].map((item) => item.textContent ?? '');
    expect(items[0]).toContain('Letter 2');
    expect(items[1]).toContain('Pears');
    expect(items[1]).toContain('from Alice');
    expect(page.element.querySelectorAll('.item__unread').length).toBe(1);
    expect(text(page)).toContain('Unsent');
  });

  it('opens a letter, renders its quote with a link to the cited letter, and marks a received letter read', async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal('fetch', fetchMock);
    const page = await setup('/letter/alice/2');
    const caption = page.element.querySelector('figcaption a');
    expect(caption?.textContent).toContain('from letter 1');
    expect(caption?.getAttribute('href')).toBe('/letter/alice/1');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/read'))).toBe(false);

    await page.harness.navigateByUrl('/letter/alice/1');
    await settle(page);
    expect(text(page)).toContain('The pears came early.');
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('letters/l1/read'))).toBe(true);
  });

  it('quotes the selected words of the open letter into the composer', async () => {
    vi.stubGlobal('fetch', routeFetch());
    const page = await setup('/letter/alice/1');
    const { component } = page;
    component.selection.set('We ate them all.');
    page.harness.detectChanges();
    page.element.querySelector<HTMLButtonElement>('.letter__tools button')!.click();
    await settle(page);
    expect(component.composer()?.body).toBe('> [1] We ate them all.\n\n');
    const textarea = page.element.querySelector<HTMLTextAreaElement>('textarea.composer__body');
    expect(textarea?.value).toBe('> [1] We ate them all.\n\n');
  });

  it('saves then sends, landing on the new letter; a bad quote shows which letter it misquotes', async () => {
    const sent = letter({ id: 'n1', number: 3, author: 'michael', body: 'Hi' });
    vi.stubGlobal(
      'fetch',
      routeFetch({
        'POST with/alice/drafts': () => reply({ letter: letter({ id: 'n1', number: null, status: 'draft', author: 'michael', body: 'Hi' }) }),
        'POST drafts/n1/send': () => reply({ letter: sent }),
      }),
    );
    const page = await setup('/letter/alice');
    const navigate = vi.spyOn(page.router, 'navigate');
    const { component } = page;
    component.write();
    component.onType('body', 'Hi');
    await component.send();
    expect(navigate).toHaveBeenCalledWith(['/letter', 'alice', 3], { replaceUrl: false });
    expect(component.composer()).toBeNull();

    vi.stubGlobal(
      'fetch',
      routeFetch({
        'PUT drafts/d1': () => reply({ letter: THREAD.letters[2] }),
        'POST drafts/d1/send': () => reply({ error: 'bad-quote', number: 1 }, 422),
      }),
    );
    component.editDraft(THREAD.letters[2]!);
    await component.send();
    expect(component.error()).toBe("A quote doesn't match letter 1 word for word.");
  });

  it('says so when there is no pair with this person', async () => {
    vi.stubGlobal('fetch', routeFetch({ 'GET with/alice': () => reply({ error: 'not-found' }, 404) }));
    const page = await setup('/letter/alice');
    expect(text(page)).toContain('No letters with this person.');
  });
});
