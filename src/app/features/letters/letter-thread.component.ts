import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Meta } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { quoteMarkup } from '../../shared/markup/blocks';
import { TouchPoint, swipeDirection } from '../../shared/utils/swipe';
import { LetterBodyComponent } from './letter-body.component';
import { Letter, LetterResponse, ThreadResponse } from './letters-contract';
import { LettersSessionService } from './letters-session.service';
import {
  STATUS_TOO_MANY,
  STATUS_UNPROCESSABLE,
  authorName,
  dateOf,
  draftsOf,
  insertQuote,
  isUnread,
  letterLabel,
  lettersBeside,
  newestFirst,
} from './letters-view';

const ROBOTS_META = { name: 'robots', content: 'noindex, nofollow' };
const TYPING_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const STATUS_NOT_FOUND = 404;

const MESSAGE_NOT_FOUND = 'No letters with this person.';
const MESSAGE_UNREACHABLE = "Couldn't reach the server.";
const MESSAGE_SAVE_FAILED = "Couldn't save.";
const MESSAGE_TOO_MANY = 'Too many saves. Wait a minute.';
const MESSAGE_EMPTY = 'Write something before sending.';

/** The send refusal as words: a quote that is not in the letter it cites names that letter. */
async function sendFailure(response: Response): Promise<string> {
  if (response.status === STATUS_TOO_MANY) return MESSAGE_TOO_MANY;
  if (response.status !== STATUS_UNPROCESSABLE) return MESSAGE_SAVE_FAILED;
  try {
    const body = (await response.json()) as { error?: string; number?: number };
    if (body.error === 'empty-letter') return MESSAGE_EMPTY;
    if (body.error === 'bad-quote') return `A quote doesn't match letter ${body.number ?? ''} word for word.`;
  } catch {
    // fall through
  }
  return MESSAGE_SAVE_FAILED;
}

/** The composer's working copy; `id` is null until the draft is first saved. */
interface Composer { id: string | null; title: string; body: string }

@Component({
  selector: 'app-letter-thread',
  imports: [RouterLink, LetterBodyComponent],
  templateUrl: './letter-thread.component.html',
  styleUrls: ['./letter-thread.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onShortcut($event)',
    '(document:selectionchange)': 'onSelectionChange()',
  },
})
export class LetterThreadComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly meta = inject(Meta);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly person = toSignal(this.route.paramMap.pipe(map((params) => params.get('person') ?? '')), {
    initialValue: this.route.snapshot.paramMap.get('person') ?? '',
  });
  readonly number = toSignal(this.route.paramMap.pipe(map((params) => Number(params.get('number') ?? '0'))), {
    initialValue: Number(this.route.snapshot.paramMap.get('number') ?? '0'),
  });

  readonly thread = signal<ThreadResponse | null>(null);
  readonly error = signal('');
  readonly isBusy = signal(false);
  readonly isSignedOut = signal(false);
  readonly composer = signal<Composer | null>(null);
  readonly isKeyOpen = signal(false);
  /** The text last selected inside the open letter, ready to quote. */
  readonly selection = signal('');

  readonly sent = computed(() => newestFirst(this.thread()?.letters ?? []));
  readonly drafts = computed(() => draftsOf(this.thread()?.letters ?? []));
  /** The open letter: the sent one numbered in the URL; null shows the list. */
  readonly open = computed(() => this.sent().find((letter) => letter.number === this.number()) ?? null);
  readonly beside = computed(() => lettersBeside(this.thread()?.letters ?? [], this.number()));

  readonly letterLabel = letterLabel;
  readonly dateOf = dateOf;
  private touchStart: TouchPoint | null = null;
  private loadedFor = '';

  constructor() {
    effect(() => {
      const person = this.person();
      const session = this.letters.session();
      untracked(() => {
        if (session !== null && person !== this.loadedFor) void this.load(person);
      });
    });
    effect(() => {
      const letter = this.open();
      untracked(() => {
        this.selection.set('');
        if (letter !== null) void this.markRead(letter);
      });
    });
  }

  ngOnInit(): void {
    const tag = this.meta.addTag(ROBOTS_META);
    this.destroyRef.onDestroy(() => tag && this.meta.removeTagElement(tag));
    void this.letters.ensure().then((isSignedIn) => this.isSignedOut.set(!isSignedIn));
  }

  authorOf(letter: Letter): string {
    const thread = this.thread();
    return thread === null ? '' : authorName(letter, thread.me, thread.with);
  }

  isUnread(letter: Letter): boolean {
    const me = this.thread()?.me;
    return me !== undefined && isUnread(letter, me);
  }

  // ---- composing ----

  write(): void {
    this.error.set('');
    this.isKeyOpen.set(false);
    this.composer.set({ id: null, title: '', body: '' });
    this.focusBody();
  }

  editDraft(draft: Letter): void {
    this.error.set('');
    this.isKeyOpen.set(false);
    this.composer.set({ id: draft.id, title: draft.title, body: draft.body });
    this.focusBody();
  }

  closeComposer(): void {
    this.composer.set(null);
    this.isKeyOpen.set(false);
  }

  toggleKey(): void {
    this.isKeyOpen.update((isOpen) => !isOpen);
  }

  /** Keeps the composer's copy current, so a quote or a route change never loses typing. */
  onType(field: 'title' | 'body', value: string): void {
    this.composer.update((draft) => (draft === null ? null : { ...draft, [field]: value }));
  }

  autosize(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    const borders = textarea.offsetHeight - textarea.clientHeight;
    textarea.style.height = `${textarea.scrollHeight + borders}px`;
  }

  /** Puts the selected passage of the open letter into the composer at the caret, as a cited quote. */
  quoteSelection(): void {
    const letter = this.open();
    const text = this.selection().trim();
    if (letter === null || letter.number === null || text === '') return;
    const quote = quoteMarkup(letter.number, text);
    const textarea = this.bodyField();
    const current = this.composer() ?? { id: null, title: '', body: '' };
    const caret = textarea?.selectionStart ?? current.body.length;
    const placed = insertQuote(current.body, caret, quote);
    this.composer.set({ ...current, body: placed.body });
    this.selection.set('');
    window.getSelection()?.removeAllRanges();
    this.focusBody(placed.caret);
  }

  async saveDraft(): Promise<Letter | null> {
    const draft = this.composer();
    if (draft === null || this.isBusy()) return null;
    this.isBusy.set(true);
    this.error.set('');
    try {
      return await this.persist(draft);
    } finally {
      this.isBusy.set(false);
    }
  }

  async send(): Promise<void> {
    const draft = this.composer();
    if (draft === null || this.isBusy()) return;
    if (draft.body.trim() === '') {
      this.error.set(MESSAGE_EMPTY);
      return;
    }
    this.isBusy.set(true);
    this.error.set('');
    try {
      const saved = await this.persist(draft);
      if (saved === null) return;
      const response = await this.letters.request(`drafts/${saved.id}/send`, { method: 'POST' });
      if (!response.ok) {
        this.error.set(await sendFailure(response));
        return;
      }
      const sent = ((await response.json()) as LetterResponse).letter;
      this.replace(sent);
      this.composer.set(null);
      void this.router.navigate(['/letter', this.person(), sent.number], { replaceUrl: false });
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isBusy.set(false);
    }
  }

  async deleteDraft(): Promise<void> {
    const draft = this.composer();
    if (draft === null || this.isBusy()) return;
    if (draft.id === null) {
      this.closeComposer();
      return;
    }
    this.isBusy.set(true);
    try {
      const response = await this.letters.request(`drafts/${draft.id}`, { method: 'DELETE' });
      if (!response.ok) {
        this.error.set(MESSAGE_SAVE_FAILED);
        return;
      }
      this.thread.update((thread) =>
        thread === null ? null : { ...thread, letters: thread.letters.filter((letter) => letter.id !== draft.id) },
      );
      this.closeComposer();
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isBusy.set(false);
    }
  }

  // ---- reading ----

  turnPage(direction: 'previous' | 'next'): void {
    const target = this.beside()[direction];
    if (target === null) return;
    void this.router.navigate(['/letter', this.person(), target.number]);
    window.scrollTo({ top: 0 });
  }

  onTouchStart(event: TouchEvent): void {
    const touch = event.touches[0];
    this.touchStart = event.touches.length > 1 || touch === undefined ? null : { x: touch.clientX, y: touch.clientY };
  }

  onTouchEnd(event: TouchEvent): void {
    const start = this.touchStart;
    const touch = event.changedTouches[0];
    this.touchStart = null;
    if (start === null || touch === undefined || (window.getSelection()?.toString() ?? '') !== '') return;
    const direction = swipeDirection(start, { x: touch.clientX, y: touch.clientY }, window.innerWidth);
    if (direction !== null) this.turnPage(direction);
  }

  onShortcut(event: KeyboardEvent): void {
    if (this.open() === null) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || TYPING_TAGS.has(target.tagName))) return;
    this.turnPage(event.key === 'ArrowLeft' ? 'previous' : 'next');
  }

  /** Remembers a non-empty selection made inside the open letter's text; selecting elsewhere keeps the last one. */
  onSelectionChange(): void {
    const selection = window.getSelection();
    const text = selection?.toString() ?? '';
    const article = this.host.nativeElement.querySelector('.letter__text');
    if (text.trim() === '' || article === null || selection === null) return;
    const node = selection.anchorNode;
    if (node !== null && article.contains(node)) this.selection.set(text);
  }

  // ---- data ----

  private async load(person: string): Promise<void> {
    this.loadedFor = person;
    this.error.set('');
    try {
      const response = await this.letters.request(`with/${encodeURIComponent(person)}`);
      if (response.status === STATUS_NOT_FOUND) {
        this.thread.set(null);
        this.error.set(MESSAGE_NOT_FOUND);
        return;
      }
      if (!response.ok) {
        this.error.set(MESSAGE_UNREACHABLE);
        return;
      }
      this.thread.set((await response.json()) as ThreadResponse);
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    }
  }

  /** Saves the composer as a draft (creating it the first time); the saved draft, or null with the error shown. */
  private async persist(draft: Composer): Promise<Letter | null> {
    try {
      const isNew = draft.id === null;
      const response = await this.letters.request(
        isNew ? `with/${encodeURIComponent(this.person())}/drafts` : `drafts/${draft.id}`,
        { method: isNew ? 'POST' : 'PUT', body: JSON.stringify({ title: draft.title, body: draft.body }) },
      );
      if (!response.ok) {
        this.error.set(response.status === STATUS_TOO_MANY ? MESSAGE_TOO_MANY : MESSAGE_SAVE_FAILED);
        return null;
      }
      const saved = ((await response.json()) as LetterResponse).letter;
      this.replace(saved);
      this.composer.update((current) => (current === null ? null : { ...current, id: saved.id }));
      return saved;
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
      return null;
    }
  }

  private replace(letter: Letter): void {
    this.thread.update((thread) =>
      thread === null
        ? null
        : { ...thread, letters: [...thread.letters.filter((existing) => existing.id !== letter.id), letter] },
    );
  }

  private async markRead(letter: Letter): Promise<void> {
    if (!this.isUnread(letter)) return;
    const readAt = new Date().toISOString();
    this.replace({ ...letter, readAt });
    try {
      await this.letters.request(`letters/${letter.id}/read`, { method: 'POST' });
    } catch {
      // A missed read receipt only leaves the letter marked unread for next time.
    }
  }

  private bodyField(): HTMLTextAreaElement | null {
    return this.host.nativeElement.querySelector<HTMLTextAreaElement>('textarea.composer__body');
  }

  private focusBody(caret?: number): void {
    afterNextRender(
      () => {
        const body = this.bodyField();
        if (body === null) return;
        this.autosize(body);
        body.focus({ preventScroll: caret === undefined });
        if (caret !== undefined) body.setSelectionRange(caret, caret);
      },
      { injector: this.injector },
    );
  }
}
