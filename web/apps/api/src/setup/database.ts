import { join } from 'node:path';

import { Pool } from 'pg';

import { withUserAndPassword } from '../config/database-address.ts';
import { readSecretFile } from '../config/secret-file.ts';
import { applyDatabaseAccess, createDatabaseUsers, refusePowerfulDatabaseUser } from '../db/database-users.ts';
import { loadDromexMigrations } from '../db/dromex-migrations.ts';
import { applyMigrations } from '../db/migrator.ts';
import { applySignInTables } from '../db/sign-in-tables.ts';
import { SECRET_FILES } from './secrets.ts';

/** A step that did not work. Holds PostgreSQL's own short code, never its words: they could hold a record or the address. */
export class PreparationStopped extends Error {
  readonly step: string;
  readonly code: string | undefined;

  constructor(step: string, code: string | undefined) {
    super(step);
    this.step = step;
    this.code = code;
  }
}

export async function step<Result>(name: string, work: () => Promise<Result>): Promise<Result> {
  try {
    return await work();
  } catch (cause) {
    const code = (cause as { code?: unknown } | null)?.code;
    throw new PreparationStopped(name, typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : undefined);
  }
}

export async function connected<Result>(connectionString: string, work: (pool: Pool) => Promise<Result>): Promise<Result> {
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  // Reported by the question that was being asked.
  pool.on('error', () => undefined);
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

export interface Prepared {
  signInTables: number;
  changes: number;
  changesBefore: number;
}

/**
 * Makes the three users, the tables and the rights, or brings them up to date.
 * Every part looks at what is there, so it can run again at any time, and does
 * with every new version. It makes no account and no record.
 */
export async function prepareDatabase(address: string, secretsFolder: string): Promise<Prepared> {
  // All of them are read before anything is changed.
  const [admin, master, server, reader] = (['admin', 'master', 'server', 'reader'] as const).map((who) => readSecretFile(SECRET_FILES[who], join(secretsFolder, SECRET_FILES[who]))) as [string, string, string, string];
  const as = (password: string, user?: string) => withUserAndPassword(address, password, user)!;

  await step('users', () => connected(as(admin), (pool) => createDatabaseUsers(pool, { master, server, reader })));
  const prepared = await connected(as(master, 'dromex_master'), async (pool) => {
    const signInTables = await step('sign-in tables', () => applySignInTables(pool));
    const { applied, skipped } = await step('tables', async () => applyMigrations(pool, await loadDromexMigrations()));
    await step('rights', () => applyDatabaseAccess(pool));
    return { signInTables: signInTables.length, changes: applied.length, changesBefore: skipped.length };
  });
  await step('the key of the server', () => connected(as(server, 'dromex_server'), refusePowerfulDatabaseUser));
  return prepared;
}
