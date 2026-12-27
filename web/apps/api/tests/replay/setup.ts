import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client, Pool } from 'pg';
import type { TestProject } from 'vitest/node';

import { applyDatabaseAccess, createDatabaseUsers } from '../../src/db/database-users.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { APP_CALLS } from '../../src/app-site/calls.ts';

declare module 'vitest' {
  interface ProvidedContext {
    /** The administrator of the throwaway PostgreSQL. Null: only what happens in the copy is tried. */
    replay: { admin: string; server: string } | null;
    /** Where every process writes down what it did. */
    replayNotes: string;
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
  const notes = join(tmpdir(), 'dromex-replay-notes');
  rmSync(notes, { recursive: true, force: true });
  mkdirSync(notes, { recursive: true });
  project.provide('replayNotes', notes);

  const admin = process.env['DROMEX_REPLAY_DATABASE'];
  project.provide('replay', admin === undefined ? null : { admin, server: await prepare(admin) });

  return () => {
    const lines = readdirSync(notes).flatMap((file) => readFileSync(join(notes, file), 'utf8').split('\n').filter((line) => line !== ''));
    const saved = new Map<string, number>();
    const left = new Map<string, number>();
    for (const line of lines) {
      const [kind, what] = line.split('\t') as [string, string];
      const list = kind === 'saved' ? saved : left;
      list.set(what, (list.get(what) ?? 0) + 1);
    }
    const asked = Object.entries(APP_CALLS).flatMap(([name, methods]) => methods.map((method) => `${name}.${method}`));
    process.stdout.write(`\nReplay: ${[...saved.values()].reduce((sum, n) => sum + n, 0)} saves of ${saved.size} different calls.\n`);
    process.stdout.write(`Left out: ${[...left].map(([what, n]) => `${what} (${n})`).join('; ') || 'nothing'}.\n`);
    process.stdout.write(`Calls that never saved here: ${asked.filter((call) => !saved.has(call) && !/\.(get|list|preview|search|resolve)/.test(call)).join(', ')}\n`);
    // A replay that quietly stopped watching would prove nothing.
    if (saved.size < 150) {
      process.stdout.write('::error title=Replay::Fewer than 150 different calls were replayed.\n');
      process.exitCode = 1;
    }
  };
}
