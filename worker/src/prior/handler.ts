// POST /prior/save: writes the learner's prior-solves file to a repo they own.
import {
  bearerToken,
  failure,
  isRecord,
  writeOwnedFile,
  type FetchImpl,
  type HeaderMap,
} from '../github/write-file';
import {
  gateOrigin,
  preflight,
  type PatternSenseEnv,
} from '../pattern-sense/handler';
import { isValidBranch, OWNER_PATTERN, REPO_PATTERN } from '../pattern-sense/validate';
import { parsePriorProblems, PRIOR_PATH, priorYaml } from './prior';

export const ROUTE_PREFIX = '/prior/';

export type PriorEnv = PatternSenseEnv;

const SAVE_ROUTE = `${ROUTE_PREFIX}save`;
const COMMIT_MESSAGE = 'chore(prior): solved before';
const MAX_BODY_CHARS = 16 * 1024;

interface SaveRequest {
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly problems: readonly number[];
}

/** Parses the /save body; null on oversize, bad JSON, or any wrong-shaped field. */
function parseSaveRequest(text: string): SaveRequest | null {
  if (text.length > MAX_BODY_CHARS) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(body)) return null;
  const { owner, repo, branch } = body;
  if (typeof owner !== 'string' || !OWNER_PATTERN.test(owner)) return null;
  if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) return null;
  if (typeof branch !== 'string' || !isValidBranch(branch)) return null;
  const problems = parsePriorProblems(body['problems']);
  return problems === null ? null : { owner, repo, branch, problems };
}

async function handleSave(
  request: Request,
  fetchImpl: FetchImpl,
  cors: HeaderMap,
): Promise<Response> {
  const token = bearerToken(request);
  if (token === null) return failure(401, 'bad-token', cors);

  const save = parseSaveRequest(await request.text());
  if (save === null) return failure(400, 'invalid-request', cors);

  const { owner, repo, branch, problems } = save;
  return writeOwnedFile(
    fetchImpl,
    token,
    { owner, repo, branch, path: PRIOR_PATH },
    { message: COMMIT_MESSAGE, content: priorYaml(problems) },
    cors,
  );
}

export async function handle(
  request: Request,
  env: PriorEnv,
  fetchImpl: FetchImpl,
): Promise<Response> {
  const cors = gateOrigin(request, env);
  if (cors instanceof Response) return cors;

  if (request.method === 'OPTIONS') return preflight(cors);
  if (request.method !== 'POST') return failure(405, 'method-not-allowed', cors);

  const { pathname } = new URL(request.url);
  if (pathname === SAVE_ROUTE) return handleSave(request, fetchImpl, cors);
  return failure(404, 'not-found', cors);
}
