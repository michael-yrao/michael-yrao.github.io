import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { InvitePreviewResponse, InviteRedeemResponse } from './letters-contract';
import { LETTERS_API_URL, LettersSessionService } from './letters-session.service';
import { STATUS_CONFLICT } from './letters-view';

const ROBOTS_META = { name: 'robots', content: 'noindex, nofollow' };
const MESSAGE_GONE = 'This invite has been used or has expired. Ask for a new one.';
const MESSAGE_UNREACHABLE = "Couldn't reach the server.";
const MESSAGE_PASSKEY = "The passkey wasn't saved. Try again.";
const MESSAGE_OWN = "That's your own invite: send it to the person you want to write to.";

/** /letter/invite/:token: shows who is inviting, then saves a passkey (or, for a signed-in account, accepts). */
@Component({
  selector: 'app-letter-invite',
  imports: [RouterLink],
  templateUrl: './letter-invite.component.html',
  styleUrls: ['./letters-home.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LetterInviteComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly meta = inject(Meta);
  private readonly destroyRef = inject(DestroyRef);

  private readonly token = this.route.snapshot.paramMap.get('token') ?? '';
  readonly preview = signal<InvitePreviewResponse | null>(null);
  readonly error = signal('');
  readonly isBusy = signal(false);
  readonly isLoading = signal(true);

  ngOnInit(): void {
    const tag = this.meta.addTag(ROBOTS_META);
    this.destroyRef.onDestroy(() => tag && this.meta.removeTagElement(tag));
    void this.loadPreview();
  }

  /** New account or new device: the browser saves a passkey, then the reader lands in the letters. */
  async savePasskey(): Promise<void> {
    if (this.isBusy()) return;
    this.isBusy.set(true);
    this.error.set('');
    try {
      const redeemed = await this.letters.registerWithInvite(this.token);
      if (redeemed === null) {
        this.error.set(MESSAGE_PASSKEY);
        return;
      }
      void this.router.navigateByUrl(this.landingOf(redeemed));
    } finally {
      this.isBusy.set(false);
    }
  }

  /** A `correspond` invite: the signed-in reader accepts and becomes a pair with the inviter. */
  async accept(): Promise<void> {
    if (this.isBusy()) return;
    this.isBusy.set(true);
    this.error.set('');
    try {
      if (!(await this.letters.ensure())) return;
      const response = await this.letters.request(`invite/${this.token}/redeem`, { method: 'POST' });
      if (!response.ok) {
        this.error.set(response.status === STATUS_CONFLICT ? MESSAGE_OWN : MESSAGE_GONE);
        return;
      }
      void this.router.navigateByUrl(this.landingOf((await response.json()) as InviteRedeemResponse));
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isBusy.set(false);
    }
  }

  async passkeySignIn(): Promise<void> {
    this.isBusy.set(true);
    try {
      await this.letters.passkeySignIn();
    } finally {
      this.isBusy.set(false);
    }
  }

  githubSignIn(): void {
    this.letters.githubSignIn(this.router.url);
  }

  private landingOf(redeemed: InviteRedeemResponse): string {
    return redeemed.with === null ? '/letter' : `/letter/${redeemed.with.handle}`;
  }

  private async loadPreview(): Promise<void> {
    try {
      const response = await fetch(`${LETTERS_API_URL}invite/${encodeURIComponent(this.token)}`);
      if (!response.ok) {
        this.error.set(MESSAGE_GONE);
        return;
      }
      this.preview.set((await response.json()) as InvitePreviewResponse);
      if (this.letters.session() === null) void this.letters.ensure();
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isLoading.set(false);
    }
  }
}
