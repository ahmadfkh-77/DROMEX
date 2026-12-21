import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerAuthenticationGuard, type AuthBackend, type AuthRoutesDependencies } from '../../src/auth/http.ts';
import { registerLostRecoveryRoutes } from '../../src/auth/lost-recovery-http.ts';
import type { LostRecoveryNotice } from '../../src/auth/lost-recovery.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// The Owner's view of a server-started recovery (DEC-583, DEC-709): the warning
// and the cancel, which needs the password and a code again.

const COOKIES = TEST_COOKIE_NAMES;
const SESSION_COOKIE = `${COOKIES.sessionToken}=owner-signed-session`;
const browser = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

const OWNER: Principal = {
  userId: 'user_owner',
  status: 'active',
  isOwner: true,
  mfaCompletedAt: new Date(Date.now() - 86_400_000),
  credentialsChangedAt: null,
  sessionsRevokedAt: null,
};
const NOTICE: LostRecoveryNotice = {
  state: 'pending',
  startedAt: '2026-12-21T10:00:00.000Z',
  notBefore: '2026-12-22T10:00:00.000Z',
  waitSkipped: false,
};

function response(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const apps: FastifyInstance[] = [];

async function buildApp(options: { principal?: Principal; confirmed?: boolean; cancel?: 'ok' | 'not_pending' | 'not_eligible'; fails?: boolean } = {}) {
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
  const deps: AuthRoutesDependencies = {
    backend,
    principals: { findByUserId: vi.fn(async () => options.principal ?? OWNER) },
    replay: { record: vi.fn(async () => 'accepted' as const) },
    recoverySessions: { isRecoverySession: vi.fn(async () => false) },
    ownerRefusals: { recordOwnerRefusal: vi.fn(async () => undefined) },
    passwordAttempts: { reserve: vi.fn(async () => ({ allowed: true as const, reachedLimit: false })), clear: vi.fn(async () => undefined) },
    signInAttempts: { open: () => ({ ref: crypto.randomUUID(), outcome: () => null, close: () => undefined }) },
    signInAudit: { record: vi.fn(async () => undefined), targetOf: vi.fn(async () => null) },
    cookies: COOKIES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
  };
  const store = {
    open: vi.fn(async () => {
      if (options.fails) throw new Error('synthetic fault');
      return NOTICE;
    }),
    cancel: vi.fn(async () => {
      const kind = options.cancel ?? 'ok';
      return kind === 'ok' ? { ok: true as const } : { ok: false as const, error: kind };
    }),
    recordRefusal: vi.fn(async () => undefined),
  };
  const confirmation = { consume: vi.fn(async () => options.confirmed ?? true) };
  const app = Fastify({ logger: false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, deps);
  registerLostRecoveryRoutes(app, { auth: deps, store, confirmation });
  await app.ready();
  apps.push(app);
  return { app, store, confirmation };
}

const cancel = (app: FastifyInstance, payload: unknown = {}, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/owner/recovery/lost/cancel', headers: { ...browser, cookie: SESSION_COOKIE, ...headers }, payload: payload as object });

describe('server-started Owner recovery on the dashboard (DEC-583, DEC-709)', () => {
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close();
  });

  it('shows the open recovery to the Owner, never cached', async () => {
    const { app } = await buildApp();
    const reply = await app.inject({ method: 'GET', url: '/api/owner/recovery/lost', headers: { cookie: SESSION_COOKIE } });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ recovery: NOTICE });
    expect(reply.headers['cache-control']).toBe('no-store');
  });

  it('refuses everyone but a signed-in Owner', async () => {
    const anonymous = await buildApp();
    expect((await anonymous.app.inject({ method: 'GET', url: '/api/owner/recovery/lost' })).statusCode).toBe(401);
    expect((await cancel(anonymous.app, {}, { cookie: '' })).statusCode).toBe(401);

    const admin = await buildApp({ principal: { ...OWNER, isOwner: false } });
    expect((await admin.app.inject({ method: 'GET', url: '/api/owner/recovery/lost', headers: { cookie: SESSION_COOKIE } })).statusCode).toBe(403);
    expect((await cancel(admin.app)).statusCode).toBe(403);
    expect(admin.store.cancel).not.toHaveBeenCalled();
  });

  it('cancels only after a fresh password and code, which it uses up', async () => {
    const { app, store, confirmation } = await buildApp();
    const reply = await cancel(app);
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ cancelled: true });
    expect(confirmation.consume).toHaveBeenCalledWith('user_owner', 'session_internal_id');
    expect(store.cancel).toHaveBeenCalledWith({ userId: 'user_owner', name: 'Synthetic Owner' }, 'dashboard', '127.0.0.1');
  });

  it('refuses an unconfirmed cancel and records why', async () => {
    const { app, store } = await buildApp({ confirmed: false });
    const reply = await cancel(app);
    expect(reply.statusCode).toBe(403);
    expect(reply.json()).toEqual({ error: 'confirmation_required' });
    expect(store.cancel).not.toHaveBeenCalled();
    expect(store.recordRefusal).toHaveBeenCalledWith({ userId: 'user_owner', name: 'Synthetic Owner' }, 'not_confirmed', '127.0.0.1');
  });

  it('answers 409 when nothing is pending, and refuses a body or a foreign Origin', async () => {
    const { app } = await buildApp({ cancel: 'not_pending' });
    const none = await cancel(app);
    expect(none.statusCode).toBe(409);
    expect(none.json()).toEqual({ error: 'not_pending' });
    expect((await cancel(app, { anything: 1 })).statusCode).toBe(400);
    expect((await cancel(app, {}, { origin: 'https://evil.example' })).statusCode).toBe(403);
  });

  it('answers a store fault with one generic error and no detail', async () => {
    const { app } = await buildApp({ fails: true });
    const reply = await app.inject({ method: 'GET', url: '/api/owner/recovery/lost', headers: { cookie: SESSION_COOKIE } });
    expect(reply.statusCode).toBe(500);
    expect(JSON.stringify(reply.json())).not.toContain('synthetic');
  });
});
