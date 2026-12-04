import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { AlgorithmMeta, BarsState, GraphState, GridState, LineState } from '../../../core/models/algorithm.model';
import { PracticeProblem } from '../../../core/models/practice.model';
import { figureStateFor } from '../../../core/practice/example-figure';
import { splitInlineCode } from '../../../core/practice/inline-code';
import { MathRun, splitMath } from '../../../core/practice/math-text';
import { reflowProse } from '../../../core/practice/reflow';
import { splitStatement } from '../../../core/practice/statement-segments';
import { HintCardComponent } from '../hint-card/hint-card.component';
import { BarsVisualizerComponent } from '../../visualizers/bars-visualizer/bars-visualizer.component';
import { GraphVisualizerComponent } from '../../visualizers/graph-visualizer/graph-visualizer.component';
import { GridVisualizerComponent } from '../../visualizers/grid-visualizer/grid-visualizer.component';
import { LineVisualizerComponent } from '../../visualizers/line-visualizer/line-visualizer.component';

/** One example case's input drawn as a diagram, captioned by its place among the examples. */
export interface ExampleFigure {
  readonly number: number;
  readonly caption: string;
  readonly state: GraphState | GridState | BarsState | LineState;
  /** True when an edge, a grid cell or a bars rect is drawn as found, so the figure carries the Output key. */
  readonly hasHighlight: boolean;
}

/** One stretch of a statement line as drawn: literal inline code, or plain text, a subscript or a superscript. */
export interface DisplayRun {
  readonly text: string;
  readonly kind: 'code' | MathRun['kind'];
}

function displayRuns(text: string): readonly DisplayRun[] {
  return splitInlineCode(text).flatMap((run): readonly DisplayRun[] =>
    run.isCode ? [{ text: run.text, kind: 'code' }] : splitMath(run.text),
  );
}

/** One block of the statement card, in reading order: a segment's text with the diagram drawn
 *  right under it when the segment is that diagram's example, or (text null) a diagram whose
 *  `Example N:` the statement never names, captioned since no text names it. */
export interface StatementBlock {
  readonly text: string | null;
  /** The text split into code, plain, subscript and superscript runs; empty when there is no text. */
  readonly runs: readonly DisplayRun[];
  readonly figure: ExampleFigure | null;
  readonly isCaptioned: boolean;
}

/**
 * The Description tab: the contract's statement (with its example diagrams) when it has one,
 * else the static description, examples and constraints; the hint card sits under either.
 */
@Component({
  selector: 'app-practice-description',
  templateUrl: './practice-description.component.html',
  styleUrls: ['./practice-description.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, HintCardComponent, BarsVisualizerComponent, GraphVisualizerComponent, GridVisualizerComponent, LineVisualizerComponent],
})
export class PracticeDescriptionComponent {
  readonly problem = input<PracticeProblem | null>(null);
  readonly meta = input<AlgorithmMeta | null>(null);
  /** Where the hint card's Solution link goes; null (the default) offers none. */
  readonly solutionLink = input<readonly (string | number)[] | null>(null);
  /** Fires when the hint card reveals its hint. */
  readonly hintShown = output<void>();

  readonly hasStatement = computed(() => !!this.problem()?.statement);

  /** A diagram per `example: true` case whose arguments fit the problem's `figure`, in case
   *  order. Empty when the problem has no figure. */
  readonly exampleFigures = computed<readonly ExampleFigure[]>(() => {
    const problem = this.problem();
    const figure = problem?.figure;
    if (!problem || !figure) return [];
    const examples = problem.cases.filter((c) => c.example);
    return examples.flatMap((c, i) => {
      const state = figureStateFor(figure, c.args, c.expected, c.figureCells, c.figureRect, c.figurePicks);
      if (!state) return [];
      const hasHighlight =
        state.type === 'graph'
          ? state.edges.some((e) => e.state === 'found')
          : state.type === 'grid'
            ? state.grid.some((row) => row.some((cell) => cell.state === 'found'))
            : state.type === 'bars'
              ? state.rect !== undefined
              : false;
      return [{ number: i + 1, caption: `Example ${i + 1}`, state, hasHighlight }];
    });
  });

  /** The statement's segments in order, each example carrying its own diagram; a diagram whose
   *  `Example N:` the statement lacks follows the last segment, so none is dropped. */
  readonly statementBlocks = computed<readonly StatementBlock[]>(() => {
    const segments = splitStatement(this.problem()?.statement ?? '');
    const placements = this.exampleFigures().map((figure) => ({
      figure,
      index: segments.findIndex((s) => s.exampleNumber === figure.number),
    }));
    const placed = segments.map((s, i) => {
      const text = reflowProse(s.text);
      return {
        text,
        runs: displayRuns(text),
        figure: placements.find((p) => p.index === i)?.figure ?? null,
        isCaptioned: false,
      };
    });
    const unplaced = placements
      .filter((p) => p.index < 0)
      .map((p) => ({ text: null, runs: [], figure: p.figure, isCaptioned: true }));
    return [...placed, ...unplaced];
  });
}
