import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ConfirmChange, PeopleService, PersonDetail, PersonRefusalCode, PersonResult } from '../../src/accounts/people.ts';
import { registerPeopleRoutes } from '../../src/accounts/people-http.ts';
import { registerAuthenticationGuard, type AuthRoutesDependencies } from '../../src/auth/http.ts';
import type { Principal } from '../../src/auth/principal.ts';
import { PERMISSION_KEYS } from '../../src/permissions/catalogue.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { TEST_BASE_URL, TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN } from '../helpers/auth-settings.ts';

// The Owner's people routes (DEC-716) at the HTTP layer: who gets in, what a
// request may contain, what each answer is, and that no password is logged.

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const COOKIE = `${TEST_COOKIE_NAMES.sessionToken}=owner-signed-session`;
const MADE = 'ABCDE-fghjk-MNPQR-23456';
const TYPED = 'a synthetic typed passphrase';
const PEOPLE = '/api/owner/people';

const OWNER: Principal = {
  userId: 'user_owner',
  status: 'active',
  isOwner: true,
  mfaCompletedAt: new Date(NOW - 86_400_000),
  credentialsChangedAt: null,
  sessionsRevokedAt: null,
};

const PERSON: PersonDetail = {
  userId: 'user_person',
  name: 'Synthetic Person',
  signInName: 'person',
  state: 'waiting',
  createdAt: new Date(NOW).toISOString(),
  firstSignInAt: null,
  firstSignInDevice: null,
  passwordUseBy: new Date(NOW + 72 * 3_600_000).toISOString(),
  passwordExpired: false,
  tickCount: 0,
  allProjects: false,
  permissions: [],
  version: 0,
  history: [{ kind: 'created', at: new Date(NOW).toISOString(), byName: 'Synthetic Owner', reason: null, change: null, device: null }],
};

function peopleService(result: PersonResult = { ok: true, person: PERSON, password: MADE }) {
  const act = async (confirm: ConfirmChange): Promise<PersonResult> => ((await confirm()) ? result : { ok: false, error: 'confirmation_required' });
  const { history: _history, ...summary } = PERSON;
  return {
    list: vi.fn(async () => ({ ok: true as const, people: [summary] })),
    detail: vi.fn(async (_actor, id: string) =>
      id === PERSON.userId ? { ok: true as const, person: PERSON } : { ok: false as const, error: 'not_found' as const },
    ),
    create: vi.fn(async (_actor, _input, _address, confirm) => act(confirm)),
    setPassword: vi.fn(async (_actor, _id, _password, _address, confirm) => act(confirm)),
    resetAuthenticator: vi.fn(async (_actor, _id, _input, _address, confirm) => act(confirm)),
    deactivate: vi.fn(async (_actor, _id, _reason, _address, confirm) => act(confirm)),
    reactivate: vi.fn(async (_actor, _id, _input, _address, confirm) => act(confirm)),
    setPermissions: vi.fn(async (_actor, _id, _input, _address, confirm) => act(confirm)),
    signOutEverywhere: vi.fn(async (_actor, _id, _address, confirm) => act(confirm)),
  } satisfies PeopleService;
}

const apps: FastifyInstance[] = [];

async function build(options: { staffSignIn?: boolean; principal?: Principal; confirmed?: boolean; people?: PeopleService; logs?: string[] } = {}) {
  let confirmed = options.confirmed ?? true;
  const confirmation = {
    consume: vi.fn(async () => {
      const had = confirmed;
      confirmed = false;
      return had;
    }),
  };
  const deps: AuthRoutesDependencies = {
    backend: {
      handle: vi.fn(async () => new Response('{}', { status: 404 })),
      getSession: vi.fn(async (headers: Headers) =>
        Response.json(
          (headers.get('cookie') ?? '').includes(COOKIE)
            ? {
                session: { id: 'session_internal_id', createdAt: new Date(NOW).toISOString() },
                user: { id: 'user_owner', name: 'Synthetic Owner', email: 'owner@synthetic.invalid', twoFactorEnabled: true },
              }
            : null,
        ),
      ),
      signOut: vi.fn(async () => new Response('{}')),
    },
    principals: { findByUserId: vi.fn(async () => options.principal ?? OWNER) },
    replay: { record: vi.fn(async () => 'accepted' as const) },
    recoverySessions: { isRecoverySession: vi.fn(async () => false) },
    ownerRefusals: { recordOwnerRefusal: vi.fn(async () => undefined) },
    passwordAttempts: { reserve: vi.fn(async () => ({ allowed: true as const, reachedLimit: false })), clear: vi.fn(async () => undefined) },
    signInAttempts: { open: () => ({ ref: crypto.randomUUID(), outcome: () => null, close: () => undefined }) },
    signInAudit: { record: vi.fn(async () => undefined), targetOf: vi.fn(async () => null) },
    cookies: TEST_COOKIE_NAMES,
    baseURL: TEST_BASE_URL,
    trustedOrigins: [TEST_TRUSTED_ORIGIN],
  };
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      options.logs?.push(String(chunk));
      callback();
    },
  });
  const app = Fastify({ logger: options.logs ? { level: 'trace', stream } : false });
  registerRouteAccessGuard(app);
  registerAuthenticationGuard(app, deps);
  const people = options.people ?? peopleService();
  registerPeopleRoutes(app, { people, confirmation, staffSignIn: options.staffSignIn ?? true });
  await app.ready();
  apps.push(app);
  return { app, people: people as ReturnType<typeof peopleService>, confirmation };
}

function post(app: FastifyInstance, url: string, payload: unknown, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url,
    headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json', cookie: COOKIE, ...headers },
    payload: payload as object,
  });
}

const get = (app: FastifyInstance, url: string) => app.inject({ method: 'GET', url, headers: { cookie: COOKIE } });

const METHODS = ['create', 'setPassword', 'resetAuthenticator', 'deactivate', 'reactivate', 'setPermissions', 'signOutEverywhere'] as const;
const CHANGES: Array<[string, string, object, (typeof METHODS)[number]]> = [
  ['create', PEOPLE, { name: 'Synthetic Person', signInName: 'person' }, 'create'],
  ['new password', `${PEOPLE}/user_person/password`, {}, 'setPassword'],
  ['reset the authenticator', `${PEOPLE}/user_person/authenticator`, { reason: 'Lost the phone' }, 'resetAuthenticator'],
  ['deactivate', `${PEOPLE}/user_person/deactivate`, { reason: 'Left the company' }, 'deactivate'],
  ['reactivate', `${PEOPLE}/user_person/reactivate`, { reason: 'Came back' }, 'reactivate'],
  ['save permissions', `${PEOPLE}/user_person/permissions`, { version: 0, permissions: ['fuel.view'], allProjects: true, reason: 'Fuel only' }, 'setPermissions'],
  ['sign out everywhere', `${PEOPLE}/user_person/sign-out`, {}, 'signOutEverywhere'],
];

afterEach(async () => {
  while (apps.length > 0) await apps.pop()!.close();
});

describe('the Owner’s people routes', () => {
  it('lists people and shows one, uncached', async () => {
    const { app } = await build();
    const list = await get(app, PEOPLE);
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json().people).toHaveLength(1);
    expect(list.json().staffSignIn).toBe(true);
    const off = await build({ staffSignIn: false });
    expect((await get(off.app, PEOPLE)).json().staffSignIn).toBe(false);
    expect((await get(off.app, `${PEOPLE}/user_person`)).json().staffSignIn).toBe(false);
    expect((await get(app, `${PEOPLE}/user_person`)).json()).toEqual({ person: PERSON, staffSignIn: true });
    const unknown = await get(app, `${PEOPLE}/user_nobody`);
    expect([unknown.statusCode, unknown.json()]).toEqual([404, { error: 'not_found' }]);
  });

  it.each(CHANGES)('%s: succeeds once per confirmation, uncached, for the session that confirmed', async (_label, url, body, method) => {
    const { app, people, confirmation } = await build();

    const first = await post(app, url, body);
    expect(first.statusCode).toBe(method === 'create' ? 201 : 200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.json()).toEqual({ person: PERSON, password: MADE });
    expect(confirmation.consume).toHaveBeenCalledWith('user_owner', 'session_internal_id');
    expect(people[method].mock.calls[0]![0]).toEqual({ userId: 'user_owner', name: 'Synthetic Owner' });

    const second = await post(app, url, body);
    expect([second.statusCode, second.json()]).toEqual([403, { error: 'confirmation_required' }]);
  });

  it.each(CHANGES)('%s: refuses an Admin, a foreign origin, and a request without a session before the service is asked', async (_label, url, body, method) => {
    const admin = await build({ principal: { ...OWNER, isOwner: false } });
    expect((await post(admin.app, url, body)).statusCode).toBe(403);
    expect(admin.people[method]).not.toHaveBeenCalled();

    const { app, people, confirmation } = await build();
    expect((await post(app, url, body, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await post(app, url, body, { cookie: '' })).statusCode).toBe(401);
    expect(people[method]).not.toHaveBeenCalled();
    expect(confirmation.consume).not.toHaveBeenCalled();
  });

  it.each<[string, string, unknown]>([
    ['create without a sign-in name', PEOPLE, { name: 'Synthetic Person' }],
    ['create with an email', PEOPLE, { name: 'Synthetic Person', signInName: 'person', email: 'x@example.test' }],
    ['create as Owner', PEOPLE, { name: 'Synthetic Person', signInName: 'person', isOwner: true }],
    ['create with a password that is not text', PEOPLE, { name: 'Synthetic Person', signInName: 'person', password: 123456789012345 }],
    ['create with a null password', PEOPLE, { name: 'Synthetic Person', signInName: 'person', password: null }],
    ['create from a list', PEOPLE, []],
    ['new password with another key', `${PEOPLE}/user_person/password`, { newPassword: TYPED }],
    ['new password for somebody named in the body', `${PEOPLE}/user_person/password`, { userId: 'user_other' }],
    ['authenticator reset without a reason', `${PEOPLE}/user_person/authenticator`, {}],
    ['authenticator reset with a key to use', `${PEOPLE}/user_person/authenticator`, { reason: 'Why', secret: 'SYNTHETIC' }],
    ['sign out with another key', `${PEOPLE}/user_person/sign-out`, { deviceId: '41' }],
    ['deactivate without a reason', `${PEOPLE}/user_person/deactivate`, {}],
    ['reactivate without a reason', `${PEOPLE}/user_person/reactivate`, { password: TYPED }],
    ['permissions without a version', `${PEOPLE}/user_person/permissions`, { permissions: [], allProjects: false, reason: 'Why' }],
    ['permissions with a text version', `${PEOPLE}/user_person/permissions`, { version: '0', permissions: [], allProjects: false, reason: 'Why' }],
    ['permissions with a project list', `${PEOPLE}/user_person/permissions`, { version: 0, permissions: [], allProjects: ['p1'], reason: 'Why' }],
    ['permissions for a role', `${PEOPLE}/user_person/permissions`, { version: 0, permissions: [], allProjects: false, reason: 'Why', role: 'Recorder' }],
  ])('refuses %s without using up the confirmation', async (_label, url, body) => {
    const { app, people, confirmation } = await build();
    const response = await post(app, url, body);
    expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid_request' }]);
    expect(confirmation.consume).not.toHaveBeenCalled();
    for (const method of METHODS) expect(people[method]).not.toHaveBeenCalled();
  });

  it('passes a typed password on, and asks the server to make one when there is none', async () => {
    const { app, people } = await build();
    await post(app, PEOPLE, { name: 'Synthetic Person', signInName: 'person', password: TYPED });
    await post(app, PEOPLE, { name: 'Synthetic Person', signInName: 'person' });
    expect(people.create.mock.calls.map((call) => (call[1] as { password: unknown }).password)).toEqual([TYPED, null]);
    await post(app, `${PEOPLE}/user_person/password`, {});
    await post(app, `${PEOPLE}/user_person/password`, { password: TYPED });
    expect(people.setPassword.mock.calls.map((call) => call[2])).toEqual([null, TYPED]);
  });

  it.each<[PersonRefusalCode, number]>([
    ['forbidden', 403],
    ['busy', 409],
    ['not_found', 404],
    ['owner_protected', 409],
    ['name_taken', 409],
    ['invalid_reason', 400],
    ['person_deactivated', 409],
    ['person_not_deactivated', 409],
    ['changed_elsewhere', 409],
    ['no_change', 409],
    ['no_authenticator', 409],
  ])('answers %s with %i and nothing else', async (error, status) => {
    const { app } = await build({ people: peopleService({ ok: false, error }) });
    const response = await post(app, `${PEOPLE}/user_person/password`, {});
    expect([response.statusCode, response.json()]).toEqual([status, { error }]);
  });

  it('says when an authenticator may be reset again', async () => {
    const retryAt = new Date(NOW + 3_600_000).toISOString();
    const { app } = await build({ people: peopleService({ ok: false, error: 'authenticator_reset_recently', retryAt }) });
    const response = await post(app, `${PEOPLE}/user_person/authenticator`, { reason: 'Lost the phone' });
    expect([response.statusCode, response.json()]).toEqual([409, { error: 'authenticator_reset_recently', retryAt }]);
  });

  it('names the fields to correct, and never repeats what was typed', async () => {
    const { app } = await build({ people: peopleService({ ok: false, error: 'invalid_input', fields: { password: 'common' } }) });
    const response = await post(app, PEOPLE, { name: 'Synthetic Person', signInName: 'person', password: TYPED });
    expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid_input', fields: { password: 'common' } }]);
  });

  it('answers an unexpected error with a plain 500, and writes no password to the log on any path', async () => {
    const logs: string[] = [];
    const failing = peopleService();
    failing.create.mockRejectedValueOnce(new Error(`detail with ${TYPED}`));
    const { app } = await build({ people: failing, logs });

    const failed = await post(app, PEOPLE, { name: 'Synthetic Person', signInName: 'person', password: TYPED });
    expect([failed.statusCode, failed.json()]).toEqual([500, { error: 'internal_error' }]);
    expect((await post(app, PEOPLE, { name: 'Synthetic Person', signInName: 'person', password: TYPED })).json().password).toBe(MADE);

    expect(logs.join('')).toContain('a people operation failed');
    expect(logs.join('')).not.toContain(TYPED);
    expect(logs.join('')).not.toContain(MADE);
  });

  it('sends the tick list to the Owner only', async () => {
    const { app } = await build();
    const response = await get(app, '/api/owner/permissions');
    expect(response.statusCode).toBe(200);
    expect(response.json().areas).toHaveLength(28);
    expect((await build({ principal: { ...OWNER, isOwner: false } }).then((other) => get(other.app, '/api/owner/permissions'))).statusCode).toBe(403);
  });

  it('accepts every tick at once, and names why a list is refused', async () => {
    const { app } = await build();
    const body = { version: 0, permissions: PERMISSION_KEYS, allProjects: true, reason: 'r'.repeat(500) };
    expect((await post(app, `${PEOPLE}/user_person/permissions`, body)).statusCode).toBe(200);
    const refused = await build({ people: peopleService({ ok: false, error: 'invalid_permissions', problem: 'needs_view' }) });
    const response = await post(refused.app, `${PEOPLE}/user_person/permissions`, { ...body, permissions: [] });
    expect([response.statusCode, response.json()]).toEqual([400, { error: 'invalid_permissions', problem: 'needs_view' }]);
  });

  it('refuses a body larger than it needs', async () => {
    const { app, people } = await build();
    expect((await post(app, PEOPLE, { name: 'x'.repeat(5000), signInName: 'person' })).statusCode).toBe(413);
    expect(people.create).not.toHaveBeenCalled();
  });
});
