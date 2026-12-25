import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { PASSWORD_ATTEMPT_LIMIT, PASSWORD_ATTEMPT_WINDOW_SECONDS } from '../../src/auth/password-attempts.ts';
import { buildServer } from '../../src/server.ts';
import {
  enrollSyntheticMfa,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
  type EnrolledUser,
} from '../helpers/auth-fixtures.ts';
import { TEST_TRUSTED_ORIGIN, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';

// Slice 1 against PostgreSQL: the per-account password attempt limit across
// many client addresses. Every test gets its own disposable database; every
// account is synthetic. Each attempt comes from a different documentation
// address (RFC 5737), so Better Auth's per-address limit (5 a minute) never
// decides an outcome here: only the per-account limit can.

let database: EphemeralDatabase;
let pool: Pool;
let settings: AuthSettings;
let app: FastifyInstance;

let addressCounter = 0;
function nextAddress(): string {
  addressCounter += 1;
  return `198.51.${Math.floor(addressCounter / 250) % 250}.${(addressCounter % 250) + 1}`;
}

function passwordStep(email: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    remoteAddress: nextAddress(),
    headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' },
    payload: { email, password },
  });
}

function outcome(response: LightMyRequestResponse): string {
  return `${response.statusCode} ${response.body}`;
}

async function owner(): Promise<EnrolledUser> {
  const user = await provisionSyntheticUser(pool, settings, 'limit-owner');
  await setPrincipal(pool, user.id, 'active', true);
  return enrollSyntheticMfa(pool, settings, user);
}

async function attemptRows(): Promise<Array<{ account_key: Buffer; failed_count: number; window_started_ms: string }>> {
  return (await pool.query(`SELECT account_key, failed_count, window_started_ms FROM dromex_password_attempt`)).rows;
}

describe('per-account password attempt limit against PostgreSQL 18.6', () => {
  beforeEach(async () => {
    database = await createEphemeralDatabase();
    pool = new Pool({ connectionString: database.uri, max: 30 });
    await migrateAuthSchema(pool);
    settings = syntheticAuthSettings();
    app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
    await app.ready();
  });

  afterEach(async () => {
    await settle();
    await app?.close();
    await pool?.end().catch(() => undefined);
    await database?.drop().catch(() => undefined);
  });

  it('blocks the eleventh attempt for a name within the window, even with the right password and a fresh address', async () => {
    const user = await owner();

    for (let attempt = 1; attempt <= PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      const response = await passwordStep(user.email, `wrong synthetic passphrase ${attempt}`);
      expect(response.statusCode, `attempt ${attempt}`).toBe(401);
      expect(response.json()).toEqual({ error: 'invalid_credentials' });
    }

    const blocked = await passwordStep(user.email, user.password);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: 'too_many_requests' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(PASSWORD_ATTEMPT_WINDOW_SECONDS);
    expect(blocked.headers['set-cookie']).toBeUndefined();
  });

  it('counts every spelling Better Auth treats as the same account together', async () => {
    const user = await owner();
    for (let attempt = 1; attempt <= PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      const spelling = attempt % 2 === 0 ? user.email.toUpperCase() : user.email;
      expect((await passwordStep(spelling, 'wrong synthetic passphrase')).statusCode).toBe(401);
    }
    expect((await passwordStep(user.email, user.password)).statusCode).toBe(429);
    expect(await attemptRows()).toHaveLength(1);
  });

  it('answers a name with an account and a name without one identically at every step', async () => {
    const user = await owner();
    const absent = 'nobody-limit@synthetic.invalid';

    const forUser: string[] = [];
    const forAbsent: string[] = [];
    for (let attempt = 1; attempt <= PASSWORD_ATTEMPT_LIMIT + 2; attempt += 1) {
      forUser.push(outcome(await passwordStep(user.email, 'wrong synthetic passphrase')));
      forAbsent.push(outcome(await passwordStep(absent, 'wrong synthetic passphrase')));
    }
    expect(forAbsent).toEqual(forUser);
    expect((await attemptRows()).map((row) => row.failed_count).sort()).toEqual([PASSWORD_ATTEMPT_LIMIT, PASSWORD_ATTEMPT_LIMIT]);
  });

  it('counts nothing for requests Better Auth’s per-address limit refused: one address cannot fill the window', async () => {
    const user = await owner();
    const sameAddress = () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        remoteAddress: '198.51.100.250',
        headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' },
        payload: { email: user.email, password: 'wrong synthetic passphrase' },
      });

    const statuses: number[] = [];
    for (let request = 0; request < 30; request += 1) statuses.push((await sameAddress()).statusCode);
    // Better Auth admits 5 a minute from one address; only those reach a password check.
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(25);
    expect((await attemptRows())[0]!.failed_count).toBe(5);

    // So the account still has its remaining attempts from other addresses.
    for (let attempt = 6; attempt <= PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      expect((await passwordStep(user.email, 'wrong synthetic passphrase')).statusCode, `attempt ${attempt}`).toBe(401);
    }
    expect((await passwordStep(user.email, user.password)).statusCode).toBe(429);
  });

  it('never lets concurrent attempts verify more than the limit', async () => {
    const user = await owner();

    const responses = await Promise.all(
      Array.from({ length: 25 }, (_, index) => passwordStep(user.email, `wrong synthetic passphrase ${index}`)),
    );

    const statuses = responses.map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 401)).toHaveLength(PASSWORD_ATTEMPT_LIMIT);
    expect(statuses.filter((status) => status === 429)).toHaveLength(25 - PASSWORD_ATTEMPT_LIMIT);
    expect((await attemptRows())[0]!.failed_count).toBe(PASSWORD_ATTEMPT_LIMIT);
  });

  it('clears the count when the password verifies, so the Owner starts again at zero', async () => {
    const user = await owner();
    for (let attempt = 1; attempt < PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      await passwordStep(user.email, 'wrong synthetic passphrase');
    }

    const accepted = await passwordStep(user.email, user.password);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual({ mfaRequired: true });
    expect(await attemptRows()).toEqual([]);

    for (let attempt = 1; attempt <= PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      expect((await passwordStep(user.email, 'wrong synthetic passphrase')).statusCode).toBe(401);
    }
  });

  it('is temporary: once the window has passed the next attempt is checked normally', async () => {
    const user = await owner();
    for (let attempt = 1; attempt <= PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      await passwordStep(user.email, 'wrong synthetic passphrase');
    }
    expect((await passwordStep(user.email, user.password)).statusCode).toBe(429);

    // Move the window back past its end, as the passage of time would.
    await pool.query(`UPDATE dromex_password_attempt SET window_started_ms = window_started_ms - $1::bigint`, [
      String(PASSWORD_ATTEMPT_WINDOW_SECONDS * 1000 + 1000),
    ]);

    expect((await passwordStep(user.email, user.password)).statusCode).toBe(200);
  });

  it('a refused attempt does not extend the block', async () => {
    const user = await owner();
    for (let attempt = 1; attempt <= PASSWORD_ATTEMPT_LIMIT; attempt += 1) {
      await passwordStep(user.email, 'wrong synthetic passphrase');
    }
    const before = await attemptRows();
    for (let attempt = 0; attempt < 5; attempt += 1) await passwordStep(user.email, 'wrong synthetic passphrase');
    expect(await attemptRows()).toEqual(before);
  });

  it('stores only a 32-byte keyed hash: never the typed name, in any form', async () => {
    const user = await owner();
    await passwordStep(user.email, 'wrong synthetic passphrase');

    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'dromex_password_attempt' ORDER BY column_name`,
    );
    expect(rows.map((row) => row.column_name)).toEqual(['account_key', 'failed_count', 'window_started_ms']);

    const [row] = await attemptRows();
    expect(row!.account_key).toHaveLength(32);
    const local = user.email.split('@')[0]!;
    expect(row!.account_key.toString('latin1')).not.toContain(local);
    expect(row!.account_key.toString('hex')).not.toContain(Buffer.from(local).toString('hex'));
  });
});
