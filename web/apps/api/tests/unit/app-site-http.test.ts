import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerAppSiteRoutes } from '../../src/app-site/app-site-http.ts';
import { AppAnswer, NoSuchCall, type AppSite } from '../../src/app-site/app-site.ts';
import { TooBusy } from '../../src/app-site/desk.ts';
import { NotSaved } from '../../src/app-site/saving.ts';
import { registerAuthenticationGuard, registerAuthRoutes, type AuthRoutesDependencies } from '../../src/auth/http.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// DEC-730: what the website for the daily work may ask, and who may ask it.

const APP_ORIGIN = 'https://app.example.test';
const COOKIE = `${TEST_COOKIE_NAMES.sessionToken}=owner-session`;
const NOW = Date.now();
const OWNER: Principal = { userId: 'user_owner', status: 'active', isOwner: true, mfaCompletedAt: new Date(NOW - 86_400_000), credentialsChangedAt: null, sessionsRevokedAt: null };
const FINGERPRINT = 'ab'.repeat(32);

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()!.close();
});

function fakeSite() {
  return {
    call: vi.fn<AppSite['call']>(async () => [{ id: 'one' }]),
    settings: vi.fn<AppSite['settings']>(async () => ({ 'dromex.selected-project': 'road' })),
    saveSettings: vi.fn<AppSite['saveSettings']>(async () => undefined),
    addLogo: vi.fn<AppSite['addLogo']>(async () => `/api/app/logos/${FINGERPRINT}.png`),
    logo: vi.fn<AppSite['logo']>(async () => new Uint8Array([1, 2, 3])),
  } satisfies AppSite;
}

async function build({ principal = OWNER, appOrigin = APP_ORIGIN as string | null, logs = [] as string[] } = {}) {
  const deps: AuthRoutesDependencies = {
    backend: {
      handle: vi.fn(async (request: Request) => new Response('{}', { status: new URL(request.url).pathname === '/api/auth/sign-out' ? 200 : 404 })),
      getSession: vi.fn(async (headers: Headers) =>
        Response.json(
          (headers.get('cookie') ?? '').includes(COOKIE)
            ? { session: { id: 'session_internal_id', createdAt: new Date(NOW).toISOString() }, user: { id: 'user_owner', name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true } }
            : null,
        ),
      ),
      signOut: vi.fn(async () => new Response('{}')),
    },
    principals: { findByUserId: vi.fn(async () => principal) },
    replay: { record: vi.fn(async () => 'accepted' as const) },
    recoverySessions: { isRecoverySession: vi.fn(async () => false) },
    ownerRefusals: { recordOwnerRefusal: vi.fn(async () => undefined) },
    passwordAttempts: { reserve: vi.fn(async () => ({ allowed: true as const, reachedLimit: false })), clear: vi.fn(async () => undefined) },
    signInAttempts: { open: () => ({ ref: crypto.randomUUID(), outcome: () => null, close: () => undefined }) },
    signInAudit: { record: vi.fn(async () => undefined), targetOf: vi.fn(async () => null) },
    cookies: TEST_COOKIE_NAMES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
    appOrigin: appOrigin ?? undefined,
  };
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logs.push(String(chunk));
      callback();
    },
  });
  const app = Fastify({ logger: { level: 'trace', stream } });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, deps);
  registerAuthRoutes(app, deps);
  const site = fakeSite();
  registerAppSiteRoutes(app, site);
  // Stands for every other page of the Owner.
  const other = vi.fn(async () => ({}));
  app.post('/api/owner/other', { config: { access: 'owner' } }, other);
  await app.ready();
  apps.push(app);
  return { app, site, logs, other };
}

const CALL = { id: '00000000-0000-4000-8000-000000000001', recordClass: 'LoadRepository', method: 'listLoads', args: [], timeZone: 'Asia/Beirut' };
const post = (app: FastifyInstance, url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, headers: { origin: APP_ORIGIN, 'content-type': 'application/json', cookie: COOKIE, ...headers }, payload: payload as object });
const get = (app: FastifyInstance, url: string, headers: Record<string, string> = { cookie: COOKIE }) => app.inject({ method: 'GET', url, headers });

describe('a call of the website', () => {
  it('is done for the person who is signed in, and is never kept by the browser', async () => {
    const { app, site } = await build();
    const answer = await post(app, '/api/app/call', { ...CALL, method: 'confirmLoad', args: [{ notes: null }, { dromexLeftOut: true }, 3] });
    expect([answer.statusCode, answer.json(), answer.headers['cache-control']]).toEqual([200, { result: [{ id: 'one' }] }, 'no-store']);
    expect(site.call).toHaveBeenCalledWith({ userId: 'user_owner' }, { ...CALL, method: 'confirmLoad', args: [{ notes: null }, undefined, 3] });
  });

  it('a wrong number reaches the rules of the app as a wrong number', async () => {
    const { app, site } = await build();
    await post(app, '/api/app/call', { ...CALL, method: 'confirmLoad', args: [{ quantity: { dromexNumber: 'NaN' } }] });
    expect(site.call).toHaveBeenCalledWith({ userId: 'user_owner' }, { ...CALL, method: 'confirmLoad', args: [{ quantity: Number.NaN }] });
  });

  it.each([
    ['nothing', null],
    ['a list', []],
    ['something more', { ...CALL, sql: 'SELECT 1' }],
    ['something missing', { id: CALL.id, recordClass: 'LoadRepository', method: 'listLoads', args: [] }],
    ['no name of its own', { ...CALL, id: 'x' }],
    ['arguments that are no list', { ...CALL, args: { 0: 'x' } }],
    ['too many arguments', { ...CALL, args: Array.from({ length: 11 }, () => 1) }],
    ['a method that is no word', { ...CALL, method: 3 }],
    ['no time zone', { ...CALL, timeZone: null }],
    ['a time zone that does not exist', { ...CALL, timeZone: 'Mars/Base' }],
    ['a path as a time zone', { ...CALL, timeZone: '../../etc/passwd' }],
  ])('with %s is refused before the records are asked', async (_what, body) => {
    const { app, site } = await build();
    const answer = await post(app, '/api/app/call', body);
    expect(answer.statusCode).toBe(400);
    expect(site.call).not.toHaveBeenCalled();
  });

  it.each([
    ['the app says no', new AppAnswer('Choose a project first.'), 422, { error: 'refused', message: 'Choose a project first.' }],
    ['it cannot be saved', new NotSaved('This picture is too large.'), 422, { error: 'refused', message: 'This picture is too large.' }],
    ['there is no such call', new NoSuchCall(), 404, { error: 'not_found' }],
    ['too many are waiting', new TooBusy(), 503, { error: 'busy' }],
    ['a program fails', new TypeError('Secret Customer has no phone'), 500, { error: 'internal_error' }],
  ])('when %s: a plain answer, and no words of a record in the log', async (_what, cause, status, body) => {
    const { app, site, logs } = await build();
    site.call.mockRejectedValueOnce(cause);
    const answer = await post(app, '/api/app/call', { ...CALL, args: ['Secret Customer'] });
    expect([answer.statusCode, answer.json()]).toEqual([status, body]);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(logs.join('')).not.toContain('Secret Customer');
    expect(logs.join('').includes('LoadRepository.listLoads')).toBe(status === 500);
  });
});

describe('who may ask', () => {
  const EVERY = [
    ['POST', '/api/app/call', CALL],
    ['GET', '/api/app/settings', undefined],
    ['POST', '/api/app/settings', { changes: [] }],
    ['POST', '/api/app/logos', { picture: 'aGk=' }],
    ['GET', `/api/app/logos/${FINGERPRINT}.png`, undefined],
  ] as const;

  it.each(EVERY)('%s %s: nobody without a sign-in, and nobody but the Owner', async (method, url, payload) => {
    const headers = { origin: APP_ORIGIN, 'content-type': 'application/json' };
    const { app, site } = await build();
    expect((await app.inject({ method, url, headers, payload })).statusCode).toBe(401);
    const staff = await build({ principal: { ...OWNER, isOwner: false } });
    expect((await staff.app.inject({ method, url, headers: { ...headers, cookie: COOKIE }, payload })).statusCode).toBe(403);
    for (const each of [site, staff.site]) for (const action of Object.values(each)) expect(action).not.toHaveBeenCalled();
  });

  it.each(EVERY.filter(([method]) => method === 'POST'))('%s %s: only from the website\'s own address', async (_method, url, payload) => {
    const { app } = await build();
    for (const origin of [TEST_TRUSTED_ORIGIN, 'https://evil.example', 'https://app.example.test.evil.example', 'null']) {
      expect((await post(app, url, payload, { origin })).statusCode, origin).toBe(403);
    }
    expect((await post(app, url, payload)).statusCode).toBe(200);
    // An address nobody set is no address at all.
    const none = await build({ appOrigin: null });
    expect((await post(none.app, url, payload)).statusCode).toBe(403);
    expect((await post(none.app, url, payload, { origin: 'undefined' })).statusCode).toBe(403);
  });

  it('keeps the website away from the pages of the Owner', async () => {
    const { app, other } = await build();
    expect((await post(app, '/api/owner/other', {})).statusCode).toBe(403);
    expect(other).not.toHaveBeenCalled();
    expect((await post(app, '/api/owner/other', {}, { origin: TEST_TRUSTED_ORIGIN })).statusCode).toBe(200);
  });

  it('lets people sign out on both websites, and nowhere else', async () => {
    const { app } = await build();
    for (const origin of [APP_ORIGIN, TEST_TRUSTED_ORIGIN]) expect((await post(app, '/api/auth/sign-out', {}, { origin })).statusCode, origin).toBe(200);
    expect((await post(app, '/api/auth/sign-out', {}, { origin: 'https://evil.example' })).statusCode).toBe(403);
  });
});

describe('settings and logos', () => {
  it('reads and saves settings', async () => {
    const { app, site } = await build();
    expect((await get(app, '/api/app/settings')).json()).toEqual({ settings: { 'dromex.selected-project': 'road' } });
    const changes = [['dromex.selected-project', 'bridge'], ['dromex.other', null]];
    expect((await post(app, '/api/app/settings', { changes })).json()).toEqual({ saved: true });
    expect(site.saveSettings).toHaveBeenCalledWith({ userId: 'user_owner' }, changes);
  });

  it.each([
    [{ changes: [['dromex.receipt-qr-key.v1', 'mine']] }],
    [{ changes: [['other.name', 'x']] }],
    [{ changes: [['dromex.name', 3]] }],
    [{ changes: Array.from({ length: 51 }, () => ['dromex.name', 'x']) }],
    [{ changes: 'x' }],
    [{}],
  ])('refuses %j', async (body) => {
    const { app, site } = await build();
    expect((await post(app, '/api/app/settings', body)).statusCode).toBe(400);
    expect(site.saveSettings).not.toHaveBeenCalled();
  });

  it('takes a logo as text, and gives it back as a picture that is never run', async () => {
    const { app, site } = await build();
    const added = await post(app, '/api/app/logos', { picture: Buffer.from([9, 8, 7]).toString('base64') });
    expect(added.json()).toEqual({ address: `/api/app/logos/${FINGERPRINT}.png` });
    expect([...site.addLogo.mock.calls[0]![0]]).toEqual([9, 8, 7]);
    for (const picture of ['', 'not base64!', 3]) expect((await post(app, '/api/app/logos', { picture })).statusCode).toBe(400);

    const shown = await get(app, `/api/app/logos/${FINGERPRINT}.png`);
    expect([...shown.rawPayload]).toEqual([1, 2, 3]);
    expect(shown.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000, immutable' });
    expect(site.logo).toHaveBeenCalledWith(FINGERPRINT, 'png');
  });

  it('says that there is no such logo', async () => {
    const { app, site } = await build();
    site.logo.mockResolvedValueOnce(null);
    expect((await get(app, `/api/app/logos/${FINGERPRINT}.png`)).statusCode).toBe(404);
    site.logo.mockClear();
    for (const name of [`${FINGERPRINT}.html`, 'x.png', `..%2F${FINGERPRINT}.png`]) expect((await get(app, `/api/app/logos/${name}`)).statusCode, name).toBe(404);
    expect(site.logo).not.toHaveBeenCalled();
  });
});
