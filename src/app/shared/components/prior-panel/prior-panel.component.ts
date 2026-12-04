import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';

import { PriorProblem, parsePriorList } from '../../../core/prior/prior-list';

const NO_NUMBERS: ReadonlySet<number> = new Set();

function flipped(set: ReadonlySet<number>, number: number): ReadonlySet<number> {
  return set.has(number)
    ? new Set([...set].filter((n) => n !== number))
    : new Set([...set, number]);
}

/** Symmetric difference: the numbers in exactly one of the two sets. */
function exclusiveOr(a: ReadonlySet<number>, b: ReadonlySet<number>): ReadonlySet<number> {
  return new Set([...a, ...b].filter((n) => a.has(n) !== b.has(n)));
}

/** Drops each hand flip whose number the box-or-base set gained or lost: the latest action wins. */
export function prunedToggles(
  toggled: ReadonlySet<number>,
  before: ReadonlySet<number>,
  after: ReadonlySet<number>,
): ReadonlySet<number> {
  return new Set([...toggled].filter((n) => before.has(n) === after.has(n)));
}

/** The "solved before" picker: a paste box whose matches are marked, plus a checkbox per problem. */
@Component({
  selector: 'app-prior-panel',
  templateUrl: './prior-panel.component.html',
  styleUrl: './prior-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PriorPanelComponent {
  /** Every problem the learner can mark, ascending by number. */
  readonly problems = input<readonly PriorProblem[]>([]);
  /** Numbers already marked before this panel opened. */
  readonly base = input<ReadonlySet<number>>(NO_NUMBERS);
  /** The marked numbers, ascending, each time they change. */
  readonly marked = output<readonly number[]>();

  protected readonly text = signal('');
  /** Numbers the learner flipped by hand against what the base and the box mark. */
  private readonly toggled = signal<ReadonlySet<number>>(NO_NUMBERS);

  protected readonly parsed = computed(() => parsePriorList(this.text(), this.problems()));
  protected readonly markedSet = computed(() => {
    return exclusiveOr(this.fromBoxAndBase(), this.toggled());
  });

  constructor() {
    effect(() => this.marked.emit([...this.markedSet()].sort((a, b) => a - b)));
  }

  protected setText(event: Event): void {
    const next = (event.target as HTMLTextAreaElement).value;
    const before = this.fromBoxAndBase();
    this.text.set(next);
    const after = this.fromBoxAndBase();
    this.toggled.update((current) => prunedToggles(current, before, after));
  }

  private fromBoxAndBase(): ReadonlySet<number> {
    return new Set([...this.base(), ...this.parsed().numbers]);
  }

  protected toggle(number: number): void {
    this.toggled.update((current) => flipped(current, number));
  }
}
