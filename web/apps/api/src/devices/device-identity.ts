import { randomUUID } from 'node:crypto';

import { betterAuth } from 'better-auth';
import { isAPIError } from 'better-auth/api';
import type { Pool } from 'pg';

import { createAuthOptions, createTwoFactorPlugin, type AuthSettings } from '../auth/config.ts';
import { lostRecoveryApplying, passwordResetInProgress } from '../auth/principal.ts';
import { SIGN_IN_TICKET_SECONDS } from './sign-in-ticket.ts';

/**
 * The server-internal Better Auth capability that checks a person's password
 * and authenticator code for signing in on a device, and connects the
 * authenticator of somebody the Owner created (DEC-717, section 28.4).
 *
 * **Never routable.** The instance is built inside {@link createDeviceIdentity}
 * and never leaves it: no handler is referenced, nothing is mounted, and only
 * the port below is returned. A boundary test proves who imports it.
 *
 * Better Auth checks a password and a code by signing in, so for a moment a
 * session exists. It could open the website, so:
 *
 * - it is never handed to anyone, not even inside a sealed ticket;
 * - it is deleted at once, and the database is then read to confirm that none
 *   is left. If it cannot be confirmed, the check throws and no device is
 *   added, because a deletion can be reported done and not have happened;
 * - it lasts a minute at most, should the server stop at that very instant.
 *
 * Who may sign in is decided where the session would begin, after Better Auth
 * has checked the password: a refusal here is a right password of somebody
 * who may not sign in, and the caller must answer it as a wrong one.
 *
 * Wrong codes count towards the account's own lock in Better Auth, which the
 * website shares: ten in a row lock the authenticator for 15 minutes. Only
 * somebody who has the password can get that far.
 */

export type PasswordCheck =
  /** The right password. `challenge` is Better Auth's and stays on the server. */
  | { kind: 'code_needed'; challenge: string; userId: string }
  /** The right password of a person the Owner created who has no authenticator yet. */
  | { kind: 'setup_needed'; userId: string }
  | { kind: 'wrong' }
  /** The right password of somebody who may not sign in on a device. */
  | { kind: 'refused' };

/** `over`: this sign-in is used up. `locked`: too many wrong codes in a row on this account. */
export type CodeCheck = 'right' | 'wrong' | 'over' | 'locked' | 'refused';

export interface DeviceIdentityPort {
  checkPassword(address: string, password: string): Promise<PasswordCheck>;
  checkCode(challenge: string, code: string, userId: string): Promise<CodeCheck>;
  /** Makes a new authenticator key for a person who has none connected. An earlier key that was never confirmed stops working. */
  beginAuthenticator(address: string, password: string, userId: string): Promise<{ uri: string } | 'refused'>;
  /** Confirms that key with a code from it. `refused`: the password changed meanwhile, or the person may no longer do this. */
  connectAuthenticator(address: string, password: string, code: string, userId: string): Promise<'right' | 'wrong' | 'refused'>;
}

export interface DeviceIdentityDependencies {
  settings: AuthSettings;
  pool: Pool;
  /** The staff switch: whether anyone but the Owner may sign in on a device. */
  staffAllowed: boolean;
}

const MOMENT_SECONDS = 60;

/** Anyone active; and, while staff sign-in is on, a person the Owner created who has yet to connect an authenticator. */
const MAY_SIGN_IN = `
  SELECT p.status
    FROM dromex_principal p
   WHERE p.user_id = $1
     AND ((p.status = 'active' AND p.mfa_completed_at IS NOT NULL AND (p.is_owner OR $2))
       OR (p.status = 'pending' AND $2
           AND EXISTS (SELECT 1 FROM dromex_person d WHERE d.user_id = p.user_id AND d.completed_at IS NOT NULL)))`;

/** The code Better Auth gave its refusal, or `null` for a fault, which the caller must not mistake for one. */
function refusalOf(error: unknown): string | null {
  const code = isAPIError(error) ? (error.body as { code?: unknown } | undefined)?.code : undefined;
  return typeof code === 'string' ? code : null;
}

/** The `name=value` pair of the live cookie whose name ends with `suffix`. */
function cookieOf(answer: Headers, suffix: string): string | null {
  const pairs = answer.getSetCookie().map((cookie) => cookie.split(';')[0]!);
  return pairs.find((pair) => pair.slice(0, pair.indexOf('=')).endsWith(suffix) && !pair.endsWith('=')) ?? null;
}

export function createDeviceIdentity({ settings, pool, staffAllowed }: DeviceIdentityDependencies): DeviceIdentityPort {
  const options = createAuthOptions({ ...settings, database: pool });

  async function statusOfAllowed(userId: string): Promise<'active' | 'pending' | null> {
    const { rows } = await pool.query<{ status: 'active' | 'pending' }>(MAY_SIGN_IN, [userId, staffAllowed === true]);
    return rows[0]?.status ?? null;
  }

  const auth = betterAuth({
    ...options,
    logger: { disabled: true },
    plugins: [createTwoFactorPlugin(SIGN_IN_TICKET_SECONDS)],
    session: { ...options.session, expiresIn: MOMENT_SECONDS, updateAge: MOMENT_SECONDS },
    databaseHooks: {
      session: {
        create: {
          // A failed lookup throws, which also refuses the session.
          before: async (session) => {
            if ((await statusOfAllowed(session.userId)) === null) return false;
            // The website's own rules for when nobody may begin a session (DEC-487 (3), DEC-714).
            if (await passwordResetInProgress(pool, session.userId)) return false;
            if (await lostRecoveryApplying(pool, session.userId)) return false;
          },
        },
      },
    },
  });

  /**
   * Runs one check whose session, if any, carries a mark of its own, then
   * confirms that none with that mark is left. Better Auth stores the
   * request's user agent with the session, which is where the mark goes.
   */
  async function leavingNoSession<T>(work: (headers: (cookie?: string) => Headers) => Promise<T>): Promise<T> {
    const mark = `dromex-device-check-${randomUUID()}`;
    const result = await work((cookie) => new Headers({ 'user-agent': mark, ...(cookie === undefined ? {} : { cookie }) }));
    const { rows } = await pool.query<{ left: boolean }>(`SELECT EXISTS (SELECT 1 FROM "session" WHERE "userAgent" = $1) AS left`, [mark]);
    if (rows[0]?.left !== false) throw new Error('A momentary session was not confirmed gone.');
    return result;
  }

  /** Ends exactly this session, never another one the same person has on the website. */
  async function endSession(token: string, answer: Headers, headers: (cookie?: string) => Headers): Promise<void> {
    const cookie = cookieOf(answer, '.session_token');
    if (cookie === null) throw new Error('Better Auth issued no session cookie.');
    await auth.api.revokeSession({ body: { token }, headers: headers(cookie) });
  }

  /**
   * One step of connecting an authenticator. Better Auth does this only for a
   * signed-in account, so the person is signed in for the length of `work`
   * and signed out again whatever happens in it.
   */
  function whileConnecting<T>(
    address: string,
    password: string,
    userId: string,
    work: (cookie: string, headers: (cookie?: string) => Headers) => Promise<{ value: T; cookie: string }>,
  ): Promise<T | 'refused'> {
    return leavingNoSession(async (headers) => {
      let result;
      try {
        result = await auth.api.signInEmail({ body: { email: address, password }, headers: headers(), returnHeaders: true });
      } catch (error) {
        const refusal = refusalOf(error);
        if (refusal === 'INVALID_EMAIL_OR_PASSWORD' || refusal === 'FAILED_TO_CREATE_SESSION') return 'refused' as const;
        throw error;
      }
      let cookie = cookieOf(result.headers, '.session_token');
      // An authenticator was connected in the meantime.
      if (cookie === null) return 'refused' as const;
      try {
        if (result.response.user?.id !== userId || (await statusOfAllowed(userId)) !== 'pending') return 'refused' as const;
        const done = await work(cookie, headers);
        cookie = done.cookie;
        return done.value;
      } finally {
        // A person the Owner created has no other session: the website admits the Owner only (DEC-703).
        await auth.api.revokeSessions({ headers: headers(cookie) });
      }
    });
  }

  return {
    beginAuthenticator: (address, password, userId) =>
      whileConnecting(address, password, userId, async (cookie, headers) => {
        const made = await auth.api.enableTwoFactor({ body: { password, method: 'totp' }, headers: headers(cookie) });
        if (!('totpURI' in made) || typeof made.totpURI !== 'string') throw new Error('Better Auth made no authenticator key.');
        // Better Auth also makes paper codes. Staff have none (choice S6), so these are dropped here and never shown.
        return { value: { uri: made.totpURI }, cookie };
      }),

    connectAuthenticator: (address, password, code, userId) =>
      whileConnecting(address, password, userId, async (cookie, headers): Promise<{ value: 'right' | 'wrong'; cookie: string }> => {
        try {
          const verified = await auth.api.verifyTOTP({ body: { code, trustDevice: false }, headers: headers(cookie), returnHeaders: true });
          // Better Auth replaces the session when an authenticator is connected.
          return { value: 'right', cookie: cookieOf(verified.headers, '.session_token') ?? cookie };
        } catch (error) {
          if (refusalOf(error) === 'INVALID_CODE') return { value: 'wrong', cookie };
          throw error;
        }
      }),

    checkPassword: (address, password) =>
      leavingNoSession(async (headers): Promise<PasswordCheck> => {
        let result;
        try {
          result = await auth.api.signInEmail({ body: { email: address, password }, headers: headers(), returnHeaders: true });
        } catch (error) {
          const refusal = refusalOf(error);
          if (refusal === 'INVALID_EMAIL_OR_PASSWORD' || refusal === 'INVALID_EMAIL') return { kind: 'wrong' };
          if (refusal === 'FAILED_TO_CREATE_SESSION') return { kind: 'refused' };
          throw error;
        }

        const body = result.response as { twoFactorRedirect?: unknown; token?: unknown };
        if (body.twoFactorRedirect !== true) {
          // No authenticator on this account: Better Auth signed it in outright.
          const userId = result.response.user?.id;
          if (typeof body.token !== 'string' || typeof userId !== 'string') throw new Error('Better Auth answered a sign-in in an unknown way.');
          await endSession(body.token, result.headers, headers);
          return (await statusOfAllowed(userId)) === 'pending' ? { kind: 'setup_needed', userId } : { kind: 'refused' };
        }
        const challenge = cookieOf(result.headers, '.two_factor');
        // Better Auth does not say whose challenge it is. It looked the account up by this same address.
        const { rows } = await pool.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [address]);
        if (challenge === null || rows[0] === undefined) throw new Error('Better Auth issued no challenge.');
        return { kind: 'code_needed', challenge, userId: rows[0].id };
      }),

    checkCode: (challenge, code, userId) =>
      leavingNoSession(async (headers): Promise<CodeCheck> => {
        let result;
        try {
          result = await auth.api.verifyTOTP({ body: { code, trustDevice: false }, headers: headers(challenge), returnHeaders: true });
        } catch (error) {
          switch (refusalOf(error)) {
            case 'INVALID_CODE':
              return 'wrong';
            case 'INVALID_TWO_FACTOR_COOKIE':
            case 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE':
              return 'over';
            case 'ACCOUNT_TEMPORARILY_LOCKED':
              return 'locked';
            case 'TOTP_NOT_ENABLED':
            case 'FAILED_TO_CREATE_SESSION':
              return 'refused';
            default:
              throw error;
          }
        }
        await endSession(result.response.token, result.headers, headers);
        if (result.response.user.id !== userId) throw new Error('A code was checked for another account.');
        return 'right';
      }),
  };
}
