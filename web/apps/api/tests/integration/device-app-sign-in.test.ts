import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { createSecurityAudit } from '../../src/auth/security-audit.ts';
import { createDeviceRegistry } from '../../src/devices/device-registry.ts';
import { buildServer, buildServerFromConfig } from '../../src/server.ts';
import {
  enrollSyntheticMfa,
  fixtureAuth,
  makeSoleOwner,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
  type EnrolledUser,
} from '../helpers/auth-fixtures.ts';
import { TEST_TRUSTED_ORIGIN, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { totpCode, wrongCode } from '../helpers/totp.ts';

/**
 * Signing in on the phone and Windows apps (DEC-717, section 28.4), against
 * disposable PostgreSQL 18.6 and real Better Auth. Every account is synthetic.
 * Each test makes its own people, so none has to wait for a new code.
 *
 * `app` runs as the server will at first: staff sign-in off. `staffApp` is the
 * same server with it on, over the same database.
 */

let database: EphemeralDatabase;
/** The master key: prepares records and looks at the result. */
let pool: Pool;
/** The limited key of the running server: everything under test uses this one. */
let serverPool: Pool;
let settings: AuthSettings;
let app: FastifyInstance;
let staffApp: FastifyInstance;

let counter = 0;
/** A documentation address per request, so only the limit under test ever decides. */
const nextAddress = () => `203.0.${Math.floor((counter += 1) / 250) % 250}.${(counter % 250) + 1}`;

const send = (on: FastifyInstance, path: string, payload: object, remoteAddress = nextAddress()) =>
  on.inject({ method: 'POST', url: `/api/device/${path}`, remoteAddress, headers: { 'content-type': 'application/json' }, payload });

/** What a person types: the Owner an email, everyone else the short name. */
const typedName = (user: EnrolledUser) => user.email.replace('@staff.dromex.invalid', '');
const start = (on: FastifyInstance, name: string, password: string, address?: string) => send(on, 'sign-in', { name, password }, address);

const NEW_DEVICE = { name: 'Synthetic phone', platform: 'android', heldBy: null as string | null, hasRecords: false };
const finish = (on: FastifyInstance, signIn: string, code: string, device: Partial<typeof NEW_DEVICE> = {}) =>
  send(on, 'sign-in/code', { signIn, code, device: { ...NEW_DEVICE, ...device } });

async function begin(on: FastifyInstance, user: EnrolledUser): Promise<string> {
  const response = await start(on, typedName(user), user.password);
  expect(response.body).toContain('signIn');
  return response.json().signIn as string;
}

async function signIn(on: FastifyInstance, user: EnrolledUser, device: Partial<typeof NEW_DEVICE> = {}): Promise<LightMyRequestResponse> {
  return finish(on, await begin(on, user), await user.totp.next(), device);
}

async function signedIn(on: FastifyInstance, user: EnrolledUser): Promise<{ credential: string; id: string }> {
  const response = await signIn(on, user);
  expect(response.statusCode).toBe(201);
  const credential = response.json().credential as string;
  return { credential, id: credential.split('.')[1]! };
}

const present = (on: FastifyInstance, credential: string) => send(on, 'credential', { credential });
const said = (response: LightMyRequestResponse) => [response.statusCode, response.json()];

async function newOwner(): Promise<EnrolledUser> {
  const user = await provisionSyntheticUser(pool, settings, 'owner');
  await setPrincipal(pool, user.id, 'active', false);
  const enrolled = await enrollSyntheticMfa(pool, settings, user);
  await makeSoleOwner(pool, user.id);
  return enrolled;
}

/** A person as the Owner's dashboard makes one, with the first sign-in already completed. */
async function newPerson(enrol = true): Promise<EnrolledUser> {
  const name = `person${(counter += 1)}`;
  const draft = { email: `${name}@staff.dromex.invalid`, password: `synthetic passphrase ${name}`, name: `Synthetic ${name}` };
  const { user } = await fixtureAuth(pool, settings).api.signUpEmail({ body: draft });
  if (enrol) {
    await setPrincipal(pool, user.id, 'active');
    return enrollSyntheticMfa(pool, settings, { id: user.id, ...draft });
  }
  await pool.query(`INSERT INTO dromex_principal (user_id, status) VALUES ($1, 'pending')`, [user.id]);
  return { id: user.id, ...draft } as EnrolledUser;
}

async function rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, values)).rows as T[];
}
const count = async (table: string, userId: string) =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${table === 'dromex_device' ? 'user_id' : '"userId"'} = $1`, [userId]))[0]!.n;

async function eventsFor(userId: string) {
  return (
    await rows<{ event_type: string; reason: string | null }>(
      `SELECT event_type, reason FROM dromex_audit_event WHERE target_user_id = $1 OR actor_user_id = $1 ORDER BY id`,
      [userId],
    )
  ).map((event) => [event.event_type, event.reason]);
}

/** Password and a new code again on the website, then the dashboard request. */
async function asOwner(owner: EnrolledUser) {
  const website = (url: string, payload: object, cookie?: string) =>
    app.inject({
      method: 'POST',
      url,
      remoteAddress: nextAddress(),
      headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json', ...(cookie === undefined ? {} : { cookie }) },
      payload,
    });
  const cookieOf = (response: LightMyRequestResponse, part: string) =>
    [response.headers['set-cookie']].flat().map((value) => String(value).split(';')[0]!).find((pair) => pair.includes(part) && !pair.endsWith('='))!;
  const first = await website('/api/auth/sign-in/email', { email: owner.email, password: owner.password });
  const second = await website('/api/auth/two-factor/verify-totp', { code: await owner.totp.next() }, cookieOf(first, 'two_factor'));
  expect(second.statusCode).toBe(200);
  const session = cookieOf(second, 'session_token');
  return {
    confirm: async () => website('/api/owner/confirmation', { password: owner.password, code: await owner.totp.next() }, session),
    devices: () => app.inject({ method: 'GET', url: '/api/owner/devices', headers: { cookie: session } }),
    remove: (id: string) => website(`/api/owner/devices/${id}/revoke`, {}, session),
  };
}

beforeAll(async () => {
  database = await createEphemeralDatabase();
  pool = new Pool({ connectionString: database.uri, max: 20 });
  serverPool = new Pool({ connectionString: database.serverUri, max: 20 });
  await migrateAuthSchema(pool);
  settings = syntheticAuthSettings();
  app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
  // Through the configuration, as the running server starts.
  staffApp = await buildServerFromConfig({
    databaseUrl: database.serverUri,
    host: '127.0.0.1',
    port: 0,
    auth: settings,
    email: { kind: 'disabled' },
    staffDeviceSignIn: true,
  });
  await Promise.all([app.ready(), staffApp.ready()]);
});

afterAll(async () => {
  await settle();
  await Promise.all([app?.close(), staffApp?.close()]);
  await serverPool?.end().catch(() => undefined);
  await pool?.end().catch(() => undefined);
  await database?.drop().catch(() => undefined);
});

describe('signing in on a device, against PostgreSQL 18.6', () => {
  it('signs the Owner in with one code, leaves no website session, and stores no secret', async () => {
    const owner = await newOwner();
    const started = await start(app, `  ${owner.email.toUpperCase()} `, owner.password);
    expect(started.statusCode).toBe(200);
    const code = await owner.totp.next();
    const response = await finish(app, started.json().signIn, code, { hasRecords: true });

    expect(response.statusCode).toBe(201);
    expect(response.headers['set-cookie']).toBeUndefined();
    const { credential, ...rest } = response.json();
    expect(rest).toEqual({ expiresInSeconds: 180 * 86_400, account: { id: owner.id, name: owner.name, isOwner: true } });
    expect((await present(app, credential)).statusCode).toBe(200);

    expect(await count('"session"', owner.id)).toBe(0);
    expect(await eventsFor(owner.id)).toEqual([['device_registered', null]]);
    const stored = (
      await rows<{ t: string }>(
        `SELECT row_to_json(x)::text AS t FROM dromex_device x UNION ALL SELECT row_to_json(x)::text FROM dromex_audit_event x
         UNION ALL SELECT row_to_json(x)::text FROM "verification" x UNION ALL SELECT row_to_json(x)::text FROM dromex_password_attempt x`,
      )
    )
      .map((row) => row.t)
      .join('\n');
    for (const secret of [owner.password, owner.email, started.json().signIn, credential.split('.')[3], credential.split('.')[4]]) expect(stored).not.toContain(secret);
  });

  it('gives a wrong name, a wrong password, and everybody who may not sign in the same answer, and leaves nothing behind', async () => {
    const [staff, disabled, waiting] = await Promise.all([newPerson(), newPerson(), newPerson(false)]);
    await pool.query(`UPDATE dromex_principal SET status = 'disabled' WHERE user_id = $1`, [disabled.id]);

    const answers = [
      await start(app, 'nobody.at.all', 'synthetic passphrase'),
      await start(staffApp, typedName(staff), 'synthetic wrong passphrase'),
      await start(app, typedName(staff), staff.password),
      await start(staffApp, typedName(disabled), disabled.password),
      await start(staffApp, typedName(waiting), waiting.password),
    ];
    for (const answer of answers) expect(said(answer)).toEqual([401, { error: 'invalid_credentials' }]);
    for (const user of [staff, disabled, waiting]) {
      expect(await count('"session"', user.id)).toBe(0);
      expect(await count('dromex_device', user.id)).toBe(0);
    }
    expect(await eventsFor(staff.id)).toEqual([
      ['device_sign_in_failed', 'invalid_credentials'],
      ['device_sign_in_failed', 'not_permitted'],
    ]);
    expect(await eventsFor(waiting.id)).toEqual([['device_sign_in_failed', 'not_permitted']]);
  });

  it('signs a person in while staff sign-in is on, and stops their sign-in and their device when it is switched off', async () => {
    const staff = await newPerson();
    const response = await signIn(staffApp, staff);
    expect(response.statusCode).toBe(201);
    expect(response.json().account).toEqual({ id: staff.id, name: staff.name, isOwner: false });
    expect(await count('"session"', staff.id)).toBe(0);

    // The password was right while it was on; the code arrives after it was switched off.
    const late = await finish(app, await begin(staffApp, staff), await staff.totp.next());
    expect(said(late)).toEqual([401, { error: 'sign_in_expired' }]);
    expect(await count('dromex_device', staff.id)).toBe(1);

    const { credential } = response.json();
    expect(said(await present(app, credential))).toEqual([401, { error: 'unauthorized', reason: 'sign_in_again' }]);
    // Switched on again, the same device continues: nothing was changed.
    expect((await present(staffApp, credential)).statusCode).toBe(200);
  });

  it('uses a code once: several tries at the same moment add one device', async () => {
    const owner = await newOwner();
    const ticket = await begin(app, owner);
    const other = await begin(app, owner);
    const code = await owner.totp.next();
    const answers = await Promise.all([ticket, ticket, ticket, other].map((signInText) => finish(app, signInText, code)));
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([201, 401, 401, 401]);
    expect(await count('dromex_device', owner.id)).toBe(1);
    expect(await count('"session"', owner.id)).toBe(0);

    // A finished sign-in cannot add a second device with the next code.
    const used = [ticket, other][answers.findIndex((answer) => answer.statusCode === 201) < 3 ? 0 : 1]!;
    expect(said(await finish(app, used, await owner.totp.next()))).toEqual([401, { error: 'sign_in_expired' }]);
    expect(await count('dromex_device', owner.id)).toBe(1);
  });

  it('refuses a wrong code, then accepts the right one for the same sign-in', async () => {
    const owner = await newOwner();
    const ticket = await begin(app, owner);
    expect(said(await finish(app, ticket, wrongCode(owner.totpSecret)))).toEqual([401, { error: 'invalid_code' }]);
    expect((await finish(app, ticket, await owner.totp.next())).statusCode).toBe(201);
    expect(await eventsFor(owner.id)).toEqual([
      ['device_sign_in_failed', 'invalid_code'],
      ['device_registered', null],
    ]);
  });

  it('uses a sign-in up after five wrong codes, and pauses while the authenticator is locked', async () => {
    const owner = await newOwner();
    const ticket = await begin(app, owner);
    const near = new Set([-2, -1, 0, 1, 2].map((offset) => totpCode(owner.totpSecret, offset)));
    const wrong = Array.from({ length: 20 }, (_, n) => String(n).padStart(6, '0')).filter((code) => !near.has(code));
    for (const code of wrong.slice(0, 5)) expect(said(await finish(app, ticket, code))).toEqual([401, { error: 'invalid_code' }]);
    expect(said(await finish(app, ticket, wrong[5]!))).toEqual([401, { error: 'sign_in_expired' }]);

    const next = await begin(app, owner);
    await pool.query(`UPDATE "twoFactor" SET "lockedUntil" = CURRENT_TIMESTAMP + interval '15 minutes' WHERE "userId" = $1`, [owner.id]);
    const locked = await finish(app, next, await owner.totp.next());
    expect(said(locked)).toEqual([429, { error: 'too_many_requests' }]);
    expect(locked.headers['retry-after']).toBe('900');
    expect(await count('dromex_device', owner.id)).toBe(0);
  });

  it('refuses when the password changes, or the person is deactivated, between the password and the code', async () => {
    const [changed, stopped] = await Promise.all([newPerson(), newPerson()]);
    for (const [user, change] of [
      [changed, `credentials_changed_at = clock_timestamp()`],
      [stopped, `status = 'disabled'`],
    ] as const) {
      const ticket = await begin(staffApp, user);
      await pool.query(`UPDATE dromex_principal SET ${change} WHERE user_id = $1`, [user.id]);
      expect(said(await finish(staffApp, ticket, await user.totp.next()))).toEqual([401, { error: 'sign_in_expired' }]);
      expect(await count('dromex_device', user.id)).toBe(0);
      expect(await count('"session"', user.id)).toBe(0);
    }
  });

  it.each([
    [
      'a password reset is being written',
      `INSERT INTO dromex_password_reset (user_id, token_hash, status, expires_at, claimed_at, delivery_id, delivery_status, delivery_reason)
       VALUES ($1, sha256(convert_to($1, 'UTF8')), 'claimed', CURRENT_TIMESTAMP + interval '30 minutes', CURRENT_TIMESTAMP, gen_random_uuid(), 'not_sent', 'email_disabled')`,
    ],
    [
      'an Owner recovery is being applied',
      `INSERT INTO dromex_lost_recovery (user_id, state, incident_reference, started_at, not_before)
       VALUES ($1, 'applying', 'INC-20261224-01', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + interval '24 hours')`,
    ],
  ])('refuses both steps while %s', async (_label, begun) => {
    const owner = await newOwner();
    const ticket = await begin(app, owner);
    await pool.query(begun, [owner.id]);
    expect(said(await start(app, owner.email, owner.password))).toEqual([401, { error: 'invalid_credentials' }]);
    expect(said(await finish(app, ticket, await owner.totp.next()))).toEqual([401, { error: 'sign_in_expired' }]);
    expect(await count('dromex_device', owner.id)).toBe(0);
    expect(await count('"session"', owner.id)).toBe(0);
  });

  it('answers with nothing, and adds no device, when its moment of website access cannot be confirmed gone', async () => {
    const owner = await newOwner();
    const ticket = await begin(app, owner);
    // PostgreSQL accepts the deletion and keeps the row.
    await pool.query(`CREATE FUNCTION keep_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`);
    await pool.query(`CREATE TRIGGER keep_session BEFORE DELETE ON "session" FOR EACH ROW EXECUTE FUNCTION keep_session()`);
    try {
      expect(said(await finish(app, ticket, await owner.totp.next()))).toEqual([500, { error: 'internal_error' }]);
      expect(said(await start(app, owner.email, owner.password))).toEqual([500, { error: 'internal_error' }]);
      expect(await count('dromex_device', owner.id)).toBe(0);
      // What is left behind lasts a minute at most, and nobody was given it.
      const [left] = await rows<{ n: number; longest: number }>(
        `SELECT count(*)::int AS n, max(EXTRACT(EPOCH FROM "expiresAt" - "createdAt"))::int AS longest FROM "session" WHERE "userId" = $1`,
        [owner.id],
      );
      expect(left!.n).toBeGreaterThan(0);
      expect(left!.longest).toBeLessThanOrEqual(60);
    } finally {
      await pool.query(`DROP TRIGGER keep_session ON "session"`);
      await pool.query(`DROP FUNCTION keep_session()`);
      await pool.query(`DELETE FROM "session" WHERE "userId" = $1`, [owner.id]);
    }
  });

  it('pauses a name after ten wrong tries from anywhere, without closing the website or another name', async () => {
    const owner = await newOwner();
    const tries = await Promise.all(Array.from({ length: 14 }, () => start(app, owner.email, 'synthetic wrong passphrase')));
    expect(tries.map((answer) => answer.statusCode).sort()).toEqual([...Array(10).fill(401), ...Array(4).fill(429)]);
    const paused = await start(app, owner.email, owner.password);
    expect(paused.statusCode).toBe(429);
    expect(Number(paused.headers['retry-after'])).toBeGreaterThan(0);
    expect((await eventsFor(owner.id)).filter(([type]) => type === 'device_sign_in_blocked')).toEqual([['device_sign_in_blocked', 'name_attempt_limit']]);

    await asOwner(owner);
    expect(said(await start(app, 'nobody.else', 'synthetic passphrase'))).toEqual([401, { error: 'invalid_credentials' }]);
  });

  it('pauses an address after ten wrong tries on any names, while other addresses continue', async () => {
    const owner = await newOwner();
    const address = '198.51.100.77';
    for (let attempt = 0; attempt < 10; attempt += 1) expect((await start(app, `nobody${attempt}`, 'synthetic passphrase', address)).statusCode).toBe(401);
    expect((await start(app, owner.email, owner.password, address)).statusCode).toBe(429);
    expect((await start(app, owner.email, owner.password)).statusCode).toBe(200);
  });

  it('lets a person use three devices and the Owner ten, counting only those that still work', async () => {
    const hold = (user: EnrolledUser, devices: number) =>
      pool.query(
        `INSERT INTO dromex_device (user_id, platform, name, credential_generation, current_credential_hash)
         SELECT $1, 'windows', 'Synthetic ' || n, 1, sha256(convert_to($1 || n, 'UTF8')) FROM generate_series(1, $2::int) n`,
        [user.id, devices],
      );
    const staff = await newPerson();
    await hold(staff, 3);
    expect(said(await signIn(staffApp, staff))).toEqual([409, { error: 'device_limit' }]);
    // A new password stops all three, so they no longer count.
    await pool.query(`UPDATE dromex_principal SET credentials_changed_at = clock_timestamp() WHERE user_id = $1`, [staff.id]);
    await signedIn(staffApp, staff);

    const owner = await newOwner();
    await hold(owner, 9);
    await signedIn(app, owner);
    expect(said(await signIn(app, owner))).toEqual([409, { error: 'device_limit' }]);
  });

  it('keeps a device to one person, and keeps staff off a device that already holds the Owner’s records', async () => {
    const [first, second] = await Promise.all([newPerson(), newPerson()]);
    expect(said(await signIn(staffApp, second, { heldBy: first.id, hasRecords: true }))).toEqual([409, { error: 'device_taken' }]);
    expect(said(await signIn(staffApp, second, { heldBy: null, hasRecords: true }))).toEqual([409, { error: 'device_taken' }]);
    expect(await count('dromex_device', second.id)).toBe(0);
    expect((await signIn(staffApp, first, { heldBy: first.id, hasRecords: true })).statusCode).toBe(201);
    expect((await eventsFor(second.id)).filter(([type]) => type === 'device_registration_refused')).toHaveLength(2);
  });

  it('shows the Owner everybody’s devices, and the Owner can remove any of them', async () => {
    const owner = await newOwner();
    const staff = await newPerson();
    const phone = await signedIn(staffApp, staff);
    const dashboard = await asOwner(owner);

    const listed = (await dashboard.devices()).json().devices as Array<{ id: string; status: string; person: object }>;
    expect(listed.find((device) => device.id === phone.id)).toEqual(
      expect.objectContaining({ name: 'Synthetic phone', person: { id: staff.id, name: staff.name, isOwner: false } }),
    );
    expect((await dashboard.remove(phone.id)).statusCode).toBe(403);
    expect((await dashboard.confirm()).statusCode).toBe(200);
    const removed = await dashboard.remove(phone.id);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().device).toEqual(expect.objectContaining({ status: 'revoked', revokedReason: 'owner_revoked' }));
    expect(said(await present(staffApp, phone.credential))).toEqual([401, { error: 'unauthorized', reason: 'removed' }]);
  });

  it('leaves the Owner’s own website session alone', async () => {
    const owner = await newOwner();
    const dashboard = await asOwner(owner);
    await signedIn(app, owner);
    expect((await dashboard.devices()).statusCode).toBe(200);
  });

  it('refuses the device list and a removal to anyone but the Owner, by itself, whatever route asked', async () => {
    const owner = await newOwner();
    const staff = await newPerson();
    const { id } = await signedIn(app, owner);
    const registry = createDeviceRegistry({
      pool: serverPool,
      audit: createSecurityAudit(serverPool),
      staffAllowed: true,
      keys: { next: [Buffer.alloc(32, 1)], tag: [Buffer.alloc(32, 2)] },
    });
    const actor = { userId: staff.id, name: staff.name };
    expect(await registry.list(actor)).toEqual({ ok: false, error: 'forbidden' });
    expect(await registry.revoke(actor, id, null)).toEqual({ ok: false, error: 'forbidden' });
    expect(await rows(`SELECT 1 FROM dromex_device WHERE id = $1 AND revoked_at IS NULL`, [id])).toHaveLength(1);
  });

  it('tells a stopped device why, and nothing to anyone without its credential', async () => {
    const staff = await newPerson();
    const device = await signedIn(staffApp, staff);
    const forged = `${device.credential.slice(0, device.credential.lastIndexOf('.') + 1)}${'A'.repeat(43)}`;

    for (const [change, reason] of [
      [`mfa_completed_at = clock_timestamp()`, 'authenticator_replaced'],
      [`credentials_changed_at = clock_timestamp()`, 'password_changed'],
      [`status = 'disabled'`, 'deactivated'],
    ] as const) {
      await pool.query(`UPDATE dromex_principal SET ${change} WHERE user_id = $1`, [staff.id]);
      expect(said(await present(staffApp, device.credential))).toEqual([401, { error: 'unauthorized', reason }]);
      expect(said(await present(staffApp, forged))).toEqual([401, { error: 'unauthorized' }]);
    }
  });

  it('signs a device out with its own credential, once, and records who did it', async () => {
    const staff = await newPerson();
    const device = await signedIn(staffApp, staff);
    const forged = `${device.credential.slice(0, device.credential.lastIndexOf('.') + 1)}${'A'.repeat(43)}`;
    expect(said(await send(staffApp, 'sign-out', { credential: forged }))).toEqual([401, { error: 'unauthorized' }]);
    expect((await present(staffApp, device.credential)).statusCode).toBe(200);

    // The app may not have received the newest key yet; the one before it still signs out. Asking twice is harmless.
    for (let time = 0; time < 2; time += 1) expect(said(await send(staffApp, 'sign-out', { credential: device.credential }))).toEqual([200, { signedOut: true }]);
    expect(said(await present(staffApp, device.credential))).toEqual([401, { error: 'unauthorized', reason: 'sign_in_again' }]);
    expect(await rows(`SELECT reason, actor_user_id, device_id::text AS device_id FROM dromex_audit_event WHERE event_type = 'device_revoked' AND target_user_id = $1`, [staff.id])).toEqual([
      { reason: 'signed_out', actor_user_id: staff.id, device_id: device.id },
    ]);
  });
});
