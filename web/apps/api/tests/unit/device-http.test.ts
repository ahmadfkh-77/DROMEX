import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  registerAuthenticationGuard,
  type AuthBackend,
  type AuthRoutesDependencies,
} from '../../src/auth/http.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { registerDeviceRoutes } from '../../src/devices/device-http.ts';
import type { DeviceRegistry, DeviceView } from '../../src/devices/device-registry.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// Slice 3 at the HTTP layer (section 26.2, DEC-580, DEC-701 (3)): a device is
// registered only from a fresh, MFA-complete Owner sign-in, which then ends;
// the device credential reaches exactly one route and nothing else; an Owner
// sign-in session is never a device credential, and a device credential is
// never a session.

const COOKIES = TEST_COOKIE_NAMES;
const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const SESSION_COOKIE = `${COOKIES.sessionToken}=owner-signed-session`;
const CREDENTIAL = `dxc1.41.1.${'A'.repeat(43)}.${'B'.repeat(43)}`;
const NEXT = `dxc1.41.2.${'C'.repeat(43)}.${'D'.repeat(43)}`;

function jsonResponse(status: number, body: unknown, setCookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

/** How signing out behaves: it works, silently leaves the session, or the check after it fails. */
type SessionEnd = 'gone' | 'left' | 'fails';

function backend(sessionAgeMs: number, sessionEnd: SessionEnd) {
  let stored = true;
  return {
    handle: vi.fn(async () => jsonResponse(404, {})),
    getSession: vi.fn(async (headers: Headers) => {
      if (!stored && sessionEnd === 'fails') return jsonResponse(500, {});
      return stored && (headers.get('cookie') ?? '').includes(`${COOKIES.sessionToken}=owner-signed-session`)
        ? jsonResponse(200, {
            session: { id: 'session_internal_id', createdAt: new Date(NOW - sessionAgeMs).toISOString() },
            user: { id: 'user_owner', name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true },
          })
        : jsonResponse(200, null);
    }),
    // Better Auth 1.7.4's sign-out answers 200 even when its deletion failed: never relied on here.
    signOut: vi.fn(async (_headers: Headers) => {
      if (sessionEnd !== 'left') stored = false;
      return jsonResponse(200, { success: true });
    }),
  } satisfies AuthBackend;
}

const OWNER: Principal = {
  userId: 'user_owner',
  status: 'active',
  isOwner: true,
  mfaCompletedAt: new Date(NOW - 86_400_000),
  credentialsChangedAt: null,
  sessionsRevokedAt: null,
};

const VIEW: DeviceView = {
  id: '41',
  platform: 'android',
  name: 'Owner phone',
  createdAt: new Date(NOW - 86_400_000).toISOString(),
  lastUsedAt: new Date(NOW - 60_000).toISOString(),
  expiresAt: new Date(NOW + 179 * 86_400_000).toISOString(),
  status: 'active',
  revokedReason: null,
};

function registry(overrides: Partial<DeviceRegistry> = {}) {
  return {
    register: vi.fn(async () => ({ ok: true as const, deviceId: '41', credential: CREDENTIAL, expiresAt: new Date(NOW + 180 * 86_400_000) })),
    abandonRegistration: vi.fn(async () => undefined),
    list: vi.fn(async () => ({ ok: true as const, devices: [VIEW] })),
    revoke: vi.fn(async () => ({ ok: true as const, device: { ...VIEW, status: 'revoked' as const, revokedReason: 'owner_revoked' as const } })),
    present: vi.fn(async (text: string) =>
      text === CREDENTIAL ? { ok: true as const, credential: NEXT, expiresAt: new Date(NOW + 180 * 86_400_000) } : { ok: false as const },
    ),
    recordRefusal: vi.fn(async () => undefined),
    ...overrides,
  } satisfies DeviceRegistry;
}

function authDeps(auth: AuthBackend, principal: Principal = OWNER): AuthRoutesDependencies {
  return {
    backend: auth,
    principals: { findByUserId: vi.fn(async () => principal) },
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
}

const apps: FastifyInstance[] = [];

async function buildApp(
  options: {
    sessionAgeMs?: number;
    /** Whether the Owner confirmed this session with password and code in the last ten minutes. */
    confirmed?: boolean;
    sessionEnd?: SessionEnd;
    devices?: DeviceRegistry;
    principal?: Principal;
    logStream?: Writable;
    recovery?: { open(): Promise<unknown> };
  } = {},
) {
  const auth = backend(options.sessionAgeMs ?? 60_000, options.sessionEnd ?? 'gone');
  const devices = options.devices ?? registry();
  const deps = authDeps(auth, options.principal);
  let confirmed = options.confirmed ?? true;
  const confirmation = {
    isRecent: vi.fn(async () => confirmed),
    // One confirmation adds one device.
    consume: vi.fn(async () => {
      const had = confirmed;
      confirmed = false;
      return had;
    }),
  };
  const app = Fastify({ logger: options.logStream ? { level: 'trace', stream: options.logStream } : false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, deps);
  registerDeviceRoutes(app, { auth: deps, devices, confirmation, ...(options.recovery === undefined ? {} : { recovery: options.recovery as never }) });
  await app.ready();
  apps.push(app);
  return { app, auth, devices, confirmation };
}

const browser = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

function register(app: FastifyInstance, payload: unknown = { name: 'Owner phone', platform: 'android' }, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/owner/devices',
    headers: { ...browser, cookie: SESSION_COOKIE, ...headers },
    payload: payload as object,
  });
}

function present(app: FastifyInstance, payload: unknown = { credential: CREDENTIAL }, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/device/credential',
    headers: { 'content-type': 'application/json', ...headers },
    payload: payload as object,
  });
}

function setCookies(header: string | string[] | undefined): string[] {
  return header === undefined ? [] : Array.isArray(header) ? header : [header];
}

describe('device routes (section 26.2)', () => {
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close();
    vi.restoreAllMocks();
  });

  it('classifies the Owner device routes as owner and the credential exchange as device-credential, and nothing else', async () => {
    const { app } = await buildApp();
    expect([...app.routeAccess.entries()].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ['GET /api/owner/devices', 'owner'],
      ['HEAD /api/owner/devices', 'owner'],
      ['POST /api/device/credential', 'device-credential'],
      ['POST /api/owner/devices', 'owner'],
      ['POST /api/owner/devices/:deviceId/revoke', 'owner'],
    ]);
  });

  describe('registration', () => {
    it('adds one device per confirmation', async () => {
      const { app, devices, confirmation } = await buildApp({ sessionEnd: 'left' });

      await register(app);
      const second = await register(app);

      expect(second.statusCode).toBe(403);
      expect(devices.register).toHaveBeenCalledOnce();
      expect(confirmation.consume).toHaveBeenCalledWith('user_owner', 'session_internal_id');
    });

    it('registers a device from a fresh Owner sign-in, then ends that sign-in session', async () => {
      const { app, auth, devices } = await buildApp({ sessionAgeMs: 5 * 60_000 });

      const response = await register(app);

      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ deviceId: '41', credential: CREDENTIAL, expiresInSeconds: 180 * 86_400 });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(devices.register).toHaveBeenCalledWith(
        { userId: 'user_owner', name: 'Synthetic Owner' },
        { name: 'Owner phone', platform: 'android' },
        '127.0.0.1',
      );
      // Signed out, then checked: the same cookie no longer finds a session.
      expect(auth.signOut).toHaveBeenCalledOnce();
      expect(auth.signOut.mock.calls[0]![0].get('cookie')).toBe(SESSION_COOKIE);
      expect(auth.getSession.mock.invocationCallOrder.at(-1)!).toBeGreaterThan(auth.signOut.mock.invocationCallOrder[0]!);
      expect(setCookies(response.headers['set-cookie']).some((cookie) => cookie.startsWith(`${COOKIES.sessionToken}=;`) && /Max-Age=0/.test(cookie))).toBe(true);
    });

    it('refuses a sign-in that was not confirmed, records why, and registers nothing', async () => {
      const devices = registry();
      const { app, auth } = await buildApp({ confirmed: false, devices });

      const response = await register(app);

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'confirmation_required' });
      expect(devices.register).not.toHaveBeenCalled();
      expect(auth.signOut).not.toHaveBeenCalled();
      expect(devices.recordRefusal).toHaveBeenCalledWith(
        { userId: 'user_owner', name: 'Synthetic Owner' },
        'device_registration_refused',
        'not_confirmed',
        '127.0.0.1',
        null,
      );
    });

    it('accepts a confirmed session', async () => {
      const { app } = await buildApp();
      expect((await register(app)).statusCode).toBe(201);
    });

    it('refuses a non-Owner, a missing or foreign Origin, and no session, before the registry is asked', async () => {
      const admin = await buildApp({ principal: { ...OWNER, isOwner: false } });
      expect((await register(admin.app)).statusCode).toBe(403);
      expect(admin.devices.register).not.toHaveBeenCalled();

      const { app, devices } = await buildApp();
      for (const origin of [undefined, 'https://evil.example.test']) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/owner/devices',
          headers: { 'content-type': 'application/json', cookie: SESSION_COOKIE, ...(origin ? { origin } : {}) },
          payload: { name: 'Owner phone', platform: 'android' },
        });
        expect(response.statusCode).toBe(403);
      }
      expect((await register(app, undefined, { cookie: '' })).statusCode).toBe(401);
      expect(devices.register).not.toHaveBeenCalled();
    });

    it.each<[string, unknown]>([
      ['an extra field', { name: 'Owner phone', platform: 'android', credential: CREDENTIAL }],
      ['an unknown platform', { name: 'Owner phone', platform: 'ios' }],
      ['an empty name', { name: '', platform: 'windows' }],
      ['a name of only spaces', { name: '   ', platform: 'windows' }],
      ['an overlong name', { name: 'n'.repeat(61), platform: 'windows' }],
      ['a name with a line break', { name: 'Owner\nphone', platform: 'android' }],
      ['a name with a right-to-left override', { name: 'Owner \u202Eenohp', platform: 'android' }],
      ['a name that is not text', { name: 42, platform: 'android' }],
    ])('refuses %s before the registry is asked', async (_label, payload) => {
      const { app, devices, auth } = await buildApp();
      const response = await register(app, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_request' });
      expect(devices.register).not.toHaveBeenCalled();
      expect(auth.signOut).not.toHaveBeenCalled();
    });

    it.each(['left', 'fails'] as const)(
      'withdraws the new device and returns no credential when the sign-in session is %s rather than confirmed gone',
      async (sessionEnd) => {
        const { app, devices } = await buildApp({ sessionEnd });

        const response = await register(app);

        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({ error: 'internal_error' });
        expect(response.body).not.toContain('dxc1');
        expect(devices.abandonRegistration).toHaveBeenCalledWith({ userId: 'user_owner', name: 'Synthetic Owner' }, '41', '127.0.0.1');
      },
    );

    it('answers the registry’s refusals with fixed codes', async () => {
      const limited = await buildApp({ devices: registry({ register: vi.fn(async () => ({ ok: false as const, error: 'device_limit' as const })) }) });
      const response = await register(limited.app);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: 'device_limit' });
      expect(limited.auth.signOut).not.toHaveBeenCalled();
    });
  });

  describe('listing and removing devices', () => {
    it('lists the Owner’s devices from any Owner session, never cached', async () => {
      const { app } = await buildApp({ sessionAgeMs: 11 * 3_600_000 });
      const response = await app.inject({ method: 'GET', url: '/api/owner/devices', headers: { cookie: SESSION_COOKIE } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ devices: [VIEW] });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).not.toContain('dxc1');
    });

    it('removes a device only from a confirmed session', async () => {
      const fresh = await buildApp({ sessionAgeMs: 60_000 });
      const ok = await fresh.app.inject({ method: 'POST', url: '/api/owner/devices/41/revoke', headers: { ...browser, cookie: SESSION_COOKIE }, payload: {} });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().device.status).toBe('revoked');
      expect(fresh.devices.revoke).toHaveBeenCalledWith({ userId: 'user_owner', name: 'Synthetic Owner' }, '41', '127.0.0.1');

      const stale = await buildApp({ confirmed: false });
      const refused = await stale.app.inject({ method: 'POST', url: '/api/owner/devices/41/revoke', headers: { ...browser, cookie: SESSION_COOKIE }, payload: {} });
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toEqual({ error: 'confirmation_required' });
      expect(stale.devices.revoke).not.toHaveBeenCalled();
      expect(stale.devices.recordRefusal).toHaveBeenCalledWith(
        { userId: 'user_owner', name: 'Synthetic Owner' },
        'device_revocation_refused',
        'not_confirmed',
        '127.0.0.1',
        '41',
      );
    });

    it('refuses a body or a malformed device reference, and maps refusals to fixed codes', async () => {
      const { app, devices } = await buildApp();
      const body = await app.inject({ method: 'POST', url: '/api/owner/devices/41/revoke', headers: { ...browser, cookie: SESSION_COOKIE }, payload: { reason: 'x' } });
      expect(body.statusCode).toBe(400);
      const malformed = await app.inject({ method: 'POST', url: '/api/owner/devices/41x/revoke', headers: { ...browser, cookie: SESSION_COOKIE }, payload: {} });
      expect(malformed.statusCode).toBe(404);
      expect(devices.revoke).not.toHaveBeenCalled();

      const missing = await buildApp({ devices: registry({ revoke: vi.fn(async () => ({ ok: false as const, error: 'not_found' as const })) }) });
      const response = await missing.app.inject({ method: 'POST', url: '/api/owner/devices/9/revoke', headers: { ...browser, cookie: SESSION_COOKIE }, payload: {} });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'not_found' });
    });
  });

  describe('the device credential', () => {
    it('exchanges a valid credential for the next one, never cached', async () => {
      const { app, devices } = await buildApp();
      const response = await present(app);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ credential: NEXT, expiresInSeconds: 180 * 86_400, ownerRecovery: null });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(devices.present).toHaveBeenCalledWith(CREDENTIAL, '127.0.0.1');
    });

    it('tells the device about a pending Owner recovery, and still answers if that lookup fails', async () => {
      const notice = { state: 'pending', startedAt: '2026-12-21T10:00:00.000Z', notBefore: '2026-12-22T10:00:00.000Z', waitSkipped: false };
      const shown = await buildApp({ recovery: { open: async () => notice } });
      expect((await present(shown.app)).json()).toEqual({ credential: NEXT, expiresInSeconds: 180 * 86_400, ownerRecovery: notice });

      const broken = await buildApp({ recovery: { open: async () => { throw new Error('synthetic'); } } });
      const response = await present(broken.app);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ credential: NEXT, expiresInSeconds: 180 * 86_400, ownerRecovery: null });
    });

    it('answers every refusal with one generic response', async () => {
      const { app } = await buildApp();
      const bodies = new Set<string>();
      for (const payload of [{ credential: NEXT }, { credential: 'raw-session-token-value' }, { credential: 42 }, {}, { credential: CREDENTIAL, extra: 1 }]) {
        const response = await present(app, payload);
        expect(response.statusCode).toBe(401);
        bodies.add(response.body);
      }
      expect([...bodies]).toEqual([JSON.stringify({ error: 'unauthorized' })]);
    });

    it('needs no Origin and never reads a session: an Owner session cookie is not a device credential', async () => {
      const { app, auth, devices } = await buildApp();
      const response = await present(app, {}, { cookie: SESSION_COOKIE, origin: TEST_TRUSTED_ORIGIN });
      expect(response.statusCode).toBe(401);
      expect(auth.getSession).not.toHaveBeenCalled();
      expect(devices.present).not.toHaveBeenCalled();

      // A device with no browser sends no Origin at all.
      expect((await present(app)).statusCode).toBe(200);
    });

    it('can never reach an Owner route: not as a bearer header, not as a session cookie', async () => {
      const { app, auth, devices } = await buildApp();
      for (const headers of [{ authorization: `Bearer ${CREDENTIAL}` }, { cookie: `${COOKIES.sessionToken}=${CREDENTIAL}` }]) {
        const list = await app.inject({ method: 'GET', url: '/api/owner/devices', headers });
        expect(list.statusCode).toBe(401);
        const revoke = await app.inject({ method: 'POST', url: '/api/owner/devices/41/revoke', headers: { ...browser, ...headers }, payload: {} });
        expect(revoke.statusCode).toBe(401);
      }
      expect(devices.list).not.toHaveBeenCalled();
      expect(devices.revoke).not.toHaveBeenCalled();
      // The bearer header never reaches Better Auth.
      for (const [headers] of vi.mocked(auth.getSession).mock.calls) expect(headers.get('authorization')).toBeNull();
    });

    it('fails closed on a registry fault and never logs the credential', async () => {
      const lines: string[] = [];
      const logStream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const { app } = await buildApp({ devices: registry({ present: vi.fn(async () => Promise.reject(new Error(`fault ${CREDENTIAL}`))) }), logStream });
      const response = await present(app);
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'internal_error' });
      expect(lines.join('\n')).not.toContain('dxc1');
    });
  });
});
