import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { Pool } from 'pg';

import { loadRuntimeConfig } from '../../src/config/runtime.ts';
import { settle } from '../helpers/auth-settings.ts';
import {
  enrollSyntheticMfa,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
} from '../helpers/auth-fixtures.ts';
import { assertDisposableCiDatabase } from '../e2e-support/guard.ts';
import { makeDatabaseKeys } from '../e2e-support/keys.ts';

/**
 * DEMONSTRATION seed (not a test). Runs once per demo job, against the
 * disposable database that job created, and nowhere else: the same guard as
 * the end-to-end seed refuses everything but that. Every account is synthetic
 * (`@synthetic.invalid`), every password and authenticator seed is random and
 * masked in the job log before it is written to the job environment file.
 *
 * One more account than the end-to-end seed: ADMIN_D has no authenticator, so
 * the demo can show a person who has not finished setting up.
 */

interface Account {
  prefix: string;
  label: string;
  status: 'active' | 'disabled';
  isOwner: boolean;
  enrol: boolean;
}

const ACCOUNTS: readonly Account[] = [
  { prefix: 'OWNER', label: 'owner', status: 'active', isOwner: true, enrol: true },
  { prefix: 'ADMIN_A', label: 'admin-a', status: 'active', isOwner: false, enrol: true },
  { prefix: 'ADMIN_B', label: 'admin-b', status: 'disabled', isOwner: false, enrol: false },
  { prefix: 'ADMIN_C', label: 'admin-c', status: 'active', isOwner: false, enrol: true },
  { prefix: 'ADMIN_D', label: 'admin-d', status: 'active', isOwner: false, enrol: false },
];

function mask(value: string): void {
  process.stdout.write(`::add-mask::${value}\n`);
}

async function main(): Promise<void> {
  assertDisposableCiDatabase(process.env);
  const config = loadRuntimeConfig(process.env);
  const envFile = process.env['GITHUB_ENV']!;

  const keys = await makeDatabaseKeys(config.databaseUrl);
  mask(keys.serverUrl);
  const pool = new Pool({ connectionString: keys.masterUrl, max: 2 });
  try {
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    if (rows[0]!.n !== 0) throw new Error('The demo seed refuses to run: the database is not empty.');

    await migrateAuthSchema(pool);

    // From here on, this job's server has the limited key only.
    const lines: string[] = [`DATABASE_URL=${keys.serverUrl}`];
    for (const account of ACCOUNTS) {
      const user = await provisionSyntheticUser(pool, config.auth, account.label);
      await setPrincipal(pool, user.id, account.status, account.isOwner);
      lines.push(`DROMEX_E2E_${account.prefix}_ID=${user.id}`, `DROMEX_E2E_${account.prefix}_EMAIL=${user.email}`);
      mask(user.password);
      mask(user.password.split(' ').pop()!);
      lines.push(`DROMEX_E2E_${account.prefix}_PASSWORD=${user.password}`);
      if (account.status === 'active' && account.enrol) {
        const enrolled = await enrollSyntheticMfa(pool, config.auth, user);
        mask(enrolled.totpSecret);
        lines.push(`DROMEX_E2E_${account.prefix}_TOTP_SECRET=${enrolled.totpSecret}`);
      }
    }

    appendFileSync(envFile, `${lines.join('\n')}\n`);
    await settle();
    process.stdout.write(`Seeded ${ACCOUNTS.length} synthetic accounts in the disposable database.\n`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith('The demo seed refuses') ? error.message : `The demo seed failed (${error instanceof Error ? error.name : 'unknown error'}).`;
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}
