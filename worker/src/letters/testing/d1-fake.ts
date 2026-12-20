// A D1Database over an in-memory node:sqlite database with the real migrations applied, so the
// letters specs run the very SQL the Worker sends to D1. Test-only: never imported by a handler.
import { DatabaseSync } from 'node:sqlite';

/** Every migration, in file-name order (0001, 0002, ...), as `wrangler d1 migrations apply` runs them. */
const MIGRATIONS = import.meta.glob<string>('../../../migrations/*.sql', { query: '?raw', import: 'default', eager: true });

type SqlValue = string | number | null;

function plain(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (row === undefined) return null;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value]));
}

function isQuery(sql: string): boolean {
  return /^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
}

class FakeStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly params: SqlValue[] = [],
  ) {}

  bind(...params: unknown[]): FakeStatement {
    return new FakeStatement(this.db, this.sql, params.map((value) => (value === undefined ? null : (value as SqlValue))));
  }

  async first<T>(column?: string): Promise<T | null> {
    const row = plain(this.db.prepare(this.sql).get(...this.params));
    if (row === null) return null;
    return (column === undefined ? row : row[column]) as T;
  }

  async all<T>(): Promise<{ results: T[]; success: true; meta: { changes: number } }> {
    return { results: this.rows() as T[], success: true, meta: { changes: 0 } };
  }

  async run(): Promise<{ results: []; success: true; meta: { changes: number } }> {
    return this.runSync();
  }

  rows(): Record<string, unknown>[] {
    return this.db.prepare(this.sql).all(...this.params).map((row) => plain(row) ?? {});
  }

  runSync(): { results: []; success: true; meta: { changes: number } } {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(result.changes) } };
  }
}

export class FakeD1 {
  readonly sqlite = new DatabaseSync(':memory:');

  constructor() {
    this.sqlite.exec('PRAGMA foreign_keys = ON');
    for (const name of Object.keys(MIGRATIONS).sort()) this.sqlite.exec(MIGRATIONS[name] ?? '');
  }

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this.sqlite, sql);
  }

  /** Like D1: one transaction, rolled back whole when any statement throws. */
  async batch(statements: FakeStatement[]): Promise<unknown[]> {
    this.sqlite.exec('BEGIN');
    try {
      const results = statements.map((statement) =>
        isQuery(statement.sql)
          ? { results: statement.rows(), success: true, meta: { changes: 0 } }
          : statement.runSync(),
      );
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  /** Raw rows of a table, for assertions on what was stored. */
  rowsOf(table: string): Record<string, unknown>[] {
    return this.sqlite.prepare(`SELECT * FROM ${table}`).all().map((row) => plain(row) ?? {});
  }

  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}
