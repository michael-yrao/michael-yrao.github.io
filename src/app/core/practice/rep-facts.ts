import { isRecord } from '../contracts/is-record';
import type { CaseResult } from '../runner/runner.model';
import type { RepoRef } from '../services/github-file.service';

/** localStorage key for the facts of reps still under way. */
export const REP_FACTS_STORAGE_KEY = 'po-rep-facts';

/** What the page saw during one rep (one attempt path), up to its first full pass. */
export interface RepFacts {
  readonly solutionViewed: boolean;
  readonly hintShown: boolean;
  /** Finished runs with at least one wrong answer; a crash does not count. */
  readonly wrongRuns: number;
  /** Finished runs where a large case hit the time limit. */
  readonly tooSlowRuns: number;
}

export const EMPTY_REP_FACTS: RepFacts = { solutionViewed: false, hintShown: false, wrongRuns: 0, tooSlowRuns: 0 };

/** The stored facts of one rep; once `isFrozen` (its first full pass) they no longer change. */
interface StoredRep {
  readonly ref: RepoRef;
  readonly path: string;
  readonly isFrozen: boolean;
  readonly facts: RepFacts;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isRepoRef(value: unknown): value is RepoRef {
  return isRecord(value) && isNonEmptyString(value['owner']) && isNonEmptyString(value['repo']) && isNonEmptyString(value['branch']);
}

/** The facts as stored, or null when any field is the wrong shape. */
function parseFacts(value: unknown): RepFacts | null {
  if (!isRecord(value)) return null;
  const { solutionViewed, hintShown, wrongRuns, tooSlowRuns } = value;
  if (typeof solutionViewed !== 'boolean' || typeof hintShown !== 'boolean') return null;
  if (!isCount(wrongRuns) || !isCount(tooSlowRuns)) return null;
  return { solutionViewed, hintShown, wrongRuns, tooSlowRuns };
}

function parseStoredRep(value: unknown): StoredRep | null {
  if (!isRecord(value)) return null;
  const { ref, path, isFrozen } = value;
  const facts = parseFacts(value['facts']);
  if (!isRepoRef(ref) || !isNonEmptyString(path) || typeof isFrozen !== 'boolean' || facts === null) return null;
  return { ref: { owner: ref.owner, repo: ref.repo, branch: ref.branch }, path, isFrozen, facts };
}

function readRaw(): unknown[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(REP_FACTS_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return []; // unreadable or blocked storage: no facts
  }
}

function write(reps: readonly StoredRep[]): void {
  try {
    localStorage.setItem(REP_FACTS_STORAGE_KEY, JSON.stringify(reps));
  } catch (err) {
    console.error('Rep facts: could not write the stored facts', err);
  }
}

/** The stored reps; a malformed one is dropped, and the cleaned list is written back. */
function loadReps(): readonly StoredRep[] {
  const raw = readRaw();
  const reps = raw.map(parseStoredRep).filter((rep): rep is StoredRep => rep !== null);
  if (reps.length !== raw.length) write(reps);
  return reps;
}

function isSameRep(rep: StoredRep, ref: RepoRef, path: string): boolean {
  return rep.path === path && rep.ref.owner === ref.owner && rep.ref.repo === ref.repo && rep.ref.branch === ref.branch;
}

/** Applies `change` to the rep's facts and returns the result; a frozen rep is returned unchanged. */
function updateRep(ref: RepoRef, path: string, change: (facts: RepFacts) => RepFacts, isFreezing = false): RepFacts {
  const reps = loadReps();
  const current = reps.find((rep) => isSameRep(rep, ref, path));
  if (current?.isFrozen) return current.facts;
  const facts = change(current?.facts ?? EMPTY_REP_FACTS);
  const next: StoredRep = { ref, path, isFrozen: isFreezing, facts };
  write([...reps.filter((rep) => rep !== current), next]);
  return facts;
}

/** The facts stored for the rep; null when none are. */
export function loadRepFacts(ref: RepoRef, path: string): RepFacts | null {
  return loadReps().find((rep) => isSameRep(rep, ref, path))?.facts ?? null;
}

export function recordSolutionViewed(ref: RepoRef, path: string): void {
  updateRep(ref, path, (facts) => ({ ...facts, solutionViewed: true }));
}

export function recordHintShown(ref: RepoRef, path: string): void {
  updateRep(ref, path, (facts) => ({ ...facts, hintShown: true }));
}

/** Counts one finished run: wrong when a case got `fail` (a crash is a typing slip), too slow when a
 *  large case got `time-limit` (a small case's is the whole-run backstop, usually an endless loop). */
export function recordRun(ref: RepoRef, path: string, results: readonly CaseResult[]): void {
  const isWrong = results.some((result) => result.verdict === 'fail');
  const isTooSlow = results.some((result) => result.large !== undefined && result.verdict === 'time-limit');
  if (!isWrong && !isTooSlow) return;
  updateRep(ref, path, (facts) => ({
    ...facts,
    wrongRuns: facts.wrongRuns + (isWrong ? 1 : 0),
    tooSlowRuns: facts.tooSlowRuns + (isTooSlow ? 1 : 0),
  }));
}

/** Freezes the rep's facts at its first full pass and returns them; a later call returns the same facts. */
export function freezeRepFacts(ref: RepoRef, path: string): RepFacts {
  return updateRep(ref, path, (facts) => facts, true);
}

/** Drops the rep's facts once its complete save has landed. */
export function clearRepFacts(ref: RepoRef, path: string): void {
  const reps = loadReps();
  if (reps.some((rep) => isSameRep(rep, ref, path))) write(reps.filter((rep) => !isSameRep(rep, ref, path)));
}
