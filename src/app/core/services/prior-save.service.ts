import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from '../auth/auth.service';
import { WORKER_API_URL } from '../data/site-links';
import { RepoRef } from './github-file.service';

const PRIOR_SAVE_ROUTE = 'prior/save';

export type PriorSaveState = 'idle' | 'saving' | 'saved' | 'failed';

/** Saving the learner's "solved before" list through the Worker, as the signed-in viewer. */
@Injectable({ providedIn: 'root' })
export class PriorSaveService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly saveState = signal<PriorSaveState>('idle');

  async save(ref: RepoRef, problems: readonly number[]): Promise<void> {
    this.saveState.set('saving');
    const token = await this.auth.getToken();
    if (token === null) {
      this.saveState.set('failed');
      return;
    }
    const body = { owner: ref.owner, repo: ref.repo, branch: ref.branch, problems };
    const headers = new HttpHeaders({ Authorization: `Bearer ${token}` });
    try {
      await firstValueFrom(this.http.post(`${WORKER_API_URL}${PRIOR_SAVE_ROUTE}`, body, { headers }));
      this.saveState.set('saved');
    } catch {
      this.saveState.set('failed');
    }
  }
}
