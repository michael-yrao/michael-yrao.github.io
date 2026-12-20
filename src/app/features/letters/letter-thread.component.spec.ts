import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { letterThreadMatcher } from './letter-thread-matcher';
import { LetterThreadComponent, isWhollyVisible } from './letter-thread.component';
import { Letter, ThreadResponse } from './letters-contract';
import { LETTERS_SESSION_KEY } from './letters-session.service';
import { NAME_TAKEN, dayWords, inkNamed, localDateOf } from './letters-view';

const ME = { handle: 'michael', displayName: 'Michael', ink: null };
// Alice writes in teal now, but sealed her first letter in oxblood: that letter keeps oxblood.
const ALICE = { handle: 'alice', displayName: 'Alice', ink: 'teal' as const };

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
    ink: null,
    writtenOn: '2026-12-01',
    timeZone: null,
    ...overrides,
  };
}

const THREAD: ThreadResponse = {
  with: ALICE,
  me: ME,
  letters: [
    letter({ ink: 'oxblood' }),
    // Sent without a name, the second letter of its day: it was given the dated name 2026.12.01-2.
    letter({ id: 'l2', number: 2, author: 'michael', title: '2026.12.01-2', body: '> [Pears] We ate them all.\n\nOf course.', readAt: null }),
    letter({ id: 'd1', number: null, status: 'draft', author: 'michael', title: 'Unsent', body: 'Half a thought', sentAt: null, writtenOn: null }),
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

  it('lays the letters out oldest first, an unread one sealed, the wait between them, my drafts on the desk', async () => {
    vi.stubGlobal('fetch', routeFetch());
    const page = await setup('/letter/alice');
    const slips = [...page.element.querySelectorAll<HTMLAnchorElement>('a.slip')];
    expect(slips.map((slip) => slip.getAttribute('href'))).toEqual(['/letter/alice/pears', '/letter/alice/2026-12-01-2']);
    expect(text(page)).not.toMatch(/Letter \d/);
    expect(slips[0]!.classList).toContain('slip--sealed');
    expect(slips[0]!.textContent).toContain('A letter from Alice');
    expect(slips[0]!.textContent).not.toContain('The pears came early.');
    expect(slips[1]!.textContent).toContain('Of course.');
    // A letter sent without a name shows no title; its top line says which letter of the day it is.
    expect(slips[1]!.querySelector('.slip__title')).toBeNull();
    expect(slips[1]!.querySelector('.slip__head')?.textContent).toBe(`${dayWords('2026-12-01')} · second letter`);
    expect(slips[1]!.textContent).not.toContain('We ate them all.');
    expect(slips[1]!.closest('li')?.classList).toContain('timeline__entry--mine');
    expect(page.element.querySelector('.gap')?.textContent).toContain('the same day');
    expect(page.element.querySelector('.drafts')?.textContent).toContain('Unsent');
    expect(page.element.querySelector('.blank')?.textContent).toContain('Write to Alice');
  });

  it('opens a letter by its name, captions a quote with who wrote which letter, in the ink it was sealed in', async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal('fetch', fetchMock);
    const page = await setup('/letter/alice/2026-12-01-2');
    const caption = page.element.querySelector('figcaption a');
    expect(caption?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Alice wrote, in Pears');
    expect(caption?.getAttribute('href')).toBe('/letter/alice/pears');
    const quote = page.element.querySelector<HTMLElement>('.body__quote');
    expect(quote?.style.getPropertyValue('--quote-ink')).toBe(inkNamed('oxblood').color);
    expect(page.element.querySelector('.sheet__signature')?.textContent).toContain('Michael');
    // No title on the page, as letters have none; the heading reads the dated name out for screen readers.
    const heading = page.element.querySelector('h1');
    expect(heading?.textContent?.trim()).toBe(`The second letter of ${dayWords('2026-12-01')}`);
    expect(heading?.classList).toContain('sheet__title--hidden');
    expect(page.element.querySelector('.turn')?.textContent).toContain('Pears');
    expect(page.element.querySelector('.broken-seal')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/read'))).toBe(false);

    // A link is read as a name too: case and punctuation don't matter.
    await page.harness.navigateByUrl('/letter/alice/PEARS');
    await settle(page);
    expect(text(page)).toContain('The pears came early.');
    expect(page.element.querySelector('h1')?.textContent).toContain('Pears');
    expect(page.element.querySelector('h1')?.classList).not.toContain('sheet__title--hidden');
    expect(page.element.querySelector('.turn')?.textContent).toContain(`The second letter of ${dayWords('2026-12-01')}`);
    expect(page.element.querySelector('.broken-seal')).not.toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('letters/l1/read'))).toBe(true);
  });

  it('quotes the selected words of the open letter into a new reply', async () => {
    vi.stubGlobal('fetch', routeFetch());
    const page = await setup('/letter/alice/pears');
    const { component } = page;
    expect(page.element.querySelector('.hint')).not.toBeNull();
    component.selection.set('We ate them all.');
    page.harness.detectChanges();
    page.element.querySelector<HTMLButtonElement>('button.pill')!.click();
    await settle(page);
    expect(component.composer()?.body).toBe('> [Pears] We ate them all.\n\n');
    const textarea = page.element.querySelector<HTMLTextAreaElement>('textarea.composer__body');
    expect(textarea?.value).toBe('> [Pears] We ate them all.\n\n');
  });

  it('seals without a name under the next dated name, or under a name offered at the seal', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const today = localDateOf(new Date());
    const dated = `${today.replace(/-/g, '.')}-1`;
    const sent = letter({ id: 'n1', number: 3, author: 'michael', title: dated, writtenOn: today, body: 'Hi' });
    const fetchMock = routeFetch({
      'POST with/alice/drafts': () => reply({ letter: letter({ id: 'n1', number: null, status: 'draft', author: 'michael', title: '', body: 'Hi' }) }),
      'POST drafts/n1/send': () => reply({ letter: sent }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const page = await setup('/letter/alice');
    const navigate = vi.spyOn(page.router, 'navigate');
    const { component } = page;
    component.write();
    expect(page.element.querySelector('.sheet--writing input')).toBeNull();
    component.askToSeal();
    expect(component.error()).toBe('Write something before sealing it.');
    expect(component.confirming()).toBeNull();
    component.onType('body', 'Hi');
    component.askToSeal();
    // No name is asked for: the question says the dated name it will get, and offers a name instead.
    expect(component.confirming()).toBe('seal');
    page.harness.detectChanges();
    // The question opens over the page, not on it.
    const dialog = page.element.querySelector<HTMLDialogElement>('dialog.seal-dialog');
    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent?.replace(/\s+/g, ' ')).toContain(`Seal and send “${dated}” to Alice?`);
    expect(dialog?.querySelector<HTMLInputElement>('input')?.placeholder).toBe(dated);

    // A name the pair has used is refused, and the question stays open to change it.
    component.onType('title', 'pears!');
    await component.send();
    expect(component.error()).toBe(NAME_TAKEN);
    expect(component.confirming()).toBe('seal');
    page.harness.detectChanges();
    expect(page.element.querySelector('dialog.seal-dialog .writing__error')?.textContent).toContain(NAME_TAKEN);
    expect(page.element.querySelectorAll('[role="alert"]')).toHaveLength(1);
    component.onType('title', '');
    await component.send();
    page.harness.detectChanges();
    expect(page.element.querySelector('dialog.seal-dialog')).toBeNull();
    const sealed = fetchMock.mock.calls.find(([url]) => String(url).endsWith('drafts/n1/send'));
    expect(JSON.parse(String(sealed?.[1]?.body))).toEqual({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(navigate).toHaveBeenCalledWith(['/letter', 'alice', dated.replace(/\./g, '-')], { replaceUrl: false });
    expect(component.composer()).toBeNull();

    vi.stubGlobal(
      'fetch',
      routeFetch({
        'PUT drafts/d1': () => reply({ letter: THREAD.letters[2] }),
        'POST drafts/d1/send': () => reply({ error: 'bad-quote', name: 'Pears' }, 422),
      }),
    );
    component.editDraft(THREAD.letters[2]!);
    await component.send();
    expect(component.error()).toContain('A quote doesn\'t match “Pears”');

    // Someone else's letter took the name between loading and sealing: the Worker's 409 says so.
    vi.stubGlobal(
      'fetch',
      routeFetch({
        'PUT drafts/d1': () => reply({ letter: THREAD.letters[2] }),
        'POST drafts/d1/send': () => reply({ error: 'name-taken' }, 409),
      }),
    );
    component.editDraft(THREAD.letters[2]!);
    await component.send();
    expect(component.error()).toBe(NAME_TAKEN);
  });

  it('keeps a draft by itself after a pause in typing, and puts it away onto the desk', async () => {
    const created = letter({ id: 'n2', number: null, status: 'draft', author: 'michael', title: '', body: 'Dear Alice', sentAt: null });
    const fetchMock = routeFetch({
      'POST with/alice/drafts': () => reply({ letter: created }),
      'PUT drafts/n2': (init) => reply({ letter: { ...created, body: JSON.parse(String(init?.body)).body } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const page = await setup('/letter/alice');
    const { component } = page;
    component.write();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      component.onType('body', 'Dear Alice');
      expect(component.status()).toBe('Not kept yet');
      vi.advanceTimersByTime(2600);
    } finally {
      vi.useRealTimers();
    }
    await settle(page);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST' && String(init?.body).includes('Dear Alice'))).toBe(true);
    expect(component.composer()?.id).toBe('n2');
    expect(component.status()).toContain('Kept on your desk');

    component.onType('body', 'Dear Alice, the pears');
    await component.putAway();
    await settle(page);
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('drafts/n2') && init?.method === 'PUT')).toBe(true);
    expect(component.composer()).toBeNull();
    expect(page.element.querySelector('.drafts')?.textContent).toContain('Dear Alice, the pears');
  });

  it('scrolls the thread to the unread letter only when it is not already on screen', async () => {
    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    try {
      vi.stubGlobal('fetch', routeFetch());
      await setup('/letter/alice');
      expect(scrolled).not.toHaveBeenCalled();

      TestBed.resetTestingModule();
      const below = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 900, bottom: 1060 } as DOMRect);
      vi.stubGlobal('innerHeight', 768);
      await setup('/letter/alice');
      expect(scrolled).toHaveBeenCalledWith({ block: 'center' });
      expect(scrolled.mock.contexts[0]).toHaveProperty('classList');
      expect((scrolled.mock.contexts[0] as HTMLElement).classList).toContain('slip--sealed');
      below.mockRestore();
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it('counts a box as on screen only when the whole of it is', () => {
    expect(isWhollyVisible({ top: 10, bottom: 300 }, 768)).toBe(true);
    expect(isWhollyVisible({ top: 500, bottom: 900 }, 768)).toBe(false);
    expect(isWhollyVisible({ top: -20, bottom: 200 }, 768)).toBe(false);
  });

  it('says so when there is no pair with this person', async () => {
    vi.stubGlobal('fetch', routeFetch({ 'GET with/alice': () => reply({ error: 'not-found' }, 404) }));
    const page = await setup('/letter/alice');
    expect(text(page)).toContain('No letters with this person.');
  });
});
