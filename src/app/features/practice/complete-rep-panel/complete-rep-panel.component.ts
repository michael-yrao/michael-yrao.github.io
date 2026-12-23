import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

import type { RepFactName } from '../../../core/models/practice.model';
import type { NextReviewDates } from '../../../core/practice/next-review-dates';
import { shortMonthDay } from '../../../core/utils/local-date';
import { AttemptComplexity, AttemptGraded, AttemptRating, RATING_OPTIONS } from '../../../core/practice/practice-attempt';
import type { RatingProposal } from '../../../core/practice/propose-rating';
import type { Grade } from '../../../core/services/practice-grade.service';
import { ComfortMarkComponent } from '../../../shared/components/comfort-mark/comfort-mark.component';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import type { IconName } from '../../../shared/components/icon/icon-paths';

type BoundKey = 'time' | 'space';

/** The reference answer for the problem being completed. */
export interface ReferenceBounds {
  readonly time: string;
  readonly space: string;
  readonly whyTime: string | null;
  readonly whySpace: string | null;
}

/** The labels offered for each bound. */
export interface RepChoices {
  readonly time: readonly string[];
  readonly space: readonly string[];
}

/** One variable of the problem: its symbol and what it counts. */
export interface LegendItem {
  readonly symbol: string;
  readonly meaning: string;
}

/** What Save rep hands the page: the comfort rating and the stated bounds, with the grader's bounds when it gave both. */
export interface CompletedRep {
  readonly rating: AttemptRating;
  readonly complexity: AttemptComplexity;
  readonly graded?: AttemptGraded;
}

/** The Pro grader's answer to Check: on its way, read, or failed. Absent (null) on the free tier. */
export type GradeOutcome =
  | { readonly status: 'pending' }
  | { readonly status: 'ok'; readonly grade: Grade }
  | { readonly status: 'failed' };

/** Where a graded mark's bound came from, drawn as an icon whose name is its label. */
interface BoundSource {
  readonly icon: IconName;
  readonly label: string;
}

const GRADED_SOURCE: BoundSource = { icon: 'pen', label: 'Graded by Claude' };
const UNAVAILABLE_SOURCE: BoundSource = { icon: 'alert', label: 'Grader unavailable' };

interface BoundDraft {
  readonly label: string | null;
  readonly why: string;
}

interface BoundRow {
  readonly key: BoundKey;
  readonly name: string;
  readonly label: string | null;
  readonly choices: readonly string[];
  readonly why: string;
  readonly remaining: number | null;
  /** Set once checked against a reference: the mark word, the reference bound on a miss, and the reference's why, if it has one. */
  readonly reveal: {
    readonly isMatch: boolean;
    readonly mark: string;
    readonly expected: string | null;
    readonly why: string | null;
    readonly source: BoundSource | null;
  } | null;
}

/** A deciding fact drawn beside the proposed option: its icon, its name (title and aria-label only), the option and the count. */
interface FactMark {
  readonly icon: IconName;
  readonly label: string;
  readonly rating: AttemptRating;
  readonly count: number | null;
}

const FACT_MARKS: Readonly<Record<RepFactName, Pick<FactMark, 'icon' | 'label'>>> = {
  solutionViewed: { icon: 'file', label: 'Solution viewed' },
  hintShown: { icon: 'bulb', label: 'Hint shown' },
  wrongRuns: { icon: 'x', label: 'Wrong-answer runs' },
  tooSlowRuns: { icon: 'clock', label: 'Too-slow runs' },
};

const EMPTY_DRAFT: BoundDraft = { label: null, why: '' };
const MATCH_MARK = 'pass';
const MISS_MARK = 'fail';
const BOUND_NAMES: Readonly<Record<BoundKey, string>> = { time: 'Time', space: 'Space' };
const BOUND_KEYS: readonly BoundKey[] = ['time', 'space'];
// The same cap lives in worker/src/practice/validate.ts (MAX_WHY_CHARS), cse-progress/scripts/fold_attempt.py
// and cse-coach/scripts/fold_attempt.py (WHY_MAX_CHARS); a cap change touches all four.
const WHY_MAX_CHARS = 2000;
/** The remaining-character count shows once this few characters are left. */
const WHY_COUNT_THRESHOLD = 50;

/** The remaining characters once few enough are left to show; null before that. */
function remainingCount(why: string): number | null {
  const remaining = WHY_MAX_CHARS - why.length;
  return remaining <= WHY_COUNT_THRESHOLD ? remaining : null;
}

/** The grader's bounds when it returned a non-empty one for both axes; undefined otherwise. */
function gradedBounds(outcome: GradeOutcome | null): AttemptGraded | undefined {
  if (outcome?.status !== 'ok') return undefined;
  const { time, space } = outcome.grade;
  return time.bound && space.bound ? { time: time.bound, space: space.bound } : undefined;
}

/** The complexity-first completion panel, filling the right column: state both bounds with a why, Check, then rate and save. */
@Component({
  selector: 'app-complete-rep-panel',
  templateUrl: './complete-rep-panel.component.html',
  styleUrl: './complete-rep-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ComfortMarkComponent, IconComponent],
})
export class CompleteRepPanelComponent {
  protected readonly headingId = 'rep-heading';
  /** The labels each row offers. */
  readonly choices = input.required<RepChoices>();
  /** The problem's variables, shown under the heading; empty shows nothing. */
  readonly legend = input<readonly LegendItem[]>([]);
  readonly reference = input<ReferenceBounds | null>(null);
  /** The rating the page's facts propose; null pre-selects nothing. */
  readonly proposal = input<RatingProposal | null>(null);
  /** The Pro grader's answer; null on the free tier, where the reference alone grades. */
  readonly grade = input<GradeOutcome | null>(null);
  /** The date each rating would bring the problem back; null shows no dates. */
  readonly nextReviews = input<NextReviewDates | null>(null);
  readonly saved = output<CompletedRep>();
  readonly closed = output<void>();
  /** Check was pressed with these stated bounds. */
  readonly checked = output<AttemptComplexity>();

  protected readonly ratingOptions = RATING_OPTIONS;
  protected readonly whyMaxChars = WHY_MAX_CHARS;
  protected readonly shortMonthDay = shortMonthDay;

  private readonly drafts = signal<Readonly<Record<BoundKey, BoundDraft>>>({ time: EMPTY_DRAFT, space: EMPTY_DRAFT });
  protected readonly isChecked = signal(false);
  /** The rating the learner clicked; null until they pick, so the proposal stands. */
  private readonly picked = signal<AttemptRating | null>(null);
  /** The picked rating, else the proposed one; null when neither exists. */
  protected readonly rating = computed(() => this.picked() ?? this.proposal()?.rating ?? null);

  /** The deciding fact's mark, shown beside the proposed option; null when no rule decided. */
  protected readonly factMark = computed<FactMark | null>(() => {
    const proposal = this.proposal();
    if (!proposal?.rule) return null;
    return { ...FACT_MARKS[proposal.rule.fact], rating: proposal.rating, count: proposal.count };
  });

  protected pickRating(rating: AttemptRating): void {
    this.picked.set(rating);
  }

  protected readonly canCheck = computed(
    () => !this.isChecked() && BOUND_KEYS.every((key) => this.isDraftComplete(this.drafts()[key])),
  );

  protected readonly rows = computed<readonly BoundRow[]>(() =>
    BOUND_KEYS.map((key) => {
      const draft = this.drafts()[key];
      return { key, name: BOUND_NAMES[key], choices: this.choices()[key], ...draft, remaining: remainingCount(draft.why), reveal: this.revealFor(key) };
    }),
  );

  /** An axis with nothing to grade against; not while the grader is still reading. */
  protected readonly hasUngradedRow = computed(
    () => this.grade()?.status !== 'pending' && this.rows().some((row) => row.reveal === null),
  );

  protected pick(key: BoundKey, label: string): void {
    this.updateDraft(key, { label });
  }

  protected onWhy(key: BoundKey, event: Event): void {
    this.updateDraft(key, { why: (event.target as HTMLTextAreaElement).value });
  }

  protected check(): void {
    if (!this.canCheck()) return;
    this.isChecked.set(true);
    this.checked.emit(this.complexity());
  }

  protected save(): void {
    const rating = this.rating();
    if (!this.isChecked() || rating === null) return;
    const graded = gradedBounds(this.grade());
    this.saved.emit({ rating, complexity: this.complexity(), ...(graded === undefined ? {} : { graded }) });
  }

  /** The stated bounds with their whys trimmed. */
  private complexity(): AttemptComplexity {
    const { time, space } = this.drafts();
    return {
      time: time.label ?? '',
      space: space.label ?? '',
      whyTime: time.why.trim(),
      whySpace: space.why.trim(),
    };
  }

  private updateDraft(key: BoundKey, change: Partial<BoundDraft>): void {
    if (this.isChecked()) return;
    this.drafts.update((all) => ({ ...all, [key]: { ...all[key], ...change } }));
  }

  private isDraftComplete(draft: BoundDraft): boolean {
    return draft.label !== null && draft.why.trim().length > 0;
  }

  private revealFor(key: BoundKey): BoundRow['reveal'] {
    const reference = this.reference();
    const outcome = this.grade();
    if (!this.isChecked() || outcome?.status === 'pending') return null;
    const graderBound = outcome?.status === 'ok' ? outcome.grade[key].bound : null;
    const answer = graderBound ?? reference?.[key] ?? null;
    if (answer === null) return null;
    const isMatch = this.drafts()[key].label === answer;
    // The reference's why explains the reference's bound, so it is not shown beside the grader's.
    const referenceWhy = graderBound !== null || reference === null ? null : key === 'time' ? reference.whyTime : reference.whySpace;
    return {
      isMatch,
      mark: isMatch ? MATCH_MARK : MISS_MARK,
      expected: isMatch ? null : answer,
      why: referenceWhy,
      source: graderBound !== null ? GRADED_SOURCE : outcome?.status === 'failed' ? UNAVAILABLE_SOURCE : null,
    };
  }
}
