import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readChangeset, type TouchedRow } from '../../src/app-site/changeset.ts';

// The form SQLite writes, read back from SQLite itself.

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE one (id TEXT PRIMARY KEY NOT NULL, name TEXT, amount REAL, picture BLOB);
    CREATE TABLE two (nr INTEGER, year INTEGER NOT NULL, note TEXT, one_id TEXT REFERENCES one (id) ON DELETE CASCADE, code TEXT NOT NULL, PRIMARY KEY (code, year));
    INSERT INTO one VALUES ('a', 'first', 1.5, NULL), ('b', 'second', 2, x'0102');
    INSERT INTO two VALUES (1, 2026, 'x', 'a', 'P');
  `);
});
afterEach(() => db.close());

function touched(action: () => void): TouchedRow[] {
  const session = db.createSession();
  action();
  const found = readChangeset(session.changeset());
  session.close();
  return found;
}

describe('reading which rows changed', () => {
  it('is empty when nothing changed', () => {
    expect(touched(() => db.exec('SELECT * FROM one'))).toEqual([]);
    expect(touched(() => db.exec("UPDATE one SET name = name WHERE id = 'a'"))).toEqual([]);
  });

  it('knows an added, a changed and a removed row by its key', () => {
    const found = touched(() => {
      db.prepare('INSERT INTO one VALUES (?, ?, ?, ?)').run('ünïcode ×3', 'long '.repeat(500), 0.1, new Uint8Array(300));
      db.exec("UPDATE one SET amount = 3 WHERE id = 'b'");
      db.exec("DELETE FROM two WHERE code = 'P'");
    });
    expect(found).toHaveLength(3);
    expect(found).toEqual(
      expect.arrayContaining([
        { table: 'one', kind: 'added', key: ['ünïcode ×3'] },
        { table: 'one', kind: 'changed', key: ['b'] },
        { table: 'two', kind: 'removed', key: [2026, 'P'] },
      ]),
    );
  });

  it('gives a key of two columns in the order of the columns', () => {
    db.exec("INSERT INTO two VALUES (2, 2027, NULL, NULL, 'Q')");
    expect(touched(() => db.exec("UPDATE two SET note = 'new' WHERE code = 'Q'"))).toEqual([{ table: 'two', kind: 'changed', key: [2027, 'Q'] }]);
  });

  it('takes several changes of one row together, and forgets one that was undone', () => {
    expect(touched(() => db.exec("INSERT INTO one VALUES ('c', 'n', 1, NULL); UPDATE one SET name = 'm' WHERE id = 'c'; UPDATE one SET amount = 9 WHERE id = 'c'"))).toEqual([{ table: 'one', kind: 'added', key: ['c'] }]);
    expect(touched(() => db.exec("INSERT INTO one VALUES ('d', 'n', 1, NULL); DELETE FROM one WHERE id = 'd'"))).toEqual([]);
    expect(touched(() => db.exec('BEGIN; DELETE FROM two; ROLLBACK'))).toEqual([]);
  });

  it('also sees what a link removed', () => {
    expect(touched(() => db.exec("DELETE FROM one WHERE id = 'a'")).map(({ table, kind }) => `${table} ${kind}`).sort()).toEqual(['one removed', 'two removed']);
  });

  it('refuses something else', () => {
    expect(() => readChangeset(new Uint8Array([1, 2, 3]))).toThrow('not in the form of SQLite');
  });
});
