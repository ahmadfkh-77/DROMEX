import { randomBytes } from 'node:crypto';

import { Pool } from 'pg';

import { createDatabaseUsers } from '../../src/db/database-users.ts';

/**
 * TEST-ONLY: the three database users (DEC-718) in a disposable CI database,
 * with passwords made for this one job. The seed works with the master key and
 * hands the server under test the limited one, as on a real server.
 *
 * The caller has already checked that the database is a disposable one, and
 * masks what it gets back before it writes it anywhere.
 */
export async function makeDatabaseKeys(adminUrl: string): Promise<{ masterUrl: string; serverUrl: string }> {
  const made = () => randomBytes(24).toString('hex');
  const passwords = { master: made(), server: made(), reader: made() };

  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  try {
    await createDatabaseUsers(admin, passwords);
  } finally {
    await admin.end();
  }

  const urlFor = (key: 'master' | 'server'): string => {
    const url = new URL(adminUrl);
    url.username = `dromex_${key}`;
    url.password = passwords[key];
    return url.toString();
  };
  return { masterUrl: urlFor('master'), serverUrl: urlFor('server') };
}
