// Owns the summary-derived view model the page binds: pipeline/difficulty bars, freshness labels, the on-schedule gauge, roadmap levels.
import { Signal, computed } from '@angular/core';

import { OnSchedule, ProblemProgress, ProgressSummary } from '../../../core/models/progress.model';
import { SegmentedBarSegment } from '../segmented-bar/segmented-bar.component';
import { groupRoadmapLevels } from '../roadmap-coverage/roadmap-levels';
import {
  countOnSchedule,
  difficultySegments,
  generatedAtLabel,
  onSchedulePct,
  pipelineSegments,
} from './progress-derivations';

const REFRESH_LABEL = 'Refresh';
// Used when the contract carries no `onScheduleTarget`; matches cse.config.yml's 0.9 today.
const ON_SCHEDULE_FALLBACK_TARGET_PCT = 90;
const PERCENT = 100;

export class SummaryView {
  // Pipeline as ordered segments for the shared segmented bar — each a drill into the Problems
  // tab filtered to that comfort tier. The bar's own segments AND its legend row are click targets.
  readonly pipelineSegments = computed<SegmentedBarSegment[]>(() => {
    const d = this.data();
    return d ? pipelineSegments(d.pipeline, (d.trophyCase?.retired.length ?? 0) > 0) : [];
  });

  // Difficulty mix — folded into the Mastery tab's pipeline card, rendered by the same shared
  // segmented bar, still the third heavy drill (Easy/Medium/Hard -> filtered list).
  readonly difficultySegments = computed<SegmentedBarSegment[]>(() => {
    const diff = this.data()?.difficulty;
    return diff ? difficultySegments(diff) : [];
  });

  // Refresh button's title/aria-label: the control's name only; freshness is the visible label.
  readonly refreshTitle = computed(() => REFRESH_LABEL);
  readonly refreshAriaLabel = computed(() => REFRESH_LABEL);

  // The always-visible counterpart to the Refresh button's hover-only freshness line.
  readonly generatedAtLabel = computed(() => generatedAtLabel(this.data()?.generatedAt));

  // The gauge's counts come from the loaded rows, counted against the viewer's `today`, so the
  // gauge and the attention list can never disagree. The exported snapshot is never read: until
  // the rows load it is null (unknown) and the page shows `—`.
  readonly onScheduleView = computed<OnSchedule | null>(() => {
    const details = this.details();
    return details ? countOnSchedule(details, this.today()) : null;
  });

  readonly onSchedulePct = computed(() => {
    const view = this.onScheduleView();
    return view ? onSchedulePct(view) : null;
  });

  // Below this percent the gauge is warned: the contract's target (a fraction), else the fallback.
  readonly onScheduleWarnBelowPct = computed(() => {
    const target = this.data()?.onScheduleTarget;
    return target === undefined ? ON_SCHEDULE_FALLBACK_TARGET_PCT : target * PERCENT;
  });

  // Roadmap coverage: techniques counted per level (core / intermediate / advanced), each
  // with how many are started - see roadmap-levels.ts for the tier-to-level map.
  readonly roadmapLevels = computed(() => groupRoadmapLevels(this.data()?.techniques ?? []));

  constructor(
    private readonly data: Signal<ProgressSummary | null>,
    private readonly details: Signal<ProblemProgress[] | null>,
    private readonly today: Signal<string>,
  ) {}
}
