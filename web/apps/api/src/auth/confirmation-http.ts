import type { FastifyInstance } from 'fastify';

import { CONFIRMATION_SECONDS, type OwnerConfirmation } from './owner-confirmation.ts';
import type { PasswordAttemptLimiter } from './password-attempts.ts';
import { PASSWORD_MAX_LENGTH } from './config.ts';
import { securityEvent, type SecurityAudit } from './security-audit.ts';
import {
  AUTH_BODY_LIMIT,
  FORBIDDEN,
  INTERNAL_ERROR,
  errorName,
  requestCookie,
  type AuthRoutesDependencies,
} from './http.ts';

/**
 * `POST /api/owner/confirmation` (DEC-710): the signed-in Owner gives the
 * password and an authenticator code again. Only an authenticator code counts;
 * recovery codes are never looked at. Attempts are limited per account, apart
 * from sign-in, and the count is cleared only when both are right. Neither
 * value is logged or audited.
 */

export interface ConfirmationFactors {
  /** Checks the password of the session named by the cookie in `headers`. */
  password(headers: Headers, password: string): Promise<Response>;
  /** Checks an authenticator code for that session's user. */
  code(headers: Headers, code: string): Promise<Response>;
}

export interface ConfirmationRoutesDependencies {
  auth: AuthRoutesDependencies;
  factors: ConfirmationFactors;
  confirmation: OwnerConfirmation;
  attempts: PasswordAttemptLimiter;
  audit: Pick<SecurityAudit, 'record'>;
}

const PATH = '/api/owner/confirmation';
const INVALID_REQUEST = { error: 'invalid_request' } as const;
/** 403, not 401: the session is fine, the confirmation is not. */
const CONFIRMATION_FAILED = { error: 'confirmation_failed' } as const;
const SIX_DIGITS = /^[0-9]{6}$/;
const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;

function readBody(body: unknown): { password: string; code: string } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body).sort();
  if (keys.length !== 2 || keys[0] !== 'code' || keys[1] !== 'password') return null;
  const { password, code } = body as { password: unknown; code: unknown };
  if (typeof password !== 'string' || password.length === 0 || password.length > PASSWORD_MAX_LENGTH) return null;
  return typeof code === 'string' && SIX_DIGITS.test(code) ? { password, code } : null;
}

/** `false` for a wrong value; anything else that is not success throws. */
async function accepted(check: Promise<Response>): Promise<boolean> {
  const response = await check;
  await response.body?.cancel();
  if (response.ok) return true;
  if (response.status === 400 || response.status === 401) return false;
  throw new Error('A confirmation factor could not be checked.');
}

export function registerConfirmationRoutes(app: FastifyInstance, deps: ConfirmationRoutesDependencies): void {
  if (typeof deps?.factors?.password !== 'function' || typeof deps.factors.code !== 'function') {
    throw new Error('Owner confirmation requires the password and code checks.');
  }

  app.post(
    PATH,
    {
      config: { access: 'owner' },
      bodyLimit: AUTH_BODY_LIMIT,
      onSend: async (_request, reply, payload) => {
        reply.header('cache-control', 'no-store');
        return payload;
      },
    },
    async (request, reply) => {
      const identity = request.dromexIdentity;
      if (identity === null || identity.principal.isOwner !== true) return reply.code(403).send(FORBIDDEN);
      const input = readBody(request.body);
      if (input === null) return reply.code(400).send(INVALID_REQUEST);

      const { id: userId, name } = identity.user;
      const address = AUDITABLE_ADDRESS.test(request.ip) ? request.ip : null;
      const token = requestCookie(request, deps.auth.cookies.sessionToken);
      if (token === null) return reply.code(403).send(FORBIDDEN);
      const headers = () => new Headers({ cookie: `${deps.auth.cookies.sessionToken}=${token}` });

      const refuse = async (reason: 'invalid_password' | 'invalid_code' | 'code_replayed') => {
        await deps.audit
          .record(securityEvent('owner_confirmation_failed', 'failure', { userId, name }, null, address, { reason }))
          .catch((error: unknown) => {
            request.log.warn({ errorName: errorName(error) }, 'recording a failed confirmation failed');
          });
        return reply.code(403).send(CONFIRMATION_FAILED);
      };

      try {
        // Counted before either value is checked.
        const reservation = await deps.attempts.reserve(userId);
        if (!reservation.allowed) {
          if (reservation.retryAfterSeconds >= 1 && reservation.retryAfterSeconds <= 3600) {
            reply.header('retry-after', String(reservation.retryAfterSeconds));
          }
          return reply.code(429).send({ error: 'too_many_requests' });
        }
        if (!(await accepted(deps.factors.password(headers(), input.password)))) return await refuse('invalid_password');
        if (!(await accepted(deps.factors.code(headers(), input.code)))) return await refuse('invalid_code');
        if ((await deps.auth.replay.record(userId, input.code)) !== 'accepted') return await refuse('code_replayed');

        await deps.audit.record(securityEvent('owner_confirmed', 'success', { userId, name }, null, address));
        await deps.confirmation.confirm(userId, identity.session.id);
        await deps.attempts.clear(userId).catch((error: unknown) => {
          request.log.warn({ errorName: errorName(error) }, 'clearing the confirmation attempt count failed');
        });
        return reply.code(200).send({ confirmedForSeconds: CONFIRMATION_SECONDS });
      } catch (error) {
        request.log.error({ errorName: errorName(error) }, 'confirming the Owner failed');
        return reply.code(500).send(INTERNAL_ERROR);
      }
    },
  );
}
