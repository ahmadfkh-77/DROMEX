import type { Pool, PoolClient } from 'pg';

/**
 * A password the Owner made works for 72 hours, unless a sign-in was completed
 * with it by then (DEC-717, choice S5). Somebody else has read it or heard it,
 * so one that nobody uses must not stay good for ever. A password the person
 * chose has no such limit.
 *
 * The Owner-made password is the newest entry of
 * `dromex_person_password_change`; its first completed sign-in is a row of
 * `dromex_person_password_use`. Both times come from the database clock.
 */

const PASSWORD_USE_HOURS = 72;

/**
 * SQL: the time by which `person`'s present password must be used, or no row
 * when it was used or the person chose it. `person` is SQL, never a value.
 */
export const unusedPasswordOf = (person: string) => `
  SELECT latest.changed_at + interval '${PASSWORD_USE_HOURS} hours' AS use_by
    FROM (SELECT id, kind, changed_at FROM dromex_person_password_change
           WHERE user_id = ${person} ORDER BY id DESC LIMIT 1) latest
   WHERE latest.kind <> 'own'
     AND NOT EXISTS (SELECT 1 FROM dromex_person_password_use used WHERE used.change_id = latest.id)`;

/** Whether the present password was not used in time. A deactivated person is not told so: they are refused as such. */
export async function passwordExpired(pool: Pool, userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ expired: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM (${unusedPasswordOf('$1')}) unused
        WHERE unused.use_by < clock_timestamp()
          AND EXISTS (SELECT 1 FROM dromex_principal WHERE user_id = $1 AND status <> 'disabled')
     ) AS expired`,
    [userId],
  );
  return rows[0]?.expired === true;
}

/** Records the first completed sign-in with a password the Owner made. Later ones, and the person's own, change nothing. */
export async function recordPasswordUse(client: PoolClient, userId: string, deviceId: string, authenticatorConnected: boolean): Promise<void> {
  await client.query(
    `INSERT INTO dromex_person_password_use (change_id, device_id, authenticator_connected)
     SELECT latest.id, $2, $3
       FROM (SELECT id, kind FROM dromex_person_password_change WHERE user_id = $1 ORDER BY id DESC LIMIT 1) latest
      WHERE latest.kind <> 'own'
     ON CONFLICT (change_id) DO NOTHING`,
    [userId, deviceId, authenticatorConnected],
  );
}
