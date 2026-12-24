import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  registerAuthenticationGuard,
  type AuthBackend,
  type AuthRoutesDependencies,
} from '../../src/auth/http.ts';
import type { OwnPassword } from '../../src/accounts/own-password.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { registerDeviceRoutes } from '../../src/devices/device-http.ts';
import type { DeviceRegistry, DeviceView } from '../../src/devices/device-registry.ts';
import type { DeviceSignIn } from '../../src/devices/device-sign-in.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// Devices at the HTTP layer (section 26.2, DEC-717): a person signs in on a
// device with name, password and one code; no session or cookie is ever part of
// it; the device credential reaches its own routes and nothing else; an Owner
// sign-in session is never a device credential, and a device credential is
// never a session.

const COOKIES = TEST_COOKIE_NAMES;
const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const SESSION_COOKIE = `${COOKIES.sessionToken}=owner-signed-session`;
const CREDENTIAL = `dxc1.41.1.${'A'.repeat(43)}.${'B'.repeat(43)}`;
const SIGN_IN = `dxs1.${'S'.repeat(300)}`;
const ACCOUNT = { id: 'user_owner', name: 'Synthetic Owner', isOwner: true };
const DEVICE = { name: 'Owner phone', platform: 'android', heldBy: null, hasRecords: true };
const NEXT = `dxc1.41.2.${'C'.repeat(43)}.${'D'.repeat(43)}`;

function jsonResponse(status: number, body: unknown, setCookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function backend(sessionAgeMs: number) {
  return {
    handle: vi.fn(async () => jsonResponse(404, {})),
    getSession: vi.fn(async (headers: Headers) => {
      return (headers.get('cookie') ?? '').includes(`${COOKIES.sessionToken}=owner-signed-session`)
        ? jsonResponse(200, {
            session: { id: 'session_internal_id', createdAt: new Date(NOW - sessionAgeMs).toISOString() },
            user: { id: 'user_owner', name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true },
          })
        : jsonResponse(200, null);
    }),
    signOut: vi.fn(async (_headers: Headers) => jsonResponse(200, { success: true })),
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
  ended: null,
  person: ACCOUNT,
};

function registry(overrides: Partial<DeviceRegistry> = {}) {
  return {
    register: vi.fn(async () => ({ ok: true as const, credential: CREDENTIAL, account: ACCOUNT })),
    list: vi.fn(async () => ({ ok: true as const, devices: [VIEW] })),
    revoke: vi.fn(async () => ({ ok: true as const, device: { ...VIEW, status: 'revoked' as const, revokedReason: 'owner_revoked' as const } })),
    present: vi.fn(async (text: string) =>
      text === CREDENTIAL ? { ok: true as const, credential: NEXT, isOwner: true } : { ok: false as const, reason: null },
    ),
    signOut: vi.fn(async (text: string) => text === CREDENTIAL),
    holder: vi.fn(async () => null),
    recordRefusal: vi.fn(async () => undefined),
    ...overrides,
  } satisfies DeviceRegistry;
}

function signInService(overrides: Partial<DeviceSignIn> = {}) {
  return {
    start: vi.fn(async () => ({ ok: true as const, signIn: SIGN_IN, setup: null })),
    finish: vi.fn(async () => ({ ok: true as const, credential: CREDENTIAL, account: ACCOUNT })),
    connect: vi.fn(async () => ({ ok: true as const, credential: CREDENTIAL, account: ACCOUNT })),
    ...overrides,
  } satisfies DeviceSignIn;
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
    devices?: DeviceRegistry;
    signIn?: DeviceSignIn;
    ownPassword?: OwnPassword;
    principal?: Principal;
    logStream?: Writable;
    recovery?: { open(): Promise<unknown> };
  } = {},
) {
  const auth = backend(options.sessionAgeMs ?? 60_000);
  const devices = options.devices ?? registry();
  const deps = authDeps(auth, options.principal);
  const signIn = options.signIn ?? signInService();
  const ownPassword = options.ownPassword ?? { change: vi.fn(async () => ({ ok: true as const })) };
  const confirmation = { isRecent: vi.fn(async () => options.confirmed ?? true) };
  const app = Fastify({ logger: options.logStream ? { level: 'trace', stream: options.logStream } : false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, deps);
  registerDeviceRoutes(app, { devices, signIn, ownPassword, confirmation, ...(options.recovery === undefined ? {} : { recovery: options.recovery as never }) });
  await app.ready();
  apps.push(app);
  return { app, auth, devices, signIn, ownPassword, confirmation };
}

const browser = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

function present(app: FastifyInstance, payload: unknown = { credential: CREDENTIAL }, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/device/credential',
    headers: { 'content-type': 'application/json', ...headers },
    payload: payload as object,
  });
}

describe('device routes (section 26.2)', () => {
  afterEach(async () => {
    while (apps.length > 0) await apps.pop()?.close();
    vi.restoreAllMocks();
  });

  it('classifies the Owner device routes as owner and the device’s own routes as device-credential, and nothing else', async () => {
    const { app } = await buildApp();
    expect([...app.routeAccess.entries()].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ['GET /api/owner/devices', 'owner'],
      ['HEAD /api/owner/devices', 'owner'],
      ['POST /api/device/credential', 'device-credential'],
      ['POST /api/device/password', 'device-credential'],
      ['POST /api/device/sign-in', 'device-credential'],
      ['POST /api/device/sign-in/code', 'device-credential'],
      ['POST /api/device/sign-in/setup', 'device-credential'],
      ['POST /api/device/sign-out', 'device-credential'],
      ['POST /api/owner/devices/:deviceId/revoke', 'owner'],
    ]);
  });

  describe('signing in on a device', () => {
    const send = (app: FastifyInstance, path: string, payload: unknown, headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url: `/api/device/${path}`, headers: { 'content-type': 'application/json', ...headers }, payload: payload as object });
    const NAME_AND_PASSWORD = { name: 'owner@synthetic.invalid', password: 'synthetic passphrase' };
    const WITH_CODE = { signIn: SIGN_IN, code: '123456', device: DEVICE };
    const WITH_SETUP = { ...WITH_CODE, password: 'synthetic passphrase' };

    it('answers the right name and password with a sealed sign-in to finish, never a cookie', async () => {
      const { app, signIn } = await buildApp();
      const response = await send(app, 'sign-in', NAME_AND_PASSWORD);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ signIn: SIGN_IN, expiresInSeconds: 600, setup: null });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(signIn.start).toHaveBeenCalledWith(NAME_AND_PASSWORD, '127.0.0.1');
    });

    it('answers the right code with the device’s first credential and whose it is, never a cookie', async () => {
      const { app, signIn } = await buildApp();
      const response = await send(app, 'sign-in/code', WITH_CODE);
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ credential: CREDENTIAL, expiresInSeconds: 180 * 86_400, account: ACCOUNT });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(signIn.finish).toHaveBeenCalledWith(WITH_CODE, '127.0.0.1');
    });

    it('gives a new person the key to connect, and finishes with their password and a code, never a cookie', async () => {
      const setup = { uri: 'otpauth://totp/DROMEX:rami?secret=SYNTHETICKEY', key: 'SYNTHETICKEY' };
      const { app, signIn } = await buildApp({ signIn: signInService({ start: vi.fn(async () => ({ ok: true as const, signIn: SIGN_IN, setup })) }) });
      const started = await send(app, 'sign-in', NAME_AND_PASSWORD);
      expect(started.json()).toEqual({ signIn: SIGN_IN, expiresInSeconds: 600, setup });
      const response = await send(app, 'sign-in/setup', WITH_SETUP);
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ credential: CREDENTIAL, expiresInSeconds: 180 * 86_400, account: ACCOUNT });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(signIn.connect).toHaveBeenCalledWith(WITH_SETUP, '127.0.0.1');
      expect(signIn.finish).not.toHaveBeenCalled();
    });

    it('never reads a session: an Owner’s website cookie changes nothing', async () => {
      const { app, auth, signIn } = await buildApp();
      await send(app, 'sign-in', NAME_AND_PASSWORD, { cookie: SESSION_COOKIE, origin: TEST_TRUSTED_ORIGIN });
      await send(app, 'sign-in/code', WITH_CODE, { cookie: SESSION_COOKIE, origin: TEST_TRUSTED_ORIGIN });
      expect(auth.getSession).not.toHaveBeenCalled();
      expect(signIn.start).toHaveBeenCalledWith(NAME_AND_PASSWORD, '127.0.0.1');
    });

    it.each<[string, string, unknown]>([
      ['no password', 'sign-in', { name: 'rami' }],
      ['an extra field', 'sign-in', { ...NAME_AND_PASSWORD, remember: true }],
      ['an empty name', 'sign-in', { name: '', password: 'x' }],
      ['an overlong name', 'sign-in', { name: 'n'.repeat(321), password: 'x' }],
      ['an overlong password', 'sign-in', { name: 'rami', password: 'p'.repeat(129) }],
      ['a password that is not text', 'sign-in', { name: 'rami', password: 42 }],
      ['no device', 'sign-in/code', { signIn: SIGN_IN, code: '123456' }],
      ['a code of five digits', 'sign-in/code', { ...WITH_CODE, code: '12345' }],
      ['a paper code', 'sign-in/code', { ...WITH_CODE, code: 'ABCD-EFGH-JKMN' }],
      ['an unknown platform', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, platform: 'ios' } }],
      ['an empty device name', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, name: '' } }],
      ['a device name of only spaces', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, name: '   ' } }],
      ['an overlong device name', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, name: 'n'.repeat(61) } }],
      ['a device name with a line break', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, name: 'Owner\nphone' } }],
      ['a device name with a right-to-left override', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, name: 'Owner \u202Eenohp' } }],
      ['no word on whose device it is', 'sign-in/code', { ...WITH_CODE, device: { name: 'Phone', platform: 'android', hasRecords: false } }],
      ['a holder that is not an account', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, heldBy: 'someone else' } }],
      ['no word on its records', 'sign-in/code', { ...WITH_CODE, device: { name: 'Phone', platform: 'android', heldBy: null } }],
      ['an extra device field', 'sign-in/code', { ...WITH_CODE, device: { ...DEVICE, isOwner: true } }],
      ['a password with an ordinary code', 'sign-in/code', WITH_SETUP],
      ['no password while connecting', 'sign-in/setup', WITH_CODE],
      ['an overlong password while connecting', 'sign-in/setup', { ...WITH_SETUP, password: 'p'.repeat(129) }],
      ['a code of letters while connecting', 'sign-in/setup', { ...WITH_SETUP, code: 'ABCDEF' }],
    ])('refuses %s before anything is checked', async (_label, path, payload) => {
      const { app, signIn } = await buildApp();
      const response = await send(app, path, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_request' });
      expect(signIn.start).not.toHaveBeenCalled();
      expect(signIn.finish).not.toHaveBeenCalled();
      expect(signIn.connect).not.toHaveBeenCalled();
    });

    it('answers each refusal with its fixed code', async () => {
      const refusing = async (path: string, payload: unknown, result: object) => {
        const refuse = vi.fn(async () => ({ ok: false, ...result }) as never);
        const { app } = await buildApp({ signIn: signInService({ start: refuse, finish: refuse, connect: refuse }) });
        const response = await send(app, path, payload);
        return [response.statusCode, response.json(), response.headers['retry-after']];
      };
      const paused = { error: 'too_many_requests', retryAfterSeconds: 540 };
      expect(await refusing('sign-in', NAME_AND_PASSWORD, { error: 'invalid_credentials' })).toEqual([401, { error: 'invalid_credentials' }, undefined]);
      expect(await refusing('sign-in', NAME_AND_PASSWORD, paused)).toEqual([429, { error: 'too_many_requests' }, '540']);
      expect(await refusing('sign-in/code', WITH_CODE, paused)).toEqual([429, { error: 'too_many_requests' }, '540']);
      expect(await refusing('sign-in', NAME_AND_PASSWORD, { error: 'password_expired' })).toEqual([401, { error: 'password_expired' }, undefined]);
      for (const [path, payload] of [['sign-in', NAME_AND_PASSWORD], ['sign-in/setup', WITH_SETUP]] as const) {
        expect(await refusing(path, payload, { error: 'busy' })).toEqual([409, { error: 'busy' }, undefined]);
      }
      for (const error of ['invalid_code', 'sign_in_expired']) expect(await refusing('sign-in/setup', WITH_SETUP, { error })).toEqual([401, { error }, undefined]);
      for (const error of ['invalid_code', 'sign_in_expired']) expect(await refusing('sign-in/code', WITH_CODE, { error })).toEqual([401, { error }, undefined]);
      for (const error of ['device_limit', 'device_taken']) expect(await refusing('sign-in/code', WITH_CODE, { error })).toEqual([409, { error }, undefined]);
    });

    it('fails closed on a fault, and never logs the password, the code, the sealed sign-in, or the credential', async () => {
      const lines: string[] = [];
      const logStream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const fault = vi.fn(async () => Promise.reject(new Error(`fault synthetic passphrase 123456 ${SIGN_IN} ${CREDENTIAL}`)));
      const { app } = await buildApp({ signIn: signInService({ start: fault, finish: fault, connect: fault }), logStream });
      for (const [path, payload] of [['sign-in', NAME_AND_PASSWORD], ['sign-in/code', WITH_CODE], ['sign-in/setup', WITH_SETUP]] as const) {
        const response = await send(app, path, payload);
        expect(response.statusCode).toBe(500);
        expect(response.json()).toEqual({ error: 'internal_error' });
      }
      expect(lines.length).toBeGreaterThan(0);
      for (const secret of ['synthetic passphrase', '123456', 'dxs1', 'dxc1']) expect(lines.join('\n')).not.toContain(secret);
    });
  });

  describe('changing one’s own password on a device', () => {
    const CHANGE = { credential: CREDENTIAL, password: 'synthetic passphrase', newPassword: 'another synthetic passphrase', code: '123456' };
    const send = (app: FastifyInstance, payload: unknown, headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url: '/api/device/password', headers: { 'content-type': 'application/json', ...headers }, payload: payload as object });

    it('passes on exactly what was typed, never cached, and reads no session', async () => {
      const { app, auth, ownPassword } = await buildApp();
      const response = await send(app, CHANGE, { cookie: SESSION_COOKIE, origin: TEST_TRUSTED_ORIGIN });
      expect([response.statusCode, response.json()]).toEqual([200, { changed: true }]);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(ownPassword.change).toHaveBeenCalledWith(CHANGE, '127.0.0.1');
      expect(auth.getSession).not.toHaveBeenCalled();
    });

    it.each<[string, unknown]>([
      ['no credential', { ...CHANGE, credential: undefined }],
      ['an account named in the body', { ...CHANGE, userId: 'user_other' }],
      ['a paper code', { ...CHANGE, code: 'ABCD-EFGH-JKMN' }],
      ['no present password', { ...CHANGE, password: '' }],
      ['a new password that is not text', { ...CHANGE, newPassword: 42 }],
    ])('refuses %s before anything is checked', async (_label, payload) => {
      const { app, ownPassword } = await buildApp();
      const response = await send(app, payload);
      expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid_request' }]);
      expect(ownPassword.change).not.toHaveBeenCalled();
    });

    it('answers each refusal with its fixed code', async () => {
      for (const [result, status, body] of [
        [{ error: 'unauthorized' }, 401, { error: 'unauthorized' }],
        [{ error: 'invalid_credentials' }, 401, { error: 'invalid_credentials' }],
        [{ error: 'invalid_code' }, 401, { error: 'invalid_code' }],
        [{ error: 'owner_not_here' }, 403, { error: 'owner_not_here' }],
        [{ error: 'busy' }, 409, { error: 'busy' }],
        [{ error: 'new_password_refused', reason: 'common' }, 400, { error: 'new_password_refused', reason: 'common' }],
        [{ error: 'too_many_requests', retryAfterSeconds: 540 }, 429, { error: 'too_many_requests' }],
      ] as const) {
        const { app } = await buildApp({ ownPassword: { change: vi.fn(async () => ({ ok: false, ...result }) as never) } });
        const response = await send(app, CHANGE);
        expect([response.statusCode, response.json()]).toEqual([status, body]);
        expect(response.headers['retry-after']).toBe('retryAfterSeconds' in result ? '540' : undefined);
      }
    });

    it('fails closed on a fault, and never logs a password, the code, or the credential', async () => {
      const lines: string[] = [];
      const logStream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const fault = vi.fn(async () => Promise.reject(new Error(`fault ${JSON.stringify(CHANGE)}`)));
      const { app } = await buildApp({ ownPassword: { change: fault }, logStream });
      const response = await send(app, CHANGE);
      expect([response.statusCode, response.json()]).toEqual([500, { error: 'internal_error' }]);
      expect(lines.length).toBeGreaterThan(0);
      for (const secret of ['synthetic passphrase', '123456', 'dxc1']) expect(lines.join('\n')).not.toContain(secret);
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

    it('shows an Owner recovery on the Owner’s own devices only', async () => {
      const open = vi.fn(async () => ({ state: 'pending' }));
      const staff = registry({ present: vi.fn(async () => ({ ok: true as const, credential: NEXT, isOwner: false })) });
      const { app } = await buildApp({ devices: staff, recovery: { open } });
      expect((await present(app)).json()).toEqual({ credential: NEXT, expiresInSeconds: 180 * 86_400, ownerRecovery: null });
      expect(open).not.toHaveBeenCalled();
    });

    it('says why a device stopped only when the registry knows it, and never more than the fixed word', async () => {
      for (const reason of ['removed', 'unused', 'password_changed', 'authenticator_replaced', 'deactivated', 'sign_in_again'] as const) {
        const { app } = await buildApp({ devices: registry({ present: vi.fn(async () => ({ ok: false as const, reason })) }) });
        const response = await present(app);
        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({ error: 'unauthorized', reason });
      }
    });

    it('signs a device out with its own credential, and answers anything else generically', async () => {
      const { app, devices } = await buildApp();
      const signOut = (payload: object) => app.inject({ method: 'POST', url: '/api/device/sign-out', headers: { 'content-type': 'application/json' }, payload });
      const done = await signOut({ credential: CREDENTIAL });
      expect(done.statusCode).toBe(200);
      expect(done.json()).toEqual({ signedOut: true });
      expect(done.headers['cache-control']).toBe('no-store');
      expect(devices.signOut).toHaveBeenCalledWith(CREDENTIAL, '127.0.0.1');
      for (const payload of [{ credential: NEXT }, {}, { credential: CREDENTIAL, extra: 1 }]) {
        const response = await signOut(payload);
        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({ error: 'unauthorized' });
      }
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
