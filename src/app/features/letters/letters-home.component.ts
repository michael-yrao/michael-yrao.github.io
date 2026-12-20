import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Meta } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

import { Correspondence, CorrespondencesResponse, InviteCreateResponse, InviteKind } from './letters-contract';
import { LettersSessionService } from './letters-session.service';
import { STATUS_CONFLICT, STATUS_FORBIDDEN, dateOf, inviteLink } from './letters-view';

const ROBOTS_META = { name: 'robots', content: 'noindex, nofollow' };
const MESSAGE_UNREACHABLE = "Couldn't reach the server.";
const MESSAGE_PASSKEY = "That passkey didn't sign you in.";
const MESSAGE_HANDLE_TAKEN = 'That handle is taken.';
const MESSAGE_INVITE_FAILED = "Couldn't make the invite.";
const MESSAGE_INVITES_CLOSED = 'Only the site owner can invite people for now.';

/** The form's working copy of the invite being made. */
interface InviteDraft { kind: InviteKind; displayName: string; handle: string }

/** A handle from a name: lowercase words joined by dashes, as the Worker expects. */
export function handleFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/** /letter: sign in, then the people you write to, and invites. */
@Component({
  selector: 'app-letters-home',
  imports: [RouterLink],
  templateUrl: './letters-home.component.html',
  styleUrls: ['./letters-home.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LettersHomeComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly meta = inject(Meta);
  private readonly destroyRef = inject(DestroyRef);
  private readonly origin = inject(DOCUMENT).location.origin;

  readonly correspondences = signal<readonly Correspondence[] | null>(null);
  readonly error = signal('');
  readonly isBusy = signal(false);
  readonly isChecking = signal(true);
  readonly invite = signal<InviteDraft | null>(null);
  readonly inviteUrl = signal('');
  readonly dateOf = dateOf;

  constructor() {
    effect(() => {
      if (this.letters.session() !== null) untracked(() => void this.load());
    });
  }

  ngOnInit(): void {
    const tag = this.meta.addTag(ROBOTS_META);
    this.destroyRef.onDestroy(() => tag && this.meta.removeTagElement(tag));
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

  githubSignIn(): void {
    this.letters.githubSignIn('/letter');
  }

  async signOut(): Promise<void> {
    await this.letters.signOut();
    this.correspondences.set(null);
  }

  openInvite(kind: InviteKind): void {
    this.error.set('');
    this.inviteUrl.set('');
    const me = this.letters.me();
    this.invite.set({ kind, displayName: '', handle: kind === 'add-device' ? (me?.handle ?? '') : '' });
  }

  closeInvite(): void {
    this.invite.set(null);
    this.inviteUrl.set('');
  }

  async createInvite(displayName: string, handle: string): Promise<void> {
    const draft = this.invite();
    if (draft === null || this.isBusy()) return;
    this.isBusy.set(true);
    this.error.set('');
    try {
      const response = await this.letters.request('invites', {
        method: 'POST',
        body: JSON.stringify({ kind: draft.kind, displayName: displayName.trim(), handle: handle.trim() }),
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

  suggestHandle(name: string, handleInput: HTMLInputElement): void {
    if (handleInput.dataset['edited'] !== 'true') handleInput.value = handleFromName(name);
  }

  private async load(): Promise<void> {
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
  if (status === STATUS_CONFLICT) return MESSAGE_HANDLE_TAKEN;
  if (status === STATUS_FORBIDDEN) return MESSAGE_INVITES_CLOSED;
  return MESSAGE_INVITE_FAILED;
}
