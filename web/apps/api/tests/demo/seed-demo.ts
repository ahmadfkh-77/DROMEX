import { randomBytes } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { Pool } from 'pg';

import { loadRuntimeConfig } from '../../src/config/runtime.ts';
import { settle } from '../helpers/auth-settings.ts';
import { enrollSyntheticMfa, migrateAuthSchema, provisionSyntheticUser, setPrincipal, storedSessionFor } from '../helpers/auth-fixtures.ts';
import { assertDisposableCiDatabase } from '../e2e-support/guard.ts';
import { makeDatabaseKeys } from '../e2e-support/keys.ts';
import { activateSyntheticOwner } from './activation.ts';

/**
 * DEMONSTRATION seed (not a test). Runs once per demo job, against the
 * disposable database that job created, and nowhere else: the same guard as
 * the end-to-end seed refuses everything but that. Every account is synthetic
 * (`@synthetic.invalid`), every password and authenticator seed is random and
 * masked in the job log before it is written to the job environment file.
 *
 * The Owner is made by the real activation service with a scripted person at a
 * fake terminal (activation.ts), so that the demonstration can show it.
 */

function mask(value: string): void {
  process.stdout.write(`::add-mask::${value}\n`);
}

async function main(): Promise<void> {
  assertDisposableCiDatabase(process.env);
  const config = loadRuntimeConfig(process.env);
  const envFile = process.env['GITHUB_ENV']!;
  const screensFile = join(process.env['RUNNER_TEMP']!, 'demo-activation.json');

  const keys = await makeDatabaseKeys(config.databaseUrl);
  mask(keys.serverUrl);
  const pool = new Pool({ connectionString: keys.masterUrl, max: 5 });
  try {
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    if (rows[0]!.n !== 0) throw new Error('The demo seed refuses to run: the database is not empty.');

    await migrateAuthSchema(pool);

    // From here on, this job's server has the limited key only.
    const lines: string[] = [`DATABASE_URL=${keys.serverUrl}`, `DEMO_ACTIVATION=${screensFile}`];
    const secretLine = (name: string, value: string, bare = value) => {
      mask(value);
      mask(bare);
      lines.push(`${name}=${value}`);
    };

    // The Owner.
    const random = randomBytes(8).toString('hex');
    const draft = { name: 'Synthetic owner', email: `owner-${randomBytes(4).toString('hex')}@synthetic.invalid`, password: `synthetic passphrase ${random}` };
    secretLine('DROMEX_E2E_OWNER_PASSWORD', draft.password, random);
    const activation = await activateSyntheticOwner(pool, config.auth, draft);
    secretLine('DROMEX_E2E_OWNER_TOTP_SECRET', activation.totpSecret);
    const owners = await pool.query<{ id: string }>('SELECT user_id AS id FROM dromex_principal WHERE is_owner');
    if (owners.rows.length !== 1) throw new Error('The demo seed refuses to run: there is not exactly one Owner.');
    lines.push(`DROMEX_E2E_OWNER_ID=${owners.rows[0]!.id}`, `DROMEX_E2E_OWNER_EMAIL=${draft.email}`);
    writeFileSync(screensFile, JSON.stringify(activation.screens));

    // Admin A: active, and holds a session the website itself would not give (DEC-703).
    const adminA = await provisionSyntheticUser(pool, config.auth, 'admin-a');
    await setPrincipal(pool, adminA.id, 'active', false);
    lines.push(`DROMEX_E2E_ADMIN_A_ID=${adminA.id}`, `DROMEX_E2E_ADMIN_A_EMAIL=${adminA.email}`);
    secretLine('DROMEX_E2E_ADMIN_A_PASSWORD', adminA.password, adminA.password.split(' ').pop()!);
    const enrolled = await enrollSyntheticMfa(pool, config.auth, adminA);
    secretLine('DROMEX_E2E_ADMIN_A_TOTP_SECRET', enrolled.totpSecret);
    const cookie = await storedSessionFor(pool, config.auth, enrolled);
    const value = cookie.slice(cookie.indexOf('=') + 1);
    mask(decodeURIComponent(value));
    mask(decodeURIComponent(value).split('.')[0]!);
    secretLine('DROMEX_E2E_ADMIN_A_SESSION_COOKIE', cookie, value);

    // Admin B: disabled.
    const adminB = await provisionSyntheticUser(pool, config.auth, 'admin-b');
    await setPrincipal(pool, adminB.id, 'disabled', false);
    lines.push(`DROMEX_E2E_ADMIN_B_ID=${adminB.id}`, `DROMEX_E2E_ADMIN_B_EMAIL=${adminB.email}`);
    secretLine('DROMEX_E2E_ADMIN_B_PASSWORD', adminB.password, adminB.password.split(' ').pop()!);

    // Every value above is already masked; only now is anything written.
    appendFileSync(envFile, `${lines.join('\n')}\n`);
    await settle();
    process.stdout.write('Activated one synthetic Owner and made two synthetic accounts in the disposable database.\n');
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
