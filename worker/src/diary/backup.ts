import { pushEncryptedSnapshot } from '../crypto/snapshot';
import type { FetchImpl } from '../github/write-file';
import { BACKUP_KEY, readAllEntries, type BackupEnv } from './store';

export const BACKUP_PATH = 'diary.enc';

async function attemptBackup(env: BackupEnv, fetchImpl: FetchImpl, now: () => number): Promise<void> {
  const entries = [...(await readAllEntries(env.INTERVIEWS))].sort((a, b) => a.id.localeCompare(b.id));
  await pushEncryptedSnapshot(
    {
      label: 'diary',
      recordKey: BACKUP_KEY,
      path: BACKUP_PATH,
      kv: env.INTERVIEWS,
      key: env.DIARY_BACKUP_KEY,
      token: env.DIARY_BACKUP_TOKEN,
      repo: env.DIARY_BACKUP_REPO,
      settingNames: 'DIARY_BACKUP_KEY, DIARY_BACKUP_TOKEN or DIARY_BACKUP_REPO',
    },
    JSON.stringify(entries),
    fetchImpl,
    now,
  );
}

/** Never rejects: a failed run is logged and `diary:backup` stays put, so the next run retries. */
export async function backupDiary(env: BackupEnv, fetchImpl: FetchImpl, now: () => number): Promise<void> {
  try {
    await attemptBackup(env, fetchImpl, now);
  } catch (error) {
    console.error('diary backup failed', error);
  }
}

/** The cron entry: run the backup after the scheduled handler returns. */
export function runScheduledBackup(env: BackupEnv, ctx: Pick<ExecutionContext, 'waitUntil'>): void {
  ctx.waitUntil(backupDiary(env, (input, init) => fetch(input, init), Date.now));
}
