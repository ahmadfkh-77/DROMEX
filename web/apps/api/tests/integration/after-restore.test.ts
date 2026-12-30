import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { createLostRecoveryStore } from '../../src/auth/lost-recovery.ts';
import { createSecurityAudit } from '../../src/auth/security-audit.ts';
import { applyDatabaseAccess } from '../../src/db/database-users.ts';
import { buildServer } from '../../src/server.ts';
import { SECRET_FILES } from '../../src/setup/secrets.ts';
import { runSetupCommand } from '../../src/setup/setup-command.ts';
import { enrollSyntheticMfa, migrateAuthSchema, provisionSyntheticUser, setPrincipal, storedSessionFor, type EnrolledUser } from '../helpers/auth-fixtures.ts';
import { TEST_TRUSTED_ORIGIN, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';

/**
 * An older backup is put back (DEC-727): nobody who was signed in on that day
 * is still signed in, and the Owner is told whom they changed since. The backup
 * here is a copy of the database, and every person is synthetic.
 */

let present: EphemeralDatabase;
let incoming: EphemeralDatabase;
let empty: EphemeralDatabase;
let folder: string;
let settings: AuthSettings;
let owner: EnrolledUser;
let session: string;
let output = '';

async function asked<Row extends object>(database: EphemeralDatabase, ...statements: string[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: database.uri, max: 1 });
  try {
    let rows: Row[] = [];
    for (const statement of statements) rows = (await pool.query<Row>(statement)).rows;
    return rows;
  } finally {
    await pool.end();
  }
}

async function endSignIns(from: EphemeralDatabase, compareWith: EphemeralDatabase) {
  const address = (database: EphemeralDatabase) => {
    const url = new URL(database.adminUri);
    url.password = '';
    return url.toString();
  };
  let text = '';
  const write = { write: (chunk: string) => (text += chunk) };
  const code = await runSetupCommand(
    ['end-sign-ins', '--secrets-folder', folder, '--database-url', address(from), '--compare-with', address(compareWith)],
    { stdout: write, stderr: write },
  );
  for (const secret of Object.values(inject('databasePasswords'))) expect(text).not.toContain(secret);
  return { code, text };
}

/** What the real website says to somebody who comes with this session. */
async function websiteSays(database: EphemeralDatabase): Promise<number> {
  const app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
  try {
    const answer = await app.inject({ method: 'GET', url: '/api/session', headers: { cookie: session, origin: TEST_TRUSTED_ORIGIN } });
    await settle();
    return answer.statusCode;
  } finally {
    await app.close();
  }
}

beforeAll(async () => {
  settings = syntheticAuthSettings();
  folder = await mkdtemp(join(tmpdir(), 'dromex-restore-'));
  await writeFile(join(folder, SECRET_FILES.master), inject('databasePasswords').master, { mode: 0o400 });
  present = await createEphemeralDatabase();
  empty = await createEphemeralDatabase();

  const pool = new Pool({ connectionString: present.uri });
  try {
    await migrateAuthSchema(pool);
    const user = await provisionSyntheticUser(pool, settings, 'owner');
    await setPrincipal(pool, user.id, 'active', true);
    owner = await enrollSyntheticMfa(pool, settings, user);
    for (const name of ['rami', 'nour', 'sami']) {
      const { id } = await provisionSyntheticUser(pool, settings, name);
      await pool.query(`INSERT INTO dromex_person (sign_in_name, user_id, created_by_user_id, completed_at) VALUES ($1, $2, $3, CURRENT_TIMESTAMP)`, [name, id, owner.id]);
      await pool.query(`INSERT INTO dromex_person_password_change (user_id, kind, changed_by_user_id) VALUES ($1, 'created', $2)`, [id, owner.id]);
      await pool.query(`INSERT INTO dromex_principal (user_id, status, is_owner) VALUES ($1, 'pending', FALSE)`, [id]);
    }
    session = await storedSessionFor(pool, settings, owner);
    // A sign-in with a recovery code that was not finished on that day.
    await pool.query(
      `INSERT INTO dromex_owner_recovery (user_id, session_id, step, expires_at) VALUES ($1, 'synthetic-session', 'code_accepted', CURRENT_TIMESTAMP + interval '5 minutes')`,
      [owner.id],
    );
  } finally {
    await settle();
    await pool.end();
  }

  incoming = await createEphemeralDatabase(present);
  // As the real command does: the rights on a database itself are not part of a copy.
  const copy = new Pool({ connectionString: incoming.uri, max: 1 });
  await applyDatabaseAccess(copy).finally(() => copy.end());

  // After that day the Owner removes one person and gives another a new password.
  const later = `(SELECT user_id FROM dromex_person WHERE sign_in_name = `;
  await asked(
    present,
    `UPDATE dromex_principal SET status = 'disabled' WHERE user_id = ${later}'rami')`,
    `INSERT INTO dromex_person_password_change (user_id, kind, changed_by_user_id) VALUES (${later}'nour'), 'reset', '${owner.id}')`,
  );
});

afterAll(async () => {
  await Promise.all([present?.drop(), incoming?.drop(), empty?.drop()]);
  await rm(folder, { recursive: true, force: true });
});

describe('after an older backup is put back', () => {
  it('nobody is signed in any more, and the Owner reads whom to change again', async () => {
    expect(await websiteSays(present)).toBe(200);

    const { code, text } = await endSignIns(incoming, present);
    output = text;

    expect(code, text).toBe(0);
    expect(text).toContain('Everybody is signed out, on every phone and computer.\n');
    expect(text).toMatch(/\n {2}Synthetic nour +got a new password\n {2}Synthetic rami +was removed\n$/);
    expect(await websiteSays(incoming)).toBe(401);
    expect(await asked(incoming, `SELECT count(*)::int AS n FROM dromex_principal WHERE sessions_revoked_at IS NULL OR sessions_revoked_at < now() - interval '1 hour'`)).toEqual([{ n: 0 }]);
    expect(await asked(incoming, `SELECT count(*)::int AS n FROM dromex_owner_recovery WHERE ended_at IS NULL`)).toEqual([{ n: 0 }]);
  });

  it('writes it down once in the records, and leaves the database of now as it was', async () => {
    expect(await asked(incoming, `SELECT outcome, actor_user_id FROM dromex_audit_event WHERE event_type = 'backup_put_back'`)).toEqual([{ outcome: 'success', actor_user_id: null }]);
    expect(await asked(present, `SELECT count(*)::int AS n FROM dromex_audit_event WHERE event_type = 'backup_put_back'`)).toEqual([{ n: 0 }]);
    expect(await websiteSays(present)).toBe(200);
  });

  it('gives a new device a number that none had since that day', async () => {
    const next = `SELECT nextval(pg_get_serial_sequence('dromex_device', 'id'))::float8 AS number`;
    const [there] = await asked<{ number: number }>(present, next);
    const [here] = await asked<{ number: number }>(incoming, next);
    expect(there!.number).toBeLessThan(1000);
    expect(here!.number).toBeGreaterThan(Date.now() / 1000 - 3600);
    // The same backup once more: not the same numbers once more.
    await asked(incoming, `SELECT setval(pg_get_serial_sequence('dromex_device', 'id'), 5)`);
    await new Promise((done) => setTimeout(done, 1100));
    expect((await endSignIns(incoming, present)).code).toBe(0);
    const [again] = await asked<{ number: number }>(incoming, next);
    expect(again!.number).toBeGreaterThan(here!.number);
  });

  it('leaves the password and the authenticator of that day as they are', async () => {
    const credentials = `SELECT a.password, t.secret, t.verified FROM "account" a LEFT JOIN "twoFactor" t ON t."userId" = a."userId" WHERE a."userId" = '${owner.id}'`;
    expect(await asked(incoming, credentials)).toEqual(await asked(present, credentials));
  });

  it('never moves the moment back, also when it runs again', async () => {
    const latest = `SELECT max(sessions_revoked_at) AS at, min(sessions_revoked_at) AS first FROM dromex_principal`;
    const [before] = await asked<{ at: Date; first: Date }>(incoming, latest);
    expect((await endSignIns(incoming, present)).text).toBe(output);
    const [after] = await asked<{ at: Date; first: Date }>(incoming, latest);
    expect(after!.first.getTime()).toBeGreaterThan(before!.at.getTime());
  });

  it('says that it cannot know who changed when there is nothing to compare with, and still signs everybody out', async () => {
    const { code, text } = await endSignIns(incoming, empty);
    expect(code, text).toBe(0);
    expect(text).toContain('This server does not know which people you changed after that day.');
    expect(text).not.toContain('Synthetic');
  });

  it('stops, in plain words, when it cannot sign everybody out', async () => {
    const { code, text } = await endSignIns(empty, present);
    expect(code).toBe(1);
    expect(text).toMatch(/Stopped at this step: signing everybody out/);
  });
});

describe('an Owner recovery that was open on that day', () => {
  it('is still there, so its warning is shown again', async () => {
    const pool = new Pool({ connectionString: incoming.uri, max: 2 });
    try {
      const store = createLostRecoveryStore(pool, createSecurityAudit(pool));
      expect(await store.start({ userId: owner.id, name: owner.name }, 'INC-20000101-01')).toMatchObject({ ok: true });
      expect((await endSignIns(incoming, present)).code).toBe(0);
      expect(await store.open()).toMatchObject({ state: 'pending' });
    } finally {
      await pool.end();
    }
  });
});
