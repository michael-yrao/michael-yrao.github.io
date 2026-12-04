import { PracticeEntry, ResultSpec, TypeSpec } from '../models/practice.model';

export type RunEntry = PracticeEntry;

/** One case as the worker receives it: `ops` is present only for an 'ops' entry. */
export interface RunCase {
  readonly args: readonly unknown[];
  readonly ops?: readonly string[];
  readonly judge?: Readonly<Record<string, number>>;
}

/** What one case did inside the worker. `hasJson` is false only when the return value cannot be
 *  JSON-encoded (inf, a set): `gotJson` is then null and `gotRepr` carries `repr()`. A function
 *  that returns None gives `hasJson: true, gotJson: null`. */
export type CaseOutcome =
  | {
      readonly status: 'ok';
      readonly hasJson: boolean;
      readonly gotJson: unknown;
      readonly gotRepr: string;
      readonly stdout: string;
    }
  | {
      readonly status: 'error';
      readonly kind: 'recursion' | 'exception';
      readonly message: string;
      readonly stdout: string;
    };

export type CaseVerdict = 'pass' | 'fail' | 'recursion' | 'error' | 'time-limit';

/** What a row names about a large case: its input size, and its shape when it has one. */
export interface LargeCase {
  readonly n: number;
  readonly shape?: string;
}

/** `outcome` is null only for 'time-limit' or a worker crash. `large` is set only on a large case,
 *  whose index follows every small case's. */
export interface CaseResult {
  readonly index: number;
  readonly verdict: CaseVerdict;
  readonly outcome: CaseOutcome | null;
  readonly large?: LargeCase;
}

export type RunStatus = 'idle' | 'loading' | 'running' | 'done';

export interface RunState {
  readonly status: RunStatus;
  readonly results: readonly CaseResult[];
  readonly runError: string | null;
}

// Worker protocol

export interface RunRequest {
  readonly id: number;
  readonly code: string;
  readonly entry: RunEntry;
  readonly result?: ResultSpec | null;
  readonly types?: TypeSpec | null;
  readonly cases: readonly RunCase[];
}

/** The JSON the driver's `run_case` takes: the entry's fields, one case, and the problem's
 *  `result` and `types`. */
export function buildCaseSpec(request: RunRequest, testCase: RunCase): string {
  return JSON.stringify({
    ...request.entry,
    args: testCase.args,
    ops: testCase.ops,
    judge: testCase.judge,
    result: request.result,
    types: request.types,
  });
}

/** Shown as the run error when a large case's generator no longer rebuilds the authored input. */
export const STRESS_REBUILD_FAILED_MESSAGE = 'This large case could not be rebuilt. Reload and run again.';

/** One large case as the worker receives it; `isDigest` says `expected` is a digest, so the
 *  worker sends back the result's digest rather than its value. */
export interface StressRunCase {
  readonly seed: number;
  readonly n: number;
  readonly shape?: string;
  readonly inputHash: string;
  readonly isDigest: boolean;
}

/** The large cases of a full run, sent only after every small case passed. */
export interface StressRunRequest {
  readonly id: number;
  readonly kind: 'stress';
  readonly code: string;
  readonly entry: RunEntry;
  readonly result?: ResultSpec | null;
  readonly types?: TypeSpec | null;
  readonly gen: string;
  readonly cases: readonly StressRunCase[];
}

/** The JSON the driver's `prepare_stress` takes: the entry's fields, the generator, one case, and
 *  the problem's `result` and `types`. */
export function buildStressSpec(request: StressRunRequest, testCase: StressRunCase): string {
  return JSON.stringify({
    ...request.entry,
    gen: request.gen,
    seed: testCase.seed,
    n: testCase.n,
    shape: testCase.shape,
    inputHash: testCase.inputHash,
    result: request.result,
    types: request.types,
  });
}

/** A free run: the code runs once and only its printed output comes back. */
export interface FreeRunRequest {
  readonly id: number;
  readonly kind: 'free';
  readonly code: string;
}

export interface FreeRunState {
  readonly status: RunStatus;
  readonly stdout: string;
  readonly error: string | null;
  readonly isTimedOut: boolean;
}

/** The complexity labels inferred for a piece of code; null on an axis the analyzer abstains from. */
export interface InferredComplexity {
  readonly time: string | null;
  readonly space: string | null;
}

export const NO_INFERENCE: InferredComplexity = { time: null, space: null };

/** Infers the complexity labels of `source` with the Python analyzer. */
export interface AnalyzeRequest {
  readonly id: number;
  readonly kind: 'analyze';
  readonly modules: readonly { readonly name: string; readonly source: string }[];
  readonly pool: readonly string[];
  readonly source: string;
  readonly entry: string;
  readonly signature: string;
  readonly variables: Readonly<Record<string, string>>;
  readonly bind: Readonly<Record<string, string>> | null;
}

export type WorkerMessage =
  | { readonly id: number; readonly type: 'ready' }
  | { readonly id: number; readonly type: 'analyze-result'; readonly time: string | null; readonly space: string | null }
  | { readonly id: number; readonly type: 'free-result'; readonly stdout: string; readonly error: string | null }
  | { readonly id: number; readonly type: 'case-start'; readonly index: number }
  | { readonly id: number; readonly type: 'case'; readonly index: number; readonly outcome: CaseOutcome }
  | { readonly id: number; readonly type: 'run-error'; readonly message: string }
  | { readonly id: number; readonly type: 'done' };
