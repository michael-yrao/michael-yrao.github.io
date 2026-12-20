// Pushes an encrypted snapshot file to a private GitHub repo, skipping the write when the plaintext
// has not changed since the last push. Shared by the diary and letters backups.
import { putFile, readFileWithSha, type FetchImpl, type FileTarget } from '../github/write-file';
import { encryptPayload } from './aes-gcm';

const BACKUP_BRANCH = 'main';
const NO_CORS = {};

export interface BackupRecord {
  hash: string;
  at: string;
}

export interface SnapshotTarget {
  /** Names the backup in log lines, e.g. `diary`. */
  readonly label: string;
  /** The KV key holding the last pushed `BackupRecord`. */
  readonly recordKey: string;
  readonly path: string;
  readonly kv: KVNamespace;
  readonly key: string | undefined;
  readonly token: string | undefined;
  readonly repo: string | undefined;
  /** The setting names to report when one is missing. */
  readonly settingNames: string;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fileTarget(repo: string | undefined, path: string): FileTarget | null {
  const [owner, name, ...rest] = (repo ?? '').split('/');
  if (!owner || !name || rest.length > 0) return null;
  return { owner, repo: name, branch: BACKUP_BRANCH, path };
}

/** Logs and returns on every failure; the record moves only after a successful write. */
export async function pushEncryptedSnapshot(
  snapshot: SnapshotTarget,
  plaintext: string,
  fetchImpl: FetchImpl,
  now: () => number,
): Promise<void> {
  const { label, kv, recordKey, path, key, token } = snapshot;
  const hash = await sha256Hex(plaintext);
  const previous = await kv.get<BackupRecord>(recordKey, 'json');
  if (previous?.hash === hash) return;

  const target = fileTarget(snapshot.repo, path);
  if (!key || !token || target === null) {
    console.error(`${label} backup skipped: ${snapshot.settingNames} is missing`);
    return;
  }

  const at = new Date(now()).toISOString();
  const content = await encryptPayload(key, plaintext);
  const existing = await readFileWithSha(fetchImpl, token, target, NO_CORS);
  if (existing.kind === 'refused') {
    console.error(`${label} backup failed reading ${path}: ${existing.response.status}`);
    return;
  }
  const sha = existing.kind === 'found' ? existing.sha : undefined;
  const put = await putFile(fetchImpl, token, target, { message: `backup ${at}`, content }, sha, NO_CORS);
  if (put.kind !== 'written') {
    console.error(`${label} backup failed writing ${path}: ${put.kind}`);
    return;
  }
  const record: BackupRecord = { hash, at };
  await kv.put(recordKey, JSON.stringify(record));
}
