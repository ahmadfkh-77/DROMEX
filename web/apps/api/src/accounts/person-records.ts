import type { PoolClient } from 'pg';

/**
 * The two writes every change to a person's access shares (DEC-716, DEC-717),
 * inside the caller's transaction. Nothing here logs, and no password is seen.
 */

export type PersonStatus = 'pending' | 'active' | 'disabled';

/** `own`: chosen by the person. Every other kind was made by the Owner. */
export type PasswordKind = 'created' | 'reset' | 'reactivated' | 'authenticator_reset' | 'own';

/**
 * Ends every session and device of a person, as every gate reads it. The API
 * clock, not the database's: a session's creation time comes from the same
 * clock (DEC-487 (3)).
 */
export async function endPersonAccess(
  client: PoolClient,
  userId: string,
  change: { status?: PersonStatus; password?: boolean; withoutAuthenticator?: boolean } = {},
): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE dromex_principal
        SET status = COALESCE($3, status),
            mfa_completed_at = CASE WHEN $5 THEN NULL ELSE mfa_completed_at END,
            sessions_revoked_at = GREATEST(COALESCE(sessions_revoked_at, '-infinity'), $2::timestamptz),
            credentials_changed_at = CASE WHEN $4 THEN GREATEST(COALESCE(credentials_changed_at, '-infinity'), $2::timestamptz)
                                          ELSE credentials_changed_at END,
            updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1`,
    [userId, new Date(), change.status ?? null, change.password === true, change.withoutAuthenticator === true],
  );
  if (rowCount !== 1) throw new Error('The principal to change does not exist.');
}

export async function recordPassword(client: PoolClient, userId: string, kind: PasswordKind, byUserId: string): Promise<void> {
  await client.query(`INSERT INTO dromex_person_password_change (user_id, kind, changed_by_user_id) VALUES ($1, $2, $3)`, [userId, kind, byUserId]);
}
