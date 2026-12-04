import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from '../auth/auth.service';
import { WORKER_API_URL } from '../data/site-links';
import type { AttemptComplexity } from '../practice/practice-attempt';

const GRADE_ROUTE = 'practice/grade';

/** One note on a line range of the learner's code. */
export interface GradeNote {
  readonly line: number;
  readonly endLine: number;
  readonly text: string;
}

export interface AxisGrade {
  readonly bound: string | null;
  readonly notes: readonly GradeNote[];
}

export interface Grade {
  readonly time: AxisGrade;
  readonly space: AxisGrade;
}

/** What the grader is given: the passing code, the learner's stated bounds and whys, and what grounds it. */
export interface GradeRequest {
  readonly code: string;
  readonly entry: string;
  readonly stated: AttemptComplexity;
  readonly reference: AttemptComplexity | null;
  readonly analyzer: { readonly time: string | null; readonly space: string | null } | null;
  readonly pool: readonly string[];
}

/** Asks the Worker's Pro-only grader to read the learner's code. */
@Injectable({ providedIn: 'root' })
export class PracticeGradeService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** The grade; null on any failure (no token, non-200, a reply of the wrong shape). */
  async grade(request: GradeRequest): Promise<Grade | null> {
    const token = await this.auth.getToken();
    if (token === null) return null;
    try {
      const reply = await firstValueFrom(
        this.http.post<unknown>(`${WORKER_API_URL}${GRADE_ROUTE}`, request, {
          headers: new HttpHeaders({ Authorization: `Bearer ${token}` }),
        }),
      );
      return toGrade(reply);
    } catch {
      return null;
    }
  }
}

function toAxisGrade(value: unknown): AxisGrade | null {
  if (typeof value !== 'object' || value === null) return null;
  const { bound, notes } = value as { bound?: unknown; notes?: unknown };
  if ((bound !== null && typeof bound !== 'string') || !Array.isArray(notes)) return null;
  return { bound, notes: notes.filter(isNote) };
}

function isNote(value: unknown): value is GradeNote {
  if (typeof value !== 'object' || value === null) return false;
  const { line, endLine, text } = value as Record<string, unknown>;
  return Number.isInteger(line) && Number.isInteger(endLine) && typeof text === 'string';
}

function toGrade(value: unknown): Grade | null {
  if (typeof value !== 'object' || value === null) return null;
  const time = toAxisGrade((value as { time?: unknown }).time);
  const space = toAxisGrade((value as { space?: unknown }).space);
  return time === null || space === null ? null : { time, space };
}
