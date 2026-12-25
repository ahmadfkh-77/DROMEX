/**
 * The Owner's session-revocation capability (checkpoint 4E): deletes all of another
 * person's Better Auth sessions through Better Auth's own session store.
 *
 * Why this route into Better Auth. Its public session endpoints revoke only
 * the caller's own sessions; revoking another user's needs the admin plugin,
 * which DROMEX excludes (DEC-422) and which would also require Better Auth
 * schema changes. DEC-431 forbids DROMEX SQL writing Better Auth-owned rows.
 * The internal adapter Better Auth exposes on `auth.$context` deletes the rows
 * through Better Auth's own adapter and hooks, which is what remains.
 *
 * **Deletion is cleanup, never the security boundary.** Before this runs, the
 * people service has already committed, in one DROMEX transaction, the change
 * every gate reads: the principal is disabled, or `sessions_revoked_at` has
 * moved forward. A deletion that fails or is interrupted therefore leaves only
 * rows the gate already refuses.
 *
 * Limited to two operations: delete all of one user's sessions, and list them
 * to see whether any is left. No token is ever read, returned, logged, or
 * stored. Imported only by the server, which hands the people service this
 * port; a boundary test enforces that.
 */

interface SessionRecord {
  userId: string;
}

interface SessionStore {
  listSessions(userId: string): Promise<SessionRecord[]>;
  deleteUserSessions(userId: string): Promise<void>;
}

/** The part of a Better Auth instance this module needs. */
interface SessionStoreOwner {
  $context: Promise<{ internalAdapter: SessionStore }>;
}

/** How the people service ends every session of one person. Supplied by the server. */
export interface SessionControlPort {
  /** Deletes every session of `userId`, then reports how many are still stored. */
  revokeAllSessions(userId: string): Promise<{ remaining: number }>;
}

export function createSessionControl(auth: SessionStoreOwner): SessionControlPort {
  const store = async () => (await auth.$context).internalAdapter;

  return {
    async revokeAllSessions(userId) {
      const internalAdapter = await store();
      await internalAdapter.deleteUserSessions(userId);
      const remaining = (await internalAdapter.listSessions(userId)).filter((session) => session.userId === userId);
      return { remaining: remaining.length };
    },
  };
}
