import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injectable,
  InjectionToken,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';

import { GOOGLE_CLIENT_ID } from '../../core/data/site-links';
import { GoogleCredential } from './letters-contract';
import { LettersSessionService } from './letters-session.service';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

/** The Google client id the letters sign in with; empty means no Google. A token so specs can turn it on. */
export const GOOGLE_CLIENT = new InjectionToken<string>('letters Google client id', {
  providedIn: 'root',
  factory: () => GOOGLE_CLIENT_ID,
});

/** The part of Google Identity Services the button uses. */
export interface GoogleAccountsId {
  initialize(config: { client_id: string; nonce: string; callback: (answer: { credential?: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

/** Loads Google's sign-in script once per page; a seam so specs need no network. Null when it can't load. */
@Injectable({ providedIn: 'root' })
export class GoogleIdentityLoader {
  private loading: Promise<GoogleAccountsId | null> | null = null;

  load(): Promise<GoogleAccountsId | null> {
    this.loading ??= new Promise((resolve) => {
      const ready = () => resolve((window as { google?: { accounts?: { id?: GoogleAccountsId } } }).google?.accounts?.id ?? null);
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.onload = ready;
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
    return this.loading;
  }
}

/**
 * Google's own "Continue with Google" button, which its brand rules ask for. Each press yields an
 * ID token carrying a nonce the Worker issued for that one sign-in; the button asks for a fresh
 * nonce after every press. Shows nothing while the client id is empty or the script can't load.
 * Google keeps one configuration per page, so a page has one of these at most.
 */
@Component({
  selector: 'app-google-button',
  template: '<div #host class="google"></div>',
  styles: [':host { display: flex; justify-content: center; min-height: 0; } .google:empty { display: none; }'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LetterGoogleButtonComponent {
  private readonly letters = inject(LettersSessionService);
  private readonly loader = inject(GoogleIdentityLoader);
  private readonly clientId = inject(GOOGLE_CLIENT);
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');

  /** Google's wording for the button: `continue_with` or `signin_with`. */
  readonly text = input<'continue_with' | 'signin_with'>('continue_with');
  readonly credential = output<GoogleCredential>();

  private google: GoogleAccountsId | null = null;

  constructor() {
    afterNextRender(() => void this.start());
  }

  /** Readies the button for its next press with a new nonce: after each press, and after a refusal. */
  async ready(): Promise<void> {
    const google = this.google;
    if (google === null) return;
    const options = await this.letters.googleOptions();
    if (options === null) return;
    google.initialize({
      client_id: this.clientId,
      nonce: options.nonce,
      callback: (answer) => {
        if (typeof answer.credential === 'string') this.credential.emit({ challengeId: options.challengeId, credential: answer.credential });
        void this.ready();
      },
    });
    google.renderButton(this.host().nativeElement, { type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text: this.text() });
  }

  private async start(): Promise<void> {
    if (this.clientId === '') return;
    this.google = await this.loader.load();
    await this.ready();
  }
}
