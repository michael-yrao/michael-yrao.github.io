import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { RouterLink } from '@angular/router';

import { GOOGLE_CLIENT, LetterGoogleButtonComponent } from './letter-google-button.component';
import { LetterInkPickerComponent } from './letter-ink-picker.component';
import {
  Correspondence,
  CorrespondencesResponse,
  GoogleCredential,
  InviteCreateResponse,
  InviteKind,
  LETTER_ENVELOPES,
  LetterEnvelope,
  LetterInk,
} from './letters-contract';
import { LettersDeskComponent } from './letters-desk.component';
import { LettersSessionService } from './letters-session.service';
import {
  Ink,
  STATUS_FORBIDDEN,
  dateOf,
  greetingFor,
  inkNamed,
  inkOfHandle,
  initialOf,
  inksOf,
  inviteLink,
} from './letters-view';

const COPIED_MS = 2000;
const MESSAGE_UNREACHABLE = "Couldn't reach the server.";
const MESSAGE_PASSKEY = "That passkey didn't sign you in.";
const MESSAGE_INVITE_FAILED = "Couldn't make the invite.";
export const MESSAGE_GOOGLE_NO_ACCOUNT = 'No letters open with that Google account. If you were invited, open your invite link.';
const MESSAGE_GOOGLE_FAILED = "Google didn't sign you in. Try again.";
const MESSAGE_GOOGLE_TAKEN = "That Google account already opens someone else's letters.";
const MESSAGE_GOOGLE_LAST = 'Google is the only way into your letters right now. Add a device with a passkey first.';
const MESSAGE_INVITES_CLOSED = 'Only the site owner can invite people for now.';
const MESSAGE_INK_FAILED = "Couldn't change your ink. Your letters keep the one they had.";
const MESSAGE_ENVELOPE_FAILED = "Couldn't change the envelope.";

/** The envelopes to choose from, with the words a screen reader says for each. */
export const ENVELOPES: readonly { name: LetterEnvelope; label: string }[] = LETTER_ENVELOPES.map((name) => ({
  name,
  label: { cream: 'Cream', kraft: 'Kraft paper', airmail: 'Airmail', blush: 'Blush', sage: 'Sage', slate: 'Slate', night: 'Midnight blue', linen: 'Linen' }[name],
}));

/** The form's working copy of the invite being made. */
interface InviteDraft { kind: InviteKind; displayName: string; handle: string }

/** "A letter is waiting", "Three letters are waiting", or a nudge to write when nothing is. */
export function waitingLine(list: readonly Correspondence[]): string {
  const unread = list.reduce((sum, entry) => sum + entry.unreadCount, 0);
  if (list.length === 0) return 'Your desk is clear.';
  if (unread === 0) return 'Nothing new on your desk. Perhaps a letter wants writing.';
  return unread === 1 ? 'A letter is waiting for you.' : `${unread} letters are waiting for you.`;
}

/** How thick an envelope's bundle looks: one sheet, a few, or many. */
export function stackOf(entry: Correspondence): 1 | 2 | 3 {
  if (entry.sentCount < 2) return 1;
  return entry.sentCount < 6 ? 2 : 3;
}

/** /letter: sign in, then an envelope for each person you write to, and invites. */
@Component({
  selector: 'app-letters-home',
  imports: [RouterLink, LettersDeskComponent, LetterInkPickerComponent, LetterGoogleButtonComponent],
  templateUrl: './letters-home.component.html',
  styleUrls: ['./letters-home.component.scss', './letters-envelopes.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LettersHomeComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly origin = inject(DOCUMENT).location.origin;

  readonly correspondences = signal<readonly Correspondence[] | null>(null);
  readonly error = signal('');
  readonly isBusy = signal(false);
  readonly isChecking = signal(true);
  readonly invite = signal<InviteDraft | null>(null);
  readonly inviteUrl = signal('');
  readonly isCopied = signal(false);
  readonly isInkOpen = signal(false);
  readonly isAddingGoogle = signal(false);
  /** Whether this site has a Google client id: without one there is no Google button. */
  readonly googleOn = inject(GOOGLE_CLIENT) !== '';
  /** The handle whose envelope choices are showing, or null. */
  readonly choosingFor = signal<string | null>(null);
  readonly envelopes = ENVELOPES;
  /** The ink the signed-in person writes in: their choice, else the one picked from their handle. */
  readonly myInk = computed<Ink>(() => {
    const me = this.letters.me();
    if (me === null) return inkOfHandle('');
    return me.ink === null ? inkOfHandle(me.handle) : inkNamed(me.ink);
  });
  /** Only a new session reloads the envelopes, not a change to the signed-in person's ink. */
  private readonly token = computed(() => this.letters.session()?.token ?? null);
  readonly dateOf = dateOf;
  readonly initialOf = initialOf;
  readonly stackOf = stackOf;
  readonly waitingLine = waitingLine;
  readonly greetingLine = computed(() => {
    const me = this.letters.me();
    const greeting = greetingFor(new Date());
    return me === null ? `${greeting}.` : `${greeting}, ${me.displayName}.`;
  });

  constructor() {
    effect(() => {
      if (this.token() === null) untracked(() => this.correspondences.set(null));
      else untracked(() => void this.load());
    });
  }

  ngOnInit(): void {
    void this.letters.ensure().finally(() => this.isChecking.set(false));
  }

  async passkeySignIn(): Promise<void> {
    if (this.isBusy()) return;
    this.isBusy.set(true);
    this.error.set('');
    try {
      if (!(await this.letters.passkeySignIn())) this.error.set(MESSAGE_PASSKEY);
    } finally {
      this.isBusy.set(false);
    }
  }

  /** A Google sign-in opens only an account that already uses that Google account. */
  async googleSignIn(credential: GoogleCredential): Promise<void> {
    this.error.set('');
    const result = await this.letters.googleSignIn(credential);
    if (result === 'no-account') this.error.set(MESSAGE_GOOGLE_NO_ACCOUNT);
    else if (result === 'failed') this.error.set(MESSAGE_GOOGLE_FAILED);
  }

  async addGoogle(credential: GoogleCredential): Promise<void> {
    this.error.set('');
    const result = await this.letters.addGoogle(credential);
    if (result === 'ok') this.isAddingGoogle.set(false);
    else this.error.set(result === 'taken' ? MESSAGE_GOOGLE_TAKEN : MESSAGE_GOOGLE_FAILED);
  }

  async removeGoogle(): Promise<void> {
    if (this.isBusy()) return;
    this.isBusy.set(true);
    this.error.set('');
    try {
      const result = await this.letters.removeGoogle();
      if (result === 'last-way-in') this.error.set(MESSAGE_GOOGLE_LAST);
      else if (result !== 'ok') this.error.set(MESSAGE_GOOGLE_FAILED);
    } finally {
      this.isBusy.set(false);
    }
  }

  openInvite(kind: InviteKind): void {
    this.error.set('');
    this.inviteUrl.set('');
    const me = this.letters.me();
    this.invite.set({ kind, displayName: '', handle: kind === 'add-device' ? (me?.handle ?? '') : '' });
  }

  closeInvite(): void {
    this.isCopied.set(false);
    this.invite.set(null);
    this.inviteUrl.set('');
  }

  async createInvite(displayName: string): Promise<void> {
    const draft = this.invite();
    if (draft === null || this.isBusy()) return;
    this.isBusy.set(true);
    this.error.set('');
    try {
      const response = await this.letters.request('invites', {
        method: 'POST',
        body: JSON.stringify({ kind: draft.kind, displayName: draft.kind === 'correspond' ? displayName.trim() : '', handle: draft.handle }),
      });
      if (!response.ok) {
        this.error.set(inviteFailure(response.status));
        return;
      }
      const created = (await response.json()) as InviteCreateResponse;
      this.inviteUrl.set(inviteLink(this.origin, created.token));
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isBusy.set(false);
    }
  }

  /** The other person's ink, as the thread will show it. */
  inkOf(entry: Correspondence): Ink {
    return inksOf(this.letters.me() ?? { handle: '', ink: null }, entry.with).other;
  }

  async chooseInk(ink: LetterInk): Promise<void> {
    this.error.set('');
    if (!(await this.letters.setInk(ink))) this.error.set(MESSAGE_INK_FAILED);
  }

  toggleEnvelopes(handle: string): void {
    this.choosingFor.update((current) => (current === handle ? null : handle));
  }

  /** Puts this person's letters in a different envelope; only the signed-in person ever sees it. */
  async chooseEnvelope(entry: Correspondence, envelope: LetterEnvelope): Promise<void> {
    const before = entry.envelope;
    const withEnvelope = (value: LetterEnvelope | null) =>
      this.correspondences.update((list) =>
        list?.map((item) => (item.with.handle === entry.with.handle ? { ...item, envelope: value } : item)) ?? null,
      );
    withEnvelope(envelope);
    this.error.set('');
    try {
      const response = await this.letters.request(`with/${encodeURIComponent(entry.with.handle)}/envelope`, {
        method: 'PUT',
        body: JSON.stringify({ envelope }),
      });
      if (response.ok) return;
    } catch {
      // shown below
    }
    withEnvelope(before);
    this.error.set(MESSAGE_ENVELOPE_FAILED);
  }

  waitingOf(count: number): string {
    return count === 1 ? 'a letter waiting' : `${count} letters waiting`;
  }

  monthOf(iso: string | null): string {
    return iso === null ? '' : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toUpperCase();
  }

  yearOf(iso: string | null): string {
    return iso === null ? '' : String(new Date(iso).getFullYear());
  }

  async copyInvite(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.inviteUrl());
      this.isCopied.set(true);
      setTimeout(() => this.isCopied.set(false), COPIED_MS);
    } catch {
      // No clipboard (an old browser or a denied permission): the link stays selectable in the field.
    }
  }

  private async load(): Promise<void> {
    void this.letters.refreshMe();
    try {
      const response = await this.letters.request('correspondences');
      if (!response.ok) return;
      this.correspondences.set(((await response.json()) as CorrespondencesResponse).correspondences);
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    }
  }
}

function inviteFailure(status: number): string {
  if (status === STATUS_FORBIDDEN) return MESSAGE_INVITES_CLOSED;
  return MESSAGE_INVITE_FAILED;
}
