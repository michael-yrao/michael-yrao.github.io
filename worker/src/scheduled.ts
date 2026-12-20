import { runScheduledBackup } from './diary/backup';
import { runScheduledLettersBackup } from './letters/backup';
import type { Env } from './worker';

/** The nightly cron: the diary and letters backups, each a safety net for failed write-time runs. */
export function runNightlyBackups(env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>): void {
  runScheduledBackup(env, ctx);
  runScheduledLettersBackup(env, ctx);
}
