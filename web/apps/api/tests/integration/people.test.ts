import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdminAccountService } from '../../src/accounts/admin-accounts.ts';
import { createPeopleService, type PeopleDependencies, type PersonDetail, type PersonResult } from '../../src/accounts/people.ts';
import { createPersonAuthenticator } from '../../src/accounts/person-authenticator.ts';
import { createPersonIdentity } from '../../src/accounts/person-identity.ts';
import { createSessionControl } from '../../src/accounts/session-control.ts';
import type { AuthSettings } from '../../src/auth/config.ts';
import { verifyPassword } from '../../src/auth/hashing.ts';
import { createSecurityAudit } from '../../src/auth/security-audit.ts';
import { createPermissionCheck } from '../../src/permissions/permissions.ts';
import { createCaptureTransport } from '../../src/email/transport.ts';
import { createResetIdentity } from '../../src/password-reset/reset-identity.ts';
import { buildServer } from '../../src/server.ts';
import {
  enrollSyntheticMfa,
  fixtureAuth,
  migrateAuthSchema,
  provisionSyntheticUser,
  setPrincipal,
  storedSessionFor,
  type EnrolledUser,
} from '../helpers/auth-fixtures.ts';
import { TEST_TRUSTED_ORIGIN, settle, syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';

/**
 * People whose accounts the Owner creates (DEC-716, section 27.7), against
 * disposable PostgreSQL 18.6 and real Better Auth. Every person is synthetic.
 */

const TYPED = 'a synthetic typed passphrase';
const OTHER = 'another synthetic typed passphrase';
const REASON = 'Synthetic reason: left the company';
const BACK = 'Synthetic reason: came back';
const ADDRESS = '203.0.113.7';
const PEOPLE = '/api/owner/people';

let database: EphemeralDatabase;
/** The master key: prepares records and looks at the result. */
let pool: Pool;
/** The limited key of the running server: everything under test uses this one. */
let serverPool: Pool;
let settings: AuthSettings;
let owner: EnrolledUser;
let counter = 0;

const yes = async () => true;
const actor = () => ({ userId: owner.id, name: owner.name });
const freshName = () => `person${(counter += 1)}`;

function service(overrides: Partial<PeopleDependencies> = {}) {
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

async function rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, values)).rows as T[];
}

async function count(table: string, where = 'TRUE', values: unknown[] = []): Promise<number> {
  return (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, values))[0]!.n;
}

function done(result: PersonResult): { person: PersonDetail; password: string | null } {
  if (!result.ok) throw new Error(`refused: ${result.error}`);
  return result;
}

async function make(password: string | null = TYPED, signInName = freshName()) {
  return done(await service().create(actor(), { name: `Synthetic ${signInName}`, signInName, password }, ADDRESS, yes));
}

async function passwordIs(userId: string, password: string): Promise<boolean> {
  const [account] = await rows<{ password: string }>(`SELECT password FROM "account" WHERE "userId" = $1 AND "providerId" = 'credential'`, [userId]);
  return verifyPassword(password, account!.password);
}

async function principal(userId: string) {
  return (
    await rows<{ status: string; is_owner: boolean; mfa_completed_at: Date | null; sessions_revoked_at: Date | null; credentials_changed_at: Date | null }>(
      `SELECT status, is_owner, mfa_completed_at, sessions_revoked_at, credentials_changed_at FROM dromex_principal WHERE user_id = $1`,
      [userId],
    )
  )[0]!;
}

/** Makes a person active directly. The real first sign-in is in person-sign-in.test.ts. */
async function firstSignIn(person: PersonDetail, password = TYPED): Promise<EnrolledUser> {
  await pool.query(`UPDATE dromex_principal SET status = 'active', mfa_completed_at = CURRENT_TIMESTAMP WHERE user_id = $1`, [person.userId]);
  return enrollSyntheticMfa(pool, settings, {
    id: person.userId,
    email: `${person.signInName}@staff.dromex.invalid`,
    password,
    name: person.name,
  });
}

async function events(): Promise<Array<{ event_type: string; outcome: string; reason: string | null; target_user_id: string | null }>> {
  return rows(`SELECT event_type, outcome, reason, target_user_id FROM dromex_audit_event WHERE event_type LIKE 'person_%' ORDER BY id`);
}

/** Everything stored about people and what was done to them, as text. */
async function everythingStored(): Promise<string> {
  const found = await rows<{ t: string }>(
    `SELECT row_to_json(x)::text AS t FROM dromex_person x
     UNION ALL SELECT row_to_json(x)::text FROM dromex_person_password_change x
     UNION ALL SELECT row_to_json(x)::text FROM dromex_account_status_change x
     UNION ALL SELECT row_to_json(x)::text FROM dromex_audit_event x
     UNION ALL SELECT row_to_json(x)::text FROM "account" x
     UNION ALL SELECT row_to_json(x)::text FROM "user" x
     UNION ALL SELECT row_to_json(x)::text FROM "verification" x`,
  );
  return found.map((row) => row.t).join('\n');
}

beforeAll(async () => {
  database = await createEphemeralDatabase();
  pool = new Pool({ connectionString: database.uri, max: 20 });
  serverPool = new Pool({ connectionString: database.serverUri, max: 20 });
  await migrateAuthSchema(pool);
  settings = syntheticAuthSettings();
  const user = await provisionSyntheticUser(pool, settings, 'owner');
  await setPrincipal(pool, user.id, 'active', true);
  owner = await enrollSyntheticMfa(pool, settings, user);
});

afterAll(async () => {
  await settle();
  await serverPool?.end().catch(() => undefined);
  await pool?.end().catch(() => undefined);
  await database?.drop().catch(() => undefined);
});

let eventsBefore = 0;
const newEvents = async () => (await events()).slice(eventsBefore);
beforeEach(async () => {
  eventsBefore = (await events()).length;
});

describe('creating a person', () => {
  it('makes one waiting account with the typed password, no session, and an audited trail', async () => {
    const { person, password } = await make(TYPED, 'first.person');

    expect(password).toBeNull();
    expect(person).toMatchObject({ name: 'Synthetic first.person', signInName: 'first.person', state: 'waiting', firstSignInAt: null });
    expect(person.history).toEqual([expect.objectContaining({ kind: 'created', byName: owner.name, reason: null })]);
    expect(await principal(person.userId)).toMatchObject({ status: 'pending', is_owner: false, mfa_completed_at: null });
    expect(await rows(`SELECT email, name FROM "user" WHERE id = $1`, [person.userId])).toEqual([
      { email: 'first.person@staff.dromex.invalid', name: 'Synthetic first.person' },
    ]);
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    expect(await newEvents()).toEqual([
      { event_type: 'person_create_started', outcome: 'success', reason: null, target_user_id: null },
      { event_type: 'person_created', outcome: 'success', reason: null, target_user_id: person.userId },
    ]);
  });

  it('returns a password it made exactly once, and stores neither kind readable anywhere', async () => {
    const { person, password } = await make(null);
    await make(OTHER);

    expect(password).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
    expect(await passwordIs(person.userId, password!)).toBe(true);
    const again = await service().detail(actor(), person.userId);
    expect(JSON.stringify(again)).not.toContain(password!);
    const stored = await everythingStored();
    expect(stored).not.toContain(password!);
    expect(stored).not.toContain(OTHER);
  });

  it('refuses a name already used, in any letter case, and never touches the person who has it', async () => {
    const { person } = await make(TYPED, 'taken.name');
    const confirm = vi.fn(yes);

    const again = await service().create(actor(), { name: 'Somebody Else', signInName: ' Taken.NAME ', password: OTHER }, ADDRESS, confirm);

    expect(again).toEqual({ ok: false, error: 'name_taken' });
    expect(confirm).not.toHaveBeenCalled();
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
    expect((await rows<{ name: string }>(`SELECT name FROM "user" WHERE id = $1`, [person.userId]))[0]!.name).toBe('Synthetic taken.name');
  });

  it('never adopts an identity it did not make', async () => {
    await fixtureAuth(pool, settings).api.signUpEmail({ body: { name: 'Stranger', email: 'stranger@staff.dromex.invalid', password: OTHER } });
    expect(await service().create(actor(), { name: 'Somebody', signInName: 'stranger', password: TYPED }, ADDRESS, yes)).toEqual({
      ok: false,
      error: 'name_taken',
    });
    expect(await count('dromex_person', `sign_in_name = 'stranger'`)).toBe(0);
  });

  it('keeps the confirmation for a typing mistake, and changes nothing without one', async () => {
    const confirm = vi.fn(async () => false);
    const mistake = await service().create(actor(), { name: '', signInName: 'x', password: 'short' }, ADDRESS, confirm);
    expect(mistake).toEqual({ ok: false, error: 'invalid_input', fields: { name: 'invalid', signInName: 'invalid', password: 'too_short' } });
    expect(confirm).not.toHaveBeenCalled();

    const people = await count('dromex_person');
    const users = await count('"user"');
    expect(await service().create(actor(), { name: 'Not Confirmed', signInName: 'not.confirmed', password: null }, ADDRESS, confirm)).toEqual({
      ok: false,
      error: 'confirmation_required',
    });
    expect([await count('dromex_person'), await count('"user"')]).toEqual([people, users]);
    expect(await newEvents()).toEqual([{ event_type: 'person_change_refused', outcome: 'failure', reason: 'not_confirmed', target_user_id: null }]);
  });

  it.each(['before', 'after'] as const)('leaves nothing usable when interrupted %s the identity is stored, and the same name finishes it', async (moment) => {
    const signInName = freshName();
    const real = createPersonIdentity(settings, serverPool);
    const interrupted = service({
      identity: {
        ...real,
        async create(input) {
          if (moment === 'after') await real.create(input);
          throw new Error('synthetic interruption');
        },
      },
    });
    await expect(interrupted.create(actor(), { name: 'Wrong Name', signInName, password: TYPED }, ADDRESS, yes)).rejects.toThrow('synthetic interruption');
    expect((await newEvents()).at(-1)).toMatchObject({ event_type: 'person_change_failed', outcome: 'failure', reason: 'interrupted' });
    const listed = await service().list(actor());
    if (!listed.ok) throw new Error('expected the list');
    expect(listed.people.map((person) => person.signInName)).not.toContain(signInName);
    if (moment === 'after') {
      const [identity] = await rows<{ id: string }>(`SELECT id FROM "user" WHERE email = $1`, [`${signInName}@staff.dromex.invalid`]);
      expect(await count('dromex_principal', 'user_id = $1', [identity!.id])).toBe(0);
    }

    const { person } = done(await service().create(actor(), { name: 'Right Name', signInName, password: OTHER }, ADDRESS, yes));
    expect(person).toMatchObject({ name: 'Right Name', signInName, state: 'waiting' });
    expect(await passwordIs(person.userId, OTHER)).toBe(true);
    expect(await passwordIs(person.userId, TYPED)).toBe(false);
    expect(await count('"user"', 'email = $1', [`${signInName}@staff.dromex.invalid`])).toBe(1);
  });

  it('runs one change at a time: of many at once for one name, one person results', async () => {
    const signInName = freshName();
    const all = await Promise.all(
      Array.from({ length: 8 }, () => service().create(actor(), { name: 'At Once', signInName, password: TYPED }, ADDRESS, yes)),
    );
    expect(all.filter((result) => result.ok)).toHaveLength(1);
    for (const result of all) if (!result.ok) expect(['busy', 'name_taken']).toContain(result.error);
    expect(await count('"user"', 'email = $1', [`${signInName}@staff.dromex.invalid`])).toBe(1);

    // The lock is released: the next change goes through.
    await make();
  });
});

describe('a new password', () => {
  it('replaces the password, ends every session, keeps the authenticator, and is audited', async () => {
    const { person } = await make();
    const enrolled = await firstSignIn(person);
    await storedSessionFor(pool, settings, enrolled);
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(1);
    const before = await principal(person.userId);

    const result = done(await service().setPassword(actor(), person.userId, null, ADDRESS, yes));

    expect(await passwordIs(person.userId, result.password!)).toBe(true);
    expect(await passwordIs(person.userId, TYPED)).toBe(false);
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    const after = await principal(person.userId);
    expect(after.sessions_revoked_at!.getTime()).toBeGreaterThan(before.mfa_completed_at!.getTime());
    expect(after.credentials_changed_at).toEqual(after.sessions_revoked_at);
    expect(after).toMatchObject({ status: 'active', mfa_completed_at: before.mfa_completed_at });
    expect(result.person.history.map((entry) => entry.kind)).toEqual(['password_reset', 'created']);
    expect((await newEvents()).at(-1)).toEqual({ event_type: 'person_password_changed', outcome: 'success', reason: null, target_user_id: person.userId });
  });

  it('has already ended the sessions if the write then fails, and keeps the old password', async () => {
    const { person } = await make();
    const failing = service({ passwords: { writePassword: async () => Promise.reject(new Error('synthetic write failure')) } });
    await expect(failing.setPassword(actor(), person.userId, OTHER, ADDRESS, yes)).rejects.toThrow('synthetic write failure');

    const after = await principal(person.userId);
    expect(after.sessions_revoked_at).not.toBeNull();
    expect(after.credentials_changed_at).toBeNull();
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
    expect((await newEvents()).at(-1)).toMatchObject({ event_type: 'person_change_failed', target_user_id: person.userId });
  });

  it('refuses a weak password, a missing confirmation, and somebody deactivated, changing nothing', async () => {
    const { person } = await make();
    const confirm = vi.fn(yes);
    expect(await service().setPassword(actor(), person.userId, 'too short', ADDRESS, confirm)).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: { password: 'too_short' },
    });
    expect(await service().setPassword(actor(), person.userId, OTHER, ADDRESS, async () => false)).toEqual({ ok: false, error: 'confirmation_required' });
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    expect(await service().setPassword(actor(), person.userId, OTHER, ADDRESS, confirm)).toEqual({ ok: false, error: 'person_deactivated' });
    expect(confirm).not.toHaveBeenCalled();
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
  });
});

describe('signing one person out everywhere', () => {
  it('ends every session at once, keeps the password, the authenticator, and the ticks, and is in the history', async () => {
    const { person } = await make();
    const enrolled = await firstSignIn(person);
    await storedSessionFor(pool, settings, enrolled);
    const before = await principal(person.userId);

    const { person: after, password } = done(await service().signOutEverywhere(actor(), person.userId, ADDRESS, yes));
    expect(password).toBeNull();
    expect(after.state).toBe('active');
    expect(after.history[0]).toEqual({ kind: 'signed_out_everywhere', at: expect.any(String), byName: owner.name, reason: null, change: null, device: null });
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    expect(await count('"twoFactor"', '"userId" = $1', [person.userId])).toBe(1);
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
    const now = await principal(person.userId);
    expect(now.sessions_revoked_at!.getTime()).toBeGreaterThan(before.sessions_revoked_at?.getTime() ?? 0);
    expect([now.status, now.mfa_completed_at, now.credentials_changed_at]).toEqual(['active', before.mfa_completed_at, before.credentials_changed_at]);
    expect((await newEvents()).at(-1)).toMatchObject({ event_type: 'person_signed_out_everywhere', outcome: 'success', target_user_id: person.userId });
  });

  it('refuses the Owner, somebody unknown, somebody deactivated, and a missing confirmation, changing nothing', async () => {
    const { person } = await make();
    const out = (userId: string, confirm = yes) => service().signOutEverywhere(actor(), userId, ADDRESS, confirm);
    const ownerBefore = await principal(owner.id);
    expect(await out(owner.id)).toEqual({ ok: false, error: 'owner_protected' });
    expect(await principal(owner.id)).toEqual(ownerBefore);
    expect(await out('user_unknown')).toEqual({ ok: false, error: 'not_found' });
    expect(await out(person.userId, async () => false)).toEqual({ ok: false, error: 'confirmation_required' });
    expect((await principal(person.userId)).sessions_revoked_at).toBeNull();
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    expect(await out(person.userId)).toEqual({ ok: false, error: 'person_deactivated' });
    expect(await count('dromex_person_sign_out', 'user_id = $1', [person.userId])).toBe(0);
  });
});

describe('deactivating and reactivating', () => {
  it('ends a working person’s access at once, keeps everything, and brings them back with a new password and no authenticator (DEC-584)', async () => {
    const { person } = await make();
    const enrolled = await firstSignIn(person);
    await storedSessionFor(pool, settings, enrolled);

    const off = done(await service().deactivate(actor(), person.userId, ` ${REASON} `, ADDRESS, yes));
    expect(off).toMatchObject({ password: null, person: { state: 'deactivated' } });
    expect(off.person.history[0]).toMatchObject({ kind: 'deactivated', byName: owner.name, reason: REASON });
    expect(await principal(person.userId)).toMatchObject({ status: 'disabled' });
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    await expect(storedSessionFor(pool, settings, enrolled)).rejects.toThrow();

    const on = done(await service().reactivate(actor(), person.userId, { reason: BACK, password: OTHER }, ADDRESS, yes));
    expect(on).toMatchObject({ password: null, person: { state: 'waiting' } });
    expect(on.person.history.map((entry) => entry.kind)).toEqual(['reactivated', 'deactivated', 'created']);
    expect(await passwordIs(person.userId, OTHER)).toBe(true);
    expect(await passwordIs(person.userId, TYPED)).toBe(false);
    expect(await principal(person.userId)).toMatchObject({ status: 'pending', mfa_completed_at: null });
    expect(await count('"twoFactor"', '"userId" = $1', [person.userId])).toBe(0);
    expect((await newEvents()).slice(-2)).toEqual([
      { event_type: 'person_deactivated', outcome: 'success', reason: null, target_user_id: person.userId },
      { event_type: 'person_reactivated', outcome: 'success', reason: null, target_user_id: person.userId },
    ]);
  });

  it('returns somebody who never signed in to waiting, never to active', async () => {
    const { person } = await make();
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    const on = done(await service().reactivate(actor(), person.userId, { reason: BACK, password: null }, ADDRESS, yes));
    expect(on.person.state).toBe('waiting');
    expect(await passwordIs(person.userId, on.password!)).toBe(true);
  });

  it('leaves the person deactivated when the new password cannot be saved', async () => {
    const { person } = await make();
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    const failing = service({ passwords: { writePassword: async () => 'rejected' } });
    await expect(failing.reactivate(actor(), person.userId, { reason: BACK, password: OTHER }, ADDRESS, yes)).rejects.toThrow();
    expect((await principal(person.userId)).status).toBe('disabled');
  });

  it('refuses a missing reason, a repeated change, and a missing confirmation', async () => {
    const { person } = await make();
    const confirm = vi.fn(yes);
    expect(await service().deactivate(actor(), person.userId, 'x', ADDRESS, confirm)).toEqual({ ok: false, error: 'invalid_reason' });
    expect(await service().reactivate(actor(), person.userId, { reason: BACK, password: null }, ADDRESS, confirm)).toEqual({
      ok: false,
      error: 'person_not_deactivated',
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(await service().deactivate(actor(), person.userId, REASON, ADDRESS, async () => false)).toEqual({ ok: false, error: 'confirmation_required' });
    expect((await principal(person.userId)).status).toBe('pending');
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    expect(await service().deactivate(actor(), person.userId, REASON, ADDRESS, confirm)).toEqual({ ok: false, error: 'person_deactivated' });
    expect(await service().reactivate(actor(), person.userId, { reason: BACK, password: null }, ADDRESS, async () => false)).toEqual({
      ok: false,
      error: 'confirmation_required',
    });
    expect((await principal(person.userId)).status).toBe('disabled');
  });

  it('records a session that could not be removed, which every gate refuses anyway', async () => {
    const { person } = await make();
    const leftover = service({ sessions: { revokeAllSessions: async () => ({ remaining: 1 }) } });
    done(await leftover.deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    expect(
      await count('dromex_audit_event', `event_type = 'admin_account_session_cleanup_incomplete' AND target_user_id = $1 AND reason = 'sessions_remaining'`, [
        person.userId,
      ]),
    ).toBe(1);
  });
});

describe('what a person may do', () => {
  const save = (userId: string, version: number, permissions: string[], allProjects: boolean, confirm = yes, reason = REASON) =>
    service().setPermissions(actor(), userId, { version, permissions, allProjects, reason }, ADDRESS, confirm);

  it('starts with nothing, saves exactly the ticked list with history, and answers from it only once active', async () => {
    const may = createPermissionCheck(serverPool);
    const { person } = await make();
    expect(person).toMatchObject({ version: 0, permissions: [], allProjects: false, tickCount: 0 });
    expect(await may(person.userId, 'fuel.view', null)).toBe(false);

    const { person: saved } = done(await save(person.userId, 0, ['fuel.record_fill', 'fuel.view'], false));
    expect(saved).toMatchObject({ version: 1, permissions: ['fuel.view', 'fuel.record_fill'], tickCount: 2 });
    expect(saved.history[0]).toMatchObject({
      kind: 'permissions_changed',
      byName: owner.name,
      reason: REASON,
      change: { added: ['fuel.view', 'fuel.record_fill'], removed: [], allProjects: null },
    });
    expect((await newEvents()).at(-1)).toMatchObject({ event_type: 'person_permissions_changed', target_user_id: person.userId });

    // Waiting for a first sign-in: ticks alone open nothing.
    expect(await may(person.userId, 'fuel.view', null)).toBe(false);
    await firstSignIn(person);
    expect(await may(person.userId, 'fuel.view', null)).toBe(true);
    expect(await may(person.userId, 'fuel.view', 'project-1')).toBe(false);
    expect(await may(person.userId, 'fuel.cancel', null)).toBe(false);

    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    expect(await may(person.userId, 'fuel.view', null)).toBe(false);
  });

  it('ends the sessions when something is taken away, and not when something is given', async () => {
    const { person } = await make();
    const enrolled = await firstSignIn(person);
    done(await save(person.userId, 0, ['fuel.view'], true));
    await storedSessionFor(pool, settings, enrolled);

    done(await save(person.userId, 1, ['fuel.view', 'walls.view'], true));
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(1);

    done(await save(person.userId, 2, ['fuel.view', 'walls.view'], false));
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    expect((await principal(person.userId)).sessions_revoked_at).not.toBeNull();

    await storedSessionFor(pool, settings, enrolled);
    const { person: last } = done(await save(person.userId, 3, ['fuel.view'], false));
    expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    expect(last.history[0]!.change).toEqual({ added: [], removed: ['walls.view'], allProjects: null });
    expect(last.history[1]!.change).toEqual({ added: [], removed: [], allProjects: false });
  });

  it('refuses a save from an old page, a save that changes nothing, a wrong list, and somebody deactivated, before asking for a code', async () => {
    const { person } = await make();
    done(await save(person.userId, 0, ['fuel.view'], false));
    const confirm = vi.fn(yes);

    expect(await save(person.userId, 0, ['walls.view'], false, confirm)).toEqual({ ok: false, error: 'changed_elsewhere' });
    expect(await save(person.userId, 1, ['fuel.view'], false, confirm)).toEqual({ ok: false, error: 'no_change' });
    expect(await save(person.userId, 1, ['fuel.record_fill'], false, confirm)).toEqual({ ok: false, error: 'invalid_permissions', problem: 'needs_view' });
    expect(await save(person.userId, 1, ['walls.view'], false, confirm, 'x')).toEqual({ ok: false, error: 'invalid_reason' });
    expect(await save(owner.id, 0, ['walls.view'], false, confirm)).toEqual({ ok: false, error: 'owner_protected' });
    expect(confirm).not.toHaveBeenCalled();
    expect(await save(person.userId, 1, ['walls.view'], false, async () => false)).toEqual({ ok: false, error: 'confirmation_required' });
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    expect(await save(person.userId, 1, ['walls.view'], false, confirm)).toEqual({ ok: false, error: 'person_deactivated' });
    expect(await count('dromex_person_permission_change', 'user_id = $1', [person.userId])).toBe(1);
  });

  it('keeps the list when a person is deactivated and reactivated', async () => {
    const { person } = await make();
    done(await save(person.userId, 0, ['fuel.view'], true));
    done(await service().deactivate(actor(), person.userId, REASON, ADDRESS, yes));
    const { person: back } = done(await service().reactivate(actor(), person.userId, { reason: BACK, password: null }, ADDRESS, yes));
    expect(back).toMatchObject({ permissions: ['fuel.view'], allProjects: true, version: 1 });
  });

  it('never changes or deletes an entry of the history', async () => {
    const { person } = await make();
    done(await save(person.userId, 0, ['fuel.view'], false));
    await expect(pool.query(`UPDATE dromex_person_permission_change SET reason = 'rewritten' WHERE user_id = $1`, [person.userId])).rejects.toThrow();
    await expect(pool.query(`DELETE FROM dromex_person_permission_change WHERE user_id = $1`, [person.userId])).rejects.toThrow();
  });
});

describe('who may do this, and to whom', () => {
  it('refuses anybody but the active Owner on every operation, and audits it', async () => {
    const { person } = await make();
    const helper = await provisionSyntheticUser(pool, settings, 'helper');
    await setPrincipal(pool, helper.id, 'active');
    const confirm = vi.fn(yes);
    const started = (await events()).length;

    for (const other of [{ userId: helper.id, name: helper.name }, { userId: person.userId, name: person.name }]) {
      const people = service();
      expect(await people.list(other)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.detail(other, person.userId)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.create(other, { name: 'Somebody', signInName: freshName(), password: null }, ADDRESS, confirm)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.setPassword(other, person.userId, null, ADDRESS, confirm)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.signOutEverywhere(other, person.userId, ADDRESS, confirm)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.resetAuthenticator(other, person.userId, { reason: REASON, password: null }, ADDRESS, confirm)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.deactivate(other, person.userId, REASON, ADDRESS, confirm)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.reactivate(other, person.userId, { reason: REASON, password: null }, ADDRESS, confirm)).toEqual({ ok: false, error: 'forbidden' });
      expect(await people.setPermissions(other, person.userId, { version: 0, permissions: ['fuel.view'], allProjects: true, reason: REASON }, ADDRESS, confirm)).toEqual({
        ok: false,
        error: 'forbidden',
      });
    }
    expect(confirm).not.toHaveBeenCalled();
    const refused = (await events()).slice(started);
    expect(refused).toHaveLength(18);
    for (const event of refused) expect(event).toMatchObject({ event_type: 'person_change_refused', outcome: 'failure', reason: 'forbidden' });
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
  });

  it('never changes the Owner, an invited Admin, or somebody unknown', async () => {
    const admin = await provisionSyntheticUser(pool, settings, 'invited-admin');
    await setPrincipal(pool, admin.id, 'active');
    const people = service();
    expect(await people.setPassword(actor(), owner.id, null, ADDRESS, yes)).toEqual({ ok: false, error: 'owner_protected' });
    expect(await people.deactivate(actor(), owner.id, REASON, ADDRESS, yes)).toEqual({ ok: false, error: 'owner_protected' });
    for (const id of [admin.id, 'user_unknown', "x' OR '1'='1"]) {
      expect(await people.setPassword(actor(), id, null, ADDRESS, yes)).toEqual({ ok: false, error: 'not_found' });
      expect(await people.detail(actor(), id)).toEqual({ ok: false, error: 'not_found' });
    }
    expect((await principal(owner.id)).status).toBe('active');
    const listed = await people.list(actor());
    if (!listed.ok) throw new Error('expected the list');
    expect(listed.people.map((person) => person.userId)).not.toContain(owner.id);
    expect(listed.people.map((person) => person.userId)).not.toContain(admin.id);
  });

  it('keeps people out of the older account routes, which ask for no code', async () => {
    const { person } = await make();
    const accounts = createAdminAccountService({
      pool: serverPool,
      audit: createSecurityAudit(serverPool),
      sessions: createSessionControl(fixtureAuth(serverPool, settings)),
    });
    expect(JSON.stringify(await accounts.list(actor()))).not.toContain(person.userId);
    expect(await accounts.disable(actor(), person.userId, REASON, ADDRESS)).toMatchObject({ ok: false, error: 'not_found' });
    expect(await accounts.enable(actor(), person.userId, REASON, ADDRESS)).toMatchObject({ ok: false, error: 'not_found' });
    expect((await principal(person.userId)).status).toBe('pending');
  });
});

describe('what the database itself refuses (migration 0015)', () => {
  it('never lets a person become active without an authenticator, or become the Owner', async () => {
    const { person } = await make();
    const update = (set: string) => pool.query(`UPDATE dromex_principal SET ${set} WHERE user_id = $1`, [person.userId]);
    await expect(update(`status = 'active'`)).rejects.toThrow();
    await update(`status = 'disabled'`);
    await expect(update(`status = 'active'`)).rejects.toThrow(/only with MFA/);
    await expect(update(`is_owner = TRUE`)).rejects.toThrow(/never becomes the Owner/);
    await update(`status = 'pending'`);
    await update(`status = 'active', mfa_completed_at = CURRENT_TIMESTAMP`);
    await update(`status = 'disabled'`);
    await expect(update(`status = 'pending', mfa_completed_at = NULL`)).rejects.toThrow(/never returns to pending/);
  });

  it('leaves the rules for everybody else as they were', async () => {
    const other = await provisionSyntheticUser(pool, settings, 'lifecycle');
    await pool.query(`INSERT INTO dromex_principal (user_id, status) VALUES ($1, 'pending')`, [other.id]);
    await expect(pool.query(`UPDATE dromex_principal SET status = 'disabled' WHERE user_id = $1`, [other.id])).rejects.toThrow(/becomes only active/);
  });

  it('never changes, frees, or deletes a person or a password entry', async () => {
    const { person } = await make();
    const id = [person.userId];
    await expect(pool.query(`UPDATE dromex_person SET sign_in_name = 'renamed' WHERE user_id = $1`, id)).rejects.toThrow();
    await expect(pool.query(`UPDATE dromex_person SET user_id = NULL, completed_at = NULL WHERE user_id = $1`, id)).rejects.toThrow();
    await expect(pool.query(`DELETE FROM dromex_person WHERE user_id = $1`, id)).rejects.toThrow();
    await expect(pool.query(`TRUNCATE dromex_person CASCADE`)).rejects.toThrow();
    await expect(pool.query(`UPDATE dromex_person_password_change SET kind = 'reset' WHERE user_id = $1`, id)).rejects.toThrow();
    await expect(pool.query(`DELETE FROM dromex_person_password_change WHERE user_id = $1`, id)).rejects.toThrow();
    await expect(pool.query(`INSERT INTO dromex_person (sign_in_name, created_by_user_id) VALUES ('Upper', $1)`, [owner.id])).rejects.toThrow();
  });
});

describe('through the real server', () => {
  it('creates a person after one password-and-code confirmation; that person can neither sign in, reset, nor be invited', async () => {
    const capture = createCaptureTransport({ environment: 'test', linkOrigin: 'https://app.example.test' });
    const app = await buildServer({
      databaseUrl: database.serverUri,
      auth: settings,
      email: { transport: capture, from: { address: 'no-reply@notify.example.test', name: 'DROMEX' }, linkOrigin: 'https://app.example.test' },
    });
    try {
      await app.ready();
      const cookie = await storedSessionFor(pool, settings, owner);
      const post = (url: string, payload: object, withCookie = true) =>
        app.inject({
          method: 'POST',
          url,
          remoteAddress: ADDRESS,
          headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json', ...(withCookie ? { cookie } : {}) },
          payload,
        });
      const signInName = freshName();
      const body = { name: 'Through Server', signInName, password: TYPED };

      expect((await post(PEOPLE, body)).json()).toEqual({ error: 'confirmation_required' });
      expect((await post('/api/owner/confirmation', { password: owner.password, code: await owner.totp.next() })).statusCode).toBe(200);
      // A mistake does not use the confirmation up; the change does.
      expect((await post(PEOPLE, { ...body, password: 'short' })).statusCode).toBe(400);
      const created = await post(PEOPLE, body);
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json()).toMatchObject({ password: null, person: { signInName, state: 'waiting' } });
      expect(created.body).not.toContain(TYPED);
      expect((await post(PEOPLE, { ...body, signInName: freshName() })).json()).toEqual({ error: 'confirmation_required' });

      const email = `${signInName}@staff.dromex.invalid`;
      const signIn = await post('/api/auth/sign-in/email', { email, password: TYPED }, false);
      const stranger = await post('/api/auth/sign-in/email', { email: 'nobody@staff.dromex.invalid', password: TYPED }, false);
      expect([signIn.statusCode, signIn.json()]).toEqual([401, stranger.json()]);

      const known = await post('/api/password-reset/request', { email }, false);
      const unknown = await post('/api/password-reset/request', { email: 'nobody@staff.dromex.invalid' }, false);
      expect([known.statusCode, known.body]).toEqual([unknown.statusCode, unknown.body]);
      const invited = await post('/api/owner/invitations', { email: `Someone@STAFF.dromex.invalid` });
      expect([invited.statusCode, invited.json()]).toEqual([400, { error: 'invalid_email' }]);
      await settle(1_500);
      expect(await count('dromex_password_reset', 'user_id = $1', [created.json().person.userId])).toBe(0);
      expect(capture.captured()).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it('admits the Owner to the website with password and code, and an active person not even past the password', async () => {
    const app = await buildServer({ databaseUrl: database.serverUri, auth: settings });
    try {
      await app.ready();
      const { person } = await make();
      await firstSignIn(person);
      const signIn = (email: string, password: string, remoteAddress: string) =>
        app.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          remoteAddress,
          headers: { origin: TEST_TRUSTED_ORIGIN, 'content-type': 'application/json' },
          payload: { email, password },
        });
      expect((await signIn(owner.email, owner.password, '203.0.113.21')).json()).toEqual({ mfaRequired: true });
      const right = await signIn(`${person.signInName}@staff.dromex.invalid`, TYPED, '203.0.113.22');
      const wrong = await signIn(`${person.signInName}@staff.dromex.invalid`, OTHER, '203.0.113.23');
      expect(right.statusCode).toBe(401);
      expect(right.body).toBe(wrong.body);
      expect(right.headers['set-cookie']).toEqual(wrong.headers['set-cookie']);
      expect(await count('"session"', '"userId" = $1', [person.userId])).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('writes the password through the same guarded writer production uses', async () => {
    const { person } = await make();
    const real = createResetIdentity(settings, serverPool);
    expect(await real.writePassword({ userId: person.userId, email: `${person.signInName}@staff.dromex.invalid`, newPassword: 'short' })).toBe('rejected');
    expect(await passwordIs(person.userId, TYPED)).toBe(true);
  });
});
