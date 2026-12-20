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
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { quoteMarkup } from '../../shared/markup/blocks';
import { TouchPoint, swipeDirection } from '../../shared/utils/swipe';
import { LetterBodyComponent, QuoteSource } from './letter-body.component';
import { Letter, LetterNameProblem, LetterResponse, SendRequest, ThreadResponse } from './letters-contract';
import { LettersDeskComponent } from './letters-desk.component';
import { LettersSessionService } from './letters-session.service';
import {
  NAME_MESSAGES,
  NAME_TAKEN,
  TRY_AGAIN,
  ZONE_REFUSAL,
  STATUS_CONFLICT,
  STATUS_TOO_MANY,
  STATUS_UNPROCESSABLE,
  authorName,
  capitalized,
  dateOf,
  draftsOf,
  excerptOf,
  initialOf,
  inksOf,
  insertQuote,
  isUnread,
  inkNamed,
  deviceTimeZone,
  headDateOf,
  headTimeOf,
  isNamed,
  letterLabel,
  letterNamed,
  letterPath,
  letterWords,
  lettersBeside,
  localDateOf,
  longDateOf,
  nameRefusal,
  newestFirst,
  nextDatedName,
  slipHeadOf,
  timeBetween,
} from './letters-view';

const TYPING_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const STATUS_NOT_FOUND = 404;
/** A pause in typing this long keeps the draft on the desk (the Worker allows 30 writes a minute). */
const AUTOSAVE_MS = 2500;
/** How long the fold-and-seal plays before the sent letter opens. */
const SEALING_MS = 1100;
/** Room above a selection for the Quote button, and the button's half width, in px. */
const PILL_RISE = 52;
const PILL_HALF = 120;

const MESSAGE_NOT_FOUND = 'No letters with this person.';
const MESSAGE_UNREACHABLE = "Couldn't reach the server.";
const MESSAGE_SAVE_FAILED = "Couldn't keep it. Your words are still here.";
const MESSAGE_TOO_MANY = 'Too many saves at once. Wait a minute.';
const MESSAGE_EMPTY = 'Write something before sealing it.';

/** The send refusal as words: a quote that is not in the letter it cites names that letter. */
async function sendFailure(response: Response): Promise<string> {
  if (response.status === STATUS_TOO_MANY) return MESSAGE_TOO_MANY;
  if (response.status !== STATUS_UNPROCESSABLE && response.status !== STATUS_CONFLICT) return MESSAGE_SAVE_FAILED;
  try {
    const body = (await response.json()) as { error?: string; name?: string };
    if (body.error === 'empty-letter') return MESSAGE_EMPTY;
    if (body.error === 'name-taken') return NAME_TAKEN;
    if (body.error === 'bad-time-zone') return ZONE_REFUSAL;
    if (body.error === 'try-again') return TRY_AGAIN;
    if (body.error !== undefined && body.error in NAME_MESSAGES) return NAME_MESSAGES[body.error as LetterNameProblem];
    if (body.error === 'bad-quote') {
      return `A quote doesn't match “${body.name ?? ''}” word for word, or no letter is called that.`;
    }
  } catch {
    // fall through
  }
  return MESSAGE_SAVE_FAILED;
}

/** True when a box lies entirely inside the viewport's height (a box taller than the screen never does). */
export function isWhollyVisible(box: Pick<DOMRect, 'top' | 'bottom'>, viewportHeight: number): boolean {
  return box.top >= 0 && box.bottom <= viewportHeight;
}

function timeOf(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** True when the reader asked for less motion: no seal breaking, no folding. */
function prefersStillness(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Opens a dialog as a modal (focus held inside, Escape closes it); where that isn't supported, just opens it. */
function openModal(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

/** The composer's working copy; `id` is null until the draft is first kept. */
interface Composer { id: string | null; title: string; body: string }

@Component({
  selector: 'app-letter-thread',
  imports: [RouterLink, LetterBodyComponent, LettersDeskComponent],
  templateUrl: './letter-thread.component.html',
  styleUrls: ['./letter-thread.component.scss', './letter-writing.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onShortcut($event)',
    '(document:selectionchange)': 'onSelectionChange()',
    '(window:scroll)': 'placePill()',
    '(window:resize)': 'placePill()',
  },
})
export class LetterThreadComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly person = toSignal(this.route.paramMap.pipe(map((params) => params.get('person') ?? '')), {
    initialValue: this.route.snapshot.paramMap.get('person') ?? '',
  });
  /** The open letter's name as the link gives it; '' on the thread. */
  readonly name = toSignal(this.route.paramMap.pipe(map((params) => params.get('name') ?? '')), {
    initialValue: this.route.snapshot.paramMap.get('name') ?? '',
  });

  readonly thread = signal<ThreadResponse | null>(null);
  readonly error = signal('');
  readonly isBusy = signal(false);
  readonly isSignedOut = signal(false);
  readonly composer = signal<Composer | null>(null);
  readonly isKeyOpen = signal(false);
  /** The text last selected inside the open letter, ready to quote. */
  readonly selection = signal('');
  /** Where the Quote button floats (viewport px), or null to leave it in the page's flow. */
  readonly pill = signal<{ top: number; left: number } | null>(null);
  /** The letter whose seal was broken by opening it just now: the seal plays its breaking once. */
  readonly brokenSeal = signal<string | null>(null);
  /** The question the composer is asking before an action that can't be undone. */
  readonly confirming = signal<'seal' | 'tear' | null>(null);
  readonly isSealing = signal(false);
  private readonly sealDialog = viewChild<ElementRef<HTMLDialogElement>>('sealDialog');
  private readonly isSaving = signal(false);
  private readonly isDirty = signal(false);
  private readonly keptAt = signal<Date | null>(null);

  readonly sent = computed(() => newestFirst(this.thread()?.letters ?? []));
  readonly chronological = computed(() => [...this.sent()].reverse());
  readonly drafts = computed(() => draftsOf(this.thread()?.letters ?? []));
  /** The open letter: the sent one the link names; null shows the thread. */
  readonly open = computed(() => (this.name() === '' ? null : letterNamed(this.sent(), this.name())));
  private readonly openId = computed(() => this.open()?.id ?? null);
  readonly beside = computed(() => lettersBeside(this.thread()?.letters ?? [], this.open()));
  /** The pair's two inks as they write now (the composer's, and either person's unsent hand). */
  readonly inks = computed(() => {
    const thread = this.thread();
    return inksOf(thread?.me ?? { handle: '', ink: null }, thread?.with ?? { handle: '', ink: null });
  });
  /** Each sent letter by name: who wrote it ("You" or their name), its ink and its link, for quotes of it. */
  readonly sources = computed(() => {
    const sources = new Map<string, QuoteSource>();
    const thread = this.thread();
    if (thread === null) return sources;
    for (const letter of this.sent()) {
      const path = letterPath(letter);
      if (path === '') continue;
      const writer = letter.author === thread.me.handle ? 'You' : thread.with.displayName;
      sources.set(path, { writer, color: this.inkOf(letter), words: letterWords(letter), isName: isNamed(letter), path });
    }
    return sources;
  });
  /** The name the letter being sealed gets if it is given none, as the letters on hand say. */
  readonly datedNameNow = computed(() => nextDatedName(this.thread()?.letters ?? [], localDateOf(new Date())));
  readonly pairLine = computed(() => {
    const letters = this.chronological();
    if (letters.length === 0) return 'Nothing written yet.';
    const count = letters.length === 1 ? 'One letter' : `${letters.length} letters`;
    return `${count} since ${dateOf(letters[0].sentAt)}`;
  });
  readonly lastIsTheirs = computed(() => {
    const last = this.sent()[0];
    return last !== undefined && !this.isMine(last);
  });
  readonly status = computed(() => {
    const kept = this.keptAt();
    if (this.isSaving()) return 'Keeping it on your desk…';
    if (kept === null) return this.isDirty() ? 'Not kept yet' : 'It keeps itself on your desk as you write.';
    return this.isDirty() ? `Kept at ${timeOf(kept)}, still writing` : `Kept on your desk at ${timeOf(kept)}`;
  });

  readonly today = longDateOf(new Date().toISOString());
  readonly letterLabel = letterLabel;
  readonly letterPath = letterPath;
  readonly headDateOf = headDateOf;
  readonly headTimeOf = headTimeOf;
  readonly isNamed = isNamed;
  readonly slipHeadOf = (letter: Letter) => slipHeadOf(letter);
  readonly dateOf = dateOf;
  readonly longDateOf = longDateOf;
  readonly excerptOf = excerptOf;
  readonly initialOf = initialOf;
  private touchStart: TouchPoint | null = null;
  private loadedFor = '';
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<Letter | null> | null = null;

  constructor() {
    effect(() => {
      const person = this.person();
      const session = this.letters.session();
      untracked(() => {
        if (session !== null && person !== this.loadedFor) void this.load(person);
      });
    });
    // Only a different letter resets the selection: a draft kept in the background must not drop it.
    effect(() => {
      const id = this.openId();
      untracked(() => {
        this.selection.set('');
        this.pill.set(null);
        const letter = this.open();
        if (id !== null && letter !== null) void this.markRead(letter);
      });
    });
    // The seal question is a modal dialog: it opens over the page while `confirming` is 'seal'.
    effect(() => {
      const dialog = this.sealDialog()?.nativeElement;
      const isAsking = this.confirming() === 'seal';
      if (dialog === undefined) return;
      if (isAsking && !dialog.open) openModal(dialog);
      if (!isAsking && dialog.open) dialog.close();
    });
    this.destroyRef.onDestroy(() => this.cancelAutosave());
  }

  ngOnInit(): void {
    void this.letters.ensure().then((isSignedIn) => this.isSignedOut.set(!isSignedIn));
  }

  authorOf(letter: Letter): string {
    const thread = this.thread();
    return thread === null ? '' : authorName(letter, thread.me, thread.with);
  }

  isMine(letter: Letter): boolean {
    return letter.author === this.thread()?.me.handle;
  }

  isUnread(letter: Letter): boolean {
    const me = this.thread()?.me;
    return me !== undefined && isUnread(letter, me);
  }

  /** The ink a letter is written in: the one it was sealed in, else its author's ink in this pair. */
  inkOf(letter: Letter): string {
    if (letter.ink !== null) return inkNamed(letter.ink).color;
    return this.isMine(letter) ? this.inks().me.color : this.inks().other.color;
  }

  /** A sent letter as words opening a line: its name, or "The second letter of January 2". */
  wordsFor(letter: Letter): string {
    return capitalized(letterWords(letter));
  }

  /** The wait before letter `index` of the thread, in words. */
  gapBefore(index: number): string {
    const letters = this.chronological();
    const before = letters[index - 1]?.sentAt;
    const after = letters[index]?.sentAt;
    return before && after ? timeBetween(before, after) : '';
  }

  // ---- composing ----

  write(): void {
    this.openComposer({ id: null, title: '', body: '' });
  }

  editDraft(draft: Letter): void {
    this.openComposer({ id: draft.id, title: draft.title, body: draft.body });
    this.keptAt.set(new Date(draft.updatedAt));
  }

  closeComposer(): void {
    this.cancelAutosave();
    this.composer.set(null);
    this.isKeyOpen.set(false);
    this.confirming.set(null);
  }

  /** Keeps any unkept words, then puts the sheet away; it waits under "On your desk". */
  async putAway(): Promise<void> {
    const draft = this.composer();
    if (draft === null) return;
    const hasWords = draft.body.trim() !== '' || draft.title.trim() !== '';
    if (this.isDirty() && (hasWords || draft.id !== null)) {
      const kept = await this.saveDraft();
      if (kept === null) return;
    }
    this.closeComposer();
  }

  toggleKey(): void {
    this.isKeyOpen.update((isOpen) => !isOpen);
  }

  /** Keeps the composer's copy current, so a quote or a route change never loses typing, and schedules a keep. */
  onType(field: 'title' | 'body', value: string): void {
    this.composer.update((draft) => (draft === null ? null : { ...draft, [field]: value }));
    this.isDirty.set(true);
    this.scheduleAutosave();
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
    if (letter === null || text === '') return;
    const quote = quoteMarkup(letter.title, text);
    const textarea = this.bodyField();
    const current = this.composer() ?? { id: null, title: '', body: '' };
    const caret = textarea?.selectionStart ?? current.body.length;
    const placed = insertQuote(current.body, caret, quote);
    this.composer.set({ ...current, body: placed.body });
    this.isDirty.set(true);
    this.scheduleAutosave();
    this.selection.set('');
    this.pill.set(null);
    window.getSelection()?.removeAllRanges();
    this.focusBody(placed.caret);
  }

  /** Keeps the draft now; the kept draft, or null with the error shown. */
  async saveDraft(): Promise<Letter | null> {
    this.cancelAutosave();
    await this.saving;
    const draft = this.composer();
    if (draft === null) return null;
    this.error.set('');
    return this.keep(draft);
  }

  /** The first press of Seal & send asks, offering an optional name; sending happens on the answer. */
  askToSeal(): void {
    const draft = this.composer();
    if (draft === null) return;
    const refusal = this.sealRefusal(draft);
    if (refusal !== null) {
      this.error.set(refusal);
      return;
    }
    this.error.set('');
    this.confirming.set('seal');
  }

  /** Escape or a closed dialog means "keep writing": the question goes away, nothing is sent. */
  onSealClosed(): void {
    if (this.confirming() === 'seal') this.confirming.set(null);
    if (!this.isBusy()) this.error.set('');
  }

  /** Why this draft can't be sealed yet, in words (its body, then any name); null when it can. */
  private sealRefusal(draft: Composer): string | null {
    if (draft.body.trim() === '') return MESSAGE_EMPTY;
    return nameRefusal(draft.title, this.thread()?.letters ?? []);
  }

  async send(): Promise<void> {
    if (this.composer() === null || this.isBusy()) return;
    this.isBusy.set(true);
    this.cancelAutosave();
    this.error.set('');
    try {
      await this.saving;
      const draft = this.composer();
      if (draft === null) return;
      // A refusal leaves the question open: the name it offers is usually what needs changing.
      const refusal = this.sealRefusal(draft);
      if (refusal !== null) {
        this.error.set(refusal);
        return;
      }
      const saved = await this.keep(draft);
      if (saved === null) return;
      const request: SendRequest = { timeZone: deviceTimeZone() };
      const response = await this.letters.request(`drafts/${saved.id}/send`, { method: 'POST', body: JSON.stringify(request) });
      if (!response.ok) {
        this.error.set(await sendFailure(response));
        return;
      }
      // The question is answered: close it so the sheet can be seen folding and sealing.
      this.confirming.set(null);
      const sent = ((await response.json()) as LetterResponse).letter;
      if (!prefersStillness()) {
        // The sheet folds up to its top edge, where the seal is pressed: bring that edge into view.
        const sheet = this.host.nativeElement.querySelector('.sheet--writing');
        if (sheet instanceof HTMLElement && typeof sheet.scrollIntoView === 'function') {
          sheet.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }
        this.isSealing.set(true);
        await new Promise((resolve) => setTimeout(resolve, SEALING_MS));
        this.isSealing.set(false);
      }
      this.replace(sent);
      this.closeComposer();
      void this.router.navigate(['/letter', this.person(), letterPath(sent)], { replaceUrl: false });
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isBusy.set(false);
    }
  }

  async deleteDraft(): Promise<void> {
    const draft = this.composer();
    if (draft === null || this.isBusy()) return;
    this.cancelAutosave();
    await this.saving;
    const id = this.composer()?.id ?? null;
    if (id === null) {
      this.closeComposer();
      return;
    }
    this.isBusy.set(true);
    try {
      const response = await this.letters.request(`drafts/${id}`, { method: 'DELETE' });
      if (!response.ok) {
        this.error.set(MESSAGE_SAVE_FAILED);
        return;
      }
      this.thread.update((thread) =>
        thread === null ? null : { ...thread, letters: thread.letters.filter((letter) => letter.id !== id) },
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
    void this.router.navigate(['/letter', this.person(), letterPath(target)]);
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
    const article = this.host.nativeElement.querySelector('.sheet__text');
    if (text.trim() === '' || article === null || selection === null) return;
    const node = selection.anchorNode;
    if (node !== null && article.contains(node)) {
      this.selection.set(text);
      this.placePill();
    }
  }

  /** Floats the Quote button just above the selection (below it near the top of the screen). */
  placePill(): void {
    if (this.selection() === '') return;
    const selection = window.getSelection();
    const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const article = this.host.nativeElement.querySelector('.sheet__text');
    const isInLetter = range !== null && article !== null && article.contains(range.commonAncestorContainer);
    const rect = isInLetter && typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
    if (rect === null || (rect.width === 0 && rect.height === 0)) {
      this.pill.set(null);
      return;
    }
    const top = rect.top > PILL_RISE + 8 ? rect.top - PILL_RISE : rect.bottom + 12;
    const middle = rect.left + rect.width / 2;
    const left = Math.max(PILL_HALF + 8, Math.min(middle, window.innerWidth - PILL_HALF - 8));
    this.pill.set({ top, left });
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
      this.showNewest();
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    }
  }

  /**
   * On the thread, brings the first unread letter (or the newest) into view: the thread reads oldest
   * first. It moves only when that letter isn't already wholly on screen, however many letters there are.
   */
  private showNewest(): void {
    if (this.open() !== null) return;
    afterNextRender(
      () => {
        const host = this.host.nativeElement;
        const target = host.querySelector('.slip--sealed') ?? [...host.querySelectorAll('.slip')].at(-1);
        if (!(target instanceof HTMLElement) || typeof target.scrollIntoView !== 'function') return;
        if (!isWhollyVisible(target.getBoundingClientRect(), window.innerHeight)) target.scrollIntoView({ block: 'center' });
      },
      { injector: this.injector },
    );
  }

  private openComposer(draft: Composer): void {
    this.cancelAutosave();
    this.error.set('');
    this.isKeyOpen.set(false);
    this.confirming.set(null);
    this.isDirty.set(false);
    this.keptAt.set(null);
    this.composer.set(draft);
    this.focusBody();
  }

  private scheduleAutosave(): void {
    this.cancelAutosave();
    this.autosaveTimer = setTimeout(() => void this.autosave(), AUTOSAVE_MS);
  }

  private cancelAutosave(): void {
    if (this.autosaveTimer !== null) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = null;
  }

  private async autosave(): Promise<void> {
    this.autosaveTimer = null;
    const draft = this.composer();
    if (draft === null || this.isBusy() || !this.isDirty()) return;
    if (draft.id === null && draft.body.trim() === '' && draft.title.trim() === '') return;
    if (this.saving !== null) {
      this.scheduleAutosave();
      return;
    }
    await this.keep(draft);
  }

  /** Keeps the draft (creating it the first time); one keep runs at a time. */
  private keep(draft: Composer): Promise<Letter | null> {
    const run = this.persist(draft).finally(() => {
      if (this.saving === run) this.saving = null;
      this.isSaving.set(this.saving !== null);
    });
    this.saving = run;
    this.isSaving.set(true);
    return run;
  }

  /** Saves the composer as a draft; the saved draft, or null with the error shown. */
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
      const current = this.composer();
      // Words typed while this keep was in flight stay unkept; the next keep carries them.
      const isCurrent = current !== null && current.title === draft.title && current.body === draft.body;
      this.composer.update((now) => (now === null ? null : { ...now, id: saved.id }));
      this.keptAt.set(new Date());
      if (isCurrent) this.isDirty.set(false);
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
    if (!prefersStillness()) this.brokenSeal.set(letter.id);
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
