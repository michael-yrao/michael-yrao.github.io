// The slice of Node's built-in `node:sqlite` the D1 fake uses. The worker has no @types/node (it runs on
// workerd), so the specs' one Node-only import is declared here.
declare module 'node:sqlite' {
  type SqlValue = string | number | bigint | null | Uint8Array;
  interface StatementSync {
    get(...params: SqlValue[]): Record<string, SqlValue> | undefined;
    all(...params: SqlValue[]): Record<string, SqlValue>[];
    run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  }
  export class DatabaseSync {
    constructor(location: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
