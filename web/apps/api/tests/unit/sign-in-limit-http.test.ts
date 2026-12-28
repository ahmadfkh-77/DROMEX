import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  registerAuthenticationGuard,
  registerAuthRoutes,
  type AuthBackend,
  type AuthRoutesDependencies,
} from '../../src/auth/http.ts';
import type { PasswordAttemptLimiter, PasswordAttemptReservation } from '../../src/auth/password-attempts.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { ATTEMPT_REF_HEADER, createSignInAttemptGate, type SignInAttemptGate } from '../../src/auth/sign-in-attempt-gate.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// Slice 1 at the HTTP transport: every password Better Auth is about to check
// is reserved against the per-account limit first, inside Better Auth's
// before hook, which runs only after its per-address limit admitted the
// request. A refused reservation is never checked, a request the per-address
// limit refuses is never counted, and only a verified password clears the
// count. The fake backend below calls the gate exactly where Better Auth
// 1.7.31 calls its before hooks.

const COOKIES = TEST_COOKIE_NAMES;
const CHALLENGE = `${COOKIES.twoFactor}=signed-challenge-value; Max-Age=300; Path=/; HttpOnly; Secure; SameSite=Lax`;
const NAME = 'owner@synthetic.invalid';
const PASSWORD = 'a synthetic passphrase value';

function jsonResponse(status: number, body: unknown, setCookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

const challengeResponse = () => jsonResponse(200, { twoFactorRedirect: true }, [CHALLENGE]);
const wrongPasswordResponse = () => jsonResponse(401, { code: 'INVALID_EMAIL_OR_PASSWORD' });

/** Better Auth, reduced to its order: per-address limit, then before hooks, then the password check. */
function backendAnswering(answer: () => Response, options: { addressLimited?: boolean } = {}) {
  const seen: Array<{ ref: string | null }> = [];
  let gate: SignInAttemptGate | null = null;
  const verify = vi.fn(async () => answer());
  const backend = {
    handle: vi.fn(async (request: Request) => {
      seen.push({ ref: request.headers.get(ATTEMPT_REF_HEADER) });
      if (options.addressLimited) return jsonResponse(429, {});
      try {
        await gate?.beforePasswordCheck(request.headers, await request.clone().json());
      } catch {
        return jsonResponse(500, {});
      }
      return verify();
    }),
    getSession: vi.fn(async () => jsonResponse(200, null)),
    signOut: vi.fn(async () => jsonResponse(200, { success: true })),
  } satisfies AuthBackend;
  return Object.assign(backend, {
    verify,
    seen,
    attach: (value: SignInAttemptGate) => {
      gate = value;
    },
  });
}

type FakeBackend = ReturnType<typeof backendAnswering>;

function limiter(decision: PasswordAttemptReservation | Error = { allowed: true, reachedLimit: false }) {
  return {
    reserve: vi.fn(async (_typed: string) => {
      if (decision instanceof Error) throw decision;
      return decision;
    }),
    clear: vi.fn(async (_typed: string) => undefined),
  } satisfies PasswordAttemptLimiter;
}

const OWNER: Principal = {
  userId: 'user_synthetic',
  status: 'active',
  isOwner: true,
  mfaCompletedAt: new Date('2026-09-13T09:00:00.000Z'),
  credentialsChangedAt: null,
  sessionsRevokedAt: null,
};

function deps(backend: FakeBackend, attempts: PasswordAttemptLimiter): AuthRoutesDependencies {
  const signInAttempts = createSignInAttemptGate(attempts);
  backend.attach(signInAttempts);
  return {
    backend,
    principals: { findByUserId: vi.fn(async () => OWNER) },
    replay: { record: vi.fn(async () => 'accepted' as const) },
    recoverySessions: { isRecoverySession: vi.fn(async () => false) },
    ownerRefusals: { recordOwnerRefusal: vi.fn(async () => undefined) },
    passwordAttempts: attempts,
    signInAttempts,
    signInAudit: { record: vi.fn(async () => undefined), targetOf: vi.fn(async () => null) },
    cookies: COOKIES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
  };
}

const apps: FastifyInstance[] = [];

async function buildApp(dependencies: AuthRoutesDependencies): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, dependencies);
  registerAuthRoutes(app, dependencies);
  await app.ready();
  apps.push(app);
  return app;
}

function signIn(app: FastifyInstance, payload: unknown = { email: NAME, password: PASSWORD }, extra: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json', ...extra },
    payload: payload as object,
  });
}

describe('sign-in password attempt limit (transport)', () => {
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close();
    vi.restoreAllMocks();
  });

  it('reserves an attempt for the typed name before the password is checked', async () => {
    const backend = backendAnswering(wrongPasswordResponse);
    const attempts = limiter();
    const order: string[] = [];
    attempts.reserve.mockImplementation(async () => {
      order.push('reserve');
      return { allowed: true, reachedLimit: false };
    });
    backend.verify.mockImplementation(async () => {
      order.push('verify');
      return wrongPasswordResponse();
    });
    const app = await buildApp(deps(backend, attempts));

    const response = await signIn(app);

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_credentials' });
    expect(order).toEqual(['reserve', 'verify']);
    expect(attempts.reserve).toHaveBeenCalledWith(NAME);
    expect(attempts.clear).not.toHaveBeenCalled();
  });

  it('refuses a blocked name with the generic limit response and never checks the password', async () => {
    const backend = backendAnswering(challengeResponse);
    const attempts = limiter({ allowed: false, retryAfterSeconds: 540 });
    const app = await buildApp(deps(backend, attempts));

    const response = await signIn(app);

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({ error: 'too_many_requests' });
    expect(response.headers['retry-after']).toBe('540');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(backend.verify).not.toHaveBeenCalled();
  });

  it('refuses a blocked name identically whether or not the account exists, even with the right password', async () => {
    // The limiter is keyed by the typed name alone, so the transport cannot
    // and does not ask whether an account exists before refusing.
    const bodies: string[] = [];
    for (const name of [NAME, 'nobody@synthetic.invalid']) {
      const backend = backendAnswering(challengeResponse);
      const app = await buildApp(deps(backend, limiter({ allowed: false, retryAfterSeconds: 60 })));
      const response = await signIn(app, { email: name, password: PASSWORD });
      bodies.push(`${response.statusCode} ${response.body} ${response.headers['retry-after']}`);
      expect(backend.verify).not.toHaveBeenCalled();
    }
    expect(bodies[0]).toBe(bodies[1]);
  });

  it('clears the count only when Better Auth accepted the password', async () => {
    const backend = backendAnswering(challengeResponse);
    const attempts = limiter();
    const app = await buildApp(deps(backend, attempts));

    const response = await signIn(app);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ mfaRequired: true });
    expect(attempts.clear).toHaveBeenCalledWith(NAME);
  });

  it('keeps the count for a server fault after the reservation', async () => {
    const attempts = limiter();
    const app = await buildApp(deps(backendAnswering(() => jsonResponse(500, {})), attempts));
    expect((await signIn(app)).statusCode).toBe(500);
    expect(attempts.reserve).toHaveBeenCalledTimes(1);
    expect(attempts.clear).not.toHaveBeenCalled();
  });

  it('counts nothing for a request Better Auth’s per-address limit refused before any password check', async () => {
    const attempts = limiter();
    const backend = backendAnswering(challengeResponse, { addressLimited: true });
    const app = await buildApp(deps(backend, attempts));
    for (let request = 0; request < 30; request += 1) {
      const response = await signIn(app);
      expect(response.statusCode).toBe(429);
      expect(response.json()).toEqual({ error: 'too_many_requests' });
    }
    expect(attempts.reserve).not.toHaveBeenCalled();
    expect(attempts.clear).not.toHaveBeenCalled();
  });

  it('passes its own attempt reference to Better Auth and never the client’s', async () => {
    const backend = backendAnswering(wrongPasswordResponse);
    const attempts = limiter();
    const app = await buildApp(deps(backend, attempts));
    const forged = '00000000-0000-4000-8000-000000000000';

    await signIn(app, undefined, { [ATTEMPT_REF_HEADER]: forged });

    expect(backend.seen).toHaveLength(1);
    expect(backend.seen[0]!.ref).not.toBeNull();
    expect(backend.seen[0]!.ref).not.toBe(forged);
    expect(attempts.reserve).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the limit cannot be checked: no password is verified', async () => {
    const backend = backendAnswering(challengeResponse);
    const app = await buildApp(deps(backend, limiter(new Error('synthetic database failure'))));

    const response = await signIn(app);

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: 'internal_error' });
    expect(backend.verify).not.toHaveBeenCalled();
  });

  it('still answers success when clearing fails: the count simply stays until the window passes', async () => {
    const backend = backendAnswering(challengeResponse);
    const attempts = limiter();
    attempts.clear.mockRejectedValueOnce(new Error('synthetic database failure'));
    const app = await buildApp(deps(backend, attempts));

    const response = await signIn(app);
    expect(response.statusCode).toBe(200);
  });

  it('forwards a body without a string name unchanged, reserving nothing, because Better Auth refuses it before any password check', async () => {
    const backend = backendAnswering(wrongPasswordResponse);
    const attempts = limiter();
    const app = await buildApp(deps(backend, attempts));

    const response = await signIn(app, { email: 42, password: PASSWORD });

    expect(response.statusCode).toBe(401);
    expect(attempts.reserve).not.toHaveBeenCalled();
  });

  it('refuses to start without a password attempt limiter or its sign-in gate', () => {
    for (const missing of ['passwordAttempts', 'signInAttempts'] as const) {
      const app = Fastify({ logger: false });
      apps.push(app);
      const incomplete = { ...deps(backendAnswering(challengeResponse), limiter()) } as Partial<AuthRoutesDependencies>;
      delete incomplete[missing];
      expect(() => registerAuthRoutes(app, incomplete as AuthRoutesDependencies), missing).toThrow(/password attempt|sign-in attempt/i);
    }
  });
});

describe('sign-in attempt gate (the Better Auth before hook)', () => {
  it('counts nothing for a call without the transport’s reference, such as a server-side call', async () => {
    const attempts = limiter();
    const gate = createSignInAttemptGate(attempts);
    await gate.beforePasswordCheck(new Headers(), { email: NAME, password: PASSWORD });
    await gate.beforePasswordCheck(undefined, { email: NAME, password: PASSWORD });
    expect(attempts.reserve).not.toHaveBeenCalled();
  });

  it('stops a well-formed reference the transport never opened, and one already used', async () => {
    const attempts = limiter();
    const gate = createSignInAttemptGate(attempts);
    await expect(
      gate.beforePasswordCheck(new Headers({ [ATTEMPT_REF_HEADER]: '00000000-0000-4000-8000-000000000000' }), { email: NAME }),
    ).rejects.toThrow();
    const attempt = gate.open();
    const headers = new Headers({ [ATTEMPT_REF_HEADER]: attempt.ref });
    await gate.beforePasswordCheck(headers, { email: NAME });
    await expect(gate.beforePasswordCheck(headers, { email: NAME })).rejects.toThrow();
    expect(attempts.reserve).toHaveBeenCalledTimes(1);
    attempt.close();
  });

  it('records the outcome for the transport and forgets it on close', async () => {
    const gate = createSignInAttemptGate(limiter({ allowed: true, reachedLimit: true }));
    const attempt = gate.open();
    expect(attempt.outcome()).toBeNull();
    await gate.beforePasswordCheck(new Headers({ [ATTEMPT_REF_HEADER]: attempt.ref }), { email: NAME });
    expect(attempt.outcome()).toEqual({ kind: 'reserved', reachedLimit: true });
    attempt.close();
    await expect(gate.beforePasswordCheck(new Headers({ [ATTEMPT_REF_HEADER]: attempt.ref }), { email: NAME })).rejects.toThrow();
  });
});
