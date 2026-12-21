import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { GOOGLE_CLIENT, LetterGoogleButtonComponent } from './letter-google-button.component';
import { LetterInkPickerComponent } from './letter-ink-picker.component';
import { GoogleCredential, InvitePreviewResponse, InviteRedeemResponse, LetterInk } from './letters-contract';
import { LettersDeskComponent } from './letters-desk.component';
import { LETTERS_API_URL, LettersSessionService } from './letters-session.service';
import { STATUS_CONFLICT, handleFromName, inkOfHandle, initialOf, isHandleShaped } from './letters-view';

const MESSAGE_GONE = 'This invite has been used or has expired. Ask for a new one.';
const MESSAGE_UNREACHABLE = "Couldn't reach the server.";
const MESSAGE_PASSKEY = "The passkey wasn't saved. Try again.";
const MESSAGE_SIGN_IN = "That passkey didn't open any letters.";
const MESSAGE_OWN = "That's your own invite: send it to the person you want to write to.";
export const MESSAGE_NEEDS_NAME = 'Write the name you go by.';
export const MESSAGE_BAD_HANDLE = 'A handle is 2 to 32 lowercase letters or numbers, with single dashes between.';
export const MESSAGE_HANDLE_TAKEN = 'Someone already has that handle. Choose another.';
export const MESSAGE_GOOGLE_NEW = "That Google account doesn't open any letters yet. Write your name and handle above, then continue with Google again.";
const MESSAGE_GOOGLE_FAILED = "Google didn't sign you in. Try again.";

/**
 * /letter/invite/:token. A "write with me" invite is accepted as whoever is signed in, or opened by
 * someone new, who chooses their own name and handle and saves a passkey; someone who already has
 * letters signs in first, so an invite never makes them a second account. An add-device invite
 * saves a passkey on one account.
 */
@Component({
  selector: 'app-letter-invite',
  imports: [RouterLink, LettersDeskComponent, LetterInkPickerComponent, LetterGoogleButtonComponent],
  templateUrl: './letter-invite.component.html',
  styleUrls: ['./letter-invite.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LetterInviteComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly token = this.route.snapshot.paramMap.get('token') ?? '';
  readonly preview = signal<InvitePreviewResponse | null>(null);
  /** The invite can't be used at all (gone, unreachable): shown instead of the card. */
  readonly error = signal('');
  /** Something the person can put right on the card: a name, a handle, a passkey that wasn't saved. */
  readonly problem = signal('');
  readonly isBusy = signal(false);
  readonly isLoading = signal(true);
  readonly initialOf = initialOf;
  readonly pickedInk = inkOfHandle;
  /** The ink a newcomer chose before saving their passkey; kept once they have an account. */
  readonly ink = signal<LetterInk | null>(null);
  /** The newcomer's name, starting from the inviter's suggestion, and the handle made from it until they edit it. */
  readonly name = signal('');
  readonly handle = signal('');
  private isHandleEdited = false;
  /** Whether this site has a Google client id: without one there is no Google button. */
  readonly googleOn = inject(GOOGLE_CLIENT) !== '';

  ngOnInit(): void {
    void this.loadPreview();
  }

  onName(value: string): void {
    this.name.set(value);
    if (!this.isHandleEdited) this.handle.set(handleFromName(value));
  }

  onHandle(value: string): void {
    this.isHandleEdited = true;
    this.handle.set(value.trim().toLowerCase());
  }

  /** A newcomer's account, or a new device's passkey: the browser saves a passkey, then they land in the letters. */
  async savePasskey(): Promise<void> {
    const invite = this.preview();
    if (invite === null || this.isBusy()) return;
    const profile = invite.kind === 'correspond' ? { displayName: this.name().trim(), handle: this.handle() } : null;
    if (profile !== null && profile.displayName === '') return this.problem.set(MESSAGE_NEEDS_NAME);
    if (profile !== null && !isHandleShaped(profile.handle)) return this.problem.set(MESSAGE_BAD_HANDLE);
    this.isBusy.set(true);
    this.problem.set('');
    try {
      const redeemed = await this.letters.registerWithInvite(this.token, profile);
      if (redeemed === 'handle-taken') return this.problem.set(MESSAGE_HANDLE_TAKEN);
      if (redeemed === 'invalid-profile') return this.problem.set(MESSAGE_BAD_HANDLE);
      if (redeemed === 'failed') return this.problem.set(MESSAGE_PASSKEY);
      // The account exists only now, so the ink waits until here. If keeping it fails, the person
      // still lands in their letters and can choose it again from the desk.
      const ink = this.ink();
      if (ink !== null && redeemed.session !== null) await this.letters.setInk(ink);
      void this.router.navigateByUrl(this.landingOf(redeemed));
    } finally {
      this.isBusy.set(false);
    }
  }

  /**
   * Opened with Google: a Google account that already opens letters accepts as that account, and
   * a new one makes an account under the name and handle on the form (sent only when they'd do).
   */
  async withGoogle(credential: GoogleCredential): Promise<void> {
    if (this.isBusy()) return;
    const typed = { displayName: this.name().trim(), handle: this.handle() };
    const profile = typed.displayName !== '' && isHandleShaped(typed.handle) ? typed : null;
    this.isBusy.set(true);
    this.problem.set('');
    try {
      const redeemed = await this.letters.redeemWithGoogle(this.token, credential, profile);
      if (redeemed === 'handle-taken') return this.problem.set(MESSAGE_HANDLE_TAKEN);
      if (redeemed === 'invalid-profile') return this.problem.set(profile === null ? MESSAGE_GOOGLE_NEW : MESSAGE_BAD_HANDLE);
      if (redeemed === 'failed') return this.problem.set(MESSAGE_GOOGLE_FAILED);
      const ink = this.ink();
      if (ink !== null && redeemed.session !== null) await this.letters.setInk(ink);
      void this.router.navigateByUrl(this.landingOf(redeemed));
    } finally {
      this.isBusy.set(false);
    }
  }

  /** Signed in: the invite pairs this account with the inviter. */
  async accept(): Promise<void> {
    if (this.isBusy()) return;
    this.isBusy.set(true);
    this.problem.set('');
    try {
      if (!(await this.letters.ensure())) return;
      const response = await this.letters.request(`invite/${this.token}/redeem`, { method: 'POST' });
      if (response.status === STATUS_CONFLICT) return this.problem.set(MESSAGE_OWN);
      if (!response.ok) {
        this.preview.set(null);
        return this.error.set(MESSAGE_GONE);
      }
      void this.router.navigateByUrl(this.landingOf((await response.json()) as InviteRedeemResponse));
    } catch {
      this.problem.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isBusy.set(false);
    }
  }

  /** Someone who already writes letters here opens them first, then accepts as themselves. */
  async passkeySignIn(): Promise<void> {
    this.isBusy.set(true);
    this.problem.set('');
    try {
      if (!(await this.letters.passkeySignIn())) this.problem.set(MESSAGE_SIGN_IN);
    } finally {
      this.isBusy.set(false);
    }
  }

  /** Signed in as someone else on a shared device: sign out here, and the invite asks again. */
  async signOut(): Promise<void> {
    this.isBusy.set(true);
    try {
      await this.letters.signOut();
    } finally {
      this.isBusy.set(false);
    }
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
      const invite = (await response.json()) as InvitePreviewResponse;
      this.preview.set(invite);
      this.onName(invite.displayName);
      if (this.letters.session() === null) void this.letters.ensure();
    } catch {
      this.error.set(MESSAGE_UNREACHABLE);
    } finally {
      this.isLoading.set(false);
    }
  }
}
