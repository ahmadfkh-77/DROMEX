import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { PASSWORD_ATTEMPT_LIMIT } from '../../src/auth/password-attempts.ts';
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
import { wrongCode } from '../helpers/totp.ts';

// Slice 2 against PostgreSQL: sign-in events land in dromex_audit_event with
// coarse reasons, the account (never the typed name), and nothing secret.
// Synthetic accounts in a disposable database only.

let database: EphemeralDatabase;
let pool: Pool;
let settings: AuthSettings;
let app: FastifyInstance;

let addressCounter = 0;
const nextAddress = () => `203.0.113.${(addressCounter += 1) % 250 + 1}`;

const json = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

function passwordStep(email: string, password: string, remoteAddress = nextAddress()) {
  return app.inject({ method: 'POST', url: '/api/auth/sign-in/email', remoteAddress, headers: json, payload: { email, password } });
}

function totpStep(challenge: string, code: string, remoteAddress = nextAddress()) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    remoteAddress,
    headers: { ...json, cookie: challenge },
    payload: { code },
  });
}

function cookieFrom(response: LightMyRequestResponse, fragment: string): string {
  const header = response.headers['set-cookie'];
  const cookies = header === undefined ? [] : Array.isArray(header) ? header : [header];
  const found = cookies.find((value) => value.split('=')[0]!.includes(fragment) && !/Max-Age=0/i.test(value));
  if (!found) throw new Error(`expected a ${fragment} cookie`);
  return found.split(';')[0]!;
}

async function owner(): Promise<EnrolledUser> {
  const user = await provisionSyntheticUser(pool, settings, 'audit-owner');
  await setPrincipal(pool, user.id, 'active', true);
  return enrollSyntheticMfa(pool, settings, user);
}

interface AuditRow {
  event_type: string;
  outcome: string;
  actor_user_id: string | null;
  reason: string | null;
  target_user_id: string | null;
  client_address: string | null;
}

async function signInEvents(): Promise<AuditRow[]> {
  return (
    await pool.query<AuditRow>(
      `SELECT event_type, outcome, actor_user_id, reason, target_user_id, client_address
         FROM dromex_audit_event WHERE event_type IN ('sign_in_succeeded','sign_in_failed','sign_in_blocked','signed_out')
        ORDER BY id`,
    )
  ).rows;
}

/** Every text column of every audit row, so a test can prove nothing secret was written. */
async function allAuditText(): Promise<string> {
  const { rows } = await pool.query(`SELECT row_to_json(e)::text AS t FROM dromex_audit_event e`);
  return rows.map((row: { t: string }) => row.t).join('\n').toLowerCase();
}

describe('sign-in logging against PostgreSQL 18.6', () => {
  beforeEach(async () => {
    database = await createEphemeralDatabase();
    pool = new Pool({ connectionString: database.uri, max: 20 });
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

  it('records a wrong password against the account it named, and a name without an account with no target', async () => {
    const user = await owner();

    await passwordStep(user.email, 'wrong synthetic passphrase', '203.0.113.200');
    await passwordStep('nobody-audit@synthetic.invalid', 'wrong synthetic passphrase');

    const events = await signInEvents();
    expect(events).toEqual([
      expect.objectContaining({ event_type: 'sign_in_failed', outcome: 'failure', reason: 'invalid_credentials', actor_user_id: null, target_user_id: user.id, client_address: '203.0.113.200' }),
      expect.objectContaining({ event_type: 'sign_in_failed', reason: 'invalid_credentials', actor_user_id: null, target_user_id: null }),
    ]);
    const text = await allAuditText();
    expect(text).not.toContain('nobody-audit');
    expect(text).not.toContain(user.email.toLowerCase());
    expect(text).not.toContain('wrong synthetic passphrase');
  });

  it('records the block once per window and nothing for the attempts it refuses', async () => {
    const user = await owner();
    for (let attempt = 0; attempt < PASSWORD_ATTEMPT_LIMIT + 5; attempt += 1) {
      await passwordStep(user.email, 'wrong synthetic passphrase');
    }

    const events = await signInEvents();
    expect(events.filter((event) => event.event_type === 'sign_in_failed')).toHaveLength(PASSWORD_ATTEMPT_LIMIT);
    expect(events.filter((event) => event.event_type === 'sign_in_blocked')).toEqual([
      expect.objectContaining({ reason: 'password_attempt_limit', target_user_id: user.id, actor_user_id: null }),
    ]);
  });

  it('records a completed sign-in and its sign-out with the actor, and a wrong code without one', async () => {
    const user = await owner();

    const first = await passwordStep(user.email, user.password);
    const wrong = await totpStep(cookieFrom(first, 'two_factor'), wrongCode(user.totpSecret));
    expect(wrong.statusCode).toBe(401);

    const second = await passwordStep(user.email, user.password);
    const verified = await totpStep(cookieFrom(second, 'two_factor'), await user.totp.next());
    expect(verified.statusCode).toBe(200);
    const session = cookieFrom(verified, 'session_token');

    const out = await app.inject({ method: 'POST', url: '/api/auth/sign-out', headers: { ...json, cookie: session }, payload: {} });
    expect(out.statusCode).toBe(200);

    expect((await signInEvents()).map((event) => [event.event_type, event.reason, event.actor_user_id])).toEqual([
      ['sign_in_failed', 'invalid_code', null],
      ['sign_in_succeeded', null, user.id],
      ['signed_out', null, user.id],
    ]);
    const text = await allAuditText();
    expect(text).not.toContain(session.split('=')[1]!.toLowerCase());
    expect(text).not.toContain(user.password.toLowerCase());
  });

  it('records nothing for a sign-out without a session', async () => {
    const out = await app.inject({ method: 'POST', url: '/api/auth/sign-out', headers: json, payload: {} });
    expect(out.statusCode).toBe(200);
    expect(await signInEvents()).toEqual([]);
  });
});
