import { Injectable, computed, inject, signal } from '@angular/core';

import { AuthService } from '../../core/auth/auth.service';
import { WORKER_API_URL } from '../../core/data/site-links';
import {
  GoogleCredential,
  GoogleOptionsResponse,
  InviteRedeemResponse,
  LetterInk,
  LetterPerson,
  LettersMeResponse,
  LettersSessionResponse,
  NewAccountProfile,
  PasskeyOptionsResponse,
  isLetterInk,
} from './letters-contract';

export const LETTERS_API_URL = `${WORKER_API_URL}letters/`;
export const LETTERS_SESSION_KEY = 'po-letters-session';
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_CONFLICT = 409;

const STATUS_FORBIDDEN = 403;

/** Why an invite didn't make an account: the handle is someone else's, the name or handle won't do, or anything else. */
export type InviteProblem = 'handle-taken' | 'invalid-profile' | 'failed';
/** How a Google sign-in went: in, a Google account that opens no letters, or refused (stale, cancelled, unreachable). */
export type GoogleSignIn = 'ok' | 'no-account' | 'failed';
/** How adding or removing Google went. */
export type GoogleChange = 'ok' | 'taken' | 'last-way-in' | 'failed';

/** What the letters session keeps between visits: the bearer, its expiry and who it signs in. */
export interface StoredLettersSession {
  readonly token: string;
  readonly expiresAt: string;
  readonly me: LetterPerson;
  readonly canInvite: boolean;
}

/** The parts of SimpleWebAuthn the session uses; a seam so specs need no real authenticator. */
export interface PasskeyBrowser {
  startAuthentication(options: { optionsJSON: never }): Promise<unknown>;
  startRegistration(options: { optionsJSON: never }): Promise<unknown>;
}

/** Validates storage; null when the shape is wrong or the session has expired. */
export function parseStoredSession(value: unknown, now: number = Date.now()): StoredLettersSession | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const me = v['me'] as Record<string, unknown> | undefined;
  const isValid =
    typeof v['token'] === 'string' &&
    v['token'] !== '' &&
    typeof v['expiresAt'] === 'string' &&
    typeof v['canInvite'] === 'boolean' &&
    typeof me?.['handle'] === 'string' &&
    typeof me['displayName'] === 'string';
  if (!isValid || Date.parse(v['expiresAt'] as string) <= now) return null;
  return {
    token: v['token'] as string,
    expiresAt: v['expiresAt'] as string,
    // A session stored before inks existed has none: it reads as "not chosen" until the next refresh.
    me: { handle: me['handle'] as string, displayName: me['displayName'] as string, ink: isLetterInk(me['ink']) ? me['ink'] : null },
    canInvite: v['canInvite'] as boolean,
  };
}

function readStored(): StoredLettersSession | null {
  try {
    const raw = localStorage.getItem(LETTERS_SESSION_KEY);
    return raw === null ? null : parseStoredSession(JSON.parse(raw));
  } catch {
    return null; // storage blocked or corrupt: treated as signed out
  }
}

function writeStored(value: StoredLettersSession | null): void {
  try {
    if (value === null) localStorage.removeItem(LETTERS_SESSION_KEY);
    else localStorage.setItem(LETTERS_SESSION_KEY, JSON.stringify(value));
  } catch {
    // storage blocked: the session lasts this visit only
  }
}

/** The `error` code of a refusal, or '' when its body has none. */
async function errorOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === 'string' ? body.error : '';
  } catch {
    return '';
  }
}

async function loadPasskeyBrowser(): Promise<PasskeyBrowser> {
  return (await import('@simplewebauthn/browser')) as unknown as PasskeyBrowser;
}

/**
 * The letters sign-in, separate from the site's GitHub session: a letters bearer token minted from
 * a passkey, from Google, or (for the site owner only) from the site's GitHub sign-in, which the
 * letters pages never offer: the owner signs in on the site, and `ensure()` carries it over.
 */
@Injectable({ providedIn: 'root' })
export class LettersSessionService {
  private readonly auth = inject(AuthService);
  /** Replaced in specs; loaded on first use so the library stays out of every other page. */
  passkeyBrowser: () => Promise<PasskeyBrowser> = loadPasskeyBrowser;

  readonly session = signal<StoredLettersSession | null>(readStored());
  readonly me = computed(() => this.session()?.me ?? null);
  readonly canInvite = computed(() => this.session()?.canInvite ?? false);
  /** Whether the signed-in account opens with Google; null until the Worker has said. */
  readonly google = signal<boolean | null>(null);
  readonly isGithubSignedIn = this.auth.isSignedIn;

  private inFlight: Promise<boolean> | null = null;

  /** True once a letters session exists, minting one from the GitHub sign-in when there is one. */
  ensure(): Promise<boolean> {
    if (this.session() !== null) return Promise.resolve(true);
    if (!this.auth.isSignedIn()) return Promise.resolve(false);
    this.inFlight ??= this.fromGithub().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** Signs in with a passkey saved on this device (or synced to it). False when cancelled or refused. */
  async passkeySignIn(): Promise<boolean> {
    const options = await this.post<PasskeyOptionsResponse>('passkey/options', {});
    if (options === null) return false;
    const response = await this.ceremony((browser) => browser.startAuthentication({ optionsJSON: options.options as never }));
    if (response === null) return false;
    const session = await this.post<LettersSessionResponse>('passkey/verify', {
      challengeId: options.challengeId,
      response,
    });
    if (session === null) return false;
    this.store(session);
    return true;
  }

  /**
   * Saves a passkey through an invite: for a "write with me" invite, on a new account under the
   * name and handle chosen (`profile`); for an add-device invite, on that account.
   */
  async registerWithInvite(token: string, profile: NewAccountProfile | null = null): Promise<InviteRedeemResponse | InviteProblem> {
    let options: PasskeyOptionsResponse;
    try {
      const response = await fetch(`${LETTERS_API_URL}invite/${token}/register-options`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile ?? {}),
      });
      if (response.status === STATUS_CONFLICT) return 'handle-taken';
      if (response.status === STATUS_BAD_REQUEST) return 'invalid-profile';
      if (!response.ok) return 'failed';
      options = (await response.json()) as PasskeyOptionsResponse;
    } catch {
      return 'failed';
    }
    const response = await this.ceremony((browser) => browser.startRegistration({ optionsJSON: options.options as never }));
    if (response === null) return 'failed';
    const redeemed = await this.post<InviteRedeemResponse>(`invite/${token}/redeem`, {
      challengeId: options.challengeId,
      response,
    });
    if (redeemed === null) return 'failed';
    if (redeemed.session) this.store(redeemed.session);
    return redeemed;
  }

  /** A nonce for one Google sign-in, or null when Google is off or the Worker is unreachable. */
  googleOptions(): Promise<GoogleOptionsResponse | null> {
    return this.post<GoogleOptionsResponse>('google/options', {});
  }

  /** Signs in with Google, into the account that already opens with that Google account. */
  async googleSignIn(credential: GoogleCredential): Promise<GoogleSignIn> {
    try {
      const response = await fetch(`${LETTERS_API_URL}session/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credential),
      });
      if (response.status === STATUS_FORBIDDEN) return 'no-account';
      if (!response.ok) return 'failed';
      this.store((await response.json()) as LettersSessionResponse);
      this.google.set(true);
      return 'ok';
    } catch {
      return 'failed';
    }
  }

  /**
   * Opens a "write with me" invite with Google: as the account that Google account already opens,
   * or as a new account under `profile`. `invalid-profile` means a new account needs a name and handle.
   */
  async redeemWithGoogle(
    token: string,
    credential: GoogleCredential,
    profile: NewAccountProfile | null,
  ): Promise<InviteRedeemResponse | InviteProblem> {
    try {
      const response = await fetch(`${LETTERS_API_URL}invite/${token}/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ google: credential, ...(profile ?? {}) }),
      });
      if (response.status === STATUS_CONFLICT) return (await errorOf(response)) === 'handle-taken' ? 'handle-taken' : 'failed';
      if (response.status === STATUS_BAD_REQUEST) return 'invalid-profile';
      if (!response.ok) return 'failed';
      const redeemed = (await response.json()) as InviteRedeemResponse;
      if (redeemed.session) {
        this.store(redeemed.session);
        this.google.set(true);
      }
      return redeemed;
    } catch {
      return 'failed';
    }
  }

  /** Adds Google to the signed-in account. */
  async addGoogle(credential: GoogleCredential): Promise<GoogleChange> {
    return this.changeGoogle(await this.request('me/google', { method: 'PUT', body: JSON.stringify(credential) }).catch(() => null));
  }

  /** Takes Google off the signed-in account; refused while it is the only way in. */
  async removeGoogle(): Promise<GoogleChange> {
    return this.changeGoogle(await this.request('me/google', { method: 'DELETE' }).catch(() => null));
  }

  /** A call to a letters route with the bearer; a 401 signs the letters session out. */
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const token = this.session()?.token;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token !== undefined) headers['Authorization'] = `Bearer ${token}`;
    const response = await fetch(`${LETTERS_API_URL}${path}`, { ...init, headers });
    if (response.status === STATUS_UNAUTHORIZED && token !== undefined) this.clear();
    return response;
  }

  /** Changes the pen the signed-in person writes in from now on; false when the Worker refused or was unreachable. */
  async setInk(ink: LetterInk | null): Promise<boolean> {
    try {
      const response = await this.request('me', { method: 'PUT', body: JSON.stringify({ ink }) });
      if (!response.ok) return false;
      this.keepMe((await response.json()) as LettersMeResponse);
      return true;
    } catch {
      return false;
    }
  }

  /** Re-reads who is signed in, so an ink chosen on another device shows here too. */
  async refreshMe(): Promise<void> {
    try {
      const response = await this.request('me');
      if (response.ok) this.keepMe((await response.json()) as LettersMeResponse);
    } catch {
      // Offline: the stored copy stands.
    }
  }

  async signOut(everywhere = false): Promise<void> {
    try {
      await this.request(everywhere ? 'session/signout?all=1' : 'session/signout', { method: 'POST' });
    } catch {
      // Signed out locally either way; the server session expires on its own.
    }
    this.clear();
  }

  private async changeGoogle(response: Response | null): Promise<GoogleChange> {
    if (response === null) return 'failed';
    if (response.status === STATUS_CONFLICT) return (await errorOf(response)) === 'last-way-in' ? 'last-way-in' : 'taken';
    if (!response.ok) return 'failed';
    this.keepMe((await response.json()) as LettersMeResponse);
    return 'ok';
  }

  private keepMe(answer: LettersMeResponse): void {
    const current = this.session();
    if (current === null || typeof answer?.me?.handle !== 'string') return;
    if (typeof answer.google === 'boolean') this.google.set(answer.google);
    const stored: StoredLettersSession = { ...current, me: answer.me, canInvite: answer.canInvite };
    writeStored(stored);
    this.session.set(stored);
  }

  private clear(): void {
    writeStored(null);
    this.session.set(null);
    this.google.set(null);
  }

  private store(session: LettersSessionResponse): void {
    const stored: StoredLettersSession = {
      token: session.token,
      expiresAt: session.expiresAt,
      me: session.me,
      canInvite: session.canInvite,
    };
    writeStored(stored);
    this.session.set(stored);
  }

  private async fromGithub(): Promise<boolean> {
    const githubToken = await this.auth.getToken();
    if (githubToken === null) return false;
    try {
      const response = await fetch(`${LETTERS_API_URL}session/github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${githubToken}` },
      });
      if (!response.ok) return false;
      this.store((await response.json()) as LettersSessionResponse);
      return true;
    } catch {
      return false;
    }
  }

  /** Runs a browser passkey prompt; null when the person cancels or the device refuses. */
  private async ceremony(run: (browser: PasskeyBrowser) => Promise<unknown>): Promise<unknown> {
    try {
      return await run(await this.passkeyBrowser());
    } catch {
      return null;
    }
  }

  private async post<T>(path: string, body: unknown): Promise<T | null> {
    try {
      const response = await fetch(`${LETTERS_API_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return response.ok ? ((await response.json()) as T) : null;
    } catch {
      return null;
    }
  }
}
