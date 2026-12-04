import { DestroyRef, Injectable, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subscription } from 'rxjs';

import type { ComplexityModule } from '../../../core/big-o/complexity-modules';
import type { BigOEntry } from '../../../core/models/big-o.model';
import type { PracticeProblem } from '../../../core/models/practice.model';
import type { AttemptComplexity } from '../../../core/practice/practice-attempt';
import { InferredComplexity, RunState } from '../../../core/runner/runner.model';
import { PythonRunnerService } from '../../../core/runner/python-runner.service';
import { BigOService } from '../../../core/services/big-o.service';
import { ComplexityAnalyzerService } from '../../../core/services/complexity-analyzer.service';
import type { RepoRef } from '../../../core/services/github-file.service';
import { PracticeGradeService } from '../../../core/services/practice-grade.service';
import { TierService } from '../../../core/services/tier.service';
import { AuthService } from '../../../core/auth/auth.service';
import type { GradeOutcome, ReferenceBounds } from '../complete-rep-panel/complete-rep-panel.component';

/** The page state the Pro grading flow reads. */
export interface ProGradingSource {
  readonly ref: Signal<RepoRef | null>;
  readonly problem: Signal<PracticeProblem | null>;
  readonly number: Signal<number | null>;
  readonly passingRun: Signal<RunState | null>;
  readonly passedCode: Signal<string>;
  readonly isCompleting: Signal<boolean>;
  readonly reference: Signal<ReferenceBounds | null>;
}

/** The Pro tier's flow on the practice page: the analyzer reads the passing code, Check asks the grader.
 *  Provided on the page component, so each page has its own. */
@Injectable()
export class ProGrading {
  private readonly runner = inject(PythonRunnerService);
  private readonly auth = inject(AuthService);
  private readonly bigO = inject(BigOService);
  private readonly analyzer = inject(ComplexityAnalyzerService);
  private readonly tiers = inject(TierService);
  private readonly grader = inject(PracticeGradeService);
  private readonly destroyRef = inject(DestroyRef);

  /** The Pro tier reads the learner's code with the analyzer and the grader; nothing runs on the free tier. */
  readonly isPro = computed(() => this.tiers.tier() === 'pro');

  /** The grader's answer to Check; null before Check and on the free tier. */
  readonly gradeOutcome = signal<GradeOutcome | null>(null);

  /** The grader's notes on both axes, drawn on the passed code. */
  readonly gradeMarks = computed(() => {
    const outcome = this.gradeOutcome();
    return outcome?.status === 'ok' ? [...outcome.grade.time.notes, ...outcome.grade.space.notes] : [];
  });

  /** The complexity the analyzer read from the passing code; null until it answers, and on the free tier. */
  private readonly inferred = signal<InferredComplexity | null>(null);
  private analysisSubscription: Subscription | null = null;
  /** Bumped on every Check and every panel close: only the newest request's reply may set the outcome. */
  private requestSeq = 0;
  private source: ProGradingSource | null = null;

  /** Starts the tier and analyzer effects; called once, from the page's constructor. */
  init(source: ProGradingSource): void {
    this.source = source;
    effect(() => {
      this.auth.login();
      untracked(() => void this.tiers.load());
    });
    effect(() => {
      const ref = source.ref();
      if (ref && this.isPro()) untracked(() => this.analyzer.load(ref));
    });
    effect(() => {
      const run = this.isPro() ? source.passingRun() : null;
      const modules = this.analyzer.modules();
      const entry = this.bigO.entryFor(source.number() ?? 0);
      untracked(() => this.inferComplexity(source, run, modules, entry));
    });
    effect(() => {
      // A grade belongs to the panel that asked for it; closing or ending the pass drops it.
      if (source.isCompleting()) return;
      untracked(() => {
        this.requestSeq++;
        this.gradeOutcome.set(null);
      });
    });
    this.destroyRef.onDestroy(() => this.cancelAnalysis());
  }

  /** Drops an analysis still in flight. */
  cancelAnalysis(): void {
    this.analysisSubscription?.unsubscribe();
  }

  /** Reads the complexity off the passing code; with no pass, no analyzer or no entry, `inferred` is null. */
  private inferComplexity(
    source: ProGradingSource,
    run: RunState | null,
    modules: readonly ComplexityModule[] | null,
    entry: BigOEntry | null,
  ): void {
    this.cancelAnalysis();
    this.inferred.set(null);
    const problem = source.problem();
    if (run === null || modules === null || entry === null || !problem) return;
    this.analysisSubscription = this.runner
      .analyze({
        modules,
        pool: this.bigO.pool(),
        source: source.passedCode(),
        entry: problem.entry.method,
        signature: problem.signature ?? '',
        variables: entry.variables,
        bind: entry.bind ?? null,
      })
      .subscribe((labels) => this.inferred.set(labels));
  }

  /** Check on the Pro tier: the grader reads the passed code. Only the reply to the newest Check of
   *  the open panel, on the same passing run, sets the outcome. */
  async check(stated: AttemptComplexity): Promise<void> {
    const source = this.source;
    const problem = source?.problem() ?? null;
    if (source === null || problem === null || !this.isPro()) return;
    const seq = ++this.requestSeq;
    const run = source.passingRun();
    this.gradeOutcome.set({ status: 'pending' });
    const reference = source.reference();
    const grade = await this.grader.grade({
      code: source.passedCode(),
      entry: problem.entry.method,
      stated,
      reference: reference === null ? null : { ...reference, whyTime: reference.whyTime ?? '', whySpace: reference.whySpace ?? '' },
      analyzer: this.inferred(),
      pool: this.bigO.pool(),
    });
    if (seq !== this.requestSeq || !source.isCompleting() || source.passingRun() !== run) return;
    this.gradeOutcome.set(grade === null ? { status: 'failed' } : { status: 'ok', grade });
  }
}
