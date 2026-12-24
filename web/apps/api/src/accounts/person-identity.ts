import { betterAuth } from 'better-auth';
import type { Pool } from 'pg';

import { createAuthOptions, createTwoFactorPlugin, type AuthSettings } from '../auth/config.ts';
import { checkNewPassword } from '../auth/password-policy.ts';

/**
 * The server-internal Better Auth capability that creates the identity of a
 * person the Owner adds (DEC-716).
 *
 * **Never routable.** The instance is built inside
 * {@link createPersonIdentity} and never leaves it: no handler is referenced,
 * nothing is mounted, and only the port below is returned. A boundary test
 * proves that the people service is the only importer.
 *
 * It starts from exactly the runtime options and differs only where creating
 * an identity requires it: sign-up is possible, no session is ever created,
 * and Better Auth's logger is off, so no row data or password can be printed.
 * It sends no email: nothing here is given a way to.
 */
export interface PersonIdentityPort {
  /** Creates the identity. Creates no session and sends nothing. Throws unless Better Auth accepted it. */
  create(input: { name: string; email: string; password: string }): Promise<void>;
  /** Corrects the name of an identity whose creation was interrupted. */
  rename(userId: string, name: string): Promise<void>;
}

export function createPersonIdentity(settings: AuthSettings, pool: Pool): PersonIdentityPort {
  const options = createAuthOptions({ ...settings, database: pool });

  const auth = betterAuth({
    ...options,
    logger: { disabled: true },
    plugins: [createTwoFactorPlugin()],
    emailAndPassword: {
      ...options.emailAndPassword,
      enabled: true,
      disableSignUp: false,
      autoSignIn: false,
    },
    databaseHooks: {
      session: {
        create: {
          before: async () => false,
        },
      },
    },
  });

  return {
    async create({ name, email, password }) {
      // DEC-488, enforced at the port as well as by the service.
      if (!checkNewPassword(password).ok) throw new Error('The password policy refused a new password.');
      // Better Auth answers a taken address with an invented user, so its
      // result proves nothing: the service reads the identity back itself.
      await auth.api.signUpEmail({ body: { name, email, password } });
    },

    async rename(userId, name) {
      await (await auth.$context).internalAdapter.updateUser(userId, { name });
    },
  };
}
