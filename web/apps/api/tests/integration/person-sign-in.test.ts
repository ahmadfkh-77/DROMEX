import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createOwnPassword } from '../../src/accounts/own-password.ts';
import { createPeopleService, type PeopleDependencies, type PersonDetail, type PersonResult } from '../../src/accounts/people.ts';
import { createPersonAuthenticator } from '../../src/accounts/person-authenticator.ts';
import { createPersonLock } from '../../src/accounts/person-lock.ts';
import { createSessionControl } from '../../src/accounts/session-control.ts';
import type { AuthSettings } from '../../src/auth/config.ts';
import { createSecurityAudit } from '../../src/auth/security-audit.ts';
import { createDeviceRegistry, type DeviceView } from '../../src/devices/device-registry.ts';
import { buildServer } from '../../src/server.ts';
import {
  enrollSyntheticMfa,
  fixtureAuth,
  makeSoleOwner,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
  type EnrolledUser,
} from '../helpers/auth-fixtures.ts';
import { settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { TotpSequence, wrongCode } from '../helpers/totp.ts';

/**
 * A person the Owner created signs in for the first time, connects an
 * authenticator, loses it, and changes their own password (DEC-717, section
 * 28.4), against disposable PostgreSQL 18.7 and real Better Auth. Everybody
 * is synthetic, and each test makes its own person.
 */

const FIRST = 'a synthetic first passphrase';
const NEXT = 'another synthetic passphrase';
const OWN = 'a synthetic passphrase of their own';
const REASON = 'Synthetic reason: lost the phone';

let database: EphemeralDatabase;
/** The master key: prepares records and looks at the result. */
let pool: Pool;
/** The limited key of the running server: everything under test uses this one. */
let serverPool: Pool;
let settings: AuthSettings;
/** Staff sign-in on. */
let app: FastifyInstance;
/** The same database, with staff sign-in off, as the server starts by default. */
let offApp: FastifyInstance;
let owner: EnrolledUser;
let counter = 0;

const yes = async () => true;
const actor = () => ({ userId: owner.id, name: owner.name });
const nextAddress = () => `203.0.${Math.floor((counter += 1) / 250) % 250}.${(counter % 250) + 1}`;

function people(overrides: Partial<PeopleDependencies> = {}) {
  const auth = fixtureAuth(serverPool, settings);
  return createPeopleService({
    pool: serverPool,
    settings,
    audit: createSecurityAudit(serverPool),
    sessions: createSessionControl(auth),
    authenticators: createPersonAuthenticator(auth),
    ...overrides,
  });
}

function done(result: PersonResult): { person: PersonDetail; password: string | null } {
  if (!result.ok) throw new Error(`refused: ${result.error}`);
  return result;
}

async function make(): Promise<PersonDetail> {
  const name = `worker${(counter += 1)}`;
  return done(await people().create(actor(), { name: `Synthetic ${name}`, signInName: name, password: FIRST }, null, yes)).person;
}

async function seen(person: PersonDetail): Promise<PersonDetail> {
  const result = await people().detail(actor(), person.userId);
  if (!result.ok) throw new Error(result.error);
  return result.person;
}

const send = (on: FastifyInstance, path: string, payload: object) =>
  on.inject({ method: 'POST', url: `/api/device/${path}`, remoteAddress: nextAddress(), headers: { 'content-type': 'application/json' }, payload });
const said = (response: LightMyRequestResponse) => [response.statusCode, response.json()];

const start = (person: PersonDetail, password = FIRST, on = app) => send(on, 'sign-in', { name: person.signInName, password });
const PHONE = { name: 'Synthetic phone', platform: 'android', heldBy: null as string | null, hasRecords: false };
type Device = Partial<typeof PHONE>;

/** The answer that carries the key to connect. */
async function begin(person: PersonDetail, password = FIRST): Promise<{ signIn: string; totp: TotpSequence }> {
  const response = await start(person, password);
  expect(response.statusCode).toBe(200);
  const { signIn, setup } = response.json();
  expect(setup.uri).toMatch(/^otpauth:\/\/totp\//);
  expect(new URL(setup.uri).searchParams.get('secret')).toBe(setup.key);
  return { signIn, totp: new TotpSequence(setup.key) };
}

const connect = (signIn: string, code: string, password = FIRST, device: Device = {}, on = app) =>
  send(on, 'sign-in/setup', { signIn, password, code, device: { ...PHONE, ...device } });

interface SignedIn {
  credential: string;
  id: string;
  totp: TotpSequence;
}

/** The whole first sign-in. */
async function firstSignIn(person: PersonDetail, password = FIRST, device: Device = {}): Promise<SignedIn> {
  const { signIn, totp } = await begin(person, password);
  const response = await connect(signIn, await totp.next(), password, device);
  expect(response.statusCode, response.body).toBe(201);
  const credential = response.json().credential as string;
  return { credential, id: credential.split('.')[1]!, totp };
}

/** A later sign-in, on another device: a code is enough. */
async function signIn(person: PersonDetail, totp: TotpSequence, password: string, device: Device = {}): Promise<LightMyRequestResponse> {
  const started = await start(person, password);
  expect(started.json()).toEqual({ signIn: expect.any(String), expiresInSeconds: 600, setup: null });
  return send(app, 'sign-in/code', { signIn: started.json().signIn, code: await totp.next(), device: { ...PHONE, ...device } });
}

const present = (credential: string, on = app) => send(on, 'credential', { credential });

async function rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, values)).rows as T[];
}
const principal = async (person: PersonDetail) =>
  (await rows<{ status: string; mfa_completed_at: Date | null }>(`SELECT status, mfa_completed_at FROM dromex_principal WHERE user_id = $1`, [person.userId]))[0]!;
const count = async (table: string, column: string, person: PersonDetail) =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [person.userId]))[0]!.n;
const sessions = (person: PersonDetail) => count('"session"', '"userId"', person);
const devices = (person: PersonDetail) => count('dromex_device', 'user_id', person);
const authenticators = (person: PersonDetail) => count('"twoFactor"', '"userId"', person);
const events = async (person: PersonDetail) =>
  (
    await rows<{ event_type: string; reason: string | null }>(
      `SELECT event_type, reason FROM dromex_audit_event WHERE target_user_id = $1 OR actor_user_id = $1 ORDER BY id`,
      [person.userId],
    )
  ).map((event) => [event.event_type, event.reason]);

/** A newer password entry made this long ago. Entries are never changed, so an old one is added. */
const agePassword = (person: PersonDetail, hours: number) =>
  pool.query(
    `INSERT INTO dromex_person_password_change (user_id, kind, changed_by_user_id, changed_at)
     VALUES ($1, 'reset', $2, clock_timestamp() - make_interval(hours => $3))`,
    [person.userId, owner.id, hours],
  );

beforeAll(async () => {
  database = await createEphemeralDatabase();
  pool = new Pool({ connectionString: database.uri, max: 20 });
  serverPool = new Pool({ connectionString: database.serverUri, max: 20 });
  await migrateAuthSchema(pool);
  settings = syntheticAuthSettings();
  const user = await provisionSyntheticUser(pool, settings, 'owner');
  await setPrincipal(pool, user.id, 'active', false);
  owner = await enrollSyntheticMfa(pool, settings, user);
  await makeSoleOwner(pool, user.id);
  app = await buildServer({ databaseUrl: database.serverUri, auth: settings, staffDeviceSignIn: true });
  offApp = await buildServer({ databaseUrl: database.serverUri, auth: settings });
  await Promise.all([app.ready(), offApp.ready()]);
});

afterAll(async () => {
  await settle();
  await Promise.all([app?.close(), offApp?.close()]);
  await serverPool?.end().catch(() => undefined);
  await pool?.end().catch(() => undefined);
  await database?.drop().catch(() => undefined);
});

describe('the first sign-in', () => {
  it('makes the person active only with a right code, on that device, and shows the Owner when and where', async () => {
    const person = await make();
    expect(person).toMatchObject({ state: 'waiting', firstSignInAt: null, firstSignInDevice: null, passwordExpired: false });
    expect(Date.parse(person.passwordUseBy!) - Date.parse(person.createdAt)).toBeGreaterThan(71.9 * 3_600_000);

    const { signIn: ticket, totp } = await begin(person);
    expect(said(await connect(ticket, wrongCode(totp.secret)))).toEqual([401, { error: 'invalid_code' }]);
    expect(await principal(person)).toEqual({ status: 'pending', mfa_completed_at: null });
    expect(await devices(person)).toBe(0);

    const response = await connect(ticket, await totp.next(), FIRST, { name: 'Rami phone' });
    expect(response.statusCode).toBe(201);
    expect(response.headers['set-cookie']).toBeUndefined();
    const { credential, ...rest } = response.json();
    expect(rest).toEqual({ expiresInSeconds: 180 * 86_400, account: { id: person.userId, name: person.name, isOwner: false } });
    expect((await present(credential)).statusCode).toBe(200);

    expect((await principal(person)).status).toBe('active');
    expect(await sessions(person)).toBe(0);
    const after = await seen(person);
    expect(after).toMatchObject({ state: 'active', firstSignInDevice: 'Rami phone', passwordUseBy: null, passwordExpired: false });
    expect(Math.abs(Date.parse(after.firstSignInAt!) - Date.now())).toBeLessThan(60_000);
    expect(after.history.map((entry) => [entry.kind, entry.device, entry.byName])).toEqual([
      ['first_sign_in', 'Rami phone', person.name],
      ['created', null, owner.name],
    ]);
    expect(await events(person)).toEqual([
      ['person_created', null],
      ['device_sign_in_failed', 'invalid_code'],
      ['person_set_up', null],
      ['device_registered', null],
    ]);

    // From now on a code is enough, and nobody is offered a new key.
    expect((await signIn(person, totp, FIRST, { name: 'Tablet' })).statusCode).toBe(201);
    const later = await seen(person);
    expect(later.firstSignInDevice).toBe('Rami phone');
    expect(later.history[0]).toMatchObject({ kind: 'device_added', device: 'Tablet', byName: person.name, reason: null });
  });

  it('keeps the key, the password, and the paper codes Better Auth makes out of every answer and record but the one that shows the key', async () => {
    const person = await make();
    const response = await start(person);
    expect(Object.keys(response.json()).sort()).toEqual(['expiresInSeconds', 'setup', 'signIn']);
    expect(Object.keys(response.json().setup).sort()).toEqual(['key', 'uri']);
    const totp = new TotpSequence(response.json().setup.key);
    const finished = await connect(response.json().signIn, await totp.next());
    expect(finished.body).not.toContain(totp.secret);
    const stored = (
      await rows<{ t: string }>(
        `SELECT row_to_json(x)::text AS t FROM dromex_audit_event x UNION ALL SELECT row_to_json(x)::text FROM dromex_device x
         UNION ALL SELECT row_to_json(x)::text FROM "twoFactor" x UNION ALL SELECT row_to_json(x)::text FROM "verification" x
         UNION ALL SELECT row_to_json(x)::text FROM dromex_person_password_use x`,
      )
    )
      .map((row) => row.t)
      .join('\n');
    for (const secret of [totp.secret, FIRST, response.json().signIn]) expect(stored).not.toContain(secret);
  });

  it('changes nothing when left half way, and starting again gives a new key that replaces the old one', async () => {
    const person = await make();
    const first = await begin(person);
    expect((await seen(person)).state).toBe('waiting');
    const second = await begin(person);
    expect(second.totp.secret).not.toBe(first.totp.secret);
    expect(await authenticators(person)).toBe(1);
    expect(said(await connect(second.signIn, await first.totp.next()))).toEqual([401, { error: 'invalid_code' }]);
    expect((await connect(second.signIn, await second.totp.next())).statusCode).toBe(201);
  });

  it('adds one device when the same code is sent several times at once', async () => {
    const person = await make();
    const { signIn: ticket, totp } = await begin(person);
    const code = await totp.next();
    const answers = await Promise.all(Array.from({ length: 5 }, () => connect(ticket, code)));
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 401, 401, 401, 401]);
    expect(await devices(person)).toBe(1);
    expect(await sessions(person)).toBe(0);
  });

  it('needs the password again with the code, and never takes a sign-in for the other step', async () => {
    const person = await make();
    const { signIn: ticket, totp } = await begin(person);
    expect(said(await connect(ticket, await totp.next(), 'a wrong synthetic passphrase'))).toEqual([401, { error: 'sign_in_expired' }]);
    expect(said(await send(app, 'sign-in/code', { signIn: ticket, code: await totp.next(), device: PHONE }))).toEqual([401, { error: 'sign_in_expired' }]);
    expect(await principal(person)).toEqual({ status: 'pending', mfa_completed_at: null });
    expect(await devices(person)).toBe(0);
  });

  it('is refused like a wrong password while staff sign-in is off, and makes no key', async () => {
    const person = await make();
    expect(said(await start(person, FIRST, offApp))).toEqual([401, { error: 'invalid_credentials' }]);
    expect(await authenticators(person)).toBe(0);
    // Begun while it was on, finished after it was switched off.
    const { signIn: ticket, totp } = await begin(person);
    expect(said(await connect(ticket, await totp.next(), FIRST, {}, offApp))).toEqual([401, { error: 'sign_in_expired' }]);
    expect(await principal(person)).toEqual({ status: 'pending', mfa_completed_at: null });
    expect([await devices(person), await sessions(person)]).toEqual([0, 0]);
  });

  it('is refused for anybody waiting whom the Owner did not create here, such as an invited Admin', async () => {
    const draft = { email: `invited${(counter += 1)}@staff.dromex.invalid`, password: FIRST, name: 'Synthetic invited' };
    const { user } = await fixtureAuth(pool, settings).api.signUpEmail({ body: draft });
    await pool.query(`INSERT INTO dromex_principal (user_id, status) VALUES ($1, 'pending')`, [user.id]);
    const response = await send(app, 'sign-in', { name: draft.email, password: FIRST });
    expect(said(response)).toEqual([401, { error: 'invalid_credentials' }]);
    expect(await rows(`SELECT 1 FROM "twoFactor" WHERE "userId" = $1`, [user.id])).toHaveLength(0);
  });

  it('continues with a code alone when the authenticator was connected but the device was refused', async () => {
    const person = await make();
    const { signIn: ticket, totp } = await begin(person);
    // This phone already holds the Owner's records.
    expect(said(await connect(ticket, await totp.next(), FIRST, { hasRecords: true }))).toEqual([409, { error: 'device_taken' }]);
    expect(await principal(person)).toEqual({ status: 'pending', mfa_completed_at: null });
    expect((await signIn(person, totp, FIRST, { name: 'Own phone' })).statusCode).toBe(201);
    expect(await seen(person)).toMatchObject({ state: 'active', firstSignInDevice: 'Own phone' });
    expect((await events(person)).slice(-2)).toEqual([['person_set_up', null], ['device_registered', null]]);
  });

  it('answers with nothing, and activates nobody, when its moment of access cannot be confirmed gone', async () => {
    const person = await make();
    const { signIn: ticket, totp } = await begin(person);
    await pool.query(`CREATE FUNCTION keep_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`);
    await pool.query(`CREATE TRIGGER keep_session BEFORE DELETE ON "session" FOR EACH ROW EXECUTE FUNCTION keep_session()`);
    try {
      expect(said(await start(person))).toEqual([500, { error: 'internal_error' }]);
      expect(said(await connect(ticket, await totp.next()))).toEqual([500, { error: 'internal_error' }]);
      expect((await principal(person)).status).toBe('pending');
      expect(await devices(person)).toBe(0);
    } finally {
      await pool.query(`DROP TRIGGER keep_session ON "session"`);
      await pool.query(`DROP FUNCTION keep_session()`);
      await pool.query(`DELETE FROM "session" WHERE "userId" = $1`, [person.userId]);
    }
  });

  it('waits a moment while a person is being changed, then says so, and uses up no code', async () => {
    const person = await make();
    const { signIn: ticket, totp } = await begin(person);
    const code = await totp.next();
    let release = () => undefined as void;
    let began = () => undefined as void;
    const hasBegun = new Promise<void>((resolve) => (began = resolve));
    const changing = createPersonLock(serverPool)(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          began();
        }),
    );
    // Not before the change has really begun: on a busy computer the sign-in was first now and then.
    await hasBegun;
    const busy = await Promise.all([start(person), connect(ticket, code)]);
    for (const answer of busy) expect(said(answer)).toEqual([409, { error: 'busy' }]);
    // Still trying when the change ends: it goes through.
    const waiting = connect(ticket, code);
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await changing;
    expect((await waiting).statusCode).toBe(201);
  });

  it('lets several people connect at the same moment without running out of database connections', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => make().catch(() => null)));
    const crew = all.filter((person) => person !== null);
    while (crew.length < 6) crew.push(await make());
    const answers = await Promise.all(crew.map((person) => start(person)));
    for (const answer of answers) expect([200, 409]).toContain(answer.statusCode);
    expect(answers.some((answer) => answer.statusCode === 200)).toBe(true);
    expect((await start(crew[0]!)).statusCode).toBe(200);
  });
});

describe('a password the Owner made that nobody used', () => {
  it('works for 72 hours and then stops, said only to somebody who types it right, until the Owner makes a new one', async () => {
    const person = await make();
    await agePassword(person, 71);
    expect((await start(person)).statusCode).toBe(200);
    await agePassword(person, 73);
    expect(said(await start(person))).toEqual([401, { error: 'password_expired' }]);
    expect(said(await start(person, 'a wrong synthetic passphrase'))).toEqual([401, { error: 'invalid_credentials' }]);
    expect((await events(person)).filter(([type]) => type === 'device_sign_in_failed')).toEqual([
      ['device_sign_in_failed', 'password_expired'],
      ['device_sign_in_failed', 'invalid_credentials'],
    ]);
    expect(await seen(person)).toMatchObject({ state: 'waiting', passwordExpired: true });
    const listed = await people().list(actor());
    expect(listed.ok && listed.people.find((entry) => entry.userId === person.userId)).toMatchObject({ passwordExpired: true });

    done(await people().setPassword(actor(), person.userId, NEXT, null, yes));
    expect(await seen(person)).toMatchObject({ state: 'waiting', passwordExpired: false });
    await firstSignIn(person, NEXT);
  });

  it('never stops one that was used, and stops a later one the Owner made for somebody already active', async () => {
    const person = await make();
    const { totp } = await firstSignIn(person);
    expect(await seen(person)).toMatchObject({ passwordUseBy: null });
    done(await people().setPassword(actor(), person.userId, NEXT, null, yes));
    expect((await seen(person)).passwordUseBy).not.toBeNull();
    expect((await signIn(person, totp, NEXT)).statusCode).toBe(201);
    const used = await seen(person);
    expect(used).toMatchObject({ state: 'active', passwordUseBy: null });
    // Their authenticator stayed, so there is nothing more to tell than the new password.
    expect(used.history.map((entry) => entry.kind)).toEqual(['device_added', 'password_reset', 'first_sign_in', 'created']);

    await agePassword(person, 73);
    expect(said(await start(person, NEXT))).toEqual([401, { error: 'password_expired' }]);
  });

  it('does not tell a deactivated person that it expired', async () => {
    const person = await make();
    await agePassword(person, 73);
    done(await people().deactivate(actor(), person.userId, REASON, null, yes));
    expect(said(await start(person))).toEqual([401, { error: 'invalid_credentials' }]);
    expect(await seen(person)).toMatchObject({ state: 'deactivated', passwordUseBy: null, passwordExpired: false });
  });
});

describe('a lost authenticator', () => {
  const reset = (person: PersonDetail, password: string | null = NEXT, using = people()) =>
    using.resetAuthenticator(actor(), person.userId, { reason: REASON, password }, null, yes);

  it('is replaced with a new password: the old one, its codes, and every device stop, and the person connects a new one', async () => {
    const person = await make();
    const old = await firstSignIn(person);
    const result = done(await reset(person));
    expect(result).toMatchObject({ password: null, person: { state: 'waiting', passwordExpired: false } });
    expect(result.person.firstSignInAt).not.toBeNull();
    expect(result.person.history[0]).toMatchObject({ kind: 'authenticator_reset', byName: owner.name, reason: REASON });
    expect(await principal(person)).toEqual({ status: 'pending', mfa_completed_at: null });
    expect([await authenticators(person), await sessions(person)]).toEqual([0, 0]);

    expect(said(await present(old.credential))).toEqual([401, { error: 'unauthorized', reason: 'authenticator_replaced' }]);
    expect(said(await start(person, FIRST))).toEqual([401, { error: 'invalid_credentials' }]);
    const again = await begin(person, NEXT);
    expect(again.totp.secret).not.toBe(old.totp.secret);
    expect(said(await connect(again.signIn, await old.totp.next(), NEXT))).toEqual([401, { error: 'invalid_code' }]);
    expect((await connect(again.signIn, await again.totp.next(), NEXT, { name: 'New phone' })).statusCode).toBe(201);

    const after = await seen(person);
    expect(after).toMatchObject({ state: 'active', firstSignInDevice: 'Synthetic phone' });
    expect(after.history.map((entry) => [entry.kind, entry.device])).toEqual([
      ['authenticator_connected', 'New phone'],
      ['authenticator_reset', null],
      ['first_sign_in', 'Synthetic phone'],
      ['created', null],
    ]);
    expect((await events(person)).map(([type]) => type)).toEqual([
      'person_created',
      'person_set_up',
      'device_registered',
      'person_authenticator_reset',
      'device_sign_in_failed',
      'device_sign_in_failed',
      'person_set_up',
      'device_registered',
    ]);
    // The device from before stays stopped.
    expect((await present(old.credential)).statusCode).toBe(401);
  });

  it('is done once in 24 hours, never without a reason or a confirmation, and only for somebody who has one', async () => {
    const person = await make();
    const asked: string[] = [];
    const confirm = async () => {
      asked.push('asked');
      return false;
    };
    const service = people();
    const attempt = (id: string, reason: unknown = REASON, password: string | null = null) =>
      service.resetAuthenticator(actor(), id, { reason, password }, null, confirm);
    expect(await attempt(person.userId)).toEqual({ ok: false, error: 'no_authenticator' });
    expect(await attempt(person.userId, 'x')).toEqual({ ok: false, error: 'invalid_reason' });
    expect(await attempt(person.userId, REASON, 'too short')).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(await attempt(owner.id)).toEqual({ ok: false, error: 'owner_protected' });
    expect(asked).toEqual([]);

    const { totp } = await firstSignIn(person);
    expect(await attempt(person.userId)).toEqual({ ok: false, error: 'confirmation_required' });
    expect((await signIn(person, totp, FIRST)).statusCode).toBe(201);

    done(await reset(person));
    await firstSignIn(person, NEXT);
    asked.length = 0;
    const early = await attempt(person.userId);
    expect(early).toEqual({ ok: false, error: 'authenticator_reset_recently', retryAt: expect.any(String) });
    expect(Date.parse((early as { retryAt: string }).retryAt) - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
    expect(asked).toEqual([]);
    expect(await seen(person)).toMatchObject({ state: 'active' });

    done(await service.deactivate(actor(), person.userId, REASON, null, yes));
    expect(await attempt(person.userId)).toEqual({ ok: false, error: 'person_deactivated' });
  });

  it.each(['authenticator', 'password'] as const)('leaves somebody who cannot sign in when it stops before the %s is changed, and a reactivation finishes it', async (moment) => {
    const person = await make();
    const old = await firstSignIn(person);
    const stop = async () => Promise.reject(new Error('synthetic interruption'));
    const interrupted = people(moment === 'authenticator' ? { authenticators: { remove: stop } } : { passwords: { writePassword: stop } });
    await expect(reset(person, NEXT, interrupted)).rejects.toThrow('synthetic interruption');

    expect(await principal(person)).toEqual({ status: 'disabled', mfa_completed_at: null });
    expect((await present(old.credential)).json().reason).toBe('deactivated');
    for (const password of [FIRST, NEXT]) {
      const response = await start(person, password);
      // With the authenticator still there Better Auth asks for its code first; nobody gets further.
      if (response.statusCode === 200) {
        const code = await old.totp.next();
        expect(said(await send(app, 'sign-in/code', { signIn: response.json().signIn, code, device: PHONE }))).toEqual([401, { error: 'sign_in_expired' }]);
      } else expect(said(response)).toEqual([401, { error: 'invalid_credentials' }]);
    }
    expect((await events(person)).some(([type]) => type === 'person_change_failed')).toBe(true);

    const back = done(await people().reactivate(actor(), person.userId, { reason: 'Synthetic: finish it', password: NEXT }, null, yes));
    expect(back.person.state).toBe('waiting');
    await firstSignIn(person, NEXT);
  });
});

describe('a reactivated person', () => {
  it('gets a new password and connects an authenticator again, and nothing from before works (DEC-584)', async () => {
    const person = await make();
    const old = await firstSignIn(person);
    done(await people().deactivate(actor(), person.userId, REASON, null, yes));
    expect((await present(old.credential)).json().reason).toBe('deactivated');
    const { person: back } = done(await people().reactivate(actor(), person.userId, { reason: REASON, password: NEXT }, null, yes));
    expect(back.state).toBe('waiting');
    expect(await authenticators(person)).toBe(0);
    expect(said(await present(old.credential))).toEqual([401, { error: 'unauthorized', reason: 'authenticator_replaced' }]);
    expect(said(await start(person, FIRST))).toEqual([401, { error: 'invalid_credentials' }]);
    await firstSignIn(person, NEXT);
    expect((await seen(person)).state).toBe('active');
  });
});

describe('a new password for somebody still waiting', () => {
  it('also removes an authenticator somebody connected half way with the old one', async () => {
    const person = await make();
    const { signIn: ticket, totp } = await begin(person);
    expect((await connect(ticket, await totp.next(), FIRST, { hasRecords: true })).statusCode).toBe(409);
    expect(await authenticators(person)).toBe(1);
    done(await people().setPassword(actor(), person.userId, NEXT, null, yes));
    expect(await authenticators(person)).toBe(0);
    await firstSignIn(person, NEXT);
  });
});

describe('changing one’s own password on a device', () => {
  const change = (device: SignedIn, code: string, password = FIRST, newPassword = OWN, on = app) =>
    send(on, 'password', { credential: device.credential, password, newPassword, code });

  it('stops every other device, keeps this one, and only the new password works afterwards', async () => {
    const person = await make();
    const here = await firstSignIn(person);
    const other = (await signIn(person, here.totp, FIRST, { name: 'Tablet' })).json().credential as string;

    const response = await change(here, await here.totp.next());
    expect(said(response)).toEqual([200, { changed: true }]);
    expect(response.body).not.toContain('dxc1');
    expect(said(await present(other))).toEqual([401, { error: 'unauthorized', reason: 'password_changed' }]);
    const next = await present(here.credential);
    expect(next.statusCode).toBe(200);
    expect(await sessions(person)).toBe(0);

    expect(said(await start(person, FIRST))).toEqual([401, { error: 'invalid_credentials' }]);
    expect((await start(person, OWN)).json().setup).toBeNull();
    const after = await seen(person);
    expect(after).toMatchObject({ state: 'active', passwordUseBy: null, passwordExpired: false });
    expect(after.history[0]).toMatchObject({ kind: 'own_password', byName: person.name, reason: null });
    expect((await events(person)).filter(([type]) => type!.startsWith('person_own'))).toEqual([['person_own_password_changed', null]]);

    // A later change by the Owner stops this device too.
    done(await people().setPassword(actor(), person.userId, NEXT, null, yes));
    expect(said(await present(next.json().credential))).toEqual([401, { error: 'unauthorized', reason: 'password_changed' }]);
  });

  it('refuses a wrong password, a used or wrong code, and a weak or unchanged new password, and changes nothing', async () => {
    const person = await make();
    const here = await firstSignIn(person);
    const code = await here.totp.next();
    expect(said(await change(here, code, 'a wrong synthetic passphrase'))).toEqual([401, { error: 'invalid_credentials' }]);
    expect(said(await change(here, wrongCode(here.totp.secret)))).toEqual([401, { error: 'invalid_code' }]);
    expect(said(await change(here, code, FIRST, 'too short'))).toEqual([400, { error: 'new_password_refused', reason: 'too_short' }]);
    expect(said(await change(here, code, FIRST, FIRST))).toEqual([400, { error: 'new_password_refused', reason: 'same_password' }]);
    expect((await signIn(person, { next: async () => code } as TotpSequence, FIRST)).statusCode).toBe(201);
    expect(said(await change(here, code))).toEqual([401, { error: 'invalid_code' }]);
    expect((await present(here.credential)).statusCode).toBe(200);
    expect((await events(person)).filter(([type]) => type!.startsWith('person_own'))).toEqual([
      ['person_own_password_refused', 'invalid_credentials'],
      ['person_own_password_refused', 'invalid_code'],
      ['person_own_password_refused', 'code_replayed'],
    ]);
  });

  it('counts wrong tries with the sign-ins of the same name', async () => {
    const person = await make();
    const here = await firstSignIn(person);
    for (let count = 0; count < 5; count += 1) expect((await start(person, 'a wrong synthetic passphrase')).statusCode).toBe(401);
    for (let count = 0; count < 5; count += 1) expect((await change(here, '000000', 'a wrong synthetic passphrase')).statusCode).toBe(401);
    const paused = await change(here, await here.totp.next());
    expect(said(paused)).toEqual([429, { error: 'too_many_requests' }]);
    expect(Number(paused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('is only for a device that still works, of somebody other than the Owner, while staff sign-in is on', async () => {
    const person = await make();
    const here = await firstSignIn(person);
    const forged = { ...here, credential: `${here.credential.slice(0, -1)}${here.credential.endsWith('A') ? 'B' : 'A'}` };
    const code = await here.totp.next();
    expect(said(await change(forged, code))).toEqual([401, { error: 'unauthorized' }]);
    expect(said(await change(here, code, FIRST, OWN, offApp))).toEqual([401, { error: 'unauthorized' }]);
    await pool.query(`UPDATE dromex_device SET revoked_at = clock_timestamp(), revoked_reason = 'owner_revoked' WHERE id = $1`, [here.id]);
    expect(said(await change(here, code))).toEqual([401, { error: 'unauthorized' }]);

    const started = await send(app, 'sign-in', { name: owner.email, password: owner.password });
    const ownersPhone = await send(app, 'sign-in/code', { signIn: started.json().signIn, code: await owner.totp.next(), device: PHONE });
    const credential = ownersPhone.json().credential as string;
    expect(said(await send(app, 'password', { credential, password: owner.password, newPassword: OWN, code: '000000' }))).toEqual([403, { error: 'owner_not_here' }]);
  });

  it('stops every device, this one too, when it is interrupted, so the person signs in again', async () => {
    const person = await make();
    const here = await firstSignIn(person);
    const interrupted = createOwnPassword({
      pool: serverPool,
      settings,
      audit: createSecurityAudit(serverPool),
      lock: createPersonLock(serverPool),
      devices: { holder: async () => ({ deviceId: here.id, account: { id: person.userId, name: person.name, isOwner: false } }) },
      identity: { checkPassword: async () => ({ kind: 'code_needed', challenge: 'c', userId: person.userId }), checkCode: async () => 'right' },
      replay: { record: async () => 'accepted' },
      attempts: { reserve: async () => ({ allowed: true, reachedLimit: false }), clear: async () => undefined },
      passwords: { writePassword: async () => Promise.reject(new Error('synthetic interruption')) },
    });
    const input = { credential: here.credential, password: FIRST, newPassword: OWN, code: '123456' };
    await expect(interrupted.change(input, '203.0.113.9')).rejects.toThrow('synthetic interruption');
    expect(said(await present(here.credential))).toEqual([401, { error: 'unauthorized', reason: 'sign_in_again' }]);
    expect((await signIn(person, here.totp, FIRST)).statusCode).toBe(201);
  });
});

describe('the Owner’s list of devices', () => {
  /** As the server lists them, without a session: the routes are proven elsewhere. */
  async function listed(person: PersonDetail, staffAllowed = true): Promise<DeviceView[]> {
    const keys = { tag: [Buffer.alloc(32, 1)], next: [Buffer.alloc(32, 2)] };
    const result = await createDeviceRegistry({ pool: serverPool, audit: createSecurityAudit(serverPool), keys, staffAllowed }).list(actor());
    if (!result.ok) throw new Error(result.error);
    return result.devices.filter((device) => device.person.id === person.userId);
  }
  const ends = async (person: PersonDetail) => (await listed(person)).map((device) => device.ended?.reason ?? null);
  const justNow = (at: string | null | undefined) => expect(Math.abs(Date.parse(at!) - Date.now())).toBeLessThan(60_000);

  it('says why and when each one stopped', async () => {
    const person = await make();
    const first = await firstSignIn(person);
    expect(await listed(person)).toMatchObject([{ status: 'active', ended: null }]);

    const second = (await signIn(person, first.totp, FIRST, { name: 'Tablet' })).json().credential as string;
    expect((await send(app, 'sign-out', { credential: second })).statusCode).toBe(200);
    expect(await ends(person)).toEqual(['signed_out', null]);

    done(await people().setPassword(actor(), person.userId, NEXT, null, yes));
    const [, stopped] = await listed(person);
    expect(stopped).toMatchObject({ status: 'invalidated', ended: { reason: 'password_changed' } });
    justNow(stopped!.ended!.at);
    expect((await signIn(person, first.totp, NEXT, { name: 'Again' })).statusCode).toBe(201);
    done(await people().resetAuthenticator(actor(), person.userId, { reason: REASON, password: null }, null, yes));
    // Each keeps the first thing that ended it (DEC-722).
    expect(await ends(person)).toEqual(['authenticator_replaced', 'signed_out', 'password_changed']);

    done(await people().deactivate(actor(), person.userId, REASON, null, yes));
    const all = await listed(person);
    expect(all.map((device) => device.ended?.reason)).toEqual(['authenticator_replaced', 'signed_out', 'password_changed']);
    for (const device of all) justNow(device.ended!.at);
    expect(all[2]!.ended).toEqual(stopped!.ended);
  });

  it('says when something was taken away, when the Owner signed the person out, when they were deactivated, and which password it was', async () => {
    const person = await make();
    const { totp } = await firstSignIn(person);
    const again = async (name: string, password = FIRST) => expect((await signIn(person, totp, password, { name })).statusCode).toBe(201);
    const save = async (permissions: string[], allProjects: boolean) => {
      const { version } = await seen(person);
      done(await people().setPermissions(actor(), person.userId, { version, permissions, allProjects, reason: REASON }, null, yes));
    };

    // Giving something leaves the device signed in; taking it away, or the projects, does not.
    await save(['fuel.view', 'walls.view'], true);
    expect(await ends(person)).toEqual([null]);
    await save(['fuel.view'], true);
    await again('Second');
    await save(['fuel.view'], false);
    expect(await ends(person)).toEqual(['permissions_changed', 'permissions_changed']);

    // Something given is never why a device stopped, not even when it came first.
    await again('Third');
    await save(['fuel.view', 'walls.view'], false);
    expect(await ends(person)).toEqual([null, 'permissions_changed', 'permissions_changed']);
    done(await people().signOutEverywhere(actor(), person.userId, null, yes));
    // The password and the authenticator still work.
    await again('Fourth');
    expect(await ends(person)).toEqual([null, 'signed_out_everywhere', 'permissions_changed', 'permissions_changed']);

    done(await people().deactivate(actor(), person.userId, REASON, null, yes));
    done(await people().reactivate(actor(), person.userId, { reason: REASON, password: NEXT }, null, yes));
    expect(await ends(person)).toEqual(['deactivated', 'signed_out_everywhere', 'permissions_changed', 'permissions_changed']);
  });

  it('keeps apart the device a person changed their password on and the ones that stopped then', async () => {
    const person = await make();
    const { totp } = await firstSignIn(person);
    const second = await signIn(person, totp, FIRST, { name: 'Tablet' });
    const changed = await send(app, 'password', { credential: second.json().credential, password: FIRST, newPassword: OWN, code: await totp.next() });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(await ends(person)).toEqual([null, 'password_changed']);
    done(await people().signOutEverywhere(actor(), person.userId, null, yes));
    expect(await ends(person)).toEqual(['signed_out_everywhere', 'password_changed']);
  });

  it('names a removed, a copied, and an unused one, and one that only the switch stopped', async () => {
    const person = await make();
    const { id } = await firstSignIn(person);
    const only = async () => (await listed(person))[0]!;
    expect((await listed(person, false))[0]).toMatchObject({ status: 'invalidated', ended: { reason: 'sign_in_again', at: null } });
    const stop = (reason: string) => pool.query(`UPDATE dromex_device SET revoked_at = clock_timestamp(), revoked_reason = $2 WHERE id = $1`, [id, reason]);
    await stop('owner_revoked');
    expect(await only()).toMatchObject({ status: 'revoked', ended: { reason: 'removed' } });
    justNow((await only()).ended!.at);

    for (const [stored, shown] of [['credential_reuse', 'copied'], ['expired', 'unused'], ['registration_incomplete', 'sign_in_again']] as const) {
      const other = await make();
      const device = await firstSignIn(other);
      await pool.query(`UPDATE dromex_device SET revoked_at = clock_timestamp(), revoked_reason = $2 WHERE id = $1`, [device.id, stored]);
      expect(await ends(other)).toEqual([shown]);
      done(await people().deactivate(actor(), other.userId, REASON, null, yes));
      expect(await ends(other)).toEqual([shown]);
    }
  });
});
