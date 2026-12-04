import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';

import { SessionClock } from '../../../core/clock/session-clock.service';
import { attemptPath } from '../../../core/practice/practice-attempt';
import { recordSolutionViewed } from '../../../core/practice/rep-facts';
import { PracticeDescriptionComponent } from '../../../shared/components/practice-description/practice-description.component';
import { ApproachCompareComponent } from '../approach-compare/approach-compare.component';
import { injectPracticeProblem } from '../practice-problem';
import { PracticeHeaderComponent } from '../practice-header/practice-header.component';
import { SolutionCodeComponent } from '../solution-code/solution-code.component';
import { StepVisualizerComponent } from '../step-visualizer/step-visualizer.component';
import { VariantBarComponent } from '../variant-bar/variant-bar.component';
import { WalkthroughStateService } from '../walkthrough-state.service';

/** The problem's description above its walkthrough: variant bar, then the visualizer and the
 *  grounded code as two panels the learner toggles. */
@Component({
  selector: 'app-solution-page',
  templateUrl: './solution-page.component.html',
  styleUrls: ['./solution-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PracticeHeaderComponent,
    PracticeDescriptionComponent,
    VariantBarComponent,
    ApproachCompareComponent,
    StepVisualizerComponent,
    SolutionCodeComponent,
  ],
  providers: [WalkthroughStateService],
})
export class SolutionPageComponent {
  protected readonly walkthrough = inject(WalkthroughStateService);

  private readonly clock = inject(SessionClock);
  private readonly view = injectPracticeProblem();
  readonly ref = this.view.ref;
  readonly invalidSlug = this.view.invalidSlug;
  readonly rawNumber = this.view.rawNumber;
  readonly contractStatus = this.view.contractStatus;
  readonly error = this.view.error;
  readonly contractMessage = this.view.contractMessage;
  readonly number = this.view.number;
  readonly problem = this.view.problem;
  readonly entry = this.view.entry;
  readonly meta = this.view.meta;
  readonly hasProblem = this.view.hasProblem;
  readonly title = this.view.title;
  readonly titleUrl = this.view.titleUrl;

  readonly hasBothPanels = computed(
    () => this.walkthrough.isVizShown() && this.walkthrough.isCodeShown(),
  );

  constructor() {
    this.walkthrough.connect(this.meta);
    // Opening the page counts as viewing the solution for today's rep, a typed URL included.
    effect(() => {
      const ref = this.ref();
      const problem = this.problem();
      if (ref === null || problem === null) return;
      const path = attemptPath(this.clock.today(), problem.number, problem.title);
      untracked(() => recordSolutionViewed(ref, path));
    });
  }
}
