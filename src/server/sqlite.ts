import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Db, Value } from '../core/db.ts';

/** SQLite that ships inside Node. One file, nothing to install, and a backup is a file copy. */
export function openDb(path: string): Db & { close(): void; copyTo(path: string): void } {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;`);
  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string) => {
    let statement = statements.get(sql);
    if (!statement) {
      statement = db.prepare(sql);
      if (statements.size > 400) statements.clear();
      statements.set(sql, statement);
    }
    return statement;
  };
  let depth = 0;
  return {
    all: <T>(sql: string, ...params: Value[]) => prepare(sql).all(...params) as T[],
    get: <T>(sql: string, ...params: Value[]) => prepare(sql).get(...params) as T | undefined,
    run: (sql, ...params) => Number(prepare(sql).run(...params).changes),
    exec: (sql) => db.exec(sql),
    tx(work) {
      if (depth) return work();
      db.exec('BEGIN IMMEDIATE');
      depth = 1;
      try {
        const result = work();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      } finally {
        depth = 0;
      }
    },
    copyTo: (target) => void db.prepare('VACUUM INTO ?').run(target),
    close: () => db.close(),
  };
}
