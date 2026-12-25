import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuthSettings } from '../../src/auth/config.ts';
import { createAuth } from '../../src/auth/instance.ts';
import { createLostRecoveryStore } from '../../src/auth/lost-recovery.ts';
import { checkNewPassword } from '../../src/auth/password-policy.ts';
import { createSecurityAudit, type SecurityAuditActor } from '../../src/auth/security-audit.ts';
import { createSessionControl } from '../../src/accounts/session-control.ts';
import { createResetIdentity } from '../../src/password-reset/reset-identity.ts';
import { OwnerProvisioningError } from '../../src/provisioning/errors.ts';
import {
  APPLY_PHRASE,
  CANCEL_PHRASE,
  LostRecoveryError,
  OWNER_LOST_RECOVERY_LOCK_KEY,
  SKIP_PHRASE,
  START_PHRASE,
  runLostRecovery,
  type LostRecoveryAction,
  type LostRecoveryDependencies,
  type LostRecoveryOutcome,
  type LostRecoveryTerminal,
} from '../../src/provisioning/owner-lost-recovery.ts';
import { AUTHENTICATOR_ACKNOWLEDGEMENT, RECOVERY_CODE_ACKNOWLEDGEMENT } from '../../src/provisioning/terminal-prompt.ts';
import { createTerminalRecoveryIdentity } from '../../src/provisioning/terminal-recovery-identity.ts';
import { recoverOwnerFromTerminal, type OwnerRecoveryTerminal } from '../../src/provisioning/terminal-recovery.ts';
import { buildServer } from '../../src/server.ts';
import {
  fixtureAuth,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
  enrollSyntheticMfa,
  type EnrolledUser,
} from '../helpers/auth-fixtures.ts';
import { TEST_TRUSTED_ORIGIN, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { TotpSequence } from '../helpers/totp.ts';

// Server-only Owner recovery when everything is lost (DEC-583, DEC-709, migration
// 0014), against disposable PostgreSQL. The command is never run for real: every
// run injects a scripted terminal. Every identity is synthetic.

const INCIDENT = 'INC-20000101-01';
const NEW_PASSWORD = 'a brand new synthetic passphrase 7391';

let database: EphemeralDatabase;
/** The master key: prepares records and looks at the result. */
let pool: Pool;
/** The limited key of the running server: everything under test uses this one. */
let serverPool: Pool;
let settings: AuthSettings;
let app: FastifyInstance | null = null;
let addressCounter = 0;
const nextAddress = () => `198.51.100.${(addressCounter += 1) % 250 + 1}`;

async function owner(): Promise<EnrolledUser> {
  const user = await provisionSyntheticUser(pool, settings, 'lost-owner');
  await setPrincipal(pool, user.id, 'active', true);
  return enrollSyntheticMfa(pool, settings, user);
}

const actorOf = (user: EnrolledUser): SecurityAuditActor => ({ userId: user.id, name: user.name });
/** Sign-in under the server's own rules. `fixtureAuth` replaces them, so it could not show that they hold. */
const websiteAuth = () => createAuth({ ...settings, database: serverPool });
const store = () => createLostRecoveryStore(serverPool, createSecurityAudit(serverPool));

interface Script {
  email?: string;
  phrase?: string;
  incident?: string;
  password?: string;
  again?: string;
}

function scripted(user: EnrolledUser, script: Script = {}) {
  const shown: string[][] = [];
  const steps: string[] = [];
  const terminal: LostRecoveryTerminal = {
    async presentTarget() {
      steps.push('target');
    },
    async readOwnerEmail() {
      steps.push('email');
      return script.email ?? user.email;
    },
    async readPhrase(expected) {
      steps.push('phrase');
      return script.phrase ?? expected;
    },
    async readIncidentReference() {
      steps.push('incident');
      return script.incident ?? INCIDENT;
    },
    async readNewPassword() {
      steps.push('password');
      return script.password ?? NEW_PASSWORD;
    },
    async readNewPasswordAgain() {
      steps.push('password-again');
      return script.again ?? script.password ?? NEW_PASSWORD;
    },
    async presentOutcome(lines) {
      shown.push([...lines]);
    },
  };
  return { terminal, shown, steps };
}

async function run(
  action: LostRecoveryAction,
  user: EnrolledUser,
  script: Script = {},
  overrides: Partial<LostRecoveryDependencies> = {},
) {
  const session = scripted(user, script);
  const auth = fixtureAuth(pool, settings);
  const outcome: { result: LostRecoveryOutcome | null; error: unknown } = await runLostRecovery(action, {
    // A typed Owner command, not the server: it runs with the master key.
    pool,
    terminal: session.terminal,
    sessions: createSessionControl(auth),
    passwords: createResetIdentity(settings, pool),
    passwordAcceptable: (password) => checkNewPassword(password).ok,
    environment: 'test',
    ...overrides,
  }).then(
    (result) => ({ result, error: null }),
    (error: unknown) => ({ result: null, error }),
  );
  return { ...outcome, ...session };
}

function codeOf(error: unknown): string {
  if (error instanceof LostRecoveryError) return error.code;
  if (error === null) throw new Error('expected the run to be refused');
  throw error instanceof Error ? error : new Error('expected a lost-recovery refusal');
}

async function rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, values)).rows as T[];
}

async function recoveries(userId: string) {
  return rows<{ state: string; incident_reference: string; cancelled_by: string | null; waited_hours: number; skipped: boolean }>(
    `SELECT state, incident_reference, cancelled_by, extract(epoch FROM not_before - started_at)::int / 3600 AS waited_hours,
            wait_skipped_at IS NOT NULL AS skipped
       FROM dromex_lost_recovery WHERE user_id = $1 ORDER BY id`,
    [userId],
  );
}

async function principalOf(userId: string) {
  const [row] = await rows<{ mfa: Date | null; changed: Date | null; revoked: Date | null }>(
    `SELECT mfa_completed_at AS mfa, credentials_changed_at AS changed, sessions_revoked_at AS revoked
       FROM dromex_principal WHERE user_id = $1`,
    [userId],
  );
  return row!;
}

async function factorState(userId: string) {
  const [row] = await rows<{ enabled: boolean | null; factor_rows: number }>(
    `SELECT u."twoFactorEnabled" AS enabled, count(t.id)::int AS factor_rows
       FROM "user" u LEFT JOIN "twoFactor" t ON t."userId" = u.id WHERE u.id = $1 GROUP BY u.id`,
    [userId],
  );
  return row!;
}

async function sessionCount(userId: string): Promise<number> {
  const [row] = await rows<{ n: number }>(`SELECT count(*)::int AS n FROM "session" WHERE "userId" = $1`, [userId]);
  return row!.n;
}

async function auditTypes(): Promise<string[]> {
  return (
    await rows<{ event_type: string }>(
      `SELECT event_type FROM dromex_audit_event
        WHERE event_type LIKE 'lost_recovery_%' OR event_type = 'owner_emergency_mfa_reset' ORDER BY id`,
    )
  ).map((row) => row.event_type);
}

/** Every DROMEX row about recovery, as text, to prove no password is stored. */
async function everythingStored(): Promise<string> {
  const stored = await rows<{ t: string }>(
    `SELECT row_to_json(r)::text AS t FROM dromex_lost_recovery r UNION ALL SELECT row_to_json(e)::text FROM dromex_audit_event e`,
  );
  return stored.map((row) => row.t).join('\n');
}

/** Lets the wait pass without a clock: the stored start moves back a day and a minute. */
async function ageRecovery(userId: string): Promise<void> {
  await pool.query(
    `UPDATE dromex_lost_recovery
        SET started_at = started_at - interval '25 hours', not_before = not_before - interval '25 hours'
      WHERE user_id = $1 AND state = 'pending'`,
    [userId],
  );
}

describe('server-only Owner recovery against PostgreSQL 18.6', () => {
  beforeEach(async () => {
    database = await createEphemeralDatabase();
    pool = new Pool({ connectionString: database.uri, max: 20 });
    serverPool = new Pool({ connectionString: database.serverUri, max: 20 });
    await migrateAuthSchema(pool);
    settings = syntheticAuthSettings();
  });

  afterEach(async () => {
    await settle();
    await app?.close();
    app = null;
    await serverPool?.end().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    await database?.drop().catch(() => undefined);
  });

  describe('starting', () => {
    it('only records a pending recovery: the password, authenticator, codes and sessions are untouched', async () => {
      const user = await owner();
      const before = await principalOf(user.id);

      const result = await run('start', user);

      expect(result.result).toMatchObject({ status: 'started' });
      expect(await recoveries(user.id)).toEqual([
        { state: 'pending', incident_reference: INCIDENT, cancelled_by: null, waited_hours: 24, skipped: false },
      ]);
      expect(await principalOf(user.id)).toEqual(before);
      expect(await factorState(user.id)).toEqual({ enabled: true, factor_rows: 1 });
      const signIn = await websiteAuth().api.signInEmail({ body: { email: user.email, password: user.password } });
      expect(signIn).toBeTruthy();
      expect(await auditTypes()).toEqual(['lost_recovery_started']);
    });

    it('refuses a wrong email, a wrong phrase, a bad incident number, and a second open recovery, changing nothing', async () => {
      const user = await owner();

      expect(codeOf((await run('start', user, { email: 'someone-else@synthetic.invalid' })).error)).toBe('not_confirmed');
      expect(codeOf((await run('start', user, { phrase: 'start owner recovery' })).error)).toBe('not_confirmed');
      expect(codeOf((await run('start', user, { incident: 'INC-1' })).error)).toBe('not_confirmed');
      expect(await recoveries(user.id)).toEqual([]);

      expect((await run('start', user)).error).toBeNull();
      expect(codeOf((await run('start', user)).error)).toBe('already_open');
      expect(await recoveries(user.id)).toHaveLength(1);
    });

    it('refuses when there is no single active Owner', async () => {
      const user = await owner();
      await setPrincipal(pool, user.id, 'disabled', true);

      expect(codeOf((await run('start', user)).error)).toBe('not_eligible');
      expect(await recoveries(user.id)).toEqual([]);
    });

    it('refuses a second command while one holds the lock', async () => {
      const user = await owner();
      const holder = await pool.connect();
      try {
        await holder.query('SELECT pg_advisory_lock($1)', [OWNER_LOST_RECOVERY_LOCK_KEY]);
        expect(codeOf((await run('start', user)).error)).toBe('in_progress');
      } finally {
        await holder.query('SELECT pg_advisory_unlock($1)', [OWNER_LOST_RECOVERY_LOCK_KEY]).catch(() => undefined);
        holder.release();
      }
      expect(await recoveries(user.id)).toEqual([]);
    });

    it('ends cleanly when the operator cancels at a prompt', async () => {
      const user = await owner();
      const session = scripted(user);
      session.terminal.readPhrase = async () => {
        throw new OwnerProvisioningError('cancelled');
      };

      const error = await runLostRecovery('start', {
        pool,
        terminal: session.terminal,
        sessions: createSessionControl(fixtureAuth(pool, settings)),
        passwords: createResetIdentity(settings, pool),
        passwordAcceptable: () => true,
        environment: 'test',
      }).catch((cause: unknown) => cause);

      expect(codeOf(error)).toBe('cancelled');
      expect(await recoveries(user.id)).toEqual([]);
    });
  });

  describe('applying', () => {
    it('refuses before the wait is over and changes nothing', async () => {
      const user = await owner();
      await run('start', user);
      const before = await principalOf(user.id);

      expect(codeOf((await run('apply', user)).error)).toBe('wait_not_over');

      expect(await principalOf(user.id)).toEqual(before);
      expect(await factorState(user.id)).toEqual({ enabled: true, factor_rows: 1 });
      expect((await recoveries(user.id))[0]!.state).toBe('pending');
      expect(await auditTypes()).toEqual(['lost_recovery_started', 'lost_recovery_refused']);
    });

    it('refuses with no recovery, and a password that differs or breaks the rules, before any change', async () => {
      const user = await owner();
      expect(codeOf((await run('apply', user)).error)).toBe('no_recovery');

      await run('start', user);
      await ageRecovery(user.id);
      expect(codeOf((await run('apply', user, { password: NEW_PASSWORD, again: `${NEW_PASSWORD}!` })).error)).toBe('password_rejected');
      expect(codeOf((await run('apply', user, { password: 'too short' })).error)).toBe('password_rejected');
      expect(await principalOf(user.id)).toMatchObject({ changed: null, revoked: null });
      expect(await factorState(user.id)).toEqual({ enabled: true, factor_rows: 1 });
      expect((await recoveries(user.id))[0]!.state).toBe('pending');
    });

    it('after the wait, replaces the password, removes the authenticator and codes, ends sessions, and blocks business access', async () => {
      const user = await owner();
      await run('start', user);
      await ageRecovery(user.id);
      // A signed-in session that must not survive.
      await fixtureAuth(pool, settings).api.signInEmail({ body: { email: user.email, password: user.password } }).catch(() => undefined);

      const result = await run('apply', user);

      expect(result.result).toEqual({ status: 'applied' });
      expect((await recoveries(user.id))[0]!.state).toBe('applied');
      expect(await sessionCount(user.id)).toBe(0);
      expect(await factorState(user.id)).toEqual({ enabled: false, factor_rows: 0 });
      const principal = await principalOf(user.id);
      expect(principal.mfa).toBeNull();
      expect(principal.changed).not.toBeNull();
      expect(principal.revoked).not.toBeNull();
      expect(await auditTypes()).toEqual([
        'lost_recovery_started',
        'lost_recovery_apply_started',
        'owner_emergency_mfa_reset',
        'lost_recovery_applied',
      ]);

      // The old password no longer signs in; the new one does, with no second factor left.
      const auth = websiteAuth();
      await expect(auth.api.signInEmail({ body: { email: user.email, password: user.password } })).rejects.toBeTruthy();
      const signedIn = await auth.api.signInEmail({ body: { email: user.email, password: NEW_PASSWORD } });
      expect(signedIn.user.id).toBe(user.id);
      await auth.$context.then((context) => context.internalAdapter.deleteUserSessions(user.id));

      const stored = await everythingStored();
      expect(stored).not.toContain(NEW_PASSWORD);
      expect(stored).not.toContain(user.password);
      expect(result.shown.join('\n')).not.toContain(NEW_PASSWORD);
    });

    it('completes the recovery: terminal Owner recovery with the new password enrols a new authenticator and restores access', async () => {
      const user = await owner();
      await run('start', user);
      await ageRecovery(user.id);
      expect((await run('apply', user)).error).toBeNull();

      let sequence: TotpSequence | null = null;
      const terminal: OwnerRecoveryTerminal = {
        async presentTarget() {},
        async readOwnerEmail() {
          return user.email;
        },
        async readPassword() {
          return NEW_PASSWORD;
        },
        async readAuthenticatorAvailability() {
          throw new Error('no factor remains, so this is never asked');
        },
        async readTotpCode() {
          return sequence!.next();
        },
        async readRetrievalConfirmation() {
          throw new Error('not used');
        },
        async presentRetrievedCode() {},
        async presentResetWarning() {},
        async readResetConfirmation() {
          throw new Error('not used');
        },
        async readIncidentReference() {
          throw new Error('not used');
        },
        async presentEnrollment(material) {
          sequence = new TotpSequence(material.secret.replaceAll('-', ''));
        },
        async readAuthenticatorAcknowledgement() {
          return AUTHENTICATOR_ACKNOWLEDGEMENT;
        },
        async presentRecoveryCodes() {},
        async readRecoveryCodeAcknowledgement() {
          return RECOVERY_CODE_ACKNOWLEDGEMENT;
        },
        async clearScreen() {},
      };

      const result = await recoverOwnerFromTerminal({
        pool,
        identity: createTerminalRecoveryIdentity(settings, pool),
        terminal,
        environment: 'test',
      });

      expect(result).toEqual({ status: 'completed', path: 'replacement' });
      expect((await principalOf(user.id)).mfa).not.toBeNull();
      expect(await factorState(user.id)).toEqual({ enabled: true, factor_rows: 1 });
      expect(await sessionCount(user.id)).toBe(0);
    });

    it('cannot be run twice: the second run finds nothing to apply', async () => {
      const user = await owner();
      await run('start', user);
      await ageRecovery(user.id);
      expect((await run('apply', user)).error).toBeNull();

      expect(codeOf((await run('apply', user)).error)).toBe('no_recovery');
    });

    it('refuses every sign-in while an apply is in progress, then leaves nothing signed in (DEC-714)', async () => {
      const user = await owner();
      await run('start', user);
      await ageRecovery(user.id);

      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let reached!: () => void;
      const atPasswordWrite = new Promise<void>((resolve) => (reached = resolve));
      const real = createResetIdentity(settings, pool);
      const applying = run('apply', user, {}, {
        passwords: {
          async writePassword(input) {
            reached();
            await gate;
            return real.writePassword(input);
          },
        },
      });

      try {
        await atPasswordWrite;
        expect((await recoveries(user.id))[0]!.state).toBe('applying');

        // Better Auth creates a session even at the password step for an account with an
        // authenticator, so the refusal comes there: no challenge is issued at all.
        const auth = websiteAuth();
        for (let attempt = 0; attempt < 2; attempt += 1) {
          await expect(auth.api.signInEmail({ body: { email: user.email, password: user.password } })).rejects.toBeTruthy();
        }
        expect(await sessionCount(user.id)).toBe(0);
      } finally {
        release();
      }
      expect((await applying).result).toEqual({ status: 'applied' });
      expect(await sessionCount(user.id)).toBe(0);
      expect((await recoveries(user.id))[0]!.state).toBe('applied');
    });

    it('can be run again after an interruption: the recovery stays open and access stays blocked', async () => {
      const user = await owner();
      await run('start', user);
      await ageRecovery(user.id);

      const failing = await run('apply', user, {}, {
        passwords: {
          async writePassword() {
            throw new Error(`synthetic fault carrying ${NEW_PASSWORD}`);
          },
        },
      });
      expect(codeOf(failing.error)).toBe('failed');
      expect(((failing.error as Error).message)).not.toContain(NEW_PASSWORD);
      expect((await recoveries(user.id))[0]!.state).toBe('applying');
      expect((await principalOf(user.id)).mfa).toBeNull();
      expect(await auditTypes()).toEqual(['lost_recovery_started', 'lost_recovery_apply_started', 'lost_recovery_failed']);

      // An applying recovery cannot be cancelled: the password may already have changed.
      expect(codeOf((await run('cancel', user)).error)).toBe('not_pending');

      expect((await run('apply', user)).result).toEqual({ status: 'applied' });
      expect((await recoveries(user.id))[0]!.state).toBe('applied');
      expect(await factorState(user.id)).toEqual({ enabled: false, factor_rows: 0 });
    });
  });

  describe('cancelling and skipping the wait', () => {
    it('cancels on the server, and then there is nothing to apply', async () => {
      const user = await owner();
      await run('start', user);

      expect((await run('cancel', user)).result).toEqual({ status: 'cancelled' });

      expect((await recoveries(user.id))[0]).toMatchObject({ state: 'cancelled', cancelled_by: 'server' });
      expect(codeOf((await run('apply', user)).error)).toBe('no_recovery');
      expect(codeOf((await run('cancel', user)).error)).toBe('not_pending');
    });

    it('skips the wait on a pending recovery so it can be applied at once', async () => {
      const user = await owner();
      await run('start', user);

      expect((await run('skip', user)).result).toEqual({ status: 'skipped', reopened: false });
      expect((await recoveries(user.id))[0]).toMatchObject({ state: 'pending', skipped: true });

      expect((await run('apply', user)).result).toEqual({ status: 'applied' });
    });

    it('skips the wait even after a cancel: the newest cancelled recovery opens again (DEC-583)', async () => {
      const user = await owner();
      await run('start', user);
      await run('cancel', user);

      expect((await run('skip', user)).result).toEqual({ status: 'skipped', reopened: true });
      expect((await recoveries(user.id))[0]).toMatchObject({ state: 'pending', skipped: true });
      expect((await run('apply', user)).result).toEqual({ status: 'applied' });
    });

    it('does not reopen a recovery cancelled more than 7 days ago, but does one cancelled 6 days ago (DEC-714)', async () => {
      const user = await owner();
      await run('start', user);
      await run('cancel', user);

      await pool.query(`UPDATE dromex_lost_recovery SET cancelled_at = cancelled_at - interval '8 days' WHERE user_id = $1`, [user.id]);
      expect(codeOf((await run('skip', user)).error)).toBe('too_old');
      expect((await recoveries(user.id))[0]!.state).toBe('cancelled');

      await pool.query(`UPDATE dromex_lost_recovery SET cancelled_at = clock_timestamp() - interval '6 days' WHERE user_id = $1`, [user.id]);
      expect((await run('skip', user)).result).toEqual({ status: 'skipped', reopened: true });
      expect((await recoveries(user.id))[0]!.state).toBe('pending');
    });

    it('has nothing to skip when there is no recovery, or the newest one is applied', async () => {
      const user = await owner();
      expect(codeOf((await run('skip', user)).error)).toBe('nothing_to_skip');

      await run('start', user);
      await run('skip', user);
      await run('apply', user);
      expect(codeOf((await run('skip', user)).error)).toBe('nothing_to_skip');
    });

    it('needs the exact phrase for each action', async () => {
      const user = await owner();
      await run('start', user);
      for (const [action, phrase] of [
        ['cancel', CANCEL_PHRASE],
        ['skip', SKIP_PHRASE],
        ['apply', APPLY_PHRASE],
      ] as const) {
        expect(codeOf((await run(action, user, { phrase: phrase.toLowerCase() })).error)).toBe('not_confirmed');
      }
      expect(START_PHRASE).not.toBe(CANCEL_PHRASE);
      expect((await recoveries(user.id))[0]!.state).toBe('pending');
    });
  });

  describe('on the dashboard and on devices', () => {
    const json = { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' };

    function cookieFrom(response: LightMyRequestResponse, fragment: string): string {
      const header = response.headers['set-cookie'];
      const cookies = header === undefined ? [] : Array.isArray(header) ? header : [header];
      const found = cookies.find((value) => value.split('=')[0]!.includes(fragment) && !/Max-Age=0/i.test(value));
      if (!found) throw new Error(`expected a ${fragment} cookie`);
      return found.split(';')[0]!;
    }

    async function signIn(server: FastifyInstance, user: EnrolledUser): Promise<string> {
      const remoteAddress = nextAddress();
      const first = await server.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        remoteAddress,
        headers: json,
        payload: { email: user.email, password: user.password },
      });
      const verified = await server.inject({
        method: 'POST',
        url: '/api/auth/two-factor/verify-totp',
        remoteAddress,
        headers: { ...json, cookie: cookieFrom(first, 'two_factor') },
        payload: { code: await user.totp.next() },
      });
      expect(verified.statusCode).toBe(200);
      return cookieFrom(verified, 'session_token');
    }

    async function confirm(server: FastifyInstance, user: EnrolledUser, session: string): Promise<void> {
      const response = await server.inject({
        method: 'POST',
        url: '/api/owner/confirmation',
        remoteAddress: nextAddress(),
        headers: { ...json, cookie: session },
        payload: { password: user.password, code: await user.totp.next() },
      });
      expect(response.statusCode).toBe(200);
    }

    it('shows the warning to the signed-in Owner and cancels only after a fresh password and code', async () => {
      const user = await owner();
      app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
      await app.ready();
      const session = await signIn(app, user);

      const none = await app.inject({ method: 'GET', url: '/api/owner/recovery/lost', headers: { cookie: session } });
      expect(none.json()).toEqual({ recovery: null });

      expect((await store().start(actorOf(user), INCIDENT)).ok).toBe(true);
      const shown = await app.inject({ method: 'GET', url: '/api/owner/recovery/lost', headers: { cookie: session } });
      expect(shown.json().recovery).toMatchObject({ state: 'pending', waitSkipped: false });
      expect(shown.headers['cache-control']).toBe('no-store');

      const unconfirmed = await app.inject({ method: 'POST', url: '/api/owner/recovery/lost/cancel', headers: { ...json, cookie: session }, payload: {} });
      expect(unconfirmed.statusCode).toBe(403);
      expect(unconfirmed.json()).toEqual({ error: 'confirmation_required' });
      expect((await recoveries(user.id))[0]!.state).toBe('pending');

      await confirm(app, user, session);
      const cancelled = await app.inject({ method: 'POST', url: '/api/owner/recovery/lost/cancel', headers: { ...json, cookie: session }, payload: {} });
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toEqual({ cancelled: true });
      expect((await recoveries(user.id))[0]).toMatchObject({ state: 'cancelled', cancelled_by: 'dashboard' });

      // The confirmation was used up, and there is nothing pending now.
      await confirm(app, user, session);
      const again = await app.inject({ method: 'POST', url: '/api/owner/recovery/lost/cancel', headers: { ...json, cookie: session }, payload: {} });
      expect(again.statusCode).toBe(409);
      expect(await auditTypes()).toEqual(['lost_recovery_started', 'lost_recovery_refused', 'lost_recovery_cancelled']);
    });

    it('is refused without a session, and a device credential cannot reach it', async () => {
      app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
      await app.ready();

      const anonymous = await app.inject({ method: 'POST', url: '/api/owner/recovery/lost/cancel', headers: json, payload: {} });
      expect([401, 403]).toContain(anonymous.statusCode);
      const device = await app.inject({
        method: 'POST',
        url: '/api/owner/recovery/lost/cancel',
        headers: { 'content-type': 'application/json' },
        payload: { credential: 'dxc1.1.1.synthetic' },
      });
      expect([400, 401, 403]).toContain(device.statusCode);
    });
  });
});
