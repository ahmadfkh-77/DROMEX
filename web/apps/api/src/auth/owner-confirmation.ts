import type { Pool } from 'pg';

/**
 * The Owner's password-and-code confirmation (DEC-497, DEC-710): which sign-in
 * sessions gave both again in the last ten minutes. The database clock both
 * stamps and judges a row.
 */

export const CONFIRMATION_SECONDS = 10 * 60;

export interface OwnerConfirmation {
  /** Records that this session just gave the password and a code. */
  confirm(userId: string, sessionId: string): Promise<void>;
  isRecent(userId: string, sessionId: string): Promise<boolean>;
  /** As `isRecent`, and uses the confirmation up: of concurrent callers, one gets `true`. */
  consume(userId: string, sessionId: string): Promise<boolean>;
}

const RECENT = `session_id = $1 AND user_id = $2 AND confirmed_at > clock_timestamp() - make_interval(secs => $3)`;

export function createOwnerConfirmation(pool: Pool): OwnerConfirmation {
  return {
    async confirm(userId, sessionId) {
      await pool.query(
        `INSERT INTO dromex_owner_confirmation (session_id, user_id, confirmed_at)
         VALUES ($1, $2, clock_timestamp())
         ON CONFLICT (session_id) DO UPDATE SET user_id = EXCLUDED.user_id, confirmed_at = EXCLUDED.confirmed_at`,
        [sessionId, userId],
      );
      // Housekeeping only: an old row confirms nothing whether or not it goes.
      await pool
        .query(`DELETE FROM dromex_owner_confirmation WHERE confirmed_at <= clock_timestamp() - make_interval(secs => $1)`, [
          CONFIRMATION_SECONDS,
        ])
        .catch(() => undefined);
    },

    async isRecent(userId, sessionId) {
      const { rowCount } = await pool.query(`SELECT 1 FROM dromex_owner_confirmation WHERE ${RECENT}`, [
        sessionId,
        userId,
        CONFIRMATION_SECONDS,
      ]);
      return rowCount === 1;
    },

    async consume(userId, sessionId) {
      const { rowCount } = await pool.query(`DELETE FROM dromex_owner_confirmation WHERE ${RECENT}`, [
        sessionId,
        userId,
        CONFIRMATION_SECONDS,
      ]);
      return rowCount === 1;
    },
  };
}
