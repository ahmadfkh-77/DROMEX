/**
 * Removes a person's authenticator, so that they connect a new one (DEC-717,
 * DEC-578 (5), DEC-584).
 *
 * Better Auth lets a person disable only their own, from a signed-in session
 * with their password; the Owner has neither. DEC-431 forbids DROMEX SQL on
 * Better Auth's rows. So this does exactly what Better Auth 1.7.31's own
 * "disable" does, through the same internal adapter, and then confirms it. A
 * test pins the version and reads that code: an upgrade must look again.
 *
 * **Never the security boundary.** The people service first commits that the
 * person is deactivated without an authenticator; only then is it removed.
 * A failure here leaves somebody who cannot sign in, never somebody who can.
 *
 * Built by the server alone, which hands the people service this port.
 */

interface Where {
  field: string;
  value: string;
}

/** The part of a Better Auth instance this module needs. */
interface AuthenticatorStoreOwner {
  $context: Promise<{
    internalAdapter: { updateUser(userId: string, change: { twoFactorEnabled: boolean }): Promise<unknown> };
    adapter: {
      deleteMany(input: { model: string; where: Where[] }): Promise<unknown>;
      findOne(input: { model: string; where: Where[] }): Promise<unknown>;
    };
  }>;
}

export interface PersonAuthenticatorPort {
  /** Throws unless it is confirmed gone. Removing none is not an error. */
  remove(userId: string): Promise<void>;
}

export function createPersonAuthenticator(auth: AuthenticatorStoreOwner): PersonAuthenticatorPort {
  return {
    async remove(userId) {
      const { internalAdapter, adapter } = await auth.$context;
      const theirs = { model: 'twoFactor', where: [{ field: 'userId', value: userId }] };
      await internalAdapter.updateUser(userId, { twoFactorEnabled: false });
      await adapter.deleteMany(theirs);
      if ((await adapter.findOne(theirs)) !== null) throw new Error('An authenticator was not confirmed removed.');
    },
  };
}
