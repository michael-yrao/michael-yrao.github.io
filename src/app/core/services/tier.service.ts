import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from '../auth/auth.service';
import { WORKER_API_URL } from '../data/site-links';

export type Tier = 'free' | 'pro';

const TIER_ROUTE = 'practice/tier';

/** The signed-in viewer's tier, asked of the Worker once per session; everything but a clear `pro` is `free`. */
@Injectable({ providedIn: 'root' })
export class TierService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly tier = signal<Tier>('free');

  private askedFor: string | null = null;

  /** Signed out: `free`, no request. Signed in: one request per login. */
  async load(): Promise<void> {
    const login = this.auth.login();
    if (!this.auth.isSignedIn() || login === null) {
      this.askedFor = null;
      this.tier.set('free');
      return;
    }
    if (this.askedFor === login) return;
    this.askedFor = login;
    this.tier.set(await this.fetchTier());
  }

  private async fetchTier(): Promise<Tier> {
    const token = await this.auth.getToken();
    if (token === null) return 'free';
    try {
      const reply = await firstValueFrom(
        this.http.get<{ tier?: unknown }>(`${WORKER_API_URL}${TIER_ROUTE}`, {
          headers: new HttpHeaders({ Authorization: `Bearer ${token}` }),
        }),
      );
      return reply?.tier === 'pro' ? 'pro' : 'free';
    } catch {
      return 'free'; // offline, refused or unconfigured: the free tier is always safe
    }
  }
}
