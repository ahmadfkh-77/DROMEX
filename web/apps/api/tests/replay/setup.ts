import { randomBytes } from 'node:crypto';

import { Client, Pool } from 'pg';
import type { TestProject } from 'vitest/node';

import { applyDatabaseAccess, createDatabaseUsers } from '../../src/db/database-users.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { sayWhatWasDone, startNotes } from './notes.ts';

declare module 'vitest' {
  interface ProvidedContext {
    /** The administrator of the throwaway PostgreSQL. Null: only what happens in the copy is tried. */
    replay: { admin: string; server: string } | null;
  }
}

export const TEMPLATE = 'dromex_replay_ready';
const PERSON = 'replay-person';

/** Makes one database with everything in it. Each test that saves something gets a copy. */
async function prepare(admin: string): Promise<string> {
  const passwords = { master: randomBytes(24).toString('hex'), server: randomBytes(24).toString('hex'), reader: randomBytes(24).toString('hex') };
  const uri = (user: string | null, password: string, database: string) => {
    const address = new URL(admin);
    address.pathname = `/${database}`;
    if (user !== null) Object.assign(address, { username: user, password });
    return address.toString();
  };
  const first = new Client({ connectionString: admin });
  await first.connect();
  const pool = new Pool({ connectionString: admin, max: 1 });
  await createDatabaseUsers(pool, passwords);
  await pool.end();
  await first.query(`CREATE DATABASE ${TEMPLATE} OWNER dromex_master`);
  await first.end();

  const master = new Pool({ connectionString: uri('dromex_master', passwords.master, TEMPLATE), max: 2 });
  await migrateAuthSchema(master);
  await applyDatabaseAccess(master);
  await master.query(`INSERT INTO "user" ("id", "name", "email", "emailVerified", "updatedAt") VALUES ($1, 'Made up', 'replay@synthetic.invalid', FALSE, now())`, [PERSON]);
  await master.end();
  return passwords.server;
}

export default async function setup(project: TestProject): Promise<() => void> {
  const notes = startNotes(project, 'dromex-replay-notes');

  const admin = process.env['DROMEX_REPLAY_DATABASE'];
  project.provide('replay', admin === undefined ? null : { admin, server: await prepare(admin) });

  return () => sayWhatWasDone(notes, 150);
}
