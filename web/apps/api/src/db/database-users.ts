import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';

import { BUSINESS_TABLES, rightsFor } from '../central/tables.ts';
import { ADVISORY_LOCK_KEY } from './migrator.ts';

/**
 * The three database users (DEC-429, DEC-430, DEC-718).
 *
 * - `dromex_master` owns the tables and runs the migrations. The typed Owner
 *   commands use it too. The running server never does.
 * - `dromex_server` is the running server. It cannot change a table, and
 *   {@link SERVER_ACCESS} says what it may do with the rows of each one.
 * - `dromex_reader` takes backups. It reads everything and changes nothing.
 *
 * This limits what a mistake in the server can do. It is no protection against
 * somebody who controls the database computer.
 *
 * This module never reads the environment: passwords and connections arrive as
 * parameters.
 */

export type Right = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';

const NOTHING: readonly Right[] = [];
const READ: readonly Right[] = ['SELECT'];
/** What happened. Added to, never changed or deleted. */
const HISTORY: readonly Right[] = ['SELECT', 'INSERT'];
/** Kept for good, and changed as things happen to it. */
const RECORD: readonly Right[] = ['SELECT', 'INSERT', 'UPDATE'];
/** Used for a while and then cleared away: sessions, counters, one-time codes. */
const PASSING: readonly Right[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

/** The server's own tables, and the business records (migration 0020). */
const SCHEMAS = ['public', 'business'];

/**
 * What the running server may do with each table. Every table must be here:
 * {@link applyDatabaseAccess} refuses one that is not, so a new table cannot
 * be forgotten, in either direction.
 */
export const SERVER_ACCESS: Readonly<Record<string, readonly Right[]>> = {
  // Better Auth's own tables.
  account: RECORD,
  rateLimit: NOTHING,
  session: PASSING,
  twoFactor: PASSING,
  user: RECORD,
  verification: PASSING,

  dromex_account_status_change: HISTORY,
  // The old invitations and emailed resets (DEC-722): kept, and no longer used.
  dromex_admin_enrolment: NOTHING,
  dromex_admin_enrolment_session: NOTHING,
  dromex_admin_invitation: NOTHING,
  dromex_app_setting: PASSING,
  dromex_app_state: ['SELECT', 'UPDATE'],
  dromex_audit_event: HISTORY,
  dromex_change: HISTORY,
  dromex_device: RECORD,
  dromex_import: READ,
  dromex_lost_recovery: RECORD,
  dromex_media: HISTORY,
  dromex_migration: NOTHING,
  dromex_number_issue: HISTORY,
  dromex_number_series: RECORD,
  dromex_owner_bootstrap: NOTHING,
  dromex_owner_confirmation: PASSING,
  dromex_owner_recovery: RECORD,
  dromex_packet: HISTORY,
  dromex_password_attempt: PASSING,
  dromex_password_reset: NOTHING,
  dromex_person: RECORD,
  dromex_person_authenticator_reset: HISTORY,
  dromex_person_password_change: HISTORY,
  dromex_person_password_use: HISTORY,
  dromex_person_permission_change: HISTORY,
  dromex_person_permission_set: RECORD,
  dromex_person_sign_out: HISTORY,
  // Only how many photos a device has of which record. The device says it anew each time.
  dromex_photo_note: ['SELECT', 'INSERT', 'DELETE'],
  dromex_principal: RECORD,
  dromex_rate_limit: PASSING,
  dromex_record: RECORD,
  dromex_recovery_session: HISTORY,
  dromex_save: HISTORY,
  dromex_shared_device: HISTORY,
  dromex_terminal_recovery: READ,
  dromex_terminal_recovery_session: READ,
  dromex_totp_replay: PASSING,

  // The business records: what the app itself does with each, and no more.
  ...Object.fromEntries(Object.keys(BUSINESS_TABLES).map((table) => [`business.${table}`, rightsFor(table)])),
};

/** "business"."loads"; a table without a schema is in `public`. */
const quoted = (table: string) => table.split('.').map((part) => `"${part}"`).join('.');

/** The one number series the server reads ahead of its insert. An ordinary insert needs no right for its number. */
const SERVER_SEQUENCES = ['dromex_device_id_seq'];

export interface DatabasePasswords {
  master: string;
  server: string;
  reader: string;
}

const PASSWORD = /^[A-Za-z0-9_-]{32,128}$/;

function checkPasswords(passwords: DatabasePasswords): void {
  const all = [passwords.master, passwords.server, passwords.reader];
  if (!all.every((password) => PASSWORD.test(password)) || new Set(all).size !== all.length) {
    throw new Error(
      'Each database user needs its own password of at least 32 letters, digits, dashes or underscores.',
    );
  }
}

/**
 * What PostgreSQL stores instead of the password (RFC 5802, RFC 7677). It is
 * made here, so the password itself never reaches the database or its log.
 */
function fingerprintOf(password: string): string {
  const salt = randomBytes(16);
  const rounds = 4096;
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256');
  const key = (name: string) => createHmac('sha256', salted).update(name).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`;
}

/** One transaction, one run at a time, behind the same lock as the migrations. */
async function inOneTransaction(pool: Pool, work: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
    await work(client);
    await client.query('COMMIT');
  } catch (cause) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw cause;
  } finally {
    client.release();
  }
}

/**
 * Makes the three users, or gives existing ones these passwords, and hands the
 * database to the master key. Needs the administrator of the PostgreSQL, and is
 * the only thing that does.
 */
export async function createDatabaseUsers(admin: Pool, passwords: DatabasePasswords): Promise<void> {
  checkPasswords(passwords);

  await inOneTransaction(admin, async (client) => {
    for (const key of ['master', 'server', 'reader'] as const) {
      const user = `dromex_${key}`;
      const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user]);
      // A name from the line above and a fingerprint in base64: neither can end the quotes.
      await client.query(
        `${rowCount === 0 ? 'CREATE' : 'ALTER'} ROLE ${user}
           LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
           PASSWORD '${fingerprintOf(passwords[key])}'`,
      );
    }
    await client.query('ALTER ROLE dromex_reader SET default_transaction_read_only = on');
    const { rows } = await client.query<{ name: string }>('SELECT quote_ident(current_database()) AS name');
    await client.query(`ALTER DATABASE ${rows[0]!.name} OWNER TO dromex_master`);
  });
}

/** Refuses when the tables and the list differ, before any right is given. */
async function checkEveryTableHasARule(client: PoolClient): Promise<void> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT CASE n.nspname WHEN 'public' THEN c.relname ELSE n.nspname || '.' || c.relname END AS name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
      ORDER BY 1`,
  );
  const present = new Set(rows.map((row) => row.name));
  const unknown = [...present].filter((name) => !Object.hasOwn(SERVER_ACCESS, name));
  const missing = Object.keys(SERVER_ACCESS).filter((name) => !present.has(name));
  if (unknown.length > 0 || missing.length > 0) {
    throw new Error(
      `The list of what the server may do does not fit the database. Tables without a rule: ${unknown.join(', ') || 'none'}. Rules without a table: ${missing.join(', ') || 'none'}.`,
    );
  }
}

/**
 * Gives the server key and the reader key exactly their rights, and takes away
 * everything else, whoever gave it. Run with the master key after the
 * migrations, every time: a new table is closed to both until this has run.
 */
export async function applyDatabaseAccess(master: Pool): Promise<void> {
  await inOneTransaction(master, async (client) => {
    await checkEveryTableHasARule(client);

    const { rows } = await client.query<{ name: string }>('SELECT quote_ident(current_database()) AS name');
    const everybody = 'PUBLIC, dromex_server, dromex_reader';
    const schemas = SCHEMAS.join(', ');
    await client.query(`
      REVOKE ALL ON DATABASE ${rows[0]!.name} FROM ${everybody};
      REVOKE ALL ON SCHEMA ${schemas} FROM ${everybody};
      REVOKE ALL ON ALL TABLES IN SCHEMA ${schemas} FROM ${everybody};
      REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${schemas} FROM ${everybody};
      REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${schemas} FROM ${everybody};

      GRANT CONNECT ON DATABASE ${rows[0]!.name} TO dromex_server, dromex_reader;
      GRANT USAGE ON SCHEMA ${schemas} TO dromex_server, dromex_reader;
      GRANT SELECT ON ALL TABLES IN SCHEMA ${schemas} TO dromex_reader;
      GRANT SELECT ON ALL SEQUENCES IN SCHEMA ${schemas} TO dromex_reader;
    `);
    for (const [table, rights] of Object.entries(SERVER_ACCESS)) {
      if (rights.length > 0) await client.query(`GRANT ${rights.join(', ')} ON ${quoted(table)} TO dromex_server`);
    }
    for (const sequence of SERVER_SEQUENCES) {
      await client.query(`GRANT USAGE ON SEQUENCE "${sequence}" TO dromex_server`);
    }
  });
}

/**
 * Stops a server that was given a key which owns the database or a table in it.
 * An administrator counts as a member of every user, so this finds that one too.
 */
export async function refusePowerfulDatabaseUser(pool: Pool): Promise<void> {
  let powerful: boolean;
  try {
    const { rows } = await pool.query<{ powerful: boolean }>(
      `SELECT pg_has_role(d.datdba, 'MEMBER')
              OR EXISTS (SELECT 1 FROM pg_class c
                          JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = ANY ($1) AND pg_has_role(c.relowner, 'MEMBER')) AS powerful
         FROM pg_database d WHERE d.datname = current_database()`,
      [SCHEMAS],
    );
    powerful = rows[0]!.powerful;
  } catch {
    // The reason is dropped on purpose: a driver error can carry the address.
    throw new Error("the server's database user could not be checked.");
  }
  if (powerful) {
    throw new Error("the server's database user can change tables. Give the server the limited one, dromex_server.");
  }
}
