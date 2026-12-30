import { join } from 'node:path';

import type { Pool } from 'pg';

import { createSecurityAudit, securityEvent } from '../auth/security-audit.ts';
import { withUserAndPassword } from '../config/database-address.ts';
import { readSecretFile } from '../config/secret-file.ts';
import { connected, step } from './database.ts';
import { SECRET_FILES } from './secrets.ts';

/**
 * An older backup was put back, and with it everybody who was signed in on that
 * day, also on a phone that was lost or by somebody who was removed since. So
 * every sign-in ends before the backup is used, and the Owner is told whom they
 * changed after that day (DEC-727). Passwords and authenticators stay as they
 * are in the backup.
 */

/** A person as far as it matters here. `null`: never. */
export interface PersonThen {
  name: string;
  removed: boolean;
  passwordAt: Date | null;
  authenticatorAt: Date | null;
  permissionsAt: Date | null;
}

export interface ChangedPerson {
  name: string;
  what: string;
}

const later = (now: Date | null, then: Date | null) => now !== null && (then === null || now.getTime() > then.getTime());

function changeOf(now: PersonThen, then: PersonThen | undefined): string | null {
  if (then === undefined) return now.removed ? null : 'was added';
  if (now.removed !== then.removed) return now.removed ? 'was removed' : 'was brought back';
  const got = [
    // A new authenticator always comes with a new password.
    later(now.authenticatorAt, then.authenticatorAt) ? 'a new authenticator' : later(now.passwordAt, then.passwordAt) ? 'a new password' : null,
    later(now.permissionsAt, then.permissionsAt) ? 'other permissions' : null,
  ].filter((one) => one !== null);
  return got.length === 0 ? null : `got ${got.join(' and ')}`;
}

/** Whom the Owner changed since the backup, each once. The key of each list is the person. */
export function changedPeople(now: ReadonlyMap<string, PersonThen>, backup: ReadonlyMap<string, PersonThen>): ChangedPerson[] {
  return [...now]
    .map(([id, person]) => ({ name: person.name, what: changeOf(person, backup.get(id)) }))
    .filter((one): one is ChangedPerson => one.what !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** `null`: there was nothing to compare with, as on a new server. */
export function afterRestoreText(changed: readonly ChangedPerson[] | null): string {
  const signedOut = `Everybody is signed out, on every phone and computer.
Sign in with the password and the authenticator you had on that day.
`;
  if (changed === null) {
    return `${signedOut}
This server does not know which people you changed after that day.
Please look at the list of people now.
`;
  }
  if (changed.length === 0) return signedOut;
  const width = Math.max(...changed.map(({ name }) => name.length)) + 5;
  return `${signedOut}
You changed these people after that day. Please do it again now:
${changed.map(({ name, what }) => `  ${name.padEnd(width)}${what}\n`).join('')}`;
}

async function peopleIn(pool: Pool): Promise<Map<string, PersonThen>> {
  const { rows } = await pool.query<{ user_id: string; name: string; removed: boolean; password_at: Date | null; authenticator_at: Date | null; permissions_at: Date | null }>(
    `SELECT person.user_id, "user".name, principal.status = 'disabled' AS removed,
            (SELECT max(changed_at) FROM dromex_person_password_change WHERE user_id = person.user_id) AS password_at,
            (SELECT max(changed_at) FROM dromex_person_authenticator_reset WHERE user_id = person.user_id) AS authenticator_at,
            (SELECT max(changed_at) FROM dromex_person_permission_change WHERE user_id = person.user_id) AS permissions_at
       FROM dromex_person person
       JOIN "user" ON "user".id = person.user_id
       JOIN dromex_principal principal ON principal.user_id = person.user_id`,
  );
  return new Map(rows.map((row) => [row.user_id, { name: row.name, removed: row.removed, passwordAt: row.password_at, authenticatorAt: row.authenticator_at, permissionsAt: row.permissions_at }]));
}

/** `null` when it holds no Owner, or cannot be read: the backup is still put back. */
async function peopleOfNow(address: string): Promise<Map<string, PersonThen> | null> {
  try {
    return await connected(address, async (pool) => {
      const { rows } = await pool.query(`SELECT 1 FROM dromex_principal WHERE is_owner`);
      return rows.length === 0 ? null : await peopleIn(pool);
    });
  } catch {
    return null;
  }
}

/**
 * Both gates, of the website and of the devices, refuse every sign-in that is
 * older than this moment. A sign-in with a recovery code that was not finished
 * on that day ends too.
 *
 * The numbers of the devices would also begin again on that day. A phone that
 * signed in since then still has its key, and with it the number of a device
 * that signs in now: that looks like a copied key, and would end the new
 * sign-in. So they go on from the seconds of the clock, which no restore can
 * turn back.
 */
async function endEverySignIn(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE dromex_principal SET sessions_revoked_at = GREATEST(sessions_revoked_at, clock_timestamp()), updated_at = CURRENT_TIMESTAMP`);
    await client.query(`UPDATE dromex_owner_recovery SET step = 'abandoned', ended_at = CURRENT_TIMESTAMP WHERE ended_at IS NULL`);
    await client.query(`SELECT setval(pg_get_serial_sequence('dromex_device', 'id'), GREATEST((SELECT max(id) FROM dromex_device), extract(epoch FROM clock_timestamp())::bigint))`);
    await createSecurityAudit(pool).record(securityEvent('backup_put_back', 'success', null, null, null), client);
    await client.query('COMMIT');
  } catch (cause) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw cause;
  } finally {
    client.release();
  }
}

/** Ends every sign-in in the database at `address`, and returns what the Owner has to know. Nothing changes in `present`. */
export async function endSignInsAfterRestore(address: string, present: string, secretsFolder: string): Promise<string> {
  const master = readSecretFile(SECRET_FILES.master, join(secretsFolder, SECRET_FILES.master));
  const as = (one: string) => withUserAndPassword(one, master, 'dromex_master')!;
  const backup = await step('signing everybody out', () =>
    connected(as(address), async (pool) => {
      await endEverySignIn(pool);
      return peopleIn(pool);
    }),
  );
  const now = await peopleOfNow(as(present));
  return afterRestoreText(now === null ? null : changedPeople(now, backup));
}
