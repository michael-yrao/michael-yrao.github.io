import { Injectable, computed, inject, signal } from '@angular/core';

import { AuthService } from '../../core/auth/auth.service';
import { WORKER_API_URL } from '../../core/data/site-links';
import {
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

/** Why an invite didn't make an account: the handle is someone else's, the name or handle won't do, or anything else. */
export type InviteProblem = 'handle-taken' | 'invalid-profile' | 'failed';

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

async function loadPasskeyBrowser(): Promise<PasskeyBrowser> {
  return (await import('@simplewebauthn/browser')) as unknown as PasskeyBrowser;
}

/**
 * The letters sign-in, separate from the site's GitHub session: a letters bearer token minted from
 * a passkey or (for a GitHub account) from the GitHub token. Correspondents never need GitHub.
 */
@Injectable({ providedIn: 'root' })
export class LettersSessionService {
  private readonly auth = inject(AuthService);
  /** Replaced in specs; loaded on first use so the library stays out of every other page. */
  passkeyBrowser: () => Promise<PasskeyBrowser> = loadPasskeyBrowser;

  readonly session = signal<StoredLettersSession | null>(readStored());
  readonly me = computed(() => this.session()?.me ?? null);
  readonly canInvite = computed(() => this.session()?.canInvite ?? false);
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

  githubSignIn(returnUrl: string): void {
    this.auth.signIn(returnUrl);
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

  private keepMe(answer: LettersMeResponse): void {
    const current = this.session();
    if (current === null || typeof answer?.me?.handle !== 'string') return;
    const stored: StoredLettersSession = { ...current, me: answer.me, canInvite: answer.canInvite };
    writeStored(stored);
    this.session.set(stored);
  }

  private clear(): void {
    writeStored(null);
    this.session.set(null);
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
