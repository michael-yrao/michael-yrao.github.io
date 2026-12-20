// The letters backup: the D1 rows (letters still sealed under LETTERS_KEY) as one JSON snapshot,
// encrypted again under LETTERS_BACKUP_KEY and pushed to a private repo. Restoring needs both keys:
// a leak of the repo and the backup key alone still shows no letter text.
import { pushEncryptedSnapshot } from '../crypto/snapshot';
import type { FetchImpl } from '../github/write-file';
import { backupRows } from './store';

export const LETTERS_BACKUP_PATH = 'letters.enc';
export const LETTERS_BACKUP_RECORD = 'letters:backup';

export interface LettersBackupEnv {
  readonly INTERVIEWS: KVNamespace;
  readonly LETTERS?: D1Database;
  readonly LETTERS_BACKUP_KEY?: string;
  readonly LETTERS_BACKUP_TOKEN?: string;
  readonly LETTERS_BACKUP_REPO?: string;
}

/** Never rejects: a failed run is logged and the record stays put, so the next run retries. */
export async function backupLetters(
  env: LettersBackupEnv,
  db: D1Database,
  fetchImpl: FetchImpl,
  now: () => number,
): Promise<void> {
  try {
    const snapshot = { version: 1, tables: await backupRows(db) };
    await pushEncryptedSnapshot(
      {
        label: 'letters',
        recordKey: LETTERS_BACKUP_RECORD,
        path: LETTERS_BACKUP_PATH,
        kv: env.INTERVIEWS,
        key: env.LETTERS_BACKUP_KEY,
        token: env.LETTERS_BACKUP_TOKEN,
        repo: env.LETTERS_BACKUP_REPO,
        settingNames: 'LETTERS_BACKUP_KEY, LETTERS_BACKUP_TOKEN or LETTERS_BACKUP_REPO',
      },
      JSON.stringify(snapshot),
      fetchImpl,
      now,
    );
  } catch (error) {
    console.error('letters backup failed', error);
  }
}

/** The cron entry; a deploy without the D1 binding has nothing to back up. */
export function runScheduledLettersBackup(env: LettersBackupEnv, ctx: Pick<ExecutionContext, 'waitUntil'>): void {
  const db = env.LETTERS;
  if (db === undefined) return;
  ctx.waitUntil(backupLetters(env, db, (input, init) => fetch(input, init), Date.now));
}
