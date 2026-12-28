import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import { AppAnswer, answerOf } from '../../src/app-site/app-site.ts';

/**
 * What the person at the website reads when something was not saved. The app's
 * own sentences are for people. Those of the small database are not: they name
 * our tables, and nobody can do anything with them.
 */

function refusedBy(sql: string): unknown {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE trucks (id TEXT PRIMARY KEY, plate TEXT UNIQUE CHECK (plate <> '')); INSERT INTO trucks VALUES ('one', 'B 123')");
    db.prepare(sql).run();
  } catch (cause) {
    return cause;
  } finally {
    db.close();
  }
  throw new Error('it was not refused');
}

describe('when something was not saved', () => {
  it('the sentence of the app reaches the person as it is', () => {
    const answer = answerOf(new Error('Choose a project first.'));
    expect(answer).toBeInstanceOf(AppAnswer);
    expect((answer as Error).message).toBe('Choose a project first.');
  });

  it.each([
    ['the same plate', "INSERT INTO trucks VALUES ('two', 'B 123')"],
    ['the same record', "INSERT INTO trucks VALUES ('one', 'B 456')"],
  ])('%s twice is said in words for people', (_what, sql) => {
    const answer = answerOf(refusedBy(sql));
    expect(answer).toBeInstanceOf(AppAnswer);
    expect((answer as Error).message).toBe('This is already there. Look for one with the same name, number or plate.');
  });

  it.each([
    ['a rule of our tables', "INSERT INTO trucks VALUES ('two', '')"],
    ['a mistake in our program', 'SELECT * FROM nothing'],
  ])('%s stays a mistake of ours, without its words', (_what, sql) => {
    const cause = refusedBy(sql);
    expect(answerOf(cause)).toBe(cause);
    expect(cause).not.toBeInstanceOf(AppAnswer);
  });

  it('a mistake in our program is never shown', () => {
    for (const cause of [new TypeError('x is not a function'), new Error(''), 'a word']) expect(answerOf(cause)).toBe(cause);
  });
});
