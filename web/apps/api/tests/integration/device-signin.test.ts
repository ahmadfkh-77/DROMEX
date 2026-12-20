import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { buildServer } from '../../src/server.ts';
import {
  enrollSyntheticMfa,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
  type EnrolledUser,
} from '../helpers/auth-fixtures.ts';
import { TEST_COOKIE_NAMES, TEST_TRUSTED_ORIGIN, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';

// Slice 3 against PostgreSQL (section 26.2, DEC-580, DEC-601): the Owner
// registers a device from a fresh sign-in, which then ends; the device
// credential is replaced on every use, a lost reply is answered again, an
// old credential revokes the device, and the credential never opens an
// account route. Synthetic accounts in a disposable database only.

let database: EphemeralDatabase;
let pool: Pool;
let settings: AuthSettings;
let app: FastifyInstance;

let addressCounter = 0;
const nextAddress = () => `198.51.100.${(addressCounter += 1) % 250 + 1}`;
const json = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

function cookieFrom(response: LightMyRequestResponse, fragment: string): string {
  const header = response.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [header];
  const found = cookies.find((value) => value.split('=')[0]!.includes(fragment) && !/Max-Age=0/i.test(value));
  if (!found) throw new Error(`expected a ${fragment} cookie`);
  return found.split(';')[0]!;
}

async function owner(): Promise<EnrolledUser> {
  const user = await provisionSyntheticUser(pool, settings, 'device-owner');
  await setPrincipal(pool, user.id, 'active', true);
  return enrollSyntheticMfa(pool, settings, user);
}

/** A full password-and-code sign-in. Returns the session cookie pair. */
async function signIn(user: EnrolledUser): Promise<string> {
  const remoteAddress = nextAddress();
  const first = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    remoteAddress,
    headers: json,
    payload: { email: user.email, password: user.password },
  });
  expect(first.statusCode).toBe(200);
  const verified = await app.inject({
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    remoteAddress,
    headers: { ...json, cookie: cookieFrom(first, 'two_factor') },
    payload: { code: await user.totp.next() },
  });
  expect(verified.statusCode).toBe(200);
  return cookieFrom(verified, 'session_token');
}

/** Password and a new code, as the Owner types them again before a change (DEC-497). */
async function confirm(user: EnrolledUser, session: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/owner/confirmation',
    remoteAddress: nextAddress(),
    headers: { ...json, cookie: session },
    payload: { password: user.password, code: await user.totp.next() },
  });
  expect(response.statusCode).toBe(200);
  return session;
}

async function confirmedSignIn(user: EnrolledUser): Promise<string> {
  return confirm(user, await signIn(user));
}

function register(session: string, name = 'Owner phone', platform = 'android') {
  return app.inject({ method: 'POST', url: '/api/owner/devices', headers: { ...json, cookie: session }, payload: { name, platform } });
}

function present(credential: string) {
  return app.inject({ method: 'POST', url: '/api/device/credential', headers: { 'content-type': 'application/json' }, payload: { credential } });
}

async function deviceRow(id: string) {
  const { rows } = await pool.query<{ revoked_at: Date | null; revoked_reason: string | null; credential_generation: string }>(
    `SELECT revoked_at, revoked_reason, credential_generation::text AS credential_generation FROM dromex_device WHERE id = $1`,
    [id],
  );
  return rows[0]!;
}

async function deviceEvents() {
  return (
    await pool.query<{ event_type: string; outcome: string; reason: string | null; device_id: string | null; actor_user_id: string | null }>(
      `SELECT event_type, outcome, reason, device_id::text AS device_id, actor_user_id
         FROM dromex_audit_event WHERE event_type LIKE 'device_%' ORDER BY id`,
    )
  ).rows;
}

/** Every row of every DROMEX table and the audit trail as text, to prove no credential is stored. */
async function everythingStored(): Promise<string> {
  const { rows } = await pool.query<{ t: string }>(
    `SELECT row_to_json(d)::text AS t FROM dromex_device d
     UNION ALL SELECT row_to_json(e)::text FROM dromex_audit_event e`,
  );
  return rows.map((row) => row.t).join('\n');
}

describe('device sign-in against PostgreSQL 18.6', () => {
  beforeEach(async () => {
    database = await createEphemeralDatabase();
    pool = new Pool({ connectionString: database.uri, max: 20 });
    await migrateAuthSchema(pool);
    settings = syntheticAuthSettings();
    app = await buildServer({ databaseUrl: database.uri, auth: settings });
    await app.ready();
  });

  afterEach(async () => {
    await settle();
    await app?.close();
    await pool?.end().catch(() => undefined);
    await database?.drop().catch(() => undefined);
  });

  it('registers a device from a fresh sign-in, ends that session, and stores only hashes', async () => {
    const user = await owner();
    const session = await confirmedSignIn(user);

    const response = await register(session);
    expect(response.statusCode).toBe(201);
    const { deviceId, credential } = response.json() as { deviceId: string; credential: string };
    expect(credential).toMatch(/^dxc1\./);

    // The registering session is over on the server, not just in the browser.
    const after = await app.inject({ method: 'GET', url: '/api/session', headers: { cookie: session } });
    expect(after.statusCode).toBe(401);

    const stored = await everythingStored();
    const [, , , secret, tag] = credential.split('.');
    expect(stored).not.toContain(secret!);
    expect(stored).not.toContain(tag!);
    expect(stored).not.toContain(user.email);
    expect(await deviceEvents()).toEqual([
      { event_type: 'device_registered', outcome: 'success', reason: null, device_id: deviceId, actor_user_id: user.id },
    ]);
  });

  it('replaces the credential on use, answers a lost reply again, and revokes the device on an old credential', async () => {
    const user = await owner();
    const { deviceId, credential: first } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };

    const second = (await present(first)).json().credential as string;
    expect(second).not.toBe(first);
    // The reply was lost: the device sends the first one again and gets the same second one.
    expect((await present(first)).json().credential).toBe(second);
    const third = (await present(second)).json().credential as string;
    expect(third).not.toBe(second);
    expect((await deviceRow(deviceId)).credential_generation).toBe('3');

    // The first credential is now two generations old: someone else holds a copy.
    const reused = await present(first);
    expect(reused.statusCode).toBe(401);
    expect(reused.json()).toEqual({ error: 'unauthorized' });
    expect(await deviceRow(deviceId)).toEqual(expect.objectContaining({ revoked_reason: 'credential_reuse' }));
    expect((await present(third)).statusCode).toBe(401);
    expect((await deviceEvents()).map((event) => [event.event_type, event.reason, event.device_id])).toEqual([
      ['device_registered', null, deviceId],
      ['device_credential_reused', null, deviceId],
    ]);
  });

  it('gives every concurrent use of one credential the same next credential', async () => {
    const user = await owner();
    const { deviceId, credential } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };

    const replies = await Promise.all(Array.from({ length: 6 }, () => present(credential)));
    expect(replies.map((reply) => reply.statusCode)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(new Set(replies.map((reply) => reply.json().credential)).size).toBe(1);
    expect((await deviceRow(deviceId)).credential_generation).toBe('2');
  });

  it('refuses, without revoking or recording theft, a genuine credential newer than a restored database holds', async () => {
    const user = await owner();
    const { deviceId, credential: first } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };
    const { rows } = await pool.query(`SELECT * FROM dromex_device WHERE id = $1`, [deviceId]);
    const second = (await present(first)).json().credential as string;
    const third = (await present(second)).json().credential as string;

    // The database goes back to its state before the two rotations.
    await pool.query(`ALTER TABLE dromex_device DISABLE TRIGGER dromex_device_guard`);
    await pool.query(
      `UPDATE dromex_device SET credential_generation = $2, current_credential_hash = $3, previous_credential_hash = $4, last_used_at = $5 WHERE id = $1`,
      [deviceId, rows[0].credential_generation, rows[0].current_credential_hash, rows[0].previous_credential_hash, rows[0].last_used_at],
    );
    await pool.query(`ALTER TABLE dromex_device ENABLE TRIGGER dromex_device_guard`);

    expect((await present(third)).statusCode).toBe(401);
    expect((await deviceRow(deviceId)).revoked_at).toBeNull();
    expect((await deviceEvents()).map((event) => event.event_type)).toEqual(['device_registered']);
  });

  it('refuses a forged credential for a real device without touching it', async () => {
    const user = await owner();
    const { deviceId, credential } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };
    const forged = credential.slice(0, credential.lastIndexOf('.') + 1) + 'A'.repeat(43);

    expect((await present(forged)).statusCode).toBe(401);
    expect((await deviceRow(deviceId)).revoked_at).toBeNull();
    expect((await present(credential)).statusCode).toBe(200);
  });

  it('refuses a device change until password and code are given again, for ten minutes only', async () => {
    const user = await owner();
    const session = await signIn(user);

    // A sign-in that has just happened is not a confirmation.
    const first = await register(session);
    expect(first.statusCode).toBe(403);
    expect(first.json()).toEqual({ error: 'confirmation_required' });
    expect((await pool.query(`SELECT 1 FROM dromex_device`)).rowCount).toBe(0);
    expect(await deviceEvents()).toEqual([
      expect.objectContaining({ event_type: 'device_registration_refused', outcome: 'failure', reason: 'not_confirmed', actor_user_id: user.id }),
    ]);

    await confirm(user, session);
    await pool.query(`UPDATE dromex_owner_confirmation SET confirmed_at = CURRENT_TIMESTAMP - interval '11 minutes'`);
    expect((await register(session)).statusCode).toBe(403);

    await confirm(user, session);
    expect((await register(session)).statusCode).toBe(201);
  });

  it('keeps a confirmation to the session that gave it, and limits wrong attempts', async () => {
    const user = await owner();
    const confirmed = await confirmedSignIn(user);
    const other = await signIn(user);
    expect((await register(other)).statusCode).toBe(403);

    const wrong = () =>
      app.inject({
        method: 'POST',
        url: '/api/owner/confirmation',
        remoteAddress: nextAddress(),
        headers: { ...json, cookie: other },
        payload: { password: 'synthetic-wrong-password', code: '000000' },
      });
    for (let attempt = 0; attempt < 10; attempt += 1) expect((await wrong()).statusCode).toBe(403);
    expect((await wrong()).statusCode).toBe(429);
    // The limit on confirming does not end the session already confirmed.
    expect((await register(confirmed)).statusCode).toBe(201);
  });

  it('never lets a device credential reach an account route', async () => {
    const user = await owner();
    const { credential } = (await register(await confirmedSignIn(user))).json() as { credential: string };

    for (const headers of [{ authorization: `Bearer ${credential}` }, { cookie: `${TEST_COOKIE_NAMES.sessionToken}=${credential}` }]) {
      expect((await app.inject({ method: 'GET', url: '/api/session', headers })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/owner/devices', headers })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/owner/accounts', headers })).statusCode).toBe(401);
    }
    // And a session token is never a device credential.
    const session = await signIn(user);
    expect((await present(session.split('=')[1]!)).statusCode).toBe(401);
  });

  it('lists devices for the Owner and removes one from a confirmed sign-in', async () => {
    const user = await owner();
    const { deviceId, credential } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };
    const session = await confirmedSignIn(user);

    const listed = await app.inject({ method: 'GET', url: '/api/owner/devices', headers: { cookie: session } });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().devices).toEqual([expect.objectContaining({ id: deviceId, platform: 'android', name: 'Owner phone', status: 'active', revokedReason: null })]);
    expect(listed.body).not.toContain('dxc1');

    const removed = await app.inject({ method: 'POST', url: `/api/owner/devices/${deviceId}/revoke`, headers: { ...json, cookie: session }, payload: {} });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().device).toEqual(expect.objectContaining({ status: 'revoked', revokedReason: 'owner_revoked' }));
    expect((await present(credential)).statusCode).toBe(401);

    const again = await app.inject({ method: 'POST', url: `/api/owner/devices/${deviceId}/revoke`, headers: { ...json, cookie: session }, payload: {} });
    expect(again.statusCode).toBe(409);
    expect((await deviceEvents()).map((event) => [event.event_type, event.reason])).toEqual([
      ['device_registered', null],
      ['device_revoked', 'owner_revoked'],
    ]);
  });

  it('stops a device registered before the authenticator was replaced, without revoking it', async () => {
    const user = await owner();
    const { deviceId, credential } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };
    await pool.query(`UPDATE dromex_principal SET mfa_completed_at = CURRENT_TIMESTAMP + interval '1 second' WHERE user_id = $1`, [user.id]);

    expect((await present(credential)).statusCode).toBe(401);
    expect((await deviceRow(deviceId)).revoked_at).toBeNull();
  });

  it('expires a device after 180 days without use, once, and records it', async () => {
    const user = await owner();
    const { deviceId, credential } = (await register(await confirmedSignIn(user))).json() as { deviceId: string; credential: string };
    // The guard keeps last_used_at moving forward; the test steps around it to age the device.
    await pool.query(`ALTER TABLE dromex_device DISABLE TRIGGER dromex_device_guard`);
    await pool.query(`UPDATE dromex_device SET last_used_at = CURRENT_TIMESTAMP - interval '181 days' WHERE id = $1`, [deviceId]);
    await pool.query(`ALTER TABLE dromex_device ENABLE TRIGGER dromex_device_guard`);

    expect((await present(credential)).statusCode).toBe(401);
    expect(await deviceRow(deviceId)).toEqual(expect.objectContaining({ revoked_reason: 'expired' }));
    expect((await present(credential)).statusCode).toBe(401);
    expect((await deviceEvents()).filter((event) => event.event_type === 'device_revoked')).toEqual([
      expect.objectContaining({ reason: 'expired', device_id: deviceId, actor_user_id: null }),
    ]);
  });

  it('keeps devices as history: never deleted, a revoked one never changed', async () => {
    const user = await owner();
    const { deviceId } = (await register(await confirmedSignIn(user))).json() as { deviceId: string };

    await expect(pool.query(`DELETE FROM dromex_device WHERE id = $1`, [deviceId])).rejects.toThrow(/never deleted/);
    await pool.query(`UPDATE dromex_device SET revoked_at = CURRENT_TIMESTAMP, revoked_reason = 'owner_revoked' WHERE id = $1`, [deviceId]);
    await expect(pool.query(`UPDATE dromex_device SET revoked_at = NULL, revoked_reason = NULL WHERE id = $1`, [deviceId])).rejects.toThrow(/never changes/);
  });
});
