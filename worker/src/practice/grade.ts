import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlock,
  BetaStopReason,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import {
  bearerToken,
  failure,
  fetchUser,
  isRecord,
  jsonResponse,
  type FetchImpl,
  type HeaderMap,
} from '../github/write-file';
import { tierOf, type TierEnv } from '../tier';
import { MAX_ATTEMPT_BYTES, MAX_LABEL_CHARS, MAX_WHY_CHARS } from './validate';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY = 429;
const HTTP_UNAVAILABLE = 503;

export const GRADER_MODEL = 'claude-opus-5-5';
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const GRADER_MAX_TOKENS = 16000;
const GRADER_EFFORT = 'low';
export const MAX_NOTES_PER_AXIS = 6;
/** An abuse cap, well above the engine's complexity pool (79 labels on 2026-12-01). */
const MAX_POOL_LENGTH = 200;
const MAX_ENTRY_CHARS = 100;
const AXES = ['time', 'space'] as const;
type Axis = (typeof AXES)[number];

export const SYSTEM_PROMPT = `You grade the time and space complexity of one passing solution to a coding problem.

Read the learner's code part by part. For each of time and space, give the code's own bound as exactly one label from the pool you are given. Judge the code itself, not the learner's stated bound.

Then write notes. A note names a part of the learner's code that their written why skipped or mis-costed, and gives the line range of that part.

Style rule for notes: plain words, at most 12 per note, each names one part of your code and its cost or what your why left out.

If the learner's why is right and complete for an axis, give no notes for it. Answer only with the JSON the schema asks for.`;

const AXIS_SCHEMA = {
  type: 'object',
  properties: {
    bound: { type: 'string' },
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          line: { type: 'integer' },
          endLine: { type: 'integer' },
          text: { type: 'string' },
        },
        required: ['line', 'endLine', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['bound', 'notes'],
  additionalProperties: false,
} as const;

export const OUTPUT_SCHEMA = {
  type: 'object',
  properties: { time: AXIS_SCHEMA, space: AXIS_SCHEMA },
  required: ['time', 'space'],
  additionalProperties: false,
} as const;

export interface Complexity {
  readonly time: string;
  readonly space: string;
  readonly whyTime: string;
  readonly whySpace: string;
}

export interface AnalyzerLabels {
  readonly time: string | null;
  readonly space: string | null;
}

export interface GradeRequest {
  readonly code: string;
  readonly entry: string;
  readonly stated: Complexity;
  readonly reference: Complexity | null;
  readonly analyzer: AnalyzerLabels | null;
  readonly pool: readonly string[];
}

export interface GradeNote {
  readonly line: number;
  readonly endLine: number;
  readonly text: string;
}

export interface AxisGrade {
  readonly bound: string | null;
  readonly notes: readonly GradeNote[];
}

export interface Grade {
  readonly time: AxisGrade;
  readonly space: AxisGrade;
}

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface GradeEnv extends TierEnv {
  readonly GRADER_ENABLED?: string;
  readonly ANTHROPIC_API_KEY?: string;
  readonly GRADE_REQUESTS?: RateLimiter;
}

export interface GraderReply {
  readonly stop_reason: BetaStopReason | null;
  readonly content: readonly BetaContentBlock[];
}

export interface GraderClient {
  create(params: MessageCreateParamsNonStreaming): Promise<GraderReply>;
}

export type GraderClientFactory = (apiKey: string, fetchImpl: FetchImpl) => GraderClient;

export const sdkGraderClient: GraderClientFactory = (apiKey, fetchImpl) => {
  const sdk = new Anthropic({ apiKey, fetch: fetchImpl });
  return { create: (params) => sdk.beta.messages.create(params) };
};

// ---- request parsing ----

function isText(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' && value.trim().length >= 1 && value.length <= maxChars;
}

function parseComplexity(value: unknown): Complexity | null {
  if (!isRecord(value)) return null;
  const { time, space, whyTime, whySpace } = value;
  if (!isText(time, MAX_LABEL_CHARS) || !isText(space, MAX_LABEL_CHARS)) return null;
  if (!isText(whyTime, MAX_WHY_CHARS) || !isText(whySpace, MAX_WHY_CHARS)) return null;
  return { time, space, whyTime, whySpace };
}

function parseLabel(value: unknown): string | null | undefined {
  if (value === null) return null;
  return isText(value, MAX_LABEL_CHARS) ? value : undefined;
}

function parseAnalyzer(value: unknown): AnalyzerLabels | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const time = parseLabel(value['time']);
  const space = parseLabel(value['space']);
  return time === undefined || space === undefined ? undefined : { time, space };
}

function parsePool(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_POOL_LENGTH) return null;
  return value.every((label) => isText(label, MAX_LABEL_CHARS)) ? (value as string[]) : null;
}

/** Parses the /practice/grade body; null on bad JSON or any wrong-shaped field. */
export function parseGradeRequest(text: string): GradeRequest | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(body)) return null;
  const { code, entry } = body;
  if (typeof code !== 'string' || new TextEncoder().encode(code).length > MAX_ATTEMPT_BYTES) return null;
  if (!isText(entry, MAX_ENTRY_CHARS)) return null;
  const stated = parseComplexity(body['stated']);
  const reference = body['reference'] === null ? null : parseComplexity(body['reference']);
  const analyzer = parseAnalyzer(body['analyzer']);
  const pool = parsePool(body['pool']);
  if (stated === null || analyzer === undefined || pool === null) return null;
  if (reference === null && body['reference'] !== null) return null;
  return { code, entry, stated, reference, analyzer, pool };
}

// ---- prompt ----

function numberedLines(code: string): string {
  return code
    .split('\n')
    .map((line, index) => `${index + 1}: ${line}`)
    .join('\n');
}

function complexityBlock(title: string, value: Complexity): string {
  return [
    `${title}`,
    `time: ${value.time}`,
    `why time: ${value.whyTime}`,
    `space: ${value.space}`,
    `why space: ${value.whySpace}`,
  ].join('\n');
}

function analyzerBlock(analyzer: AnalyzerLabels | null): string | null {
  if (analyzer === null) return null;
  return `Analyzer labels\ntime: ${analyzer.time ?? 'none'}\nspace: ${analyzer.space ?? 'none'}`;
}

export function userContent(request: GradeRequest): string {
  const blocks = [
    `Entry method: ${request.entry}\n\nCode (line numbers added)\n${numberedLines(request.code)}`,
    complexityBlock("Learner's stated bounds and whys", request.stated),
    request.reference === null ? null : complexityBlock('Written reference', request.reference),
    analyzerBlock(request.analyzer),
    `Pool of labels (use these exactly)\n${request.pool.join('\n')}`,
  ];
  return blocks.filter((block): block is string => block !== null).join('\n\n');
}

export function buildParams(request: GradeRequest): MessageCreateParamsNonStreaming {
  return {
    model: GRADER_MODEL,
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    max_tokens: GRADER_MAX_TOKENS,
    output_config: {
      effort: GRADER_EFFORT,
      format: { type: 'json_schema', schema: OUTPUT_SCHEMA },
    },
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: userContent(request) }],
  };
}

// ---- reply checking ----

function parseReply(reply: GraderReply): unknown {
  if (reply.stop_reason === 'refusal' || reply.stop_reason === 'max_tokens') return null;
  const block = reply.content.find((candidate) => candidate.type === 'text');
  if (block === undefined || block.type !== 'text') return null;
  try {
    return JSON.parse(block.text);
  } catch {
    return null;
  }
}

function cleanNotes(raw: unknown, lineCount: number): GradeNote[] {
  if (!Array.isArray(raw)) return [];
  const notes: GradeNote[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const { line, endLine, text } = item;
    if (!Number.isInteger(line) || !Number.isInteger(endLine)) continue;
    const [start, end] = [line as number, endLine as number];
    if (start < 1 || end < start || end > lineCount) continue;
    if (typeof text !== 'string' || text.trim() === '') continue;
    notes.push({ line: start, endLine: end, text: text.trim() });
  }
  return notes.slice(0, MAX_NOTES_PER_AXIS);
}

function cleanAxis(raw: unknown, axis: Axis, request: GradeRequest, lineCount: number): AxisGrade {
  const record = isRecord(raw) ? raw : {};
  const graderBound = typeof record['bound'] === 'string' && request.pool.includes(record['bound']) ? record['bound'] : null;
  const bound = request.analyzer?.[axis] ?? graderBound;
  return { bound, notes: cleanNotes(record['notes'], lineCount) };
}

/** The grader's JSON made safe: pool-only bounds, analyzer labels win, in-range notes only. */
export function cleanGrade(raw: unknown, request: GradeRequest): Grade | null {
  if (!isRecord(raw)) return null;
  const lineCount = request.code.split('\n').length;
  return {
    time: cleanAxis(raw['time'], 'time', request, lineCount),
    space: cleanAxis(raw['space'], 'space', request, lineCount),
  };
}

// ---- routes ----

export interface PracticeCall {
  readonly request: Request;
  readonly env: GradeEnv;
  readonly fetchImpl: FetchImpl;
  readonly cors: HeaderMap;
  readonly makeClient: GraderClientFactory;
}

type Caller = { login: string } | { refusal: Response };

async function signedInCaller(call: PracticeCall): Promise<Caller> {
  const token = bearerToken(call.request);
  if (token === null) return { refusal: failure(HTTP_UNAUTHORIZED, 'bad-token', call.cors) };
  const user = await fetchUser(call.fetchImpl, token);
  if (user.kind === 'bad-token') return { refusal: failure(HTTP_UNAUTHORIZED, 'bad-token', call.cors) };
  if (user.kind === 'error') return { refusal: failure(502, 'github-error', call.cors) };
  return { login: user.login };
}

export async function handleTier(call: PracticeCall): Promise<Response> {
  const caller = await signedInCaller(call);
  if ('refusal' in caller) return caller.refusal;
  return jsonResponse(200, { tier: await tierOf(caller.login, call.env) }, call.cors);
}

async function limitRefusal(call: PracticeCall, login: string): Promise<Response | null> {
  const limiter = call.env.GRADE_REQUESTS;
  if (limiter === undefined) return failure(HTTP_UNAVAILABLE, 'rate-limiter-unavailable', call.cors);
  const { success } = await limiter.limit({ key: login.toLowerCase() });
  return success ? null : failure(HTTP_TOO_MANY, 'rate-limited', call.cors);
}

export async function handleGrade(call: PracticeCall): Promise<Response> {
  const caller = await signedInCaller(call);
  if ('refusal' in caller) return caller.refusal;
  if ((await tierOf(caller.login, call.env)) !== 'pro')
    return failure(HTTP_FORBIDDEN, 'pro-required', call.cors);

  const apiKey = call.env.ANTHROPIC_API_KEY;
  if (call.env.GRADER_ENABLED !== 'true' || !apiKey)
    return failure(HTTP_UNAVAILABLE, 'not-configured', call.cors);
  const limited = await limitRefusal(call, caller.login);
  if (limited !== null) return limited;

  const grading = parseGradeRequest(await call.request.text());
  if (grading === null) return failure(400, 'invalid-request', call.cors);

  let reply: GraderReply;
  try {
    reply = await call.makeClient(apiKey, call.fetchImpl).create(buildParams(grading));
  } catch {
    return failure(502, 'grader-unavailable', call.cors);
  }
  const grade = cleanGrade(parseReply(reply), grading);
  if (grade === null) return failure(502, 'grader-unavailable', call.cors);
  return jsonResponse(200, grade, call.cors);
}
