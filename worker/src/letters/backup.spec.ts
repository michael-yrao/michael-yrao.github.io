import { describe, expect, it, vi } from 'vitest';
import { decryptPayload } from '../crypto/aes-gcm';
import { backupLetters, LETTERS_BACKUP_RECORD, type LettersBackupEnv } from './backup';
import { FakeD1 } from './testing/d1-fake';

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(5)));
const NOW = Date.UTC(2026, 11, 20, 9, 0, 0);

class FakeKv {
  readonly store = new Map<string, string>();
  async get(key: string, type?: string) {
    const raw = this.store.get(key) ?? null;
    return raw !== null && type === 'json' ? (JSON.parse(raw) as unknown) : raw;
  }
  async put(key: string, value: string) {
    this.store.set(key, value);
  }
}

function setup(overrides: Partial<LettersBackupEnv> = {}) {
  const db = new FakeD1();
  db.sqlite
    .prepare("INSERT INTO accounts (id, handle, display_name, github_login, created_at) VALUES ('a', 'alice', 'Alice', NULL, 'c')")
    .run();
  db.sqlite
    .prepare("INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES ('secret-hash', 'a', 'c', 'e')")
    .run();
  const kv = new FakeKv();
  const env: LettersBackupEnv = {
    INTERVIEWS: kv as unknown as KVNamespace,
    LETTERS_BACKUP_KEY: KEY,
    LETTERS_BACKUP_TOKEN: 'token',
    LETTERS_BACKUP_REPO: 'michael-yrao/letters-backup',
    ...overrides,
  };
  const puts: string[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      puts.push(String(init.body));
      return new Response('{}', { status: 201 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { db, kv, env, puts, fetchImpl };
}

describe('backupLetters', () => {
  it('pushes the rows encrypted, leaves sessions out, and skips an unchanged snapshot', async () => {
    const { db, kv, env, puts, fetchImpl } = setup();
    await backupLetters(env, db.asD1(), fetchImpl, () => NOW);
    expect(puts).toHaveLength(1);
    const file = JSON.parse(puts[0] ?? '{}') as { content: string };
    const plain = JSON.parse(await decryptPayload(KEY, atob(file.content))) as { tables: Record<string, unknown[]> };
    expect(plain.tables['accounts']).toHaveLength(1);
    expect(Object.keys(plain.tables)).not.toContain('sessions');
    expect(JSON.stringify(plain)).not.toContain('secret-hash');
    expect(kv.store.has(LETTERS_BACKUP_RECORD)).toBe(true);

    await backupLetters(env, db.asD1(), fetchImpl, () => NOW);
    expect(puts).toHaveLength(1);
  });

  it('logs and skips when a setting is missing, never throwing', async () => {
    const { db, env, puts, fetchImpl } = setup({ LETTERS_BACKUP_TOKEN: undefined });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await backupLetters(env, db.asD1(), fetchImpl, () => NOW);
    expect(puts).toHaveLength(0);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('letters backup skipped'));
    errorLog.mockRestore();
  });
});
