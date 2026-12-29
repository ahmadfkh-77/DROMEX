import { execFile } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { getMigrations } from 'better-auth/db/migration';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createAuthOptions } from '../../src/auth/config.ts';
import { loadRuntimeConfig } from '../../src/config/runtime.ts';
import {
  SERVER_ACCESS,
  applyDatabaseAccess,
  createDatabaseUsers,
  refusePowerfulDatabaseUser,
} from '../../src/db/database-users.ts';
import { buildServerFromConfig } from '../../src/server.ts';
import { SECRET_FILES } from '../../src/setup/secrets.ts';
import { runSetupCommand } from '../../src/setup/setup-command.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { settle, syntheticAuthSettings, syntheticSecret } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';

/**
 * The three database users (DEC-718, step 2) against a real PostgreSQL.
 *
 * - the master key owns the tables and runs the migrations;
 * - the server key is the limited one the running server uses;
 * - the reader key takes backups and can change nothing.
 *
 * The other integration tests prove the other half: they run the whole server
 * with the server key (`database.serverUri`).
 */

const RIGHTS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] as const;
const DENIED = { code: '42501' };

let database: EphemeralDatabase;
let master: Pool;
let server: Pool;
let reader: Pool;

/** What this user may really do, asked of PostgreSQL itself. */
async function rightsOf(user: string): Promise<Record<string, string[]>> {
  const { rows } = await master.query<{ name: string; rights: string[] }>(
    `SELECT CASE c.relnamespace WHEN 'public'::regnamespace THEN c.relname ELSE c.relnamespace::regnamespace || '.' || c.relname END AS name,
            ARRAY(SELECT r FROM unnest($2::text[]) r WHERE has_table_privilege($1, c.oid, r)) AS rights
       FROM pg_class c WHERE c.relnamespace IN ('public'::regnamespace, 'business'::regnamespace) AND c.relkind = 'r'`,
    [user, [...RIGHTS]],
  );
  return Object.fromEntries(rows.map((row) => [row.name, [...row.rights].sort()]));
}

const quoted = (table: string) => table.split('.').map((part) => `"${part}"`).join('.');

beforeAll(async () => {
  database = await createEphemeralDatabase();
  master = new Pool({ connectionString: database.uri });
  server = new Pool({ connectionString: database.serverUri });
  reader = new Pool({ connectionString: database.readerUri });
  await migrateAuthSchema(master);
});

afterAll(async () => {
  await Promise.all([master?.end(), server?.end(), reader?.end()]);
  await database?.drop();
});

describe('the three users', () => {
  it('are ordinary users: none is an administrator, and none belongs to another', async () => {
    const { rows } = await master.query(
      `SELECT rolname, rolcanlogin, rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls AS powerful,
              EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS member
         FROM pg_roles r WHERE rolname LIKE 'dromex\\_%' AND rolname <> 'dromex_test' ORDER BY rolname`,
    );
    expect(rows).toEqual(
      ['dromex_master', 'dromex_reader', 'dromex_server'].map((rolname) => ({ rolname, rolcanlogin: true, powerful: false, member: false })),
    );
  });

  it('are made once more without harm, and only a fingerprint of each password reaches the database', async () => {
    const passwords = inject('databasePasswords');
    const admin = new Pool({ connectionString: database.adminUri, max: 1 });
    try {
      const sent: string[] = [];
      const client = await admin.connect();
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      client.query = ((...args: unknown[]) => {
        sent.push(JSON.stringify(args));
        return query(...args);
      }) as typeof client.query;
      client.release();
      await createDatabaseUsers(admin, passwords);

      const text = sent.join('\n');
      expect(text).toContain('SCRAM-SHA-256$');
      for (const password of Object.values(passwords)) expect(text).not.toContain(password);
      const { rows } = await admin.query<{ rolpassword: string }>(
        `SELECT rolpassword FROM pg_authid WHERE rolname IN ('dromex_master', 'dromex_server', 'dromex_reader')`,
      );
      expect(rows).toHaveLength(3);
      for (const row of rows) expect(row.rolpassword).toMatch(/^SCRAM-SHA-256\$/);
    } finally {
      await admin.end();
    }

    for (const uri of [database.uri, database.serverUri, database.readerUri]) {
      const client = new Client({ connectionString: uri });
      await client.connect();
      await client.end();
    }
    const wrong = new URL(database.serverUri);
    wrong.password = 'w'.repeat(32);
    await expect(new Client({ connectionString: wrong.toString() }).connect()).rejects.toMatchObject({ code: '28P01' });
  });

  it('the master key ran every migration and owns every table', async () => {
    const { rows } = await master.query<{ owner: string; n: number }>(
      `SELECT pg_get_userbyid(relowner) AS owner, count(*)::int AS n FROM pg_class
        WHERE relnamespace IN ('public'::regnamespace, 'business'::regnamespace) AND relkind = 'r' GROUP BY 1`,
    );
    expect(rows).toEqual([{ owner: 'dromex_master', n: Object.keys(SERVER_ACCESS).length }]);
  });
});

describe('the server key', () => {
  it('may do exactly what the list says with each table, and nothing else', async () => {
    const expected = Object.fromEntries(Object.entries(SERVER_ACCESS).map(([table, rights]) => [table, [...rights].sort()]));
    expect(await rightsOf('dromex_server')).toEqual(expected);
  });

  it.each([
    ['make a table', 'CREATE TABLE synthetic (a int)'],
    ['make a table of its own for a moment', 'CREATE TEMP TABLE synthetic (a int)'],
    ['make a group of tables', 'CREATE SCHEMA synthetic'],
    ['add a column', 'ALTER TABLE dromex_person ADD COLUMN synthetic int'],
    ['add a column to a business table', 'ALTER TABLE business.loads ADD COLUMN synthetic int'],
    ['make a table among the business records', 'CREATE TABLE business.synthetic (a int)'],
    ['switch off the protection of the money', 'ALTER TABLE business.payment_entries DISABLE TRIGGER ALL'],
    ['delete a load', 'DELETE FROM business.loads'],
    ['remove a table', 'DROP TABLE dromex_rate_limit'],
    ['switch a protection rule off', 'ALTER TABLE dromex_audit_event DISABLE TRIGGER ALL'],
    ['replace a protection rule', `CREATE OR REPLACE FUNCTION dromex_audit_event_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`],
    ['skip the protection rules', 'SET session_replication_role = replica'],
    ['become the master key', 'SET ROLE dromex_master'],
    ['make a user', 'CREATE ROLE synthetic'],
    ['read the passwords of the database users', 'SELECT rolpassword FROM pg_authid'],
    ['run a program on the computer', `COPY dromex_person TO PROGRAM 'cat'`],
    ['read the list of migrations', 'SELECT * FROM dromex_migration'],
  ])('cannot %s', async (_what, statement) => {
    await expect(server.query(statement)).rejects.toMatchObject(DENIED);
  });

  it('gains nothing when it tries to give itself a right', async () => {
    const before = await rightsOf('dromex_server');
    // PostgreSQL answers this with a warning, not an error.
    await server.query('GRANT ALL ON dromex_audit_event TO dromex_server');
    await expect(server.query('GRANT ALL ON dromex_migration TO dromex_server')).rejects.toMatchObject(DENIED);
    expect(await rightsOf('dromex_server')).toEqual(before);
  });

  it('cannot change, delete or empty any history', async () => {
    // How many photos a device has is no history: the device says it anew each time.
    const history = Object.keys(SERVER_ACCESS).filter(
      (table) => SERVER_ACCESS[table]!.includes('INSERT') && !SERVER_ACCESS[table]!.includes('UPDATE') && table !== 'dromex_photo_note',
    );
    expect(history).toEqual(expect.arrayContaining(['dromex_audit_event', 'business.load_versions', 'business.bitumen_fill_portions']));
    for (const table of history) {
      const { rows } = await master.query<{ name: string }>(
        `SELECT attname AS name FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND attidentity = '' LIMIT 1`,
        [quoted(table)],
      );
      const column = quoted(rows[0]!.name);
      // "permission denied" is the user's own limit. The protection rules of the tables say something else.
      for (const statement of [`UPDATE ${quoted(table)} SET ${column} = ${column}`, `DELETE FROM ${quoted(table)}`, `TRUNCATE ${quoted(table)} CASCADE`]) {
        await expect(server.query(statement), statement).rejects.toMatchObject({ ...DENIED, message: expect.stringContaining('permission denied') });
      }
    }
  });

  it('may run none of the functions behind the protection rules itself', async () => {
    const { rows } = await master.query<{ n: number; open: number }>(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE has_function_privilege('dromex_server', oid, 'EXECUTE'))::int AS open
         FROM pg_proc WHERE pronamespace IN ('public'::regnamespace, 'business'::regnamespace)`,
    );
    expect(rows[0]!.n).toBeGreaterThan(10);
    expect(rows[0]!.open).toBe(0);
  });

  it('takes a new number only for a device', async () => {
    const { rows } = await master.query<{ name: string }>(
      `SELECT sequencename AS name FROM pg_sequences
        WHERE schemaname IN ('public', 'business') AND has_sequence_privilege('dromex_server', format('%I.%I', schemaname, sequencename), 'USAGE, UPDATE')`,
    );
    expect(rows).toEqual([{ name: 'dromex_device_id_seq' }]);
  });
});

describe('the reader key', () => {
  it('reads every table and every number series, and may do nothing else', async () => {
    expect(await rightsOf('dromex_reader')).toEqual(Object.fromEntries(Object.keys(SERVER_ACCESS).map((table) => [table, ['SELECT']])));
    const { rows } = await reader.query<{ name: string }>(
      `SELECT relnamespace::regnamespace || '.' || relname AS name FROM pg_class WHERE relnamespace IN ('public'::regnamespace, 'business'::regnamespace) AND relkind = 'S'`,
    );
    expect(rows.length).toBeGreaterThan(80);
    for (const { name } of rows) await reader.query(`SELECT last_value FROM ${quoted(name)}`);
  });

  it('cannot write, not even after it switches its own "read only" off', async () => {
    const statement = `INSERT INTO dromex_rate_limit (key, count, last_request_ms) VALUES ('synthetic', 1, 1)`;
    await expect(reader.query(statement)).rejects.toMatchObject({ code: '25006' });
    const client = await reader.connect();
    try {
      await client.query('SET default_transaction_read_only = off');
      await expect(client.query(statement)).rejects.toMatchObject(DENIED);
      await expect(client.query('CREATE TABLE synthetic (a int)')).rejects.toMatchObject(DENIED);
    } finally {
      client.release(true);
    }
  });

  it('takes a complete backup of the database with the ordinary PostgreSQL tool', async () => {
    const uri = new URL(database.readerUri);
    const { stdout } = await promisify(execFile)(
      'docker',
      ['exec', '-e', 'PGPASSWORD', inject('databaseContainer'), 'pg_dump', '-h', '127.0.0.1', '-U', uri.username, '-d', uri.pathname.slice(1)],
      { env: { ...process.env, PGPASSWORD: uri.password }, maxBuffer: 32 * 1024 * 1024 },
    );
    const copied = [...stdout.matchAll(/^COPY (public|business)\."?(\w+)"? /gm)].map((match) => (match[1] === 'public' ? match[2]! : `${match[1]}.${match[2]}`));
    expect(copied.sort()).toEqual(Object.keys(SERVER_ACCESS).sort());
  });
});

describe('when the tables or the rights are not as they should be', () => {
  it('refuses a table nobody made a rule for, by name, and leaves both keys out of it', async () => {
    await master.query('CREATE TABLE dromex_synthetic (a int)');
    await master.query('CREATE SCHEMA synthetic');
    await master.query('CREATE TABLE synthetic.other (a int)');
    try {
      await expect(applyDatabaseAccess(master)).rejects.toThrow(/dromex_synthetic, synthetic\.other/);
      for (const pool of [server, reader]) {
        await expect(pool.query('SELECT * FROM dromex_synthetic')).rejects.toMatchObject(DENIED);
        await expect(pool.query('SELECT * FROM synthetic.other')).rejects.toMatchObject(DENIED);
      }
    } finally {
      await master.query('DROP SCHEMA synthetic CASCADE');
      await master.query('DROP TABLE dromex_synthetic');
    }
    await applyDatabaseAccess(master);
  });

  it('refuses when a table of the list is missing, and changes nothing', async () => {
    const before = await rightsOf('dromex_server');
    await master.query('ALTER TABLE dromex_rate_limit RENAME TO dromex_moved');
    try {
      await expect(applyDatabaseAccess(master)).rejects.toThrow(/dromex_moved.*dromex_rate_limit|dromex_rate_limit.*dromex_moved/);
    } finally {
      await master.query('ALTER TABLE dromex_moved RENAME TO dromex_rate_limit');
    }
    expect(await rightsOf('dromex_server')).toEqual(before);
  });

  it('takes away rights that somebody added by hand', async () => {
    const [serverBefore, readerBefore] = [await rightsOf('dromex_server'), await rightsOf('dromex_reader')];
    await master.query('GRANT ALL ON dromex_audit_event TO dromex_server, PUBLIC');
    await master.query('GRANT UPDATE (sign_in_name) ON dromex_person TO dromex_reader');
    await master.query('GRANT CREATE ON SCHEMA public TO PUBLIC');
    await master.query('GRANT CREATE ON SCHEMA business TO dromex_server');
    await master.query('GRANT DELETE ON business.loads TO dromex_server, dromex_reader');
    await master.query('GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO dromex_server');
    await applyDatabaseAccess(master);

    expect(await rightsOf('dromex_server')).toEqual(serverBefore);
    expect(await rightsOf('dromex_reader')).toEqual(readerBefore);
    const { rows } = await master.query(
      `SELECT has_any_column_privilege('dromex_reader', 'dromex_person', 'UPDATE') AS person,
              has_schema_privilege('dromex_server', 'public', 'CREATE') OR has_schema_privilege('dromex_server', 'business', 'CREATE') AS make,
              has_sequence_privilege('dromex_server', 'dromex_audit_event_id_seq', 'USAGE, UPDATE') AS number`,
    );
    expect(rows).toEqual([{ person: false, make: false, number: false }]);
  });

  it('gives the same result when two runs start at the same moment', async () => {
    const before = await rightsOf('dromex_server');
    await Promise.all([applyDatabaseAccess(master), applyDatabaseAccess(master), applyDatabaseAccess(master)]);
    expect(await rightsOf('dromex_server')).toEqual(before);
  });
});

/** The real server's settings: the address without the password, which lies in a file. */
function production(databaseUrl: string) {
  const address = new URL(databaseUrl);
  const { password } = address;
  address.password = '';
  return loadRuntimeConfig(
    {
      DATABASE_URL: address.toString(),
      DATABASE_PASSWORD_FILE: '/made-up/database-password',
      DROMEX_ENVIRONMENT: 'production',
      DROMEX_AUTH_SECRETS_FILE: '/made-up/auth-secrets',
      DROMEX_AUTH_BASE_URL: 'https://api.example.test',
      DROMEX_AUTH_TRUSTED_ORIGINS: 'https://owner.example.test',
      DROMEX_FRONT_DOOR: '172.30.0.2',
      DROMEX_APP_ORIGIN: 'https://app.example.test',
      DROMEX_LOGO_FOLDER: '/logos',
    },
    (_name, path) => (path === '/made-up/database-password' ? password : `1:${syntheticSecret()}`),
  );
}

describe('the real server and its key', () => {
  it('starts with the server key', async () => {
    const app = await buildServerFromConfig(production(database.serverUri));
    try {
      expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
      await settle();
    } finally {
      await app.close();
    }
  });

  it.each([
    ['the master key', () => database.uri],
    ['the key of the database administrator', () => database.adminUri],
  ])('refuses to start with %s, and never shows the address or the password', async (_what, address) => {
    const refusal = await buildServerFromConfig(production(address())).then(
      () => null,
      (error: unknown) => String(error),
    );
    expect(refusal).toMatch(/can change tables/);
    expect(refusal).not.toContain(new URL(address()).password);
    expect(refusal).not.toContain('127.0.0.1');
  });

  it('refuses to start when it cannot find out which key it has', async () => {
    const nowhere = 'postgresql://dromex_server:synthetic-value@127.0.0.1:1/unused';
    const refusal = await buildServerFromConfig(production(nowhere)).then(
      () => null,
      (error: unknown) => String(error),
    );
    expect(refusal).toMatch(/could not be checked/);
    expect(refusal).not.toMatch(/synthetic-value|127\.0\.0\.1/);
  });

  it('accepts the server key when asked directly', async () => {
    await expect(refusePowerfulDatabaseUser(server)).resolves.toBeUndefined();
  });
});

// In this file because users belong to the whole PostgreSQL: a second file that
// makes them at the same moment would get in its way.
describe('the set-up command, on a database that has nothing in it', () => {
  let empty: EphemeralDatabase;
  let folder: string;

  beforeAll(async () => {
    empty = await createEphemeralDatabase();
    folder = await mkdtemp(join(tmpdir(), 'dromex-setup-'));
    const passwords = inject('databasePasswords');
    const secrets = { admin: new URL(empty.adminUri).password, ...passwords, auth: `1:${syntheticSecret()}` };
    for (const [who, secret] of Object.entries(secrets)) await writeFile(join(folder, SECRET_FILES[who as keyof typeof SECRET_FILES]), secret, { mode: 0o400 });
  });
  afterAll(async () => {
    await empty?.drop();
    await rm(folder, { recursive: true, force: true });
  });

  async function prepare() {
    const address = new URL(empty.adminUri);
    address.password = '';
    let text = '';
    const output = { write: (chunk: string) => (text += chunk) };
    const code = await runSetupCommand(['prepare-database', '--secrets-folder', folder, '--database-url', address.toString()], { stdout: output, stderr: output });
    for (const secret of [new URL(empty.adminUri).password, ...Object.values(inject('databasePasswords'))]) expect(text).not.toContain(secret);
    return { code, text };
  }

  async function asked<Row extends object>(sql: string): Promise<Row[]> {
    const client = new Client({ connectionString: empty.uri });
    await client.connect();
    try {
      return (await client.query<Row>(sql)).rows;
    } finally {
      await client.end();
    }
  }

  it('says which password is wrong, in plain words', async () => {
    const file = join(folder, SECRET_FILES.admin);
    await chmod(file, 0o600);
    await writeFile(file, syntheticSecret());
    try {
      const { code, text } = await prepare();
      expect(code).toBe(1);
      expect(text).toMatch(/database-admin-password/);
      expect(await asked("SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).toEqual([]);
    } finally {
      await writeFile(file, new URL(empty.adminUri).password);
    }
  });

  it('makes everything the server needs, also when two of them run at the same moment', async () => {
    const both = await Promise.all([prepare(), prepare()]);

    expect(both.map((result) => result.code)).toEqual([0, 0]);
    expect(both.map((result) => result.text).join('\n')).toMatch(/The database is ready/);
    const app = await buildServerFromConfig(production(empty.serverUri));
    try {
      expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
      await settle();
    } finally {
      await app.close();
    }
  });

  it('leaves the sign-in library nothing to add', async () => {
    const pool = new Pool({ connectionString: empty.uri, max: 1 });
    try {
      const missing = await getMigrations(createAuthOptions({ ...syntheticAuthSettings(), database: pool }));
      expect({ tables: missing.toBeCreated, columns: missing.toBeAdded }).toEqual({ tables: [], columns: [] });
    } finally {
      await pool.end();
    }
  });

  it('can run again, as with every update, and keeps what is there', async () => {
    await asked(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('made-up', 'Made Up', 'made-up@synthetic.invalid', false)`);
    const applied = await asked('SELECT * FROM dromex_migration ORDER BY id');

    const { code, text } = await prepare();

    expect(code).toBe(0);
    expect(text).toMatch(/already there/);
    expect(await asked('SELECT * FROM dromex_migration ORDER BY id')).toEqual(applied);
    expect(await asked('SELECT id FROM "user"')).toEqual([{ id: 'made-up' }]);
  });

  it('stops with the name of the step, and works again once the reason is gone', async () => {
    await asked('CREATE TABLE dromex_synthetic (a int)');
    const stopped = await prepare();
    expect(stopped.code).toBe(1);
    expect(stopped.text).toMatch(/rights/);
    expect(stopped.text).not.toMatch(/The database is ready/);

    await asked('DROP TABLE dromex_synthetic');
    expect((await prepare()).code).toBe(0);
  });
});
