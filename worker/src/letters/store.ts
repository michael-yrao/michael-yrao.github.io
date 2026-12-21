// Every SQL statement of the letters feature. Each letter query is scoped to a correspondence the
// caller belongs to, so a row of another pair is never read, only missed (404 at the handler).

export interface AccountRow {
  readonly id: string;
  readonly handle: string;
  readonly display_name: string;
  readonly github_login: string | null;
  /** Google's permanent id for the person, when they open their letters with Google. */
  readonly google_sub: string | null;
  readonly ink: string | null;
}

export interface PairRow {
  readonly id: string;
  readonly other_id: string;
  readonly other_handle: string;
  readonly other_name: string;
  readonly other_ink: string | null;
}

export interface CorrespondenceRow extends PairRow {
  readonly envelope: string | null;
  readonly last_sent_at: string | null;
  readonly sent_count: number;
  readonly unread_count: number;
}

export interface LetterRow {
  readonly id: string;
  readonly correspondence_id: string;
  readonly author_id: string;
  readonly number: number | null;
  readonly status: 'draft' | 'sent';
  readonly sealed: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly sent_at: string | null;
  readonly read_at: string | null;
  readonly ink: string | null;
  readonly name_key: string | null;
  readonly written_on: string | null;
}

export interface PasskeyRow {
  readonly credential_id: string;
  readonly account_id: string;
  readonly public_key: string;
  readonly counter: number;
  readonly transports: string;
}

export interface ChallengeRow {
  readonly id: string;
  readonly challenge: string;
  readonly purpose: string;
  readonly subject: string | null;
  readonly expires_at: string;
}

export interface InviteRow {
  readonly token_hash: string;
  // The schema also allows 'new-account', a kind no longer made: a 'correspond' invite now makes new accounts.
  readonly kind: 'add-device' | 'correspond';
  readonly created_by: string;
  readonly display_name: string;
  readonly handle: string;
  readonly target_account: string | null;
  readonly expires_at: string;
  readonly used_at: string | null;
}

const ACCOUNT_COLUMNS = 'id, handle, display_name, github_login, google_sub, ink';

/** The two ids of a pair in the order the `account_a < account_b` check wants. */
export function orderedPair(one: string, other: string): readonly [string, string] {
  return one < other ? [one, other] : [other, one];
}

// ---- accounts ----

export function accountByGithub(db: D1Database, login: string): Promise<AccountRow | null> {
  return db
    .prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE lower(github_login) = lower(?)`)
    .bind(login)
    .first<AccountRow>();
}

export function accountByGoogle(db: D1Database, sub: string): Promise<AccountRow | null> {
  return db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE google_sub = ?`).bind(sub).first<AccountRow>();
}

/** Adds Google to an account, or (null) takes it off. False when another account already uses that Google account. */
export async function setAccountGoogle(db: D1Database, accountId: string, sub: string | null): Promise<boolean> {
  try {
    await db.prepare('UPDATE accounts SET google_sub = ? WHERE id = ?').bind(sub, accountId).run();
    return true;
  } catch {
    return false; // the UNIQUE index: that Google account opens someone else's letters
  }
}

export function accountByHandle(db: D1Database, handle: string): Promise<AccountRow | null> {
  return db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE handle = ?`).bind(handle).first<AccountRow>();
}

export function accountById(db: D1Database, id: string): Promise<AccountRow | null> {
  return db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE id = ?`).bind(id).first<AccountRow>();
}

export function insertAccountStatement(
  db: D1Database,
  account: AccountRow,
  createdAt: string,
): D1PreparedStatement {
  return db
    .prepare('INSERT INTO accounts (id, handle, display_name, github_login, google_sub, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(account.id, account.handle, account.display_name, account.github_login, account.google_sub, createdAt);
}

/** The pen the account writes in from now on; letters already sent keep theirs. */
export async function updateAccountInk(db: D1Database, accountId: string, ink: string | null): Promise<void> {
  await db.prepare('UPDATE accounts SET ink = ? WHERE id = ?').bind(ink, accountId).run();
}

// ---- sessions ----

export async function insertSession(
  db: D1Database,
  tokenHash: string,
  accountId: string,
  createdAt: string,
  expiresAt: string,
): Promise<void> {
  await db
    .prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, accountId, createdAt, expiresAt)
    .run();
}

/** The account a live session belongs to; an expired session reads as none. */
export function sessionAccount(db: D1Database, tokenHash: string, nowIso: string): Promise<AccountRow | null> {
  return db
    .prepare(
      `SELECT a.id, a.handle, a.display_name, a.github_login, a.google_sub, a.ink FROM sessions s
       JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(tokenHash, nowIso)
    .first<AccountRow>();
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function deleteSessionsOf(db: D1Database, accountId: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(accountId).run();
}

// ---- correspondences ----

/** The pair between `meId` and the account with `handle`, or null when there is none. */
export function pairWith(db: D1Database, meId: string, handle: string): Promise<PairRow | null> {
  return db
    .prepare(
      `SELECT c.id, o.id AS other_id, o.handle AS other_handle, o.display_name AS other_name, o.ink AS other_ink
       FROM correspondences c
       JOIN accounts o ON o.id = CASE WHEN c.account_a = ?1 THEN c.account_b ELSE c.account_a END
       WHERE (c.account_a = ?1 OR c.account_b = ?1) AND o.handle = ?2`,
    )
    .bind(meId, handle)
    .first<PairRow>();
}

/** The pair with this id, seen from `meId`'s side; null when `meId` isn't in it. */
export function pairById(db: D1Database, correspondenceId: string, meId: string): Promise<PairRow | null> {
  return db
    .prepare(
      `SELECT c.id, o.id AS other_id, o.handle AS other_handle, o.display_name AS other_name, o.ink AS other_ink
       FROM correspondences c
       JOIN accounts o ON o.id = CASE WHEN c.account_a = ?1 THEN c.account_b ELSE c.account_a END
       WHERE (c.account_a = ?1 OR c.account_b = ?1) AND c.id = ?2`,
    )
    .bind(meId, correspondenceId)
    .first<PairRow>();
}

export async function listCorrespondences(db: D1Database, meId: string): Promise<CorrespondenceRow[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, o.id AS other_id, o.handle AS other_handle, o.display_name AS other_name, o.ink AS other_ink,
         (SELECT e.style FROM envelopes e WHERE e.correspondence_id = c.id AND e.account_id = ?1) AS envelope,
         (SELECT max(l.sent_at) FROM letters l WHERE l.correspondence_id = c.id AND l.status = 'sent') AS last_sent_at,
         (SELECT count(*) FROM letters l WHERE l.correspondence_id = c.id AND l.status = 'sent') AS sent_count,
         (SELECT count(*) FROM letters l WHERE l.correspondence_id = c.id AND l.status = 'sent'
            AND l.author_id <> ?1 AND l.read_at IS NULL) AS unread_count
       FROM correspondences c
       JOIN accounts o ON o.id = CASE WHEN c.account_a = ?1 THEN c.account_b ELSE c.account_a END
       WHERE c.account_a = ?1 OR c.account_b = ?1
       ORDER BY last_sent_at IS NULL, last_sent_at DESC, o.display_name`,
    )
    .bind(meId)
    .all<CorrespondenceRow>();
  return results;
}

/** Idempotent: a pair that exists already is left as it is. */
export function insertPairStatement(
  db: D1Database,
  id: string,
  one: string,
  other: string,
  createdAt: string,
): D1PreparedStatement {
  const [a, b] = orderedPair(one, other);
  return db
    .prepare('INSERT OR IGNORE INTO correspondences (id, account_a, account_b, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, a, b, createdAt);
}

/** The caller's envelope for one pair (null clears it). The caller's membership is checked by the handler. */
export async function setEnvelope(
  db: D1Database,
  correspondenceId: string,
  accountId: string,
  style: string | null,
): Promise<void> {
  const statement =
    style === null
      ? db.prepare('DELETE FROM envelopes WHERE correspondence_id = ? AND account_id = ?').bind(correspondenceId, accountId)
      : db
          .prepare(
            `INSERT INTO envelopes (correspondence_id, account_id, style) VALUES (?, ?, ?)
             ON CONFLICT (correspondence_id, account_id) DO UPDATE SET style = excluded.style`,
          )
          .bind(correspondenceId, accountId, style);
  await statement.run();
}

// ---- letters ----

/** The pair's sent letters plus the caller's own drafts, oldest first, drafts last. */
export async function threadLetters(db: D1Database, correspondenceId: string, meId: string): Promise<LetterRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM letters WHERE correspondence_id = ?1 AND (status = 'sent' OR author_id = ?2)
       ORDER BY number IS NULL, number, created_at`,
    )
    .bind(correspondenceId, meId)
    .all<LetterRow>();
  return results;
}

/** A letter the caller may see: one of their pair's sent letters, or their own draft. */
export function visibleLetter(db: D1Database, id: string, meId: string): Promise<LetterRow | null> {
  return db
    .prepare(
      `SELECT l.* FROM letters l JOIN correspondences c ON c.id = l.correspondence_id
       WHERE l.id = ?1 AND (c.account_a = ?2 OR c.account_b = ?2) AND (l.status = 'sent' OR l.author_id = ?2)`,
    )
    .bind(id, meId)
    .first<LetterRow>();
}

export async function insertDraft(
  db: D1Database,
  id: string,
  correspondenceId: string,
  authorId: string,
  sealed: string,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO letters (id, correspondence_id, author_id, number, status, sealed, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 'draft', ?, ?, ?)`,
    )
    .bind(id, correspondenceId, authorId, sealed, nowIso, nowIso)
    .run();
}

/** True when the caller's draft was found and rewritten. */
export async function updateDraft(
  db: D1Database,
  id: string,
  authorId: string,
  sealed: string,
  nowIso: string,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE letters SET sealed = ?, updated_at = ? WHERE id = ? AND author_id = ? AND status = 'draft'`)
    .bind(sealed, nowIso, id, authorId)
    .run();
  return result.meta.changes > 0;
}

export async function deleteDraft(db: D1Database, id: string, authorId: string): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM letters WHERE id = ? AND author_id = ? AND status = 'draft'`)
    .bind(id, authorId)
    .run();
  return result.meta.changes > 0;
}

export type SendOutcome = 'sent' | 'not-found' | 'name-taken';

/**
 * Sends the caller's draft. In the one statement: the pair's next number (two sends can never share
 * one; the UNIQUE constraint backs this up), the ink it is sealed in, and the name key, whose UNIQUE
 * index refuses a second letter of the same name in the pair even when two sends race.
 */
export async function sendDraft(
  db: D1Database,
  id: string,
  authorId: string,
  sealedIn: { nameKey: string; ink: string; writtenOn: string; sealed: string },
  nowIso: string,
): Promise<SendOutcome> {
  try {
    const result = await db
      .prepare(
        `UPDATE letters SET status = 'sent', sent_at = ?1, updated_at = ?1, name_key = ?4, ink = ?5,
           written_on = ?6, sealed = ?7,
           number = (SELECT coalesce(max(number), 0) + 1 FROM letters peer WHERE peer.correspondence_id = letters.correspondence_id)
         WHERE id = ?2 AND author_id = ?3 AND status = 'draft'`,
      )
      .bind(nowIso, id, authorId, sealedIn.nameKey, sealedIn.ink, sealedIn.writtenOn, sealedIn.sealed)
      .run();
    return result.meta.changes > 0 ? 'sent' : 'not-found';
  } catch (error) {
    if (/UNIQUE constraint failed:[^\n]*\bname_key\b/.test(String(error))) return 'name-taken';
    throw error;
  }
}

/** How many letters the pair has sent that were written on this date (by their writers' calendars). */
export async function lettersWrittenOn(db: D1Database, correspondenceId: string, writtenOn: string): Promise<number> {
  const row = await db
    .prepare(`SELECT count(*) AS count FROM letters WHERE correspondence_id = ? AND written_on = ? AND status = 'sent'`)
    .bind(correspondenceId, writtenOn)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** True when the pair already has a sent letter with this name key. */
export async function nameTaken(db: D1Database, correspondenceId: string, nameKey: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS taken FROM letters WHERE correspondence_id = ? AND name_key = ? AND status = 'sent'`)
    .bind(correspondenceId, nameKey)
    .first<{ taken: number }>();
  return row !== null;
}

/** Marks a letter read by its recipient; the author and a second read change nothing. */
export async function markRead(db: D1Database, id: string, meId: string, nowIso: string): Promise<void> {
  await db
    .prepare(
      `UPDATE letters SET read_at = ?1 WHERE id = ?2 AND status = 'sent' AND author_id <> ?3 AND read_at IS NULL
         AND correspondence_id IN (SELECT id FROM correspondences WHERE account_a = ?3 OR account_b = ?3)`,
    )
    .bind(nowIso, id, meId)
    .run();
}

/** The pair's sent letters with the given name keys: found by index, without opening any letter. */
export async function sentLettersNamed(
  db: D1Database,
  correspondenceId: string,
  nameKeys: readonly string[],
): Promise<LetterRow[]> {
  if (nameKeys.length === 0) return [];
  const marks = nameKeys.map(() => '?').join(', ');
  const { results } = await db
    .prepare(`SELECT * FROM letters WHERE correspondence_id = ? AND status = 'sent' AND name_key IN (${marks})`)
    .bind(correspondenceId, ...nameKeys)
    .all<LetterRow>();
  return results;
}

/** Every row the backup keeps (secrets such as session hashes are left out). */
export async function backupRows(db: D1Database): Promise<Record<string, unknown[]>> {
  const tables = ['accounts', 'passkeys', 'correspondences', 'envelopes', 'letters'] as const;
  const results = await db.batch(tables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)));
  return Object.fromEntries(tables.map((table, index) => [table, results[index]?.results ?? []]));
}

// ---- passkeys ----

export function passkeyById(db: D1Database, credentialId: string): Promise<PasskeyRow | null> {
  return db
    .prepare('SELECT credential_id, account_id, public_key, counter, transports FROM passkeys WHERE credential_id = ?')
    .bind(credentialId)
    .first<PasskeyRow>();
}

export async function passkeysOf(db: D1Database, accountId: string): Promise<PasskeyRow[]> {
  const { results } = await db
    .prepare('SELECT credential_id, account_id, public_key, counter, transports FROM passkeys WHERE account_id = ?')
    .bind(accountId)
    .all<PasskeyRow>();
  return results;
}

export function insertPasskeyStatement(db: D1Database, passkey: PasskeyRow, createdAt: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO passkeys (credential_id, account_id, public_key, counter, transports, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(passkey.credential_id, passkey.account_id, passkey.public_key, passkey.counter, passkey.transports, createdAt);
}

export async function touchPasskey(db: D1Database, credentialId: string, counter: number, nowIso: string): Promise<void> {
  await db
    .prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE credential_id = ?')
    .bind(counter, nowIso, credentialId)
    .run();
}

// ---- challenges ----

export async function insertChallenge(db: D1Database, row: ChallengeRow): Promise<void> {
  await db
    .prepare('INSERT INTO challenges (id, challenge, purpose, subject, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(row.id, row.challenge, row.purpose, row.subject, row.expires_at)
    .run();
}

/** Single use: the challenge is deleted as it is read, and an expired or wrong-purpose one reads as none. */
export async function takeChallenge(
  db: D1Database,
  id: string,
  purpose: string,
  nowIso: string,
): Promise<ChallengeRow | null> {
  const row = await db
    .prepare('DELETE FROM challenges WHERE id = ? RETURNING id, challenge, purpose, subject, expires_at')
    .bind(id)
    .first<ChallengeRow>();
  if (row === null || row.purpose !== purpose || row.expires_at <= nowIso) return null;
  return row;
}

export async function deleteExpiredChallenges(db: D1Database, nowIso: string): Promise<void> {
  await db.prepare('DELETE FROM challenges WHERE expires_at <= ?').bind(nowIso).run();
}

// ---- invites ----

export async function insertInvite(db: D1Database, invite: InviteRow, createdAt: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO invites (token_hash, kind, created_by, display_name, handle, target_account, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      invite.token_hash,
      invite.kind,
      invite.created_by,
      invite.display_name,
      invite.handle,
      invite.target_account,
      createdAt,
      invite.expires_at,
    )
    .run();
}

/** An unused, unexpired invite. */
export function openInvite(db: D1Database, tokenHash: string, nowIso: string): Promise<InviteRow | null> {
  return db
    .prepare(
      `SELECT token_hash, kind, created_by, display_name, handle, target_account, expires_at, used_at
       FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
    )
    .bind(tokenHash, nowIso)
    .first<InviteRow>();
}

/** Claims the invite for one redeemer: true only for the call that flipped `used_at`. */
export async function claimInvite(db: D1Database, tokenHash: string, nowIso: string): Promise<boolean> {
  const result = await db
    .prepare('UPDATE invites SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(nowIso, tokenHash, nowIso)
    .run();
  return result.meta.changes > 0;
}

/** Gives a claimed invite back after the redemption that claimed it failed. */
export async function releaseInvite(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('UPDATE invites SET used_at = NULL WHERE token_hash = ?').bind(tokenHash).run();
}
