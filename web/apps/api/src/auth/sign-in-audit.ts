import type { SignInAudit } from './http.ts';
import type { SecurityAudit } from './security-audit.ts';

/**
 * The sign-in audit port (section 26.4): writes sign-in events through the
 * one DROMEX audit writer, and names the account a typed sign-in name belongs
 * to so a failed attempt on a real account is attributed to it.
 *
 * The typed name is used only as the parameter of one read of Better Auth's
 * `user` table. It is never recorded, logged, or returned: the event carries
 * the account's identifier, or nothing when the name has no account.
 */

/** Better Auth looks accounts up by the lower-cased address. */
const MAX_LOOKUP_LENGTH = 320;
/** The audit's own rule for a target reference; anything else is never returned. */
const TARGET_USER_ID = /^[A-Za-z0-9_-]{1,255}$/;
const FIND = 'SELECT id FROM "user" WHERE email = $1';

interface Reader {
  query(text: string, values: unknown[]): Promise<unknown>;
}

export function createSignInAudit(pool: Reader, audit: Pick<SecurityAudit, 'record'>): SignInAudit {
  return {
    record: (event) => audit.record(event),

    async targetOf(typedName) {
      if (typedName.length === 0 || typedName.length > MAX_LOOKUP_LENGTH) return null;
      const result = (await pool.query(FIND, [typedName.toLowerCase()])) as { rows?: Array<{ id?: unknown }> };
      const id = result.rows?.[0]?.id;
      return typeof id === 'string' && TARGET_USER_ID.test(id) ? id : null;
    },
  };
}
