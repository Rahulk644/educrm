import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import type { Db, Value } from '../core/db.ts';

/** The same database interface as the office server, on an in-memory SQLite that lives in this tab. */
export async function openMemoryDb(): Promise<Db> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const statements = new Map<string, ReturnType<typeof db.prepare>>();
  const prepare = (sql: string) => {
    let statement = statements.get(sql);
    if (!statement) statements.set(sql, (statement = db.prepare(sql)));
    return statement;
  };
  let depth = 0;
  const rows = <T>(sql: string, params: Value[], max: number) => {
    const statement = prepare(sql);
    const found: T[] = [];
    try {
      statement.bind(params);
      while (found.length < max && statement.step()) found.push(statement.getAsObject() as T);
    } finally {
      statement.reset();
    }
    return found;
  };
  return {
    all: (sql, ...params) => rows(sql, params, Infinity),
    get: (sql, ...params) => rows(sql, params, 1)[0] as never,
    run: (sql, ...params) => {
      const statement = prepare(sql);
      try {
        statement.run(params);
      } finally {
        statement.reset();
      }
      return db.getRowsModified();
    },
    exec: (sql) => void db.exec(sql),
    tx(work) {
      if (depth) return work();
      db.exec('BEGIN');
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
  };
}
