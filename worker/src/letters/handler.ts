// The /letters routes: two-person correspondence. Every route but sign-in and invite preview needs a
// letters session (a bearer token whose SHA-256 hash is a row in `sessions`). A letter or pair the
// caller is not part of answers 404, never 403, so a stranger cannot even learn that it exists.
import { sha256Hex } from '../crypto/snapshot';
import { bearerToken, failure, fetchUser, isRecord, type FetchImpl, type HeaderMap } from '../github/write-file';
import { gateOrigin, preflight, type PatternSenseEnv } from '../pattern-sense/handler';
import { backupLetters, type LettersBackupEnv } from './backup';
import {
  datedName,
  isLetterEnvelope,
  isLetterInk,
  letterNameProblem,
  letterSlug,
  pairInks,
  type CorrespondencesResponse,
  type DraftInput,
  type GoogleOptionsResponse,
  type InviteCreateResponse,
  type InviteKind,
  type InvitePreviewResponse,
  type InviteRedeemResponse,
  type Letter,
  type LetterPerson,
  type LetterResponse,
  type LettersMeResponse,
  type LettersSessionResponse,
  type PasskeyOptionsResponse,
  type LetterInk,
  type NewAccountProfile,
  type ThreadResponse,
} from './contract';
import { randomHex } from './encoding';
import { googleSubject } from './google';
import { webAuthnPasskeys, type Passkeys, type Relying } from './passkey';
import { citedSlugs, isPassageOf, quotesOf } from './quotes';
import { nameKeyOf, openLetter, sealLetter } from './seal';
import {
  accountByGithub,
  accountByGoogle,
  accountByHandle,
  accountById,
  claimInvite,
  deleteDraft,
  deleteExpiredChallenges,
  deleteSession,
  deleteSessionsOf,
  insertAccountStatement,
  insertChallenge,
  insertDraft,
  insertInvite,
  insertPairStatement,
  insertPasskeyStatement,
  insertSession,
  listCorrespondences,
  markRead,
  nameTaken,
  openInvite,
  pairById,
  pairWith,
  passkeyById,
  passkeysOf,
  releaseInvite,
  lettersWrittenOn,
  sendDraft,
  type SendOutcome,
  sentLettersNamed,
  setAccountGoogle,
  setEnvelope,
  sessionAccount,
  takeChallenge,
  threadLetters,
  touchPasskey,
  updateAccountInk,
  updateDraft,
  visibleLetter,
  type AccountRow,
  type InviteRow,
  type LetterRow,
} from './store';

export const ROUTE_PREFIX = '/letters/';

export const MAX_TITLE_CHARS = 200;
export const MAX_BODY_CHARS = 50_000;
export const MAX_NAME_CHARS = 80;
export const SESSION_DAYS = 30;
export const INVITE_DAYS = 7;
export const CHALLENGE_MINUTES = 5;
/**
 * A Google nonce is put into Google's button when the page opens, not when it is pressed, so it lasts
 * longer than a passkey challenge. It is still good for one sign-in only.
 */
export const GOOGLE_CHALLENGE_MINUTES = 30;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const TOKEN_BYTES = 32;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY = 429;
const HTTP_UNAVAILABLE = 503;
const NO_STORE = 'no-store';
const CORS_METHODS = 'GET, POST, PUT, DELETE, OPTIONS';
const UNKNOWN_IP = 'unknown';
const HANDLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIN_HANDLE_CHARS = 2;
const MAX_HANDLE_CHARS = 32;
/** Path words of the site's /letter routes; a handle can't take one. */
const RESERVED_HANDLES: ReadonlySet<string> = new Set(['invite', 'new', 'signin', 'settings']);
const MAX_HANDLE_TRIES = 20;
const CHALLENGE_SIGN_IN = 'sign-in';
const CHALLENGE_INVITE = 'invite';
const CHALLENGE_GOOGLE = 'google';
const INVITE_KINDS: ReadonlySet<string> = new Set<InviteKind>(['add-device', 'correspond']);
/** Control characters have no place in a name shown on every envelope. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export interface LettersLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface LettersEnv extends PatternSenseEnv, LettersBackupEnv {
  readonly LETTERS?: D1Database;
  readonly LETTERS_KEY?: string;
  readonly LETTERS_AUTH?: LettersLimiter;
  readonly LETTERS_WRITES?: LettersLimiter;
  readonly LETTERS_OPEN_INVITES?: string;
  readonly OWNER_LOGIN?: string;
  /** The site's Google sign-in client id (public); empty or unset turns Google sign-in off. */
  readonly GOOGLE_CLIENT_ID?: string;
}

export interface LettersDeps {
  readonly fetchImpl: FetchImpl;
  readonly ctx: Pick<ExecutionContext, 'waitUntil'>;
  readonly now?: () => number;
  readonly passkeys?: Passkeys;
}

interface Call {
  readonly request: Request;
  readonly env: LettersEnv;
  readonly db: D1Database;
  readonly key: string;
  readonly deps: Required<LettersDeps>;
  readonly cors: HeaderMap;
  readonly nowIso: string;
}

interface Signed extends Call {
  readonly me: AccountRow;
}

type Handler = (call: Call, param: string) => Promise<Response>;
type SignedHandler = (call: Signed, param: string) => Promise<Response>;

// ---- small helpers ----

function json(body: unknown, cors: HeaderMap, status = 200): Response {
  return Response.json(body, { status, headers: { ...cors, 'Cache-Control': NO_STORE } });
}

function noContent(cors: HeaderMap): Response {
  return new Response(null, { status: HTTP_NO_CONTENT, headers: cors });
}

function notFound(cors: HeaderMap): Response {
  return failure(HTTP_NOT_FOUND, 'not-found', cors);
}

async function parseJson(request: Request): Promise<unknown> {
  try {
    return JSON.parse(await request.text());
  } catch {
    return null;
  }
}

function isoAfter(nowIso: string, ms: number): string {
  return new Date(Date.parse(nowIso) + ms).toISOString();
}

/** A stored ink as the contract's type: anything the list no longer has reads as not chosen. */
function inkOf(stored: string | null): LetterInk | null {
  return isLetterInk(stored) ? stored : null;
}

function personOf(account: AccountRow): LetterPerson {
  return { handle: account.handle, displayName: account.display_name, ink: inkOf(account.ink) };
}

export function isHandle(text: string): boolean {
  return (
    text.length >= MIN_HANDLE_CHARS &&
    text.length <= MAX_HANDLE_CHARS &&
    HANDLE_PATTERN.test(text) &&
    !RESERVED_HANDLES.has(text)
  );
}

function isOwner(env: LettersEnv, account: AccountRow): boolean {
  const owner = env.OWNER_LOGIN?.toLowerCase();
  return owner !== undefined && owner !== '' && account.github_login?.toLowerCase() === owner;
}

function canInvite(env: LettersEnv, account: AccountRow): boolean {
  return isOwner(env, account) || env.LETTERS_OPEN_INVITES === 'true';
}

/** The relying party of a passkey ceremony: the calling page's origin (already allow-listed) and its host. */
function relyingOf(request: Request): Relying {
  const origin = request.headers.get('Origin') ?? '';
  return { origin, rpId: new URL(origin).hostname };
}

async function limit(call: Call, limiter: LettersLimiter | undefined): Promise<Response | null> {
  if (limiter === undefined) return failure(HTTP_UNAVAILABLE, 'rate-limiter-unavailable', call.cors);
  const key = call.request.headers.get('cf-connecting-ip') ?? UNKNOWN_IP;
  const { success } = await limiter.limit({ key });
  return success ? null : failure(HTTP_TOO_MANY, 'too-many-tries', call.cors);
}

function scheduleBackup(call: Call): void {
  call.deps.ctx.waitUntil(backupLetters(call.env, call.db, call.deps.fetchImpl, call.deps.now));
}

// ---- sessions ----

async function issueSession(call: Call, account: AccountRow): Promise<LettersSessionResponse> {
  const token = randomHex(TOKEN_BYTES);
  const expiresAt = isoAfter(call.nowIso, SESSION_DAYS * MS_PER_DAY);
  await insertSession(call.db, await sha256Hex(token), account.id, call.nowIso, expiresAt);
  return { token, expiresAt, me: personOf(account), canInvite: canInvite(call.env, account) };
}

async function sessionOf(call: Call): Promise<AccountRow | null> {
  const token = bearerToken(call.request);
  if (token === null) return null;
  return sessionAccount(call.db, await sha256Hex(token), call.nowIso);
}

function signed(handler: SignedHandler): Handler {
  return async (call, param) => {
    const me = await sessionOf(call);
    if (me === null) return failure(HTTP_UNAUTHORIZED, 'signed-out', call.cors);
    return handler({ ...call, me }, param);
  };
}

/** A free handle from a GitHub login: the login slugged, then `-2`, `-3`, ... when it is taken. */
async function freeHandleFor(db: D1Database, login: string): Promise<string | null> {
  const base = login.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_HANDLE_CHARS - 3);
  const stem = base.length >= MIN_HANDLE_CHARS ? base : 'me';
  for (let attempt = 1; attempt <= MAX_HANDLE_TRIES; attempt++) {
    const candidate = attempt === 1 ? stem : `${stem}-${attempt}`;
    if (isHandle(candidate) && (await accountByHandle(db, candidate)) === null) return candidate;
  }
  return null;
}

/**
 * GitHub token in, letters session out, for the owner's GitHub login only: everyone else opens
 * their letters with a passkey or Google. The owner's account is made on first sign-in.
 */
async function handleGithubSession(call: Call): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const token = bearerToken(call.request);
  if (token === null) return failure(HTTP_UNAUTHORIZED, 'bad-token', call.cors);
  const user = await fetchUser(call.deps.fetchImpl, token);
  if (user.kind === 'bad-token') return failure(HTTP_UNAUTHORIZED, 'bad-token', call.cors);
  if (user.kind === 'error') return failure(502, 'github-error', call.cors);

  const owner = call.env.OWNER_LOGIN?.toLowerCase();
  if (owner === undefined || owner === '' || user.login.toLowerCase() !== owner) return failure(HTTP_FORBIDDEN, 'no-account', call.cors);
  let account = await accountByGithub(call.db, user.login);
  if (account === null) {
    const handle = await freeHandleFor(call.db, user.login);
    if (handle === null) return failure(HTTP_CONFLICT, 'handle-taken', call.cors);
    account = { id: crypto.randomUUID(), handle, display_name: user.login, github_login: user.login, google_sub: null, ink: null };
    await insertAccountStatement(call.db, account, call.nowIso).run();
  }
  return json(await issueSession(call, account), call.cors);
}

async function handleMe(call: Signed): Promise<Response> {
  const response: LettersMeResponse = {
    me: personOf(call.me),
    canInvite: canInvite(call.env, call.me),
    google: call.me.google_sub !== null,
  };
  return json(response, call.cors);
}

// ---- Google sign-in ----

function googleClientId(env: LettersEnv): string {
  return env.GOOGLE_CLIENT_ID?.trim() ?? '';
}

/** A nonce for one Google sign-in: the page puts it into the ID token Google signs, and it is good once. */
async function handleGoogleOptions(call: Call): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  if (googleClientId(call.env) === '') return failure(HTTP_UNAVAILABLE, 'google-off', call.cors);
  const nonce = randomHex(TOKEN_BYTES / 2);
  const response: GoogleOptionsResponse = {
    challengeId: await newChallenge(call, nonce, CHALLENGE_GOOGLE, null, GOOGLE_CHALLENGE_MINUTES),
    nonce,
  };
  return json(response, call.cors);
}

/** Google's id for the person a `{ challengeId, credential }` names, using up the challenge; null unless the token checks out. */
async function googleSubOf(call: Call, value: unknown): Promise<string | null> {
  const clientId = googleClientId(call.env);
  if (clientId === '' || !isRecord(value)) return null;
  const { challengeId, credential } = value;
  if (typeof challengeId !== 'string' || typeof credential !== 'string') return null;
  const challenge = await takeChallenge(call.db, challengeId, CHALLENGE_GOOGLE, call.nowIso);
  if (challenge === null) return null;
  return googleSubject(credential, {
    clientId,
    nonce: challenge.challenge,
    nowMs: Date.parse(call.nowIso),
    fetchImpl: call.deps.fetchImpl,
  });
}

/** Signs in with Google, into the account that uses that Google account. Google never makes an account here. */
async function handleGoogleSession(call: Call): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const sub = await googleSubOf(call, await parseJson(call.request));
  if (sub === null) return failure(HTTP_UNAUTHORIZED, 'google-rejected', call.cors);
  const account = await accountByGoogle(call.db, sub);
  if (account === null) return failure(HTTP_FORBIDDEN, 'no-account', call.cors);
  return json(await issueSession(call, account), call.cors);
}

/** Adds Google to the signed-in account, which proves the person holds both. */
async function handleSetGoogle(call: Signed): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const sub = await googleSubOf(call, await parseJson(call.request));
  if (sub === null) return failure(HTTP_UNAUTHORIZED, 'google-rejected', call.cors);
  if (!(await setAccountGoogle(call.db, call.me.id, sub))) return failure(HTTP_CONFLICT, 'google-taken', call.cors);
  return handleMe({ ...call, me: { ...call.me, google_sub: sub } });
}

/** Takes Google off the account, as long as a passkey (or the owner's GitHub) still opens it. */
async function handleRemoveGoogle(call: Signed): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const hasAnotherWay = call.me.github_login !== null || (await passkeysOf(call.db, call.me.id)).length > 0;
  if (!hasAnotherWay) return failure(HTTP_CONFLICT, 'last-way-in', call.cors);
  await setAccountGoogle(call.db, call.me.id, null);
  return handleMe({ ...call, me: { ...call.me, google_sub: null } });
}

/** `{ ink }` sets the pen the caller writes in from now on (null: back to the one picked for them). */
async function handleSetInk(call: Signed): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const body = await parseJson(call.request);
  const ink = isRecord(body) ? body['ink'] : undefined;
  if (ink !== null && !isLetterInk(ink)) return failure(HTTP_BAD_REQUEST, 'invalid-ink', call.cors);
  await updateAccountInk(call.db, call.me.id, ink);
  return handleMe({ ...call, me: { ...call.me, ink } });
}

async function handleSignOut(call: Signed): Promise<Response> {
  const everywhere = new URL(call.request.url).searchParams.get('all') === '1';
  if (everywhere) await deleteSessionsOf(call.db, call.me.id);
  else await deleteSession(call.db, await sha256Hex(bearerToken(call.request) ?? ''));
  return noContent(call.cors);
}

// ---- passkey sign-in ----

async function newChallenge(
  call: Call,
  challenge: string,
  purpose: string,
  subject: string | null,
  minutes = CHALLENGE_MINUTES,
): Promise<string> {
  await deleteExpiredChallenges(call.db, call.nowIso);
  const id = randomHex(TOKEN_BYTES / 2);
  await insertChallenge(call.db, {
    id,
    challenge,
    purpose,
    subject,
    expires_at: isoAfter(call.nowIso, minutes * MS_PER_MINUTE),
  });
  return id;
}

async function handlePasskeyOptions(call: Call): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const ceremony = await call.deps.passkeys.authenticationOptions(relyingOf(call.request));
  const challengeId = await newChallenge(call, ceremony.challenge, CHALLENGE_SIGN_IN, null);
  const response: PasskeyOptionsResponse = { challengeId, options: ceremony.options };
  return json(response, call.cors);
}

interface CeremonyAnswer {
  readonly challengeId: string;
  readonly response: Record<string, unknown>;
}

function parseCeremonyAnswer(body: unknown): CeremonyAnswer | null {
  if (!isRecord(body)) return null;
  const { challengeId, response } = body;
  if (typeof challengeId !== 'string' || !isRecord(response)) return null;
  return { challengeId, response };
}

async function handlePasskeyVerify(call: Call): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const answer = parseCeremonyAnswer(await parseJson(call.request));
  if (answer === null) return failure(HTTP_BAD_REQUEST, 'invalid-request', call.cors);

  const challenge = await takeChallenge(call.db, answer.challengeId, CHALLENGE_SIGN_IN, call.nowIso);
  const credentialId = call.deps.passkeys.credentialIdOf(answer.response);
  const passkey = credentialId === null ? null : await passkeyById(call.db, credentialId);
  if (challenge === null || passkey === null) return failure(HTTP_UNAUTHORIZED, 'passkey-rejected', call.cors);

  const verified = await call.deps.passkeys.verifyAuthentication(relyingOf(call.request), challenge.challenge, answer.response, {
    credentialId: passkey.credential_id,
    publicKey: passkey.public_key,
    counter: passkey.counter,
    transports: JSON.parse(passkey.transports) as string[],
  });
  const account = verified === null ? null : await accountById(call.db, passkey.account_id);
  if (verified === null || account === null) return failure(HTTP_UNAUTHORIZED, 'passkey-rejected', call.cors);
  await touchPasskey(call.db, passkey.credential_id, verified.newCounter, call.nowIso);
  return json(await issueSession(call, account), call.cors);
}

// ---- invites ----

interface InviteInput {
  readonly kind: InviteKind;
  readonly displayName: string;
  readonly handle: string;
}

/** A name a person goes by: trimmed, 1 to MAX_NAME_CHARS characters, no control characters; else null. */
function nameOf(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  return name === '' || name.length > MAX_NAME_CHARS || CONTROL_CHARACTERS.test(name) ? null : name;
}

/**
 * A `correspond` invite may carry a name suggested for the person invited (they choose their own
 * when they open it); an `add-device` invite names the account it adds a passkey to.
 */
function parseInviteInput(body: unknown): InviteInput | null {
  if (!isRecord(body)) return null;
  const { kind, displayName, handle } = body;
  if (typeof kind !== 'string' || !INVITE_KINDS.has(kind)) return null;
  if (kind === 'add-device') {
    const slug = typeof handle === 'string' ? handle.trim() : '';
    return isHandle(slug) ? { kind, displayName: '', handle: slug } : null;
  }
  const suggested = typeof displayName === 'string' && displayName.trim() !== '' ? nameOf(displayName) : '';
  return suggested === null ? null : { kind: 'correspond', displayName: suggested, handle: '' };
}

/** The name and handle someone new chose for their account, or null when either won't do. */
function parseProfile(body: unknown): NewAccountProfile | null {
  if (!isRecord(body)) return null;
  const displayName = nameOf(body['displayName']);
  const handle = typeof body['handle'] === 'string' ? body['handle'].trim().toLowerCase() : '';
  return displayName === null || !isHandle(handle) ? null : { displayName, handle };
}

/** The account an add-device invite adds a passkey to: the caller's own, or anyone's when the caller is the owner. */
async function deviceTarget(call: Signed, handle: string): Promise<AccountRow | null> {
  if (handle === call.me.handle) return call.me;
  if (!isOwner(call.env, call.me)) return null;
  return accountByHandle(call.db, handle);
}

async function handleCreateInvite(call: Signed): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const input = parseInviteInput(await parseJson(call.request));
  if (input === null) return failure(HTTP_BAD_REQUEST, 'invalid-invite', call.cors);

  let target: AccountRow | null = null;
  if (input.kind === 'add-device') {
    target = await deviceTarget(call, input.handle);
    if (target === null) return notFound(call.cors);
  } else if (!canInvite(call.env, call.me)) {
    return failure(HTTP_FORBIDDEN, 'invites-closed', call.cors);
  }

  const token = randomHex(TOKEN_BYTES);
  const expiresAt = isoAfter(call.nowIso, INVITE_DAYS * MS_PER_DAY);
  const invite: InviteRow = {
    token_hash: await sha256Hex(token),
    kind: input.kind,
    created_by: call.me.id,
    display_name: input.displayName,
    handle: input.handle,
    target_account: target?.id ?? null,
    expires_at: expiresAt,
    used_at: null,
  };
  await insertInvite(call.db, invite, call.nowIso);
  const response: InviteCreateResponse = { token, expiresAt };
  return json(response, call.cors);
}

interface OpenedInvite {
  readonly invite: InviteRow;
  readonly from: AccountRow;
}

async function openedInvite(call: Call, token: string): Promise<OpenedInvite | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const invite = await openInvite(call.db, await sha256Hex(token), call.nowIso);
  const from = invite === null ? null : await accountById(call.db, invite.created_by);
  return invite === null || from === null ? null : { invite, from };
}

async function handleInvitePreview(call: Call, token: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const opened = await openedInvite(call, token);
  if (opened === null) return notFound(call.cors);
  const { invite, from } = opened;
  const response: InvitePreviewResponse = {
    kind: invite.kind,
    from: personOf(from),
    displayName: invite.display_name,
    handle: invite.handle,
    expiresAt: invite.expires_at,
  };
  return json(response, call.cors);
}

/**
 * The account a passkey invite registers for: the add-device target, or for a `correspond` invite a
 * new account (not yet stored) under the name and handle its newcomer chose.
 */
async function inviteAccount(
  call: Call,
  invite: InviteRow,
  profile: NewAccountProfile | null,
): Promise<{ account: AccountRow; isNew: boolean } | null> {
  if (invite.kind === 'add-device') {
    const account = invite.target_account === null ? null : await accountById(call.db, invite.target_account);
    return account === null ? null : { account, isNew: false };
  }
  if (invite.kind !== 'correspond' || profile === null) return null;
  // The id is derived from the invite so the options and the redeem agree on it without storing a row.
  const id = (await sha256Hex(`account:${invite.token_hash}`)).slice(0, 32);
  return {
    account: { id, handle: profile.handle, display_name: profile.displayName, github_login: null, google_sub: null, ink: null },
    isNew: true,
  };
}

/**
 * What a registration challenge is bound to: the invite, and for a new account the name and handle
 * chosen with it, so the redeem can't swap them for others the options never saw.
 */
function inviteSubject(tokenHash: string, profile: NewAccountProfile | null): string {
  return profile === null ? tokenHash : JSON.stringify({ invite: tokenHash, ...profile });
}

function subjectProfile(subject: string | null, tokenHash: string): { matches: boolean; profile: NewAccountProfile | null } {
  if (subject === tokenHash) return { matches: true, profile: null };
  try {
    const parsed: unknown = JSON.parse(subject ?? '');
    const profile = parseProfile(parsed);
    return { matches: isRecord(parsed) && parsed['invite'] === tokenHash && profile !== null, profile };
  } catch {
    return { matches: false, profile: null };
  }
}

async function handleInviteRegisterOptions(call: Call, token: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const opened = await openedInvite(call, token);
  if (opened === null) return notFound(call.cors);
  // A `correspond` invite makes a new account here, under the name and handle its newcomer chose.
  const profile = opened.invite.kind === 'correspond' ? parseProfile(await parseJson(call.request)) : null;
  if (opened.invite.kind === 'correspond' && profile === null) return failure(HTTP_BAD_REQUEST, 'invalid-profile', call.cors);
  if (profile !== null && (await accountByHandle(call.db, profile.handle)) !== null) {
    return failure(HTTP_CONFLICT, 'handle-taken', call.cors);
  }
  const target = await inviteAccount(call, opened.invite, profile);
  if (target === null) return notFound(call.cors);

  const existing = target.isNew ? [] : (await passkeysOf(call.db, target.account.id)).map((row) => row.credential_id);
  const ceremony = await call.deps.passkeys.registrationOptions(
    relyingOf(call.request),
    { id: target.account.id, name: target.account.handle, displayName: target.account.display_name },
    existing,
  );
  const challengeId = await newChallenge(call, ceremony.challenge, CHALLENGE_INVITE, inviteSubject(opened.invite.token_hash, profile));
  const response: PasskeyOptionsResponse = { challengeId, options: ceremony.options };
  return json(response, call.cors);
}

/**
 * A `correspond` invite opened by someone signed in: they accept as themselves, so it never makes a
 * second account. Two people who already write to each other just use it up and go to their letters.
 */
async function redeemCorrespond(call: Call, opened: OpenedInvite): Promise<Response> {
  const me = await sessionOf(call);
  if (me === null) return failure(HTTP_UNAUTHORIZED, 'signed-out', call.cors);
  if (me.id === opened.from.id) return failure(HTTP_CONFLICT, 'own-invite', call.cors);
  if (!(await claimInvite(call.db, opened.invite.token_hash, call.nowIso))) return notFound(call.cors);
  if ((await pairWith(call.db, me.id, opened.from.handle)) === null) {
    await insertPairStatement(call.db, crypto.randomUUID(), me.id, opened.from.id, call.nowIso).run();
  }
  const response: InviteRedeemResponse = { session: null, with: personOf(opened.from) };
  return json(response, call.cors);
}

async function redeemWithPasskey(call: Call, opened: OpenedInvite, answer: CeremonyAnswer): Promise<Response> {
  const { invite, from } = opened;
  const challenge = await takeChallenge(call.db, answer.challengeId, CHALLENGE_INVITE, call.nowIso);
  const bound = subjectProfile(challenge?.subject ?? null, invite.token_hash);
  const target = bound.matches ? await inviteAccount(call, invite, bound.profile) : null;
  if (challenge === null || target === null) {
    return failure(HTTP_UNAUTHORIZED, 'passkey-rejected', call.cors);
  }
  if (target.isNew && (await accountByHandle(call.db, target.account.handle)) !== null) {
    return failure(HTTP_CONFLICT, 'handle-taken', call.cors);
  }
  const passkey = await call.deps.passkeys.verifyRegistration(relyingOf(call.request), challenge.challenge, answer.response);
  if (passkey === null) return failure(HTTP_UNAUTHORIZED, 'passkey-rejected', call.cors);

  if (!(await claimInvite(call.db, invite.token_hash, call.nowIso))) return notFound(call.cors);
  const statements = [
    ...(target.isNew ? [insertAccountStatement(call.db, target.account, call.nowIso)] : []),
    insertPasskeyStatement(
      call.db,
      {
        credential_id: passkey.credentialId,
        account_id: target.account.id,
        public_key: passkey.publicKey,
        counter: passkey.counter,
        transports: JSON.stringify(passkey.transports),
      },
      call.nowIso,
    ),
    ...(target.isNew ? [insertPairStatement(call.db, crypto.randomUUID(), target.account.id, from.id, call.nowIso)] : []),
  ];
  try {
    await call.db.batch(statements);
  } catch {
    await releaseInvite(call.db, invite.token_hash);
    return failure(HTTP_CONFLICT, 'redeem-failed', call.cors);
  }
  const response: InviteRedeemResponse = {
    session: await issueSession(call, target.account),
    with: target.isNew ? personOf(from) : null,
  };
  return json(response, call.cors);
}

/**
 * A `correspond` invite opened with Google. A Google account that already opens letters accepts as
 * that account, so Google never makes anyone a second account; otherwise a new account is made under
 * the name and handle chosen, opened with Google from then on.
 */
async function redeemWithGoogle(call: Call, opened: OpenedInvite, body: Record<string, unknown>): Promise<Response> {
  const { invite, from } = opened;
  if (invite.kind !== 'correspond') return failure(HTTP_BAD_REQUEST, 'invalid-request', call.cors);
  const sub = await googleSubOf(call, body['google']);
  if (sub === null) return failure(HTTP_UNAUTHORIZED, 'google-rejected', call.cors);

  const existing = await accountByGoogle(call.db, sub);
  if (existing !== null) {
    if (existing.id === from.id) return failure(HTTP_CONFLICT, 'own-invite', call.cors);
    if (!(await claimInvite(call.db, invite.token_hash, call.nowIso))) return notFound(call.cors);
    if ((await pairWith(call.db, existing.id, from.handle)) === null) {
      await insertPairStatement(call.db, crypto.randomUUID(), existing.id, from.id, call.nowIso).run();
    }
    const response: InviteRedeemResponse = { session: await issueSession(call, existing), with: personOf(from) };
    return json(response, call.cors);
  }

  const profile = parseProfile(body);
  if (profile === null) return failure(HTTP_BAD_REQUEST, 'invalid-profile', call.cors);
  if ((await accountByHandle(call.db, profile.handle)) !== null) return failure(HTTP_CONFLICT, 'handle-taken', call.cors);
  if (!(await claimInvite(call.db, invite.token_hash, call.nowIso))) return notFound(call.cors);
  const account: AccountRow = {
    id: crypto.randomUUID(),
    handle: profile.handle,
    display_name: profile.displayName,
    github_login: null,
    google_sub: sub,
    ink: null,
  };
  try {
    await call.db.batch([
      insertAccountStatement(call.db, account, call.nowIso),
      insertPairStatement(call.db, crypto.randomUUID(), account.id, from.id, call.nowIso),
    ]);
  } catch {
    await releaseInvite(call.db, invite.token_hash);
    return failure(HTTP_CONFLICT, 'redeem-failed', call.cors);
  }
  const response: InviteRedeemResponse = { session: await issueSession(call, account), with: personOf(from) };
  return json(response, call.cors);
}

async function handleInviteRedeem(call: Call, token: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_AUTH);
  if (refusal !== null) return refusal;
  const opened = await openedInvite(call, token);
  if (opened === null) return notFound(call.cors);
  const body = await parseJson(call.request);
  if (isRecord(body) && 'google' in body) return redeemWithGoogle(call, opened, body);
  // Signed in, a `correspond` invite is accepted with no ceremony; signed out, it carries a new passkey.
  if (opened.invite.kind === 'correspond' && !(isRecord(body) && 'challengeId' in body)) return redeemCorrespond(call, opened);
  const answer = parseCeremonyAnswer(body);
  if (answer === null) return failure(HTTP_BAD_REQUEST, 'invalid-request', call.cors);
  return redeemWithPasskey(call, opened, answer);
}

// ---- correspondence ----

async function handleCorrespondences(call: Signed): Promise<Response> {
  const rows = await listCorrespondences(call.db, call.me.id);
  const response: CorrespondencesResponse = {
    correspondences: rows.map((row) => ({
      with: { handle: row.other_handle, displayName: row.other_name, ink: inkOf(row.other_ink) },
      lastSentAt: row.last_sent_at,
      sentCount: row.sent_count,
      unreadCount: row.unread_count,
      envelope: isLetterEnvelope(row.envelope) ? row.envelope : null,
    })),
  };
  return json(response, call.cors);
}

/** `{ envelope }` chooses the envelope the caller keeps this person's letters in; only the caller sees it. */
async function handleSetEnvelope(call: Signed, handle: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const pair = await pairWith(call.db, call.me.id, handle);
  if (pair === null) return notFound(call.cors);
  const body = await parseJson(call.request);
  const envelope = isRecord(body) ? body['envelope'] : undefined;
  if (envelope !== null && !isLetterEnvelope(envelope)) return failure(HTTP_BAD_REQUEST, 'invalid-envelope', call.cors);
  await setEnvelope(call.db, pair.id, call.me.id, envelope);
  return noContent(call.cors);
}

interface Author {
  readonly handle: string;
  readonly ink: string | null;
}

async function toLetter(call: Signed, row: LetterRow, authors: ReadonlyMap<string, Author>): Promise<Letter> {
  const text = await openLetter(call.key, row.sealed);
  const author = authors.get(row.author_id);
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    author: author?.handle ?? '',
    title: text.title,
    body: text.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sentAt: row.sent_at,
    readAt: row.read_at,
    // A sent letter keeps the ink it was sealed in; a draft is still in its author's hand.
    ink: inkOf(row.status === 'sent' ? row.ink : (author?.ink ?? null)),
    writtenOn: row.written_on,
    timeZone: text.timeZone ?? null,
  };
}

async function authorsOf(call: Signed, row: LetterRow): Promise<Map<string, Author>> {
  const authors = new Map<string, Author>([[call.me.id, call.me]]);
  if (row.author_id !== call.me.id) {
    const author = await accountById(call.db, row.author_id);
    if (author !== null) authors.set(author.id, author);
  }
  return authors;
}

async function handleThread(call: Signed, handle: string): Promise<Response> {
  const pair = await pairWith(call.db, call.me.id, handle);
  if (pair === null) return notFound(call.cors);
  const authors = new Map<string, Author>([
    [call.me.id, call.me],
    [pair.other_id, { handle: pair.other_handle, ink: pair.other_ink }],
  ]);
  const rows = await threadLetters(call.db, pair.id, call.me.id);
  const response: ThreadResponse = {
    with: { handle: pair.other_handle, displayName: pair.other_name, ink: inkOf(pair.other_ink) },
    me: personOf(call.me),
    letters: await Promise.all(rows.map((row) => toLetter(call, row, authors))),
  };
  return json(response, call.cors);
}

function parseDraft(body: unknown): DraftInput | null {
  if (!isRecord(body)) return null;
  const { title, body: text } = body;
  if (typeof title !== 'string' || title.length > MAX_TITLE_CHARS) return null;
  if (typeof text !== 'string' || text.length > MAX_BODY_CHARS) return null;
  return { title, body: text };
}

async function letterResponse(call: Signed, id: string): Promise<Response> {
  const row = await visibleLetter(call.db, id, call.me.id);
  if (row === null) return notFound(call.cors);
  const response: LetterResponse = { letter: await toLetter(call, row, await authorsOf(call, row)) };
  return json(response, call.cors);
}

async function handleCreateDraft(call: Signed, handle: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const pair = await pairWith(call.db, call.me.id, handle);
  if (pair === null) return notFound(call.cors);
  const draft = parseDraft(await parseJson(call.request));
  if (draft === null) return failure(HTTP_BAD_REQUEST, 'invalid-letter', call.cors);
  const id = crypto.randomUUID();
  await insertDraft(call.db, id, pair.id, call.me.id, await sealLetter(call.key, draft), call.nowIso);
  return letterResponse(call, id);
}

async function handleUpdateDraft(call: Signed, id: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const draft = parseDraft(await parseJson(call.request));
  if (draft === null) return failure(HTTP_BAD_REQUEST, 'invalid-letter', call.cors);
  const sealed = await sealLetter(call.key, draft);
  if (!(await updateDraft(call.db, id, call.me.id, sealed, call.nowIso))) return notFound(call.cors);
  return letterResponse(call, id);
}

async function handleDeleteDraft(call: Signed, id: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  if (!(await deleteDraft(call.db, id, call.me.id))) return notFound(call.cors);
  return noContent(call.cors);
}

/** Null when every cited quote is a passage of the letter it names; else the 422 naming the first that is not. */
async function quoteRefusal(call: Signed, draft: LetterRow, body: string): Promise<Response | null> {
  const keyOf = (slug: string) => nameKeyOf(call.key, draft.correspondence_id, slug);
  const cited = await sentLettersNamed(call.db, draft.correspondence_id, await Promise.all(citedSlugs(body).map(keyOf)));
  const sources = new Map<string, string>();
  for (const row of cited) {
    if (row.name_key !== null) sources.set(row.name_key, (await openLetter(call.key, row.sealed)).body);
  }
  for (const quote of quotesOf(body)) {
    if (quote.source === null) continue;
    const source = sources.get(await keyOf(letterSlug(quote.source)));
    if (source === undefined || !isPassageOf(quote.text, source)) {
      return json({ error: 'bad-quote', name: quote.source }, call.cors, HTTP_UNPROCESSABLE);
    }
  }
  return null;
}

/** Sends racing for one dated name move on to the next number; this many in a row means try again later. */
const MAX_DATED_TRIES = 20;
/** Longer than any IANA name; a longer string isn't handed to Intl at all. */
const MAX_TIME_ZONE_LENGTH = 64;

/**
 * The writer's time zone, as the page reports it: an IANA name Intl knows, in its canonical
 * spelling; UTC when the page sends none; else null. A bare offset ("+05:00") is refused: Intl takes
 * those up to ±23:59, and a real zone keeps the writer's today within UTC-12..UTC+14 of the Worker's.
 */
function zoneOfWriting(body: unknown): string | null {
  const asked = isRecord(body) ? body['timeZone'] : undefined;
  if (asked === undefined) return 'UTC';
  if (typeof asked !== 'string' || asked === '' || asked.length > MAX_TIME_ZONE_LENGTH) return null;
  try {
    const zone = new Intl.DateTimeFormat('en-US', { timeZone: asked }).resolvedOptions().timeZone;
    return /^[+-]/.test(zone) ? null : zone;
  } catch {
    return null;
  }
}

/** The date (YYYY-MM-DD) it is at `iso` in `timeZone`, by the Worker's clock, never the page's. */
function dateIn(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(
    new Date(iso),
  );
  const part = (type: string) => parts.find((each) => each.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * Sends a letter that has no name under its dated name: the pair's next number for that date.
 * The number is taken at send, and the UNIQUE name_key index is the real guard: a send that loses
 * a race for a number moves on to the next.
 */
async function sendDated(
  call: Signed,
  draft: LetterRow,
  body: string,
  sealedIn: { ink: string; writtenOn: string; timeZone: string },
): Promise<SendOutcome> {
  const first = (await lettersWrittenOn(call.db, draft.correspondence_id, sealedIn.writtenOn)) + 1;
  for (let nth = first; nth < first + MAX_DATED_TRIES; nth += 1) {
    const name = datedName(sealedIn.writtenOn, nth);
    const nameKey = await nameKeyOf(call.key, draft.correspondence_id, letterSlug(name));
    if (await nameTaken(call.db, draft.correspondence_id, nameKey)) continue;
    const sealed = await sealLetter(call.key, { title: name, body, timeZone: sealedIn.timeZone });
    const outcome = await sendDraft(
      call.db,
      draft.id,
      call.me.id,
      { nameKey, ink: sealedIn.ink, writtenOn: sealedIn.writtenOn, sealed },
      call.nowIso,
    );
    if (outcome !== 'name-taken') return outcome;
  }
  return 'name-taken';
}

/**
 * Sends a draft. A name is optional: a name it has must be free in the pair (`name-taken` 409) and
 * not in the dated form; without one it is given its dated name. It also needs a body, a real
 * `timeZone`, and quotes that are real passages of the letters they name. The day it was written is
 * the Worker's own time in that zone, and the zone is sealed in with the letter to head it.
 */
async function handleSend(call: Signed, id: string): Promise<Response> {
  const refusal = await limit(call, call.env.LETTERS_WRITES);
  if (refusal !== null) return refusal;
  const draft = await visibleLetter(call.db, id, call.me.id);
  if (draft === null || draft.status !== 'draft' || draft.author_id !== call.me.id) return notFound(call.cors);
  const text = await openLetter(call.key, draft.sealed);
  const nameProblem = letterNameProblem(text.title);
  if (nameProblem !== null) return failure(HTTP_UNPROCESSABLE, nameProblem, call.cors);
  if (text.body.trim() === '') return failure(HTTP_UNPROCESSABLE, 'empty-letter', call.cors);
  const timeZone = zoneOfWriting(await parseJson(call.request));
  if (timeZone === null) return failure(HTTP_UNPROCESSABLE, 'bad-time-zone', call.cors);
  const writtenOn = dateIn(call.nowIso, timeZone);
  const name = text.title.trim();
  const nameKey = name === '' ? null : await nameKeyOf(call.key, draft.correspondence_id, letterSlug(name));
  if (nameKey !== null && (await nameTaken(call.db, draft.correspondence_id, nameKey))) {
    return failure(HTTP_CONFLICT, 'name-taken', call.cors);
  }
  const badQuote = await quoteRefusal(call, draft, text.body);
  if (badQuote !== null) return badQuote;
  // Sealed in the ink the sender writes in with this person now, picked or chosen, so it never changes later.
  const pair = await pairById(call.db, draft.correspondence_id, call.me.id);
  if (pair === null) return notFound(call.cors);
  const ink = pairInks(
    { handle: call.me.handle, ink: inkOf(call.me.ink) },
    { handle: pair.other_handle, ink: inkOf(pair.other_ink) },
  ).me;
  const outcome =
    nameKey === null
      ? await sendDated(call, draft, text.body, { ink, writtenOn, timeZone })
      : await sendDraft(
          call.db,
          id,
          call.me.id,
          { nameKey, ink, writtenOn, sealed: await sealLetter(call.key, { title: text.title, body: text.body, timeZone }) },
          call.nowIso,
        );
  if (outcome === 'name-taken') return failure(HTTP_CONFLICT, nameKey === null ? 'try-again' : 'name-taken', call.cors);
  if (outcome === 'not-found') return notFound(call.cors);
  scheduleBackup(call);
  return letterResponse(call, id);
}

async function handleRead(call: Signed, id: string): Promise<Response> {
  const row = await visibleLetter(call.db, id, call.me.id);
  if (row === null) return notFound(call.cors);
  await markRead(call.db, id, call.me.id, call.nowIso);
  return noContent(call.cors);
}

// ---- routing ----

interface Route {
  readonly pattern: RegExp;
  readonly methods: Partial<Record<string, Handler>>;
}

const ROUTES: readonly Route[] = [
  { pattern: /^session\/github$/, methods: { POST: handleGithubSession } },
  { pattern: /^session\/signout$/, methods: { POST: signed(handleSignOut) } },
  { pattern: /^me$/, methods: { GET: signed(handleMe), PUT: signed(handleSetInk) } },
  { pattern: /^me\/google$/, methods: { PUT: signed(handleSetGoogle), DELETE: signed(handleRemoveGoogle) } },
  { pattern: /^google\/options$/, methods: { POST: handleGoogleOptions } },
  { pattern: /^session\/google$/, methods: { POST: handleGoogleSession } },
  { pattern: /^passkey\/options$/, methods: { POST: handlePasskeyOptions } },
  { pattern: /^passkey\/verify$/, methods: { POST: handlePasskeyVerify } },
  { pattern: /^invites$/, methods: { POST: signed(handleCreateInvite) } },
  { pattern: /^invite\/([^/]+)$/, methods: { GET: handleInvitePreview } },
  { pattern: /^invite\/([^/]+)\/register-options$/, methods: { POST: handleInviteRegisterOptions } },
  { pattern: /^invite\/([^/]+)\/redeem$/, methods: { POST: handleInviteRedeem } },
  { pattern: /^correspondences$/, methods: { GET: signed(handleCorrespondences) } },
  { pattern: /^with\/([^/]+)$/, methods: { GET: signed(handleThread) } },
  { pattern: /^with\/([^/]+)\/drafts$/, methods: { POST: signed(handleCreateDraft) } },
  { pattern: /^with\/([^/]+)\/envelope$/, methods: { PUT: signed(handleSetEnvelope) } },
  { pattern: /^drafts\/([^/]+)$/, methods: { PUT: signed(handleUpdateDraft), DELETE: signed(handleDeleteDraft) } },
  { pattern: /^drafts\/([^/]+)\/send$/, methods: { POST: signed(handleSend) } },
  { pattern: /^letters\/([^/]+)\/read$/, methods: { POST: signed(handleRead) } },
];

function dispatch(call: Call, path: string): Promise<Response> | Response {
  for (const route of ROUTES) {
    const match = route.pattern.exec(path);
    if (match === null) continue;
    const handler = route.methods[call.request.method];
    if (handler === undefined) return failure(HTTP_METHOD_NOT_ALLOWED, 'method-not-allowed', call.cors);
    return handler(call, decodeURIComponent(match[1] ?? ''));
  }
  return notFound(call.cors);
}

export async function handle(request: Request, env: LettersEnv, deps: LettersDeps): Promise<Response> {
  const cors = gateOrigin(request, env);
  if (cors instanceof Response) return cors;
  if (request.method === 'OPTIONS') return preflight(cors, CORS_METHODS);

  const db = env.LETTERS;
  const key = env.LETTERS_KEY;
  if (db === undefined || !key) return failure(HTTP_UNAVAILABLE, 'not-configured', cors);

  const now = deps.now ?? Date.now;
  const full: Required<LettersDeps> = { ...deps, now, passkeys: deps.passkeys ?? webAuthnPasskeys };
  const call: Call = { request, env, db, key, deps: full, cors, nowIso: new Date(now()).toISOString() };
  const { pathname } = new URL(request.url);
  return dispatch(call, pathname.slice(ROUTE_PREFIX.length));
}
