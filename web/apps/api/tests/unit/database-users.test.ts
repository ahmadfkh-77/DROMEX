import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { APP_DELETES, BUSINESS_TABLES } from '../../src/central/tables.ts';
import { SERVER_ACCESS, createDatabaseUsers } from '../../src/db/database-users.ts';

/**
 * The three database users (DEC-718, step 2), the part that needs no database:
 * what the running server's own user may do with each table, and which
 * passwords are refused. `tests/integration/database-users.test.ts` proves the
 * same list against a real PostgreSQL.
 */

const folder = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

function filesIn(path: string, extension: string): string[] {
  return readdirSync(folder(path), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(extension))
    .map((file) => `${path}/${file.replaceAll('\\', '/')}`);
}

/** Every table the migrations create, both sequences together. */
function tablesOfTheMigrations(): string[] {
  const sql = filesIn('migrations', '.sql').map((file) => readFileSync(folder(file), 'utf8')).join('\n');
  return [...sql.matchAll(/^create table (?:if not exists )?"?([\w.]+)"?/gim)].map((match) => match[1]!);
}

/** The tables the running server's own statements change this way. The typed Owner commands are not the server. */
function tablesInStatements(statement: RegExp): string[] {
  const found = new Set<string>();
  for (const file of filesIn('src', '.ts')) {
    if (file.startsWith('src/provisioning/') || file.startsWith('src/db/')) continue;
    let text = readFileSync(folder(file), 'utf8');
    const named = /const TABLE = '(\w+)'/.exec(text);
    if (named) text = text.replaceAll('${TABLE}', named[1]!);
    for (const match of text.matchAll(statement)) found.add(match[1]!);
  }
  return [...found].sort();
}

const mayDo = (right: 'UPDATE' | 'DELETE') =>
  Object.keys(SERVER_ACCESS).filter((table) => table.startsWith('dromex_') && SERVER_ACCESS[table]!.includes(right)).sort();

/** What happened, and who did it. Only ever added to (DEC-430, DEC-710). */
const HISTORY = [
  'dromex_account_status_change',
  'dromex_audit_event',
  'dromex_person_authenticator_reset',
  'dromex_person_password_change',
  'dromex_person_password_use',
  'dromex_person_permission_change',
  'dromex_person_sign_out',
  'dromex_recovery_session',
];

describe("what the server's own database user may do", () => {
  it('has one rule for every table, and none for a table that does not exist', () => {
    expect(Object.keys(SERVER_ACCESS).sort()).toEqual([...tablesOfTheMigrations(), 'dromex_migration'].sort());
  });

  it.each(HISTORY)('only reads and adds to %s', (table) => {
    expect([...SERVER_ACCESS[table]!].sort()).toEqual(['INSERT', 'SELECT']);
  });

  it('deletes only where the server itself has a delete, and nowhere else', () => {
    expect(mayDo('DELETE')).toEqual(tablesInStatements(/DELETE FROM (dromex_\w+)/g));
  });

  it('changes rows only where the server itself changes them', () => {
    const changed = tablesInStatements(/UPDATE (dromex_\w+)/g);
    const replaced = tablesInStatements(/INSERT INTO (dromex_\w+)[^`]*?DO UPDATE/g);
    expect(mayDo('UPDATE')).toEqual([...new Set([...changed, ...replaced])].sort());
  });

  it('reads every table the server itself asks about', () => {
    const read = tablesInStatements(/(?:FROM|JOIN) "?(dromex_\w+|user|session|account|verification|twoFactor)\b/g);
    expect(read.length).toBeGreaterThan(20);
    expect(read.filter((table) => !SERVER_ACCESS[table]!.includes('SELECT'))).toEqual([]);
  });

  it('keeps out of what only the typed Owner commands and the migrations use', () => {
    expect(SERVER_ACCESS['dromex_owner_bootstrap']).toEqual([]);
    expect(SERVER_ACCESS['dromex_migration']).toEqual([]);
    // The old invitations and emailed resets: what they hold stays, and the server no longer looks (DEC-722).
    for (const table of ['dromex_admin_enrolment', 'dromex_admin_enrolment_session', 'dromex_admin_invitation', 'dromex_password_reset']) {
      expect(SERVER_ACCESS[table], table).toEqual([]);
    }
    // The server only looks whether such a recovery is running.
    expect(SERVER_ACCESS['dromex_terminal_recovery']).toEqual(['SELECT']);
    expect(SERVER_ACCESS['dromex_terminal_recovery_session']).toEqual(['SELECT']);
  });

  it('only reads which backups were brought in and where photos are', () => {
    for (const table of ['dromex_import', 'dromex_photo_note']) expect(SERVER_ACCESS[table], table).toEqual(['SELECT']);
  });

  it('writes down every change of the website, and can never take a line back', () => {
    for (const table of ['dromex_change', 'dromex_media']) expect(SERVER_ACCESS[table], table).toEqual(['SELECT', 'INSERT']);
    expect(SERVER_ACCESS['dromex_record']).toEqual(['SELECT', 'INSERT', 'UPDATE']);
    expect(SERVER_ACCESS['dromex_app_state']).toEqual(['SELECT', 'UPDATE']);
  });

  it('keeps what a device sent and what it was told, and can never take it back', () => {
    for (const table of ['dromex_packet', 'dromex_save', 'dromex_shared_device']) expect(SERVER_ACCESS[table], table).toEqual(['SELECT', 'INSERT']);
  });

  it('deletes a business record only where the app does, or where it is worked out again', () => {
    const calculated = Object.keys(BUSINESS_TABLES).filter((table) => BUSINESS_TABLES[table] === 'calculated');
    const mayDelete = Object.keys(SERVER_ACCESS).filter((table) => table.startsWith('business.') && SERVER_ACCESS[table]!.includes('DELETE'));
    expect(mayDelete.sort()).toEqual([...APP_DELETES, ...calculated].map((table) => `business.${table}`).sort());
    expect(mayDelete).toHaveLength(11);
  });

  it('never changes a business record that is history', () => {
    const fixed = Object.keys(SERVER_ACCESS).filter((table) => table.startsWith('business.') && !SERVER_ACCESS[table]!.includes('UPDATE'));
    const history = Object.keys(BUSINESS_TABLES).filter((table) => BUSINESS_TABLES[table] === 'history');
    expect(fixed.sort()).toEqual([...history, 'bitumen_fill_portions'].map((table) => `business.${table}`).sort());
    for (const table of fixed) expect([...SERVER_ACCESS[table]!].sort(), table).toEqual(['INSERT', 'SELECT']);
  });

  it('never deletes a person, an account or a device', () => {
    for (const table of ['user', 'account', 'dromex_principal', 'dromex_person', 'dromex_device']) {
      expect(SERVER_ACCESS[table]).not.toContain('DELETE');
    }
  });
});

describe('the passwords of the three users', () => {
  const good = { master: 'm'.repeat(32), server: 's'.repeat(32), reader: 'r'.repeat(32) };

  it.each([
    ['short', { ...good, server: 'too-short' }],
    ['empty', { ...good, reader: '' }],
    ['holding a character that has to be written differently in an address', { ...good, master: `${'m'.repeat(31)}@` }],
    ['the same for two users', { ...good, reader: good.server }],
  ])('refuses a password that is %s, before the database is asked anything', async (_what, passwords) => {
    const connect = vi.fn();
    const refusal = await createDatabaseUsers({ connect } as unknown as Pool, passwords).then(
      () => null,
      (error: unknown) => String(error),
    );
    expect(refusal).toMatch(/32 letters, digits/);
    expect(connect).not.toHaveBeenCalled();
    for (const password of Object.values(passwords)) {
      if (password !== '') expect(refusal).not.toContain(password);
    }
  });
});
