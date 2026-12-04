import { Injectable, InjectionToken, inject } from '@angular/core';
import { Observable, Subscription, filter, map } from 'rxjs';

import {
  PracticeProblem,
  StressCase,
  StressPlan,
  isStressDigest,
  stressPlanOf,
} from '../models/practice.model';
import { matches } from '../practice/compare';
import {
  AnalyzeRequest,
  CaseOutcome,
  CaseResult,
  CaseVerdict,
  FreeRunRequest,
  FreeRunState,
  InferredComplexity,
  LargeCase,
  NO_INFERENCE,
  RunRequest,
  RunState,
  RunStatus,
  StressRunRequest,
  WorkerMessage,
} from './runner.model';

/** Builds the Pyodide worker; replaced in tests with a fake. */
export const PYTHON_WORKER_FACTORY = new InjectionToken<() => Worker>('PYTHON_WORKER_FACTORY', {
  providedIn: 'root',
  factory: () => () =>
    new Worker(new URL('./python-runner.worker', import.meta.url), { type: 'module' }),
});

/** Budget for a whole run, measured from the worker's `ready` message so a cold Pyodide
 *  download is never counted against it. */
export const RUN_TIME_LIMIT_MS = 10_000;

/** Budget for the worker to send `ready`; a stalled Pyodide load ends the run when it runs out. */
export const PYODIDE_LOAD_LIMIT_MS = 60_000;

/** Shown as the run error when Pyodide never finishes loading. */
export const PYODIDE_LOAD_FAILED_MESSAGE = 'Python did not load. Reload the page to try again.';

const LOADING_STATE: RunState = { status: 'loading', results: [], runError: null };
const LOADING_FREE_STATE: FreeRunState = { status: 'loading', stdout: '', error: null, isTimedOut: false };

/** How one kind of run reacts to the worker; `execute` owns the worker plumbing around it. */
interface RunSpec<S extends { readonly status: RunStatus }> {
  readonly initial: S;
  readonly buildRequest: (id: number) => RunRequest | FreeRunRequest | AnalyzeRequest | StressRunRequest;
  readonly apply: (state: S, message: WorkerMessage) => S;
  /** The state when the time limit kills the worker. */
  readonly onTimeLimit: (state: S) => S;
  /** The state when the worker crashes with `message`. */
  readonly onCrash: (state: S, message: string) => S;
  /** Budget for one case, started on its `case-start` message; absent means cases are not timed one by one. */
  readonly caseBudgetMs?: number;
  /** Budget for the whole request after `ready`; defaults to `RUN_TIME_LIMIT_MS`. */
  readonly requestLimitMs?: number;
}

function verdictFor(outcome: CaseOutcome, expected: unknown, problem: PracticeProblem): CaseVerdict {
  if (outcome.status === 'error') return outcome.kind === 'recursion' ? 'recursion' : 'error';
  return outcome.hasJson && matches(outcome.gotJson, expected, problem.compare, problem.tolerance) ? 'pass' : 'fail';
}

/** The next state after one worker message of the large cases; large case `index` is
 *  `problem.cases.length` further along in the results. Never mutates `state`. */
function applyStressMessage(state: RunState, message: WorkerMessage, problem: PracticeProblem, plan: StressPlan): RunState {
  switch (message.type) {
    case 'ready':
      return { ...state, status: 'running' };
    case 'case': {
      const testCase = plan.cases[message.index];
      if (!testCase) return state;
      const verdict = verdictFor(message.outcome, testCase.expected, problem);
      const result: CaseResult = {
        index: problem.cases.length + message.index,
        verdict,
        outcome: message.outcome,
        large: largeOf(testCase),
      };
      return { ...state, results: [...state.results, result] };
    }
    case 'run-error':
      return { ...state, runError: message.message };
    default:
      return state;
  }
}

/** The next state after one worker message; never mutates `state`. */
function applyMessage(state: RunState, message: WorkerMessage, problem: PracticeProblem): RunState {
  switch (message.type) {
    case 'ready':
      return { ...state, status: 'running' };
    case 'case-start':
      return state;
    case 'case': {
      const testCase = problem.cases[message.index];
      if (!testCase) return state;
      const verdict = verdictFor(message.outcome, testCase.expected, problem);
      const result: CaseResult = { index: message.index, verdict, outcome: message.outcome };
      return { ...state, results: [...state.results, result] };
    }
    case 'free-result':
    case 'analyze-result':
      return state;
    case 'run-error':
      return { ...state, runError: message.message };
    case 'done':
      return { ...state, status: 'done' };
  }
}

/** A case a request must report on: its place in the results, and the label of a large one. */
interface CaseSlot {
  readonly index: number;
  readonly large?: LargeCase;
}

function largeOf(testCase: StressCase): LargeCase {
  return testCase.shape === undefined ? { n: testCase.n } : { n: testCase.n, shape: testCase.shape };
}

function smallSlots(caseCount: number): readonly CaseSlot[] {
  return Array.from({ length: caseCount }, (_, index) => ({ index }));
}

function largeSlots(caseCount: number, plan: StressPlan): readonly CaseSlot[] {
  return plan.cases.map((testCase, offset) => ({ index: caseCount + offset, large: largeOf(testCase) }));
}

/** Every slot without a result gets `verdict` and no outcome, in case order. */
function fillMissing(
  results: readonly CaseResult[],
  slots: readonly CaseSlot[],
  verdict: CaseVerdict,
): readonly CaseResult[] {
  const finished = new Set(results.map((result) => result.index));
  const missing = slots
    .filter((slot) => !finished.has(slot.index))
    .map((slot): CaseResult => ({ ...slot, verdict, outcome: null }));
  return [...results, ...missing].sort((a, b) => a.index - b.index);
}

/** Only a run whose every small case passed goes on to the large cases. */
function canRunLarge(state: RunState, caseCount: number): boolean {
  return (
    state.status === 'done' &&
    state.runError === null &&
    state.results.length === caseCount &&
    state.results.every((result) => result.verdict === 'pass')
  );
}

/** The next free-run state after one worker message; never mutates `state`. */
function applyFreeMessage(state: FreeRunState, message: WorkerMessage): FreeRunState {
  switch (message.type) {
    case 'ready':
      return { ...state, status: 'running' };
    case 'free-result':
      return { ...state, stdout: message.stdout, error: message.error };
    case 'run-error':
      return { ...state, error: message.message };
    case 'case-start':
    case 'case':
    case 'analyze-result':
    case 'done':
      return state;
  }
}

type AnalyzeState = InferredComplexity & { readonly status: RunStatus };

/** The next analyze state after one worker message; a load error leaves both labels null. */
function applyAnalyzeMessage(state: AnalyzeState, message: WorkerMessage): AnalyzeState {
  switch (message.type) {
    case 'ready':
      return { ...state, status: 'running' };
    case 'analyze-result':
      return { ...state, time: message.time, space: message.space };
    default:
      return state;
  }
}

/** What the analyzer needs to read one passing solution. */
export interface AnalyzeInput {
  readonly modules: AnalyzeRequest['modules'];
  readonly pool: readonly string[];
  readonly source: string;
  readonly entry: string;
  readonly signature: string;
  readonly variables: Readonly<Record<string, string>>;
  readonly bind: Readonly<Record<string, string>> | null;
}

function buildRequest(id: number, code: string, problem: PracticeProblem): RunRequest {
  return {
    id,
    code,
    entry: problem.entry,
    result: problem.result,
    types: problem.types,
    cases: problem.cases.map((testCase) => ({ args: testCase.args, ops: testCase.ops, judge: testCase.judge })),
  };
}

function buildStressRequest(id: number, code: string, problem: PracticeProblem, plan: StressPlan): StressRunRequest {
  return {
    id,
    kind: 'stress',
    code,
    entry: problem.entry,
    result: problem.result,
    types: problem.types,
    gen: plan.gen,
    cases: plan.cases.map(({ seed, n, shape, inputHash, expected }) => ({
      seed,
      n,
      shape,
      inputHash,
      isDigest: isStressDigest(expected),
    })),
  };
}

/**
 * Runs a learner's Python against a problem's cases in a module Web Worker (Pyodide, loaded
 * from a CDN inside the worker). The worker is built lazily, reused across runs, and replaced
 * after a time-limit kill or a crash.
 */
@Injectable({ providedIn: 'root' })
export class PythonRunnerService {
  private readonly createWorker = inject(PYTHON_WORKER_FACTORY);
  private worker: Worker | null = null;
  private runId = 0;

  /** Emits a fresh `RunState` on every change and completes once the run ends. A problem with large
   *  cases runs them as a second request, only after every small case passed. */
  run(code: string, problem: PracticeProblem): Observable<RunState> {
    const small$ = this.runSmall(code, problem);
    const plan = stressPlanOf(problem);
    if (plan === null) return small$;
    return new Observable<RunState>((subscriber) => {
      let last = LOADING_STATE;
      let large: Subscription | null = null;
      const small = small$.subscribe({
        next: (state) => {
          last = state;
          // The small run's closing state is held back: the large cases decide how the run ends.
          if (!canRunLarge(state, problem.cases.length)) subscriber.next(state);
        },
        error: (error: unknown) => subscriber.error(error),
        complete: () => {
          if (!canRunLarge(last, problem.cases.length)) return subscriber.complete();
          large = this.runLarge(code, problem, plan, last).subscribe(subscriber);
        },
      });
      return () => {
        small.unsubscribe();
        large?.unsubscribe();
      };
    });
  }

  private runSmall(code: string, problem: PracticeProblem): Observable<RunState> {
    const withMissing = (state: RunState, verdict: CaseVerdict, runError: string | null): RunState => ({
      ...state,
      results: fillMissing(state.results, smallSlots(problem.cases.length), verdict),
      runError,
    });
    return this.execute<RunState>({
      initial: LOADING_STATE,
      buildRequest: (id) => buildRequest(id, code, problem),
      apply: (state, message) => applyMessage(state, message, problem),
      onTimeLimit: (state) => withMissing(state, 'time-limit', state.runError),
      onCrash: (state, message) => withMissing(state, 'error', message),
    });
  }

  /** The large cases, each against its own time budget; a case that runs out of it and every later
   *  case end as 'time-limit'. */
  private runLarge(code: string, problem: PracticeProblem, plan: StressPlan, small: RunState): Observable<RunState> {
    const slots = largeSlots(problem.cases.length, plan);
    const withMissing = (state: RunState, verdict: CaseVerdict, runError: string | null): RunState => ({
      ...state,
      results: fillMissing(state.results, slots, verdict),
      runError,
    });
    return this.execute<RunState>({
      initial: { ...small, status: 'running' },
      buildRequest: (id) => buildStressRequest(id, code, problem, plan),
      apply: (state, message) => applyStressMessage(state, message, problem, plan),
      onTimeLimit: (state) => withMissing(state, 'time-limit', state.runError),
      onCrash: (state, message) => withMissing(state, 'error', message),
      caseBudgetMs: plan.budgetMs,
      requestLimitMs: RUN_TIME_LIMIT_MS + plan.cases.length * plan.budgetMs,
    });
  }

  /** Runs `code` once and emits its printed output; completes once the run ends. */
  runFree(code: string): Observable<FreeRunState> {
    return this.execute<FreeRunState>({
      initial: LOADING_FREE_STATE,
      buildRequest: (id): FreeRunRequest => ({ id, kind: 'free', code }),
      apply: applyFreeMessage,
      onTimeLimit: (state) => ({ ...state, isTimedOut: true }),
      onCrash: (state, message) => ({ ...state, error: message }),
    });
  }

  /** Emits the inferred labels once and completes; any failure, crash or time-out gives both null. */
  analyze(input: AnalyzeInput): Observable<InferredComplexity> {
    const failed = (state: AnalyzeState): AnalyzeState => ({ ...state, ...NO_INFERENCE });
    return this.execute<AnalyzeState>({
      initial: { status: 'loading', ...NO_INFERENCE },
      buildRequest: (id): AnalyzeRequest => ({ id, kind: 'analyze', ...input }),
      apply: applyAnalyzeMessage,
      onTimeLimit: failed,
      onCrash: failed,
    }).pipe(
      filter((state) => state.status === 'done'),
      map(({ time, space }) => ({ time, space })),
    );
  }

  private execute<S extends { readonly status: RunStatus }>(spec: RunSpec<S>): Observable<S> {
    return new Observable<S>((subscriber) => {
      const id = ++this.runId;
      const worker = this.ensureWorker();
      let state = spec.initial;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let loadTimer: ReturnType<typeof setTimeout> | null = null;
      let caseTimer: ReturnType<typeof setTimeout> | null = null;
      let isEnded = false;

      const publish = (next: S): void => {
        state = next;
        subscriber.next(next);
      };
      const clearLoadTimer = (): void => {
        if (loadTimer !== null) clearTimeout(loadTimer);
        loadTimer = null;
      };
      const clearCaseTimer = (): void => {
        if (caseTimer !== null) clearTimeout(caseTimer);
        caseTimer = null;
      };
      const detach = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        clearLoadTimer();
        clearCaseTimer();
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };
      const end = (final: S): void => {
        isEnded = true;
        detach();
        publish({ ...final, status: 'done' });
        subscriber.complete();
      };
      // The worker is unusable (killed or crashed): replace it and close out the run.
      const abort = (next: S): void => {
        this.discard(worker);
        end(next);
      };
      const onMessage = (event: MessageEvent<WorkerMessage>): void => {
        const message = event.data;
        if (message.id !== id) return;
        if (message.type === 'done') {
          end(state);
          return;
        }
        publish(spec.apply(state, message));
        if (message.type === 'ready') {
          clearLoadTimer();
          timer = setTimeout(() => abort(spec.onTimeLimit(state)), spec.requestLimitMs ?? RUN_TIME_LIMIT_MS);
        }
        if (message.type === 'case-start' && spec.caseBudgetMs !== undefined) {
          clearCaseTimer();
          caseTimer = setTimeout(() => abort(spec.onTimeLimit(state)), spec.caseBudgetMs);
        }
        if (message.type === 'case') clearCaseTimer();
      };
      const onError = (event: ErrorEvent): void => abort(spec.onCrash(state, event.message || event.type));

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      publish(state);
      worker.postMessage(spec.buildRequest(id));
      loadTimer = setTimeout(() => abort(spec.onCrash(state, PYODIDE_LOAD_FAILED_MESSAGE)), PYODIDE_LOAD_LIMIT_MS);

      return () => {
        if (isEnded) return;
        detach();
        this.discard(worker); // an abandoned run would keep the worker busy
      };
    });
  }

  private ensureWorker(): Worker {
    if (this.worker === null) this.worker = this.createWorker();
    return this.worker;
  }

  private discard(worker: Worker): void {
    worker.terminate();
    if (this.worker === worker) this.worker = null;
  }
}
