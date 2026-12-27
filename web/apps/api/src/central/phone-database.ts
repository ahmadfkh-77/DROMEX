import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import type { AppDatabase } from './app-rules.ts';

// In Node since 24.16 (the server runs 24.20); the installed type list is older.
declare module 'node:sqlite' {
  interface DatabaseSync {
    deserialize(bytes: Uint8Array): void;
    serialize(): Uint8Array;
  }
}

/**
 * A phone database in the server's memory, so the app's own code runs on it
 * unchanged. It behaves as expo-sqlite does on the phone, and as the Windows
 * program's `desktop/src/host/database.ts` does.
 */

// As on the phone: links are not checked until a migration turns that on, and
// text in "double quotes" is accepted.
const OPTIONS = { enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true };

export interface PhoneDatabase extends AppDatabase {
  /**
   * Runs an action, and gives the caller a list of the rows it changed (the
   * form of SQLite's "session") before anything is kept. When `keep` or the
   * action fails, the database is as it was.
   */
  attempt<Result>(action: () => Promise<Result>, keep: (changeset: Uint8Array, result: Result) => Promise<void>): Promise<Result>;
  close(): void;
}

/** Opens a copy of a phone database, or an empty one. Nothing is written to disk. */
export function openPhoneDatabase(bytes?: Uint8Array): PhoneDatabase {
  const db = new DatabaseSync(':memory:', OPTIONS);
  if (bytes !== undefined) {
    try {
      db.deserialize(bytes);
      db.prepare('PRAGMA schema_version').get();
    } catch (cause) {
      db.close();
      throw cause;
    }
  }

  return {
    async execAsync(sql) {
      db.exec(sql);
    },
    async runAsync(sql, ...values) {
      const result = db.prepare(sql).run(...toSqlite(values));
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async getFirstAsync<Row>(sql: string, ...values: unknown[]) {
      const row = db.prepare(sql).get(...toSqlite(values));
      return row === undefined ? null : ({ ...row } as Row);
    },
    async getAllAsync<Row>(sql: string, ...values: unknown[]) {
      return db.prepare(sql).all(...toSqlite(values)).map((row) => ({ ...row }) as Row);
    },
    async withTransactionAsync(action) {
      // Inside `attempt` it is a part of that one.
      const inside = db.isTransaction;
      db.exec(inside ? 'SAVEPOINT app' : 'BEGIN');
      try {
        await action();
        db.exec(inside ? 'RELEASE app' : 'COMMIT');
      } catch (cause) {
        db.exec(inside ? 'ROLLBACK TO app; RELEASE app' : 'ROLLBACK');
        throw cause;
      }
    },
    async attempt(action, keep) {
      db.exec('BEGIN');
      const session = db.createSession();
      let watching = true;
      try {
        const result = await action();
        const changeset = session.changeset();
        session.close();
        watching = false;
        await keep(changeset, result);
        db.exec('COMMIT');
        return result;
      } catch (cause) {
        if (watching) session.close();
        db.exec('ROLLBACK');
        throw cause;
      }
    },
    async serializeAsync() {
      return db.serialize();
    },
    close() {
      db.close();
    },
  };
}

/** expo-sqlite takes values one by one or as one list, and accepts true, false and undefined. */
function toSqlite(values: unknown[]): SQLInputValue[] {
  const list = values.length === 1 && Array.isArray(values[0]) ? (values[0] as unknown[]) : values;
  return list.map((value) => (value === undefined ? null : typeof value === 'boolean' ? Number(value) : (value as SQLInputValue)));
}
