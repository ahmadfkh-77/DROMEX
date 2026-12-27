import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Pool } from 'pg';

import { ADVISORY_LOCK_KEY } from './migrator.ts';

/**
 * The tables of the sign-in library (Better Auth), from the SQL its own tool
 * generated. They are a sequence of their own, apart from the DROMEX one, and
 * like the library itself this looks at the database to see what is missing
 * (DEC-431). Each file runs in one transaction, so the last thing it makes is
 * the sign that all of it is there.
 */
const FILES: ReadonlyArray<{ file: string; last: string }> = [
  { file: '0001_better_auth_init.sql', last: 'public.verification_identifier_idx' },
  { file: '0002_two_factor.sql', last: 'public."twoFactor_userId_idx"' },
];

/** Makes what is missing, in one transaction, and says which files that took. */
export async function applySignInTables(pool: Pool): Promise<string[]> {
  const client = await pool.connect();
  try {
    const made: string[] = [];
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
    for (const { file, last } of FILES) {
      const { rows } = await client.query<{ there: boolean }>('SELECT to_regclass($1) IS NOT NULL AS there', [last]);
      if (rows[0]!.there) continue;
      await client.query(await readFile(fileURLToPath(new URL(`../../migrations/better-auth/${file}`, import.meta.url)), 'utf8'));
      made.push(file);
    }
    await client.query('COMMIT');
    return made;
  } catch (cause) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw cause;
  } finally {
    client.release();
  }
}
