import { Difficulty } from './algorithm.model';

export const PRACTICE_SCHEMA_VERSION = 1;

/** How a returned value is compared with the expected one (set per problem by cse-progress). */
export type CompareMode = 'exact' | 'unordered' | 'unordered-nested' | 'unordered-inner';

/** How a case drives the class: one method call, an operation sequence on a design class, or
 *  decode(encode(...)) on two methods. Absent means 'method'. */
export type EntryKind = 'method' | 'ops' | 'round-trip';

export interface PracticeEntry {
  readonly className: string;
  readonly method: string;
  readonly kind?: EntryKind;
  /** Method names for a 'round-trip' entry. */
  readonly encode?: string;
  readonly decode?: string;
}

/** What a case is judged on: the return value (default), or an argument after the call (all of
 *  it, or its first k items where k is the integer the call returned). */
export type ResultSpec =
  | { readonly kind: 'return' }
  | { readonly kind: 'arg'; readonly index: number }
  | { readonly kind: 'arg-prefix'; readonly index: number };

/** How a JSON value maps to the node structure a method takes or returns. */
export type Codec =
  | 'list-node'
  | 'list-node-list'
  | 'list-node-ref'
  | 'list-node-cycle'
  | 'random-list'
  | 'tree-node'
  | 'tree-node-next'
  | 'tree-node-list'
  | 'nary-node'
  | 'tree-value'
  | 'graph-node'
  | 'number-inf';

/** One codec (or null for plain JSON) per positional argument, and one for the result. */
export interface TypeSpec {
  readonly args: readonly (Codec | null)[];
  readonly result: Codec | null;
}

export interface PracticeCase {
  /** Positional argument list passed to the entry method. For an 'ops' entry: one argument
   *  list per op. */
  readonly args: readonly unknown[];
  /** Operation names for an 'ops' entry; the first constructs the class. */
  readonly ops?: readonly string[];
  /** Judge APIs bound as globals of the learner's code for this case (name to integer). */
  readonly judge?: Readonly<Record<string, number>>;
  /** [row, column] cells an example case's grid figure draws as found (its answer path). */
  readonly figureCells?: readonly (readonly [number, number])[];
  /** [left, right, height]: the rectangle an example case's bars figure shades as found. */
  readonly figureRect?: readonly [number, number, number];
  /** The positions an example case's line figure fills with balls: a subset of the case's positions. */
  readonly figurePicks?: readonly number[];
  /** Any JSON value, including null; `{anyOf: [...]}` matches any one alternative. */
  readonly expected: unknown;
  readonly example: boolean;
}

/** Fields every graph figure shares. */
interface GraphFigureBase {
  readonly kind: 'graph';
  readonly directed: boolean;
  /** When 'expected', the edges named by the case's `expected` are drawn as found. */
  readonly highlight?: 'expected';
}

/** Which args of a case hold a graph's edge list, drawn as an example diagram. */
export interface EdgeListFigure extends GraphFigureBase {
  readonly edgesArg: number;
  readonly nodeCountArg: number | null;
  /** Arg holding the node ids in drawing order (named or isolated nodes). */
  readonly nodesArg?: number;
}

/** Which arg of a case holds a square weight matrix (undirected; 0 means no edge), unless
 *  `edges: 'expected'` draws the lines from the case's expected answer instead. */
export interface MatrixFigure extends GraphFigureBase {
  readonly directed: false;
  /** When 'expected', only the pairs named by the case's `expected` are drawn, labeled from the matrix. */
  readonly edges?: 'expected';
  readonly matrixArg: number;
}

/** Which arg of a case holds an adjacency list: entry i lists node i's neighbours. */
export interface AdjacencyFigure extends GraphFigureBase {
  readonly adjArg: number;
  readonly oneBased: boolean;
}

export type GraphFigure = EdgeListFigure | MatrixFigure | AdjacencyFigure;

/** Which arg of a case holds a matrix, drawn as an example diagram. */
export interface GridFigure {
  readonly kind: 'grid';
  readonly gridArg: number;
  /** Heavier rules every this many cells (a sudoku's 3x3 boxes). */
  readonly boxSize?: number;
  /** A cell equal to this string is drawn empty. */
  readonly blank?: string;
}

/** Which arg of a case holds a histogram's bar heights, drawn as an example diagram. */
export interface BarsFigure {
  readonly kind: 'bars';
  readonly heightsArg: number;
}

/** Which arg of a case holds the integer positions of baskets on a number line, drawn as an example diagram. */
export interface LineFigure {
  readonly kind: 'line';
  readonly positionsArg: number;
}

export type PracticeFigure = GraphFigure | GridFigure | BarsFigure | LineFigure;

/** `sha256:` and 64 lowercase hex digits: the form a stress case's `inputHash` and a digest `expected` take. */
export const STRESS_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

export function isStressDigest(value: unknown): value is string {
  return typeof value === 'string' && STRESS_DIGEST_PATTERN.test(value);
}

/** One large case: the generator rebuilds its input from `seed`, `n` and `shape`; `inputHash` proves the
 *  rebuilt input is the authored one. `expected` is a plain value, or a digest of the result. */
export interface StressCase {
  readonly seed: number;
  readonly n: number;
  readonly shape?: string;
  readonly expected: number | string | boolean;
  readonly inputHash: string;
}

/** Large cases: Python source defining `gen(rng, n, shape)`, and the cases it builds. */
export interface StressRun {
  readonly gen: string;
  readonly cases: readonly StressCase[];
}

/** A problem with no large case, and why (a small-n problem where exponential is intended). */
export interface StressExempt {
  readonly exempt: string;
}

export type PracticeStress = StressRun | StressExempt;

export interface PracticeProblem {
  readonly number: number;
  readonly title: string;
  readonly url: string | null;
  /** Optional: older contracts predate it. Null when the tracker has no row for the number. */
  readonly difficulty?: Difficulty | null;
  /** Null when the contract has none: the page then shows the static description. */
  readonly statement: string | null;
  readonly stub: string;
  readonly entry: PracticeEntry;
  readonly compare: CompareMode;
  /** Optional typed signature of the entry method, e.g. `position: List[int], m: int -> int`; read by the complexity analyzer only. */
  readonly signature?: string;
  /** Optional relative tolerance for numbers (a finite number above 0); absent means exact. */
  readonly tolerance?: number;
  /** Absent or null means the return value is compared. */
  readonly result?: ResultSpec | null;
  /** Absent or null means every argument and the result are plain JSON. */
  readonly types?: TypeSpec | null;
  /** Optional: absent or null when the problem has no example diagram. */
  readonly figure?: PracticeFigure | null;
  readonly cases: readonly PracticeCase[];
  /** Optional large timed cases; dropped on load when the payload has no `stressBudgetMs`. */
  readonly stress?: PracticeStress;
  /** The per-large-case time budget, carried from the payload's `stressBudgetMs` onto a problem with `stress`. */
  readonly stressBudgetMs?: number;
  /** The payload's `ratingRules`, carried onto each problem; absent means no rating is pre-selected. */
  readonly ratingRules?: readonly RatingRule[];
}

/** The facts a rep records; a boolean fact holds when true, a count fact when it reaches a rule's `min`. */
export type RepFactName = 'solutionViewed' | 'hintShown' | 'wrongRuns' | 'tooSlowRuns';

/** One row of `ratingRules`: when `fact` holds (a count fact: at least `min`), `rating` is proposed. */
export interface RatingRule {
  readonly fact: RepFactName;
  readonly rating: 'clean' | 'shaky' | 'blank';
  readonly min?: number;
}

export interface PracticeData {
  readonly schemaVersion: number;
  readonly generatedAt: string;
  /** Absent in older payloads: nothing is pre-selected. */
  readonly ratingRules?: readonly RatingRule[];
  /** Absent in older payloads: every `stress` block is then ignored. */
  readonly stressBudgetMs?: number;
  readonly problems: readonly PracticeProblem[];
}

/** The large cases of a full run, with their generator and time budget. */
export interface StressPlan extends StressRun {
  readonly budgetMs: number;
}

/** The large part of a full run of `problem`; null without a runnable `stress` block and a budget. */
export function stressPlanOf(problem: PracticeProblem): StressPlan | null {
  const { stress, stressBudgetMs } = problem;
  if (stress === undefined || 'exempt' in stress || stressBudgetMs === undefined) return null;
  return { gen: stress.gen, cases: stress.cases, budgetMs: stressBudgetMs };
}

/** How many large cases a full run of `problem` includes. */
export function stressCountOf(problem: PracticeProblem): number {
  return stressPlanOf(problem)?.cases.length ?? 0;
}
