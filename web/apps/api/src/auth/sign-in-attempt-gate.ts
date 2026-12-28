import { randomUUID } from 'node:crypto';

import type { PasswordAttemptLimiter } from './password-attempts.ts';

/**
 * Where the per-account password attempt limit runs (section 26.2).
 *
 * The reservation must happen after Better Auth's per-address limit, or one
 * address could add counts to an account with requests that limit refuses and
 * that never reach a password check. Better Auth 1.7.31 orders a request like
 * this (verified in node_modules):
 *
 *   better-call router `handler`  -> `config.onRequest`, which is
 *   better-auth `api/index.mjs` `onRequest` -> `onRequestRateLimit` (the
 *   per-address limit; a refusal returns a 429 here and stops) -> route,
 *   body, and router middleware -> the endpoint -> `dispatchAuthEndpoint`
 *   -> `runBeforeHooks` (this gate) -> the endpoint body, which checks the
 *   password.
 *
 * So the gate is a Better Auth `hooks.before` for `/sign-in/email`. It still
 * reserves before the password is checked, in one atomic statement.
 *
 * The DROMEX transport opens one entry per forwarded sign-in and passes its
 * random reference in an internal header it sets itself after stripping any
 * client copy. The hook records what happened in that entry, so the transport
 * knows whether the attempt was reserved, refused, or failed, and whether the
 * reservation reached the limit. A Better Auth call that carries no reference
 * (a server-side `auth.api` call, such as the terminal commands) is not
 * counted here.
 */

export const ATTEMPT_REF_HEADER = 'x-dromex-attempt-ref';

export type SignInAttemptOutcome =
  | { kind: 'reserved'; reachedLimit: boolean }
  | { kind: 'refused'; retryAfterSeconds: number }
  | { kind: 'fault' };

export interface SignInAttempt {
  /** The value for {@link ATTEMPT_REF_HEADER}. */
  ref: string;
  /** `null` when Better Auth never reached the gate, for example after its per-address limit refused. */
  outcome(): SignInAttemptOutcome | null;
  close(): void;
}

/** Thrown by the hook to stop Better Auth before it checks a password. */
export class SignInAttemptStopped extends Error {
  constructor() {
    super('The sign-in attempt was stopped before the password check.');
    this.name = 'SignInAttemptStopped';
  }
}

export interface SignInAttemptGate {
  open(): SignInAttempt;
  /**
   * The Better Auth before-hook body for `/sign-in/email`. Records the outcome
   * for the referenced entry and throws {@link SignInAttemptStopped} unless
   * the attempt was reserved.
   */
  beforePasswordCheck(headers: Headers | undefined, body: unknown): Promise<void>;
}

const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function createSignInAttemptGate(limiter: PasswordAttemptLimiter): SignInAttemptGate {
  if (typeof limiter?.reserve !== 'function') throw new Error('The sign-in attempt gate requires the password attempt limit.');
  const pending = new Map<string, { outcome: SignInAttemptOutcome | null }>();

  return {
    open() {
      const ref = randomUUID();
      const entry = { outcome: null as SignInAttemptOutcome | null };
      pending.set(ref, entry);
      return {
        ref,
        outcome: () => entry.outcome,
        close: () => {
          pending.delete(ref);
        },
      };
    },

    async beforePasswordCheck(headers, body) {
      const ref = headers?.get(ATTEMPT_REF_HEADER) ?? null;
      if (ref === null || !REF.test(ref)) return;
      const entry = pending.get(ref);
      // An unknown reference never came from the transport: stop, count nothing.
      if (entry === undefined || entry.outcome !== null) throw new SignInAttemptStopped();
      const email = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as { email?: unknown }).email : undefined;
      // Better Auth refuses a body without a string name before any password check.
      if (typeof email !== 'string') return;
      try {
        const reservation = await limiter.reserve(email);
        entry.outcome = reservation.allowed
          ? { kind: 'reserved', reachedLimit: reservation.reachedLimit }
          : { kind: 'refused', retryAfterSeconds: reservation.retryAfterSeconds };
      } catch {
        entry.outcome = { kind: 'fault' };
      }
      if (entry.outcome.kind !== 'reserved') throw new SignInAttemptStopped();
    },
  };
}
