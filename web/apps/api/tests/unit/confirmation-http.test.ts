import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerAuthenticationGuard, type AuthBackend, type AuthRoutesDependencies } from '../../src/auth/http.ts';
import { registerConfirmationRoutes } from '../../src/auth/confirmation-http.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// The Owner's password-and-code confirmation (DEC-497, DEC-701 (2)): both are
// checked for the signed-in Owner, under the per-account attempt limit, before
// a sensitive change is allowed for ten minutes.

const COOKIES = TEST_COOKIE_NAMES;
const SESSION_COOKIE = `${COOKIES.sessionToken}=owner-signed-session`;
const PASSWORD = 'synthetic-password-value';

const OWNER: Principal = {
  userId: 'user_owner',
  status: 'active',
  isOwner: true,
  mfaCompletedAt: new Date(Date.now() - 86_400_000),
  credentialsChangedAt: null,
  sessionsRevokedAt: null,
};

function response(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const apps: FastifyInstance[] = [];

async function buildApp(
  options: { passwordStatus?: number; codeStatus?: number; replayed?: boolean; limited?: boolean; principal?: Principal } = {},
) {
  const backend = {
    handle: vi.fn(async () => response(404)),
    getSession: vi.fn(async (headers: Headers) =>
      (headers.get('cookie') ?? '').includes('owner-signed-session')
        ? response(200, {
            session: { id: 'session_internal_id', createdAt: new Date().toISOString() },
            user: { id: 'user_owner', name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true },
          })
        : response(200, null),
    ),
    signOut: vi.fn(async () => response(200)),
  } satisfies AuthBackend;
  const limiter = {
    reserve: vi.fn(async () =>
      options.limited ? { allowed: false as const, retryAfterSeconds: 600 } : { allowed: true as const, reachedLimit: false },
    ),
    clear: vi.fn(async () => undefined),
  };
  const replay = { record: vi.fn(async () => (options.replayed ? ('replayed' as const) : ('accepted' as const))) };
  const deps: AuthRoutesDependencies = {
    backend,
    principals: { findByUserId: vi.fn(async () => options.principal ?? OWNER) },
    replay,
    recoverySessions: { isRecoverySession: vi.fn(async () => false) },
    ownerRefusals: { recordOwnerRefusal: vi.fn(async () => undefined) },
    passwordAttempts: limiter,
    signInAttempts: { open: () => ({ ref: crypto.randomUUID(), outcome: () => null, close: () => undefined }) },
    signInAudit: { record: vi.fn(async () => undefined), targetOf: vi.fn(async () => null) },
    cookies: COOKIES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
  };
  const signInCounter = { reserve: vi.fn(), clear: vi.fn() };
  const factors = {
    password: vi.fn(async () => response(options.passwordStatus ?? 200)),
    code: vi.fn(async () => response(options.codeStatus ?? 200)),
  };
  const confirmation = { confirm: vi.fn(async () => undefined), isRecent: vi.fn(async () => false), consume: vi.fn(async () => false) };
  const audit = { record: vi.fn(async () => undefined) };
  const app = Fastify({ logger: false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, deps);
  const attempts = limiter;
  registerConfirmationRoutes(app, { auth: { ...deps, passwordAttempts: signInCounter }, factors, confirmation, audit, attempts });
  await app.ready();
  apps.push(app);
  return { app, factors, confirmation, audit, limiter, replay, signInCounter };
}

function confirm(app: FastifyInstance, payload: unknown = { password: PASSWORD, code: '123456' }, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/owner/confirmation',
    headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json', cookie: SESSION_COOKIE, ...headers },
    payload: payload as object,
  });
}

const eventsOf = (audit: { record: ReturnType<typeof vi.fn> }) =>
  audit.record.mock.calls.map(([event]) => [event.type, event.outcome, event.reason]);

describe('Owner confirmation (DEC-497)', () => {
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close();
  });

  it('confirms this session after the right password and code, and clears the attempt count', async () => {
    const { app, factors, confirmation, audit, limiter, replay, signInCounter } = await buildApp();

    const reply = await confirm(app);

    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ confirmedForSeconds: 600 });
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(factors.password).toHaveBeenCalledOnce();
    expect(factors.code).toHaveBeenCalledOnce();
    expect(replay.record).toHaveBeenCalledWith('user_owner', '123456');
    expect(confirmation.confirm).toHaveBeenCalledWith('user_owner', 'session_internal_id');
    expect(limiter.reserve).toHaveBeenCalledWith('user_owner');
    expect(limiter.clear).toHaveBeenCalledWith('user_owner');
    expect(eventsOf(audit)).toEqual([['owner_confirmed', 'success', null]]);
    // Counted apart from sign-in.
    expect(signInCounter.reserve).not.toHaveBeenCalled();
  });

  it.each([
    ['a wrong password', { passwordStatus: 400 }, 'invalid_password'],
    ['a wrong code', { codeStatus: 401 }, 'invalid_code'],
    ['a code already used', { replayed: true }, 'code_replayed'],
  ])('refuses %s with one answer, keeps the attempt counted, and records why', async (_label, options, reason) => {
    const { app, confirmation, audit, limiter, factors } = await buildApp(options);

    const reply = await confirm(app);

    expect(reply.statusCode).toBe(403);
    expect(reply.json()).toEqual({ error: 'confirmation_failed' });
    expect(confirmation.confirm).not.toHaveBeenCalled();
    expect(limiter.clear).not.toHaveBeenCalled();
    expect(eventsOf(audit)).toEqual([['owner_confirmation_failed', 'failure', reason]]);
    if (reason === 'invalid_password') expect(factors.code).not.toHaveBeenCalled();
  });

  it('checks nothing once the attempt limit is reached', async () => {
    const { app, factors, confirmation } = await buildApp({ limited: true });

    const reply = await confirm(app);

    expect(reply.statusCode).toBe(429);
    expect(reply.headers['retry-after']).toBe('600');
    expect(factors.password).not.toHaveBeenCalled();
    expect(confirmation.confirm).not.toHaveBeenCalled();
  });

  it.each([{ passwordStatus: 500 }, { codeStatus: 500 }])('confirms nothing when a check itself fails', async (options) => {
    const { app, confirmation } = await buildApp(options);

    expect((await confirm(app)).statusCode).toBe(500);
    expect(confirmation.confirm).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['no code', { password: PASSWORD }],
    ['a short code', { password: PASSWORD, code: '123' }],
    ['an empty password', { password: '', code: '123456' }],
    ['an extra field', { password: PASSWORD, code: '123456', trustDevice: true }],
  ])('refuses %s before counting an attempt', async (_label, payload) => {
    const { app, limiter } = await buildApp();

    expect((await confirm(app, payload)).statusCode).toBe(400);
    expect(limiter.reserve).not.toHaveBeenCalled();
  });

  it('refuses a non-Owner, a foreign Origin, and no session', async () => {
    const admin = await buildApp({ principal: { ...OWNER, isOwner: false } });
    expect((await confirm(admin.app)).statusCode).toBe(403);
    const { app, factors } = await buildApp();
    expect((await confirm(app, undefined, { origin: 'https://evil.example.test' })).statusCode).toBe(403);
    expect((await confirm(app, undefined, { cookie: '' })).statusCode).toBe(401);
    expect(admin.factors.password).not.toHaveBeenCalled();
    expect(factors.password).not.toHaveBeenCalled();
  });
});
