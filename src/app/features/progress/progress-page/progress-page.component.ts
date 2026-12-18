import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

import { AuthService, isOwnDsaRepo } from '../../../core/auth/auth.service';
import { ProgressService } from '../../../core/services/progress.service';
import { fileUrl } from '../../../core/services/github-file.service';
import { PracticeService } from '../../../core/services/practice.service';
import { ProvisionalRepService } from '../../../core/services/provisional-rep.service';
import { ComfortKey, comfortName } from '../../../core/models/comfort';
import { ProblemProgress, ScheduleItem, Technique } from '../../../core/models/progress.model';
import { LiveStreak, liveStreak } from '../live-streak';
import { SessionClock } from '../../../core/clock/session-clock.service';
import { DEMO_REPO_SLUG } from '../../../core/data/site-links';
import { walkthroughRouteFor } from '../solution-link-mode';
import { externalJudgeUrlFor } from '../../../core/data/lc-url';
import { SolutionLinkModeService } from '../solution-link-mode.service';
import { ProblemTimelineComponent } from '../problem-timeline/problem-timeline.component';
import { TechniqueFocus, TechniqueListComponent } from '../technique-list/technique-list.component';
import { StreakCalendarComponent } from '../streak-calendar/streak-calendar.component';
import { TodayBoardComponent } from '../today-board/today-board.component';
import { SettingsMenuComponent } from '../settings-menu/settings-menu.component';
import { SegmentedBarComponent, SegmentedBarSegment } from '../segmented-bar/segmented-bar.component';
import { WorkloadChartComponent } from '../workload-chart/workload-chart.component';
import { GrowthAreasComponent } from '../growth-areas/growth-areas.component';
import { GrowthArea } from '../growth-areas/growth-areas.data';
import { RoadmapCoverageComponent } from '../roadmap-coverage/roadmap-coverage.component';
import {
  ProgressTab,
  TAB_LABEL,
  TAB_ORDER,
  comfortForPipelineKey,
  isDueToday,
  nextTabIndex,
} from './progress-derivations';
import { Difficulty, dueLabel } from '../problem-progress';
import { ComfortMarkComponent } from '../../../shared/components/comfort-mark/comfort-mark.component';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { ProblemTitleComponent } from '../../../shared/components/problem-title/problem-title.component';
import { PracticeNumbers } from '../../../core/practice/practice-numbers';
import { ProblemExplorer } from './problem-explorer';
import { RepoPicker } from './repo-picker';
import { SummaryView } from './summary-view';

@Component({
  selector: 'app-progress-page',
  templateUrl: './progress-page.component.html',
  styleUrls: ['./progress-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgTemplateOutlet,
    ProblemTimelineComponent,
    TechniqueListComponent,
    StreakCalendarComponent,
    TodayBoardComponent,
    SegmentedBarComponent,
    RoadmapCoverageComponent,
    WorkloadChartComponent,
    GrowthAreasComponent,
    SettingsMenuComponent,
    ComfortMarkComponent,
    IconComponent,
    ProblemTitleComponent,
  ],
})
export class ProgressPageComponent {
  private readonly clock = inject(SessionClock);
  readonly status = this.progress.status;
  readonly error = this.progress.error;
  readonly data = this.progress.data;
  /** The summary's streak re-spent against the viewer's own today — null until data loads. */
  readonly liveStreakData = computed<LiveStreak | null>(() => {
    const streak = this.data()?.streak;
    return streak ? liveStreak(streak, this.clock.today(),this.progress.hasSavedToday()) : null;
  });
  /** One flag per freeze slot, true when the freeze is still banked — the hero's fill mark. */
  readonly freezeSlots = computed<boolean[]>(() => {
    const streak = this.liveStreakData();
    const max = streak?.freezeMax ?? 0;
    const left = streak?.freezesLeft ?? 0;
    return Array.from({ length: max }, (_, i) => i < left);
  });
  readonly repoSlug = this.progress.repoSlug;
  readonly repoRef = this.progress.repoRef;
  readonly refreshing = this.progress.refreshing;
  readonly refreshError = this.progress.refreshError;

  // Opt-in detail: the full `problems[]` array, fetched only when the Activity tab is
  // entered for the first time (loadDetails() itself no-ops on a redundant call).
  readonly detailsStatus = this.progress.detailsStatus;
  readonly detailsError = this.progress.detailsError;
  readonly detailsRefreshing = this.progress.detailsRefreshing;
  readonly details = this.progress.details;
  readonly detailsWorkload = this.progress.detailsWorkload;
  // LeetCode numbers saved today but not yet folded into the summary — the board's third state.
  readonly pending = this.progress.pending;
  // The unrated and refused subsets of today's saves, drawn on the board's rows.
  readonly provisional = this.progress.provisional;
  readonly refused = this.progress.refused;

  // The Overview board's archived weeks — opt-in, fetched only once the board steps back
  // past the week the summary already carries (see WeekNavigation.prevWeek()).
  readonly history = this.progress.history;
  readonly historyStatus = this.progress.historyStatus;

  readonly tabs = TAB_ORDER;
  readonly tabLabel = TAB_LABEL;
  readonly activeTab = signal<ProgressTab>('overview');
  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tabBtn');

  // The ONE Solution Links mode, shared by every problem list on the page (Overview schedule,
  // Mastery's technique list, Activity's attention list) — the header's ⚙ Settings panel that sets it
  // now lives in <app-settings-menu>; the page keeps injecting this only for its own
  // `walkthroughRoute()` below.
  private readonly linkModeService = inject(SolutionLinkModeService);

  // Overview's growth-area toggle (DSA / System Design / AI Engineering) — not persisted.
  readonly growthArea = signal<GrowthArea>('dsa');

  // Activity-tab drill state (expanded rows, the gauge's inline "Needs attention" list) lives
  // in ProblemExplorer; the aliases keep the template's member names.
  private readonly explorer = new ProblemExplorer({
    today: this.clock.today,
    details: this.details,
    loadDetails: () => this.progress.loadDetails(),
  });
  readonly attentionOpen = this.explorer.attentionOpen;
  readonly attentionProblems = this.explorer.attentionProblems;

  // Summary-derived bars, labels and the on-schedule gauge live in SummaryView; the aliases
  // keep the template's member names.
  private readonly summaryView = new SummaryView(this.data, this.details, this.clock.today);
  readonly pipelineSegments = this.summaryView.pipelineSegments;
  readonly difficultySegments = this.summaryView.difficultySegments;
  readonly refreshTitle = this.summaryView.refreshTitle;
  readonly refreshAriaLabel = this.summaryView.refreshAriaLabel;
  readonly generatedAtLabel = this.summaryView.generatedAtLabel;
  readonly onScheduleView = this.summaryView.onScheduleView;
  readonly onSchedulePct = this.summaryView.onSchedulePct;
  readonly onScheduleWarnBelowPct = this.summaryView.onScheduleWarnBelowPct;
  readonly roadmapLevels = this.summaryView.roadmapLevels;

  /** The technique the roadmap card's last tile click named; `at` lets the same tile be clicked
   *  twice (the technique list re-focuses on every new value). */
  readonly focusedTechnique = signal<TechniqueFocus | null>(null);

  /** The technique list is hidden until the roadmap card reveals it (not persisted). */
  readonly isTechniqueListOpen = signal(false);

  toggleTechniqueList(): void {
    this.isTechniqueListOpen.update((isOpen) => !isOpen);
  }

  focusTechnique(name: string): void {
    this.isTechniqueListOpen.set(true);
    this.focusedTechnique.set({ name, at: Date.now() });
  }

  private readonly repoParam;
  /** `?repo=` when given, else the signed-in viewer's own repo; null loads the author's. */
  private readonly activeRepo;

  protected readonly auth = inject(AuthService);
  private readonly provisionalReps = inject(ProvisionalRepService);
  /** The repos the App is installed on for the signed-in viewer; null until looked up. */
  protected readonly ownRepos = signal<readonly string[] | null>(null);
  /** Signed in as the owner of the repo on screen: the engine mark and setup link show only then. */
  protected readonly isOwnRepo = computed(() => {
    const ref = this.repoRef();
    const login = this.auth.login();
    if (!this.auth.isSignedIn() || ref === null || login === null) return false;
    return ref.owner.toLowerCase() === login.toLowerCase();
  });

  /** The own repo on screen when it loaded but the App is not installed on it (saves would fail); else null. */
  protected readonly unlistedOwnRepo = computed<string | null>(() => {
    const repos = this.ownRepos();
    const slug = this.repoSlug();
    if (repos === null || slug === null || !this.isOwnRepo()) return null;
    if (this.status() !== 'ready' || !isOwnDsaRepo(slug, this.auth.login())) return null;
    const lower = slug.toLowerCase();
    return repos.some((listed) => listed.toLowerCase() === lower) ? null : slug;
  });

  protected readonly demoRepoSlug = DEMO_REPO_SLUG;

  // Which rows get a Run link — PracticeNumbers also owns the practice-index load effect.
  protected readonly externalJudgeUrlFor = externalJudgeUrlFor;
  readonly practiceNumbers = new PracticeNumbers(inject(PracticeService), this.repoRef).numbers;

  // Inline `?repo=` picker — state and submit rule live in RepoPicker; the aliases keep the
  // template's member names. `parseRepo('')` resolves to the default repo rather than `null`,
  // so the picker rejects blank itself and asks parseRepo only about non-blank entries.
  private readonly repoPicker = new RepoPicker({
    isValid: (raw) => this.progress.parseRepo(raw) !== null,
    navigate: (raw) =>
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { repo: raw },
        queryParamsHandling: 'merge',
      }),
  });
  readonly repoInputValue = this.repoPicker.inputValue;
  readonly repoInputInvalid = this.repoPicker.isInvalid;
  readonly isRepoPickerOpen = this.repoPicker.isOpen;

  constructor(
    private readonly progress: ProgressService,
    private readonly route: ActivatedRoute,
    private readonly router: Router,
  ) {
    // React to ?repo=owner/name (the service supplies the default when it is null). Seed the
    // initial value from the route SNAPSHOT so the first effect run already has the real param
    // — otherwise it would fire once with null (loading the default) and again with the param,
    // a double fetch whose responses can race.
    this.repoParam = toSignal(route.queryParamMap.pipe(map((p) => p.get('repo'))), {
      initialValue: route.snapshot.queryParamMap.get('repo'),
    });
    // (Re)load the lightweight summary whenever the repo param changes. The landing never
    // fetches the full problems[] file on its own — that is the Activity-tab opt-in.
    //
    // ⚠️ loadSummary() reads/writes `source`/`status` signals internally. If those reads
    // happened INSIDE this effect's reactive tracking, the effect would depend on them too —
    // and since loadSummary writes a brand-new `source` object on every call, that write
    // would always look like a change, re-triggering the effect in an infinite loop (and
    // spamming HTTP). `untracked` confines this effect's dependency to `repoParam()` alone;
    // everything loadSummary reads/writes is invisible to it.
    this.activeRepo = computed(() => this.auth.resolveRepo(this.repoParam()));
    effect(() => {
      const repo = this.activeRepo();
      untracked(() => {
        this.explorer.reset();
        this.progress.loadSummary(repo);
      });
    });
    // The owner's board needs problems[] for the hold mark and the exact tracker title.
    effect(() => {
      if (!this.isOwnRepo()) return;
      untracked(() => this.progress.loadDetails());
      untracked(() => void this.provisionalReps.resendPending());
    });
    // Look up the viewer's own repos once per sign-in.
    effect(() => {
      if (!this.auth.isSignedIn()) return;
      untracked(() => void this.auth.repos().then((slugs) => this.ownRepos.set(slugs)));
    });
  }

  /** The "Your repo" select: persists the choice, which reloads the page's data. */
  onOwnRepoChange(slug: string): void {
    this.auth.selectRepo(slug);
  }

  /** The status badge's GitHub fallback link: the learner's own solution file (progress.json's
   *  `file`) on GitHub, in the repo/branch this page is rendering — never the gold standard,
   *  since a `?repo=` viewer's paths belong to THEIR checkout. Null until the repo ref is known. */
  solutionUrl(file: string | null | undefined): string | null {
    const ref = this.repoRef();
    return file && ref ? fileUrl(ref, file) : null;
  }

  /** The status badge's walkthrough-route candidate — delegates to the shared
   *  walkthroughRouteFor() rule (solution-link-mode.ts) using the page-header setting's
   *  current mode. Used by the "Needs attention" list, which renders through `#problemRowTpl`. */
  walkthroughRoute(p: ProblemProgress): string | null {
    return walkthroughRouteFor(this.linkModeService.mode(), p.lcNumber, this.solutionUrl(p.file));
  }

  /** The status badge's aria-label when it's the GitHub solution-file link (no walkthrough
   *  route, but the row carries a `file` and the repo ref is known). Round 7: the glyph no
   *  longer encodes comfort (always ○ — see the template), so neither does the label. */
  githubAriaLabel(p: ProblemProgress): string {
    return `Solution source for #${p.lcNumber} on GitHub`;
  }

  retry(): void {
    this.progress.loadSummary(this.activeRepo());
  }

  refresh(): void {
    this.progress.refresh();
  }

  onRepoInputChange(value: string): void {
    this.repoPicker.onInputChange(value);
  }

  toggleRepoPicker(): void {
    this.repoPicker.toggle();
  }

  submitRepoPicker(): void {
    this.repoPicker.submit();
  }

  /** Selects a tab; entering Activity fires loadDetails() (idempotent — it no-ops if details
   *  are already loaded, per ProgressService). Activity needs the rows so the On-schedule
   *  gauge recounts against today instead of the exporter's stale snapshot. */
  selectTab(tab: ProgressTab): void {
    this.activeTab.set(tab);
    this.explorer.collapseAllRows();
    if (tab === 'activity') this.progress.loadDetails();
  }

  isTabActive(tab: ProgressTab): boolean {
    return this.activeTab() === tab;
  }

  /** Roving tabindex keyboard nav for the tablist (ArrowLeft/Right wrap, Home/End jump). */
  onTabKeydown(event: KeyboardEvent, index: number): void {
    const next = nextTabIndex(event.key, index, TAB_ORDER.length);
    if (next === null) return;
    event.preventDefault();
    this.selectTab(TAB_ORDER[next]);
    this.tabButtons()[next]?.nativeElement.focus();
  }

  /** A technique row expanded to its problems (Techniques tab, round 3) — the same on-demand,
   *  idempotent loadDetails() as the Activity tab; TechniqueListComponent only emits this
   *  for a STARTED technique (a not-started one has nothing to join). */
  onTechniqueExpand(_t: Technique): void {
    this.progress.loadDetails();
  }

  /** A today-board row's trend panel opened (Overview tab) — same on-demand, idempotent
   *  loadDetails() as onTechniqueExpand/the Activity tab; the Overview stays summary-only
   *  until a row's title is actually clicked open. */
  onTrendExpand(_item: ScheduleItem): void {
    this.progress.loadDetails();
  }

  /** The Overview board's ◀ stepped back to a week it doesn't have yet — same on-demand,
   *  idempotent fetch pattern as onTrendExpand/loadDetails(), for schedule-history.json
   *  instead. */
  loadHistory(): void {
    this.progress.loadHistory();
  }

  /** A headline-metric drill: a pipeline tier or a difficulty count. Opens the Practice list on
   *  the viewer's own rows (`mine`), narrowed to the comfort tier or the difficulty given. The
   *  other facet is cleared (null) so a stale one does not survive the merge. `repo` is kept
   *  by the merge, so the list joins the same repo's progress. */
  drill(facet: { difficulty?: Difficulty; comfort?: ComfortKey }): void {
    void this.router.navigate(['/practice'], {
      queryParams: { difficulty: facet.difficulty ?? null, comfort: facet.comfort ?? null, mine: 1 },
      queryParamsHandling: 'merge',
    });
  }

  toggleAttention(): void {
    this.explorer.toggleAttention();
  }

  /** The inline attention list's Retry button (details load failed). */
  retryAttention(): void {
    this.progress.loadDetails();
  }

  isDueToday(p: ProblemProgress): boolean {
    return isDueToday(p, this.clock.today());
  }

  dueLabel(p: ProblemProgress): string | null {
    return dueLabel(p, this.clock.today());
  }

  /** Pipeline segment click: drills into the Practice list's own rows for that tier. 🏆 Retired
   *  drills like the rest — the Practice list merges the summary's retired list in as 🏆 rows
   *  (retired rows leave the tracker, so details has none). */
  pipelineSegmentClick(seg: SegmentedBarSegment): void {
    const comfort = comfortForPipelineKey(seg.key);
    if (!comfort) return; // defensive — every real pipeline segment key has a mapping
    this.drill({ comfort: comfortName(comfort) });
  }

  /** Difficulty segment click — opens the Practice list on the viewer's rows of that difficulty. */
  difficultySegmentClick(seg: SegmentedBarSegment): void {
    this.drill({ difficulty: seg.key as Difficulty });
  }

  toggle(p: ProblemProgress): void {
    this.explorer.toggle(p);
  }

  isExpanded(p: ProblemProgress): boolean {
    return this.explorer.isExpanded(p);
  }
}
