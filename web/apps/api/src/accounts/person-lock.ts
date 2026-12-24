import type { Pool, PoolClient } from 'pg';

/**
 * One change to a person at a time (DEC-716, DEC-717).
 *
 * Better Auth saves an identity, a password, or an authenticator on its own
 * connection, in its own transaction, so no single transaction covers a
 * change. This database lock, held for the whole change, keeps the Owner's
 * changes and a person's own first sign-in or password change from meeting
 * half way: for example, connecting an authenticator while the Owner resets it.
 *
 * Waiting is done without holding a connection, so people waiting can never
 * use up the pool that the one who holds the lock still needs.
 */

const LOCK = `hashtextextended('dromex_person_change', 0)`;
const RETRY_MS = 100;

export type PersonLock = <T>(
  work: (client: PoolClient) => Promise<T>,
  /** How long to keep trying. 0: once. */
  waitMs?: number,
) => Promise<{ held: true; value: T } | { held: false }>;

export function createPersonLock(pool: Pool): PersonLock {
  return async (work, waitMs = 0) => {
    const until = Date.now() + waitMs;
    for (;;) {
      const client = await pool.connect();
      let broken = false;
      try {
        const { rows } = await client.query<{ held: boolean }>(`SELECT pg_try_advisory_lock(${LOCK}) AS held`);
        if (rows[0]?.held === true) {
          try {
            return { held: true, value: await work(client) };
          } finally {
            // A connection that could not unlock is closed, which releases the lock.
            await client.query(`SELECT pg_advisory_unlock(${LOCK})`).catch(() => {
              broken = true;
            });
          }
        }
      } finally {
        client.release(broken);
      }
      if (Date.now() >= until) return { held: false };
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  };
}
