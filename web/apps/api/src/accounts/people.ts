import type { Pool, PoolClient } from 'pg';

import type { AuthSettings } from '../auth/config.ts';
import {
  securityEvent,
  type SecurityAudit,
  type SecurityAuditActor,
  type SecurityAuditEventType,
} from '../auth/security-audit.ts';
import { createResetIdentity, type ResetIdentityPort } from '../password-reset/reset-identity.ts';
import { comparePermissions, readPermissions, type PermissionError, type PermissionSet } from '../permissions/permissions.ts';
import { parseStatusChangeReason } from './account-reason.ts';
import type { SessionControlPort } from './admin-accounts.ts';
import { unusedPasswordOf } from './password-use.ts';
import type { PersonAuthenticatorPort } from './person-authenticator.ts';
import { createPersonIdentity, type PersonIdentityPort } from './person-identity.ts';
import {
  checkTypedPassword,
  makePersonPassword,
  personAddress,
  readNewPerson,
  type PersonInputErrors,
} from './person-input.ts';
import { createPersonLock } from './person-lock.ts';
import { endPersonAccess, recordPassword, type PersonStatus } from './person-records.ts';

/**
 * The people whose accounts the Owner creates (DEC-716, section 27): create,
 * list, set a new password, sign out everywhere, reset a lost authenticator,
 * deactivate, reactivate, and save what they may do.
 *
 * **Every change** is made by the active, MFA-complete Owner, checked here as
 * well as by the route (DEC-428), and needs a fresh password-and-code
 * confirmation. The confirmation is used up only after everything that could
 * refuse the change was checked, so a typing mistake costs no code.
 *
 * **One change at a time** (person-lock.ts); a second one is refused as `busy`.
 *
 * **An interruption fails closed.** Creating reserves the name, then makes the
 * identity, then the DROMEX principal; an identity without a principal is
 * refused by every gate, and trying the same name again finishes it. Setting a
 * password ends every session before the write. Resetting an authenticator
 * deactivates the person first, and both it and reactivating remove the
 * authenticator and write the password while the person is still deactivated.
 * If a reset stops half way, the Owner reactivates them.
 *
 * **Passwords** are never stored readable, logged, or audited. One the server
 * made is returned once, by the call that made it. One the Owner typed is
 * never sent back.
 *
 * A created person is `pending` until they sign in on a device and connect an
 * authenticator (device-sign-in.ts), and again after a reset or a
 * reactivation (DEC-584). No gate admits a pending principal, and the website
 * admits the Owner only (DEC-703).
 */

export type PersonState = 'waiting' | 'active' | 'deactivated';

export interface PersonSummary {
  userId: string;
  name: string;
  signInName: string;
  state: PersonState;
  createdAt: string;
  firstSignInAt: string | null;
  /** The device it was completed on. */
  firstSignInDevice: string | null;
  /** By when a password the Owner made must be used, or `null` once it was, or when the person chose their own. */
  passwordUseBy: string | null;
  passwordExpired: boolean;
  tickCount: number;
  allProjects: boolean;
}

export interface PersonHistoryEntry {
  kind:
    | 'created'
    | 'password_reset'
    | 'authenticator_reset'
    | 'first_sign_in'
    | 'authenticator_connected'
    | 'device_added'
    | 'signed_out_everywhere'
    | 'own_password'
    | 'deactivated'
    | 'reactivated'
    | 'permissions_changed';
  at: string;
  byName: string;
  reason: string | null;
  /** For `permissions_changed` only: the keys given and taken away, and the project choice if it changed. */
  change: { added: string[]; removed: string[]; allProjects: boolean | null } | null;
  /** The name of the device it was done on, for what the person did themselves. */
  device: string | null;
}

export interface PersonDetail extends PersonSummary, PermissionSet {
  /** Send it back with a save. 0 until the first one. */
  version: number;
  /** Newest first. */
  history: PersonHistoryEntry[];
}

export type PersonRefusalCode =
  | 'forbidden'
  | 'confirmation_required'
  | 'busy'
  | 'not_found'
  | 'owner_protected'
  | 'name_taken'
  | 'invalid_reason'
  | 'person_deactivated'
  | 'person_not_deactivated'
  /** Nothing to reset: they have yet to connect one. */
  | 'no_authenticator'
  | 'changed_elsewhere'
  | 'no_change';

export type PersonResult =
  /** `password` is the one the server just made, or `null`. Shown once; it cannot be read again. */
  | { ok: true; person: PersonDetail; password: string | null }
  | { ok: false; error: PersonRefusalCode }
  /** `retryAt`: when it may be done again (DEC-496). */
  | { ok: false; error: 'authenticator_reset_recently'; retryAt: string }
  | { ok: false; error: 'invalid_input'; fields: PersonInputErrors }
  | { ok: false; error: 'invalid_permissions'; problem: PermissionError };

/** Uses up the Owner's fresh confirmation. `false` when there is none. */
export type ConfirmChange = () => Promise<boolean>;

export interface PeopleService {
  list(actor: SecurityAuditActor): Promise<{ ok: true; people: PersonSummary[] } | { ok: false; error: 'forbidden' }>;
  detail(
    actor: SecurityAuditActor,
    userId: string,
  ): Promise<{ ok: true; person: PersonDetail } | { ok: false; error: 'forbidden' | 'not_found' }>;
  create(
    actor: SecurityAuditActor,
    input: { name: unknown; signInName: unknown; password: string | null },
    clientAddress: string | null,
    confirm: ConfirmChange,
  ): Promise<PersonResult>;
  setPassword(
    actor: SecurityAuditActor,
    userId: string,
    password: string | null,
    clientAddress: string | null,
    confirm: ConfirmChange,
  ): Promise<PersonResult>;
  /** Ends every session and device. The password and the authenticator stay, so they can sign in again. */
  signOutEverywhere(actor: SecurityAuditActor, userId: string, clientAddress: string | null, confirm: ConfirmChange): Promise<PersonResult>;
  /** Also gives a new password. At most once in 24 hours for each person. */
  resetAuthenticator(
    actor: SecurityAuditActor,
    userId: string,
    input: { reason: unknown; password: string | null },
    clientAddress: string | null,
    confirm: ConfirmChange,
  ): Promise<PersonResult>;
  deactivate(
    actor: SecurityAuditActor,
    userId: string,
    reason: unknown,
    clientAddress: string | null,
    confirm: ConfirmChange,
  ): Promise<PersonResult>;
  reactivate(
    actor: SecurityAuditActor,
    userId: string,
    input: { reason: unknown; password: string | null },
    clientAddress: string | null,
    confirm: ConfirmChange,
  ): Promise<PersonResult>;
  /** Replaces the whole list, from the version the Owner was looking at. */
  setPermissions(
    actor: SecurityAuditActor,
    userId: string,
    input: { version: unknown; permissions: unknown; allProjects: unknown; reason: unknown },
    clientAddress: string | null,
    confirm: ConfirmChange,
  ): Promise<PersonResult>;
}

export interface PeopleDependencies {
  pool: Pool;
  audit: SecurityAudit;
  settings: AuthSettings;
  sessions: Pick<SessionControlPort, 'revokeAllSessions'>;
  authenticators: PersonAuthenticatorPort;
  /** Told only the class of a cleanup failure. */
  onCleanupError?: (errorName: string) => void;
  /** Test seams: production builds both from the settings. */
  identity?: PersonIdentityPort;
  passwords?: ResetIdentityPort;
}

const USER_ID = /^[A-Za-z0-9_-]{1,255}$/;
const LIST_LIMIT = 500;
const HISTORY_LIMIT = 200;
const AUTHENTICATOR_RESET_HOURS = 24;

/** Refusals worth a line in the log. The rest are the Owner's own typing mistakes. */
const AUDITED_REFUSALS = new Set<PersonRefusalCode>(['forbidden', 'confirmation_required', 'owner_protected']);

class Refusal extends Error {
  readonly code: PersonRefusalCode;
  readonly target: string | null;

  constructor(code: PersonRefusalCode, target: string | null = null) {
    super('Person change refused.');
    this.code = code;
    this.target = target;
    this.name = 'PersonRefusal';
  }
}

interface PersonRow {
  user_id: string;
  name: string;
  sign_in_name: string;
  status: PersonStatus;
  completed_at: Date;
  first_used_at: Date | null;
  first_device: string | null;
  use_by: Date | null;
  use_by_passed: boolean | null;
  version: number;
  all_projects: boolean;
  permissions: string[];
}

const PERSON = `
  SELECT d.user_id, u.name, d.sign_in_name, p.status, d.completed_at,
         f.used_at AS first_used_at, f.device AS first_device, unused.use_by, unused.use_by < clock_timestamp() AS use_by_passed,
         COALESCE(s.version, 0) AS version, COALESCE(s.all_projects, FALSE) AS all_projects,
         COALESCE(s.permissions, '{}') AS permissions
    FROM dromex_person d
    JOIN "user" u ON u.id = d.user_id
    JOIN dromex_principal p ON p.user_id = d.user_id
    LEFT JOIN dromex_person_permission_set s ON s.user_id = d.user_id
    LEFT JOIN LATERAL (
      SELECT used.used_at, device.name AS device
        FROM dromex_person_password_change made
        JOIN dromex_person_password_use used ON used.change_id = made.id
        JOIN dromex_device device ON device.id = used.device_id
       WHERE made.user_id = d.user_id
       ORDER BY made.id LIMIT 1) f ON TRUE
    LEFT JOIN LATERAL (${unusedPasswordOf('d.user_id')}) unused ON TRUE`;

/**
 * A reactivation and an authenticator reset also set a password: each is one
 * entry, from the row that carries the reason. A sign-in on a new device is the
 * person's own entry; the first one of a password may also have been their
 * first sign-in, or have connected an authenticator again.
 */
const HISTORY = `
  SELECT h.kind, h.at, u.name AS by_name, h.reason, h.device,
         h.permissions_before, h.permissions_after, h.all_projects_before, h.all_projects_after
    FROM (
      SELECT CASE kind WHEN 'created' THEN 'created' WHEN 'own' THEN 'own_password' ELSE 'password_reset' END AS kind,
             changed_at AS at, changed_by_user_id AS by_id, NULL AS reason, NULL AS device, 0 AS source, id,
             NULL::text[] AS permissions_before, NULL::text[] AS permissions_after,
             NULL::boolean AS all_projects_before, NULL::boolean AS all_projects_after
        FROM dromex_person_password_change
       WHERE user_id = $1 AND kind IN ('created', 'reset', 'own')
      UNION ALL
      SELECT CASE action WHEN 'disabled' THEN 'deactivated' ELSE 'reactivated' END,
             changed_at, changed_by_user_id, reason, NULL, 1, id, NULL, NULL, NULL, NULL
        FROM dromex_account_status_change
       WHERE user_id = $1
      UNION ALL
      SELECT 'authenticator_reset', changed_at, changed_by_user_id, reason, NULL, 3, id, NULL, NULL, NULL, NULL
        FROM dromex_person_authenticator_reset
       WHERE user_id = $1
      UNION ALL
      SELECT 'signed_out_everywhere', changed_at, changed_by_user_id, NULL, NULL, 5, id, NULL, NULL, NULL, NULL
        FROM dromex_person_sign_out
       WHERE user_id = $1
      UNION ALL
      SELECT CASE WHEN uses.nth = 1 THEN 'first_sign_in' WHEN uses.authenticator_connected THEN 'authenticator_connected' ELSE 'device_added' END,
             device.created_at, $1, NULL, device.name, 4, device.id, NULL, NULL, NULL, NULL
        FROM dromex_device device
        LEFT JOIN (SELECT used.device_id, used.authenticator_connected, row_number() OVER (ORDER BY used.change_id) AS nth
                     FROM dromex_person_password_change made
                     JOIN dromex_person_password_use used ON used.change_id = made.id
                    WHERE made.user_id = $1) uses ON uses.device_id = device.id
       WHERE device.user_id = $1
      UNION ALL
      SELECT 'permissions_changed', changed_at, changed_by_user_id, reason, NULL, 2, id,
             permissions_before, permissions_after, all_projects_before, all_projects_after
        FROM dromex_person_permission_change
       WHERE user_id = $1
    ) h
    JOIN "user" u ON u.id = h.by_id
   ORDER BY h.at DESC, h.source DESC, h.id DESC
   LIMIT $2`;

function summaryOf(row: PersonRow): PersonSummary {
  return {
    userId: row.user_id,
    name: row.name,
    signInName: row.sign_in_name,
    state: row.status === 'disabled' ? 'deactivated' : row.status === 'active' ? 'active' : 'waiting',
    createdAt: row.completed_at.toISOString(),
    firstSignInAt: row.first_used_at?.toISOString() ?? null,
    firstSignInDevice: row.first_device,
    // A deactivated person gets a new password when they come back.
    passwordUseBy: row.status === 'disabled' ? null : (row.use_by?.toISOString() ?? null),
    passwordExpired: row.status !== 'disabled' && row.use_by_passed === true,
    tickCount: row.permissions.length,
    allProjects: row.all_projects,
  };
}

interface HistoryRow {
  kind: PersonHistoryEntry['kind'];
  at: Date;
  by_name: string;
  reason: string | null;
  device: string | null;
  permissions_before: string[] | null;
  permissions_after: string[] | null;
  all_projects_before: boolean | null;
  all_projects_after: boolean | null;
}

function historyOf(entry: HistoryRow): PersonHistoryEntry {
  let change: PersonHistoryEntry['change'] = null;
  if (entry.kind === 'permissions_changed') {
    const { added, removed } = comparePermissions(
      { permissions: entry.permissions_before!, allProjects: entry.all_projects_before! },
      { permissions: entry.permissions_after!, allProjects: entry.all_projects_after! },
    );
    change = { added, removed, allProjects: entry.all_projects_before === entry.all_projects_after ? null : entry.all_projects_after };
  }
  return { kind: entry.kind, at: entry.at.toISOString(), byName: entry.by_name, reason: entry.reason, change, device: entry.device };
}

export function createPeopleService(deps: PeopleDependencies): PeopleService {
  const { pool, audit, sessions, authenticators } = deps;
  if (typeof audit?.record !== 'function') throw new Error('Managing people requires the security audit.');
  if (typeof sessions?.revokeAllSessions !== 'function') throw new Error('Managing people requires the session control port.');
  if (typeof authenticators?.remove !== 'function') throw new Error('Managing people requires the authenticator port.');
  const lock = createPersonLock(pool);
  const identity = deps.identity ?? createPersonIdentity(deps.settings, pool);
  const passwords = deps.passwords ?? createResetIdentity(deps.settings, pool);

  async function transaction<T>(client: PoolClient, work: () => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try {
      const result = await work();
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  function event(
    type: SecurityAuditEventType,
    actor: SecurityAuditActor,
    clientAddress: string | null,
    extra: { targetUserId?: string | null; accountChangeId?: string; revokedSessionCount?: number; reason?: string } = {},
  ) {
    const outcome = type === 'person_change_refused' || type === 'person_change_failed' ? 'failure' : 'success';
    return securityEvent(type, outcome, actor, null, clientAddress, extra);
  }

  async function requireOwner(db: Pool | PoolClient, actor: SecurityAuditActor): Promise<void> {
    const { rows } = await db.query<{ ok: boolean }>(
      `SELECT (status = 'active' AND is_owner AND mfa_completed_at IS NOT NULL) AS ok
         FROM dromex_principal WHERE user_id = $1`,
      [actor.userId],
    );
    if (rows[0]?.ok !== true) throw new Refusal('forbidden');
  }

  async function requireConfirmed(confirm: ConfirmChange, target: string | null): Promise<void> {
    if ((await confirm()) !== true) throw new Refusal('confirmation_required', target);
  }

  async function find(db: Pool | PoolClient, userId: string): Promise<PersonRow | null> {
    if (!USER_ID.test(userId)) return null;
    const { rows } = await db.query<PersonRow>(`${PERSON} WHERE d.user_id = $1`, [userId]);
    return rows[0] ?? null;
  }

  /** The person a change is about. The Owner, invited accounts, and anything unknown are refused. */
  async function target(client: PoolClient, actor: SecurityAuditActor, userId: string): Promise<PersonRow> {
    if (userId === actor.userId) throw new Refusal('owner_protected', userId);
    const row = await find(client, userId);
    if (row === null) throw new Refusal('not_found');
    return row;
  }

  async function detailOf(db: Pool | PoolClient, userId: string): Promise<PersonDetail | null> {
    const row = await find(db, userId);
    if (row === null) return null;
    const { rows } = await db.query<HistoryRow>(HISTORY, [userId, HISTORY_LIMIT]);
    return {
      ...summaryOf(row),
      version: row.version,
      permissions: row.permissions,
      history: rows.map(historyOf),
    };
  }

  async function recordStatus(
    client: PoolClient,
    actor: SecurityAuditActor,
    userId: string,
    action: 'disabled' | 'enabled',
    reason: string,
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO dromex_account_status_change (user_id, action, reason, changed_by_user_id)
       VALUES ($1, $2, $3, $4) RETURNING id::text`,
      [userId, action, reason, actor.userId],
    );
    return rows[0]!.id;
  }

  async function writePassword(row: { userId: string; signInName: string }, password: string): Promise<void> {
    const outcome = await passwords.writePassword({ userId: row.userId, email: personAddress(row.signInName), newPassword: password });
    if (outcome !== 'written') throw new Error('Better Auth refused a password the policy accepted.');
  }

  /**
   * Runs one change under the lock. `work` refuses first, then confirms, then
   * calls `began` and changes something; a failure after `began` is audited
   * and thrown.
   */
  async function change(
    actor: SecurityAuditActor,
    clientAddress: string | null,
    work: (client: PoolClient, began: (target: string | null) => void) => Promise<PersonResult>,
  ): Promise<PersonResult> {
    let started: { target: string | null } | null = null;
    try {
      const changed = await lock(async (client) => {
        await requireOwner(client, actor);
        return work(client, (id) => {
          started = { target: id };
        });
      });
      return changed.held ? changed.value : { ok: false, error: 'busy' };
    } catch (error) {
      if (error instanceof Refusal) {
        if (AUDITED_REFUSALS.has(error.code)) {
          await audit.record(
            event('person_change_refused', actor, clientAddress, {
              targetUserId: error.target,
              reason: error.code === 'confirmation_required' ? 'not_confirmed' : error.code,
            }),
          );
        }
        return { ok: false, error: error.code };
      }
      const failed = started as { target: string | null } | null;
      if (failed !== null) {
        await audit
          .record(event('person_change_failed', actor, clientAddress, { targetUserId: failed.target, reason: 'interrupted' }))
          .catch(() => undefined);
      }
      throw error;
    }
  }

  /** Better Auth's rows, after the change every gate reads was committed. A leftover is audited, never trusted. */
  async function cleanUp(actor: SecurityAuditActor, userId: string, clientAddress: string | null): Promise<void> {
    let remaining: number | null = null;
    try {
      remaining = (await sessions.revokeAllSessions(userId)).remaining;
    } catch (error) {
      deps.onCleanupError?.(error instanceof Error ? error.name : 'UnknownError');
    }
    if (remaining === 0) return;
    await audit.record(
      securityEvent('admin_account_session_cleanup_incomplete', 'failure', actor, null, clientAddress, {
        targetUserId: userId,
        revokedSessionCount: remaining,
        reason: remaining === null ? 'cleanup_failed' : 'sessions_remaining',
      }),
    );
  }

  async function done(client: PoolClient, userId: string, made: string | null): Promise<PersonResult> {
    return { ok: true, person: (await detailOf(client, userId))!, password: made };
  }

  return {
    async list(actor) {
      try {
        await requireOwner(pool, actor);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        await audit.record(event('person_change_refused', actor, null, { reason: 'forbidden' }));
        return { ok: false, error: 'forbidden' };
      }
      const { rows } = await pool.query<PersonRow>(`${PERSON} ORDER BY lower(u.name), d.sign_in_name LIMIT $1`, [LIST_LIMIT]);
      return { ok: true, people: rows.map(summaryOf) };
    },

    async detail(actor, userId) {
      try {
        await requireOwner(pool, actor);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        await audit.record(event('person_change_refused', actor, null, { reason: 'forbidden' }));
        return { ok: false, error: 'forbidden' };
      }
      const person = await detailOf(pool, userId);
      return person === null ? { ok: false, error: 'not_found' } : { ok: true, person };
    },

    async create(actor, input, clientAddress, confirm) {
      const read = readNewPerson(input);
      if (!read.ok) return { ok: false, error: 'invalid_input', fields: read.fields };
      const { name, signInName } = read.person;
      const made = read.person.password === null ? makePersonPassword() : null;
      const password = read.person.password ?? made!;
      const email = personAddress(signInName);

      return change(actor, clientAddress, async (client, began) => {
        const identityOf = async () =>
          (await client.query<{ id: string; name: string }>(`SELECT id, name FROM "user" WHERE lower(email) = $1`, [email])).rows[0];
        const reserved = (
          await client.query<{ finished: boolean }>(
            `SELECT completed_at IS NOT NULL AS finished FROM dromex_person WHERE sign_in_name = $1`,
            [signInName],
          )
        ).rows[0];
        let existing = await identityOf();
        // An identity nobody reserved was not made here and is never adopted.
        if (reserved?.finished === true || (reserved === undefined && existing !== undefined)) throw new Refusal('name_taken');
        await requireConfirmed(confirm, null);

        began(null);
        await transaction(client, async () => {
          if (reserved === undefined) {
            await client.query(`INSERT INTO dromex_person (sign_in_name, created_by_user_id) VALUES ($1, $2)`, [signInName, actor.userId]);
          }
          await audit.record(event('person_create_started', actor, clientAddress), client);
        });

        if (existing === undefined) {
          await identity.create({ name, email, password });
          existing = await identityOf();
          if (existing === undefined) throw new Error('Better Auth reported an identity it did not store.');
        } else {
          // An earlier attempt was interrupted after Better Auth stored it.
          began(existing.id);
          await writePassword({ userId: existing.id, signInName }, password);
          if (existing.name !== name) await identity.rename(existing.id, name);
        }
        const userId = existing.id;
        began(userId);

        await transaction(client, async () => {
          await client.query(`INSERT INTO dromex_principal (user_id, status) VALUES ($1, 'pending')`, [userId]);
          const { rowCount } = await client.query(
            `UPDATE dromex_person SET user_id = $2, completed_at = CURRENT_TIMESTAMP WHERE sign_in_name = $1 AND user_id IS NULL`,
            [signInName, userId],
          );
          if (rowCount !== 1) throw new Error('The reserved sign-in name was not completed.');
          await recordPassword(client, userId, 'created', actor.userId);
          await audit.record(event('person_created', actor, clientAddress, { targetUserId: userId }), client);
        });
        return done(client, userId, made);
      });
    },

    async setPassword(actor, userId, typed, clientAddress, confirm) {
      const wrong = checkTypedPassword(typed);
      if (wrong !== null) return { ok: false, error: 'invalid_input', fields: { password: wrong } };
      const made = typed === null ? makePersonPassword() : null;

      return change(actor, clientAddress, async (client, began) => {
        const person = await target(client, actor, userId);
        if (person.status === 'disabled') throw new Refusal('person_deactivated');
        await requireConfirmed(confirm, userId);

        began(userId);
        await transaction(client, () => endPersonAccess(client, userId));
        // Waiting for a first sign-in: one connected half way must not outlive the password it was connected with.
        if (person.status === 'pending') await authenticators.remove(userId);
        await writePassword({ userId, signInName: person.sign_in_name }, typed ?? made!);
        await transaction(client, async () => {
          // Again: a session begun with the old password during the write ends too.
          await endPersonAccess(client, userId, { password: true });
          await recordPassword(client, userId, 'reset', actor.userId);
          await audit.record(event('person_password_changed', actor, clientAddress, { targetUserId: userId }), client);
        });
        await cleanUp(actor, userId, clientAddress);
        return done(client, userId, made);
      });
    },

    async signOutEverywhere(actor, userId, clientAddress, confirm) {
      return change(actor, clientAddress, async (client, began) => {
        const person = await target(client, actor, userId);
        if (person.status === 'disabled') throw new Refusal('person_deactivated');
        await requireConfirmed(confirm, userId);

        began(userId);
        await transaction(client, async () => {
          await endPersonAccess(client, userId);
          await client.query(`INSERT INTO dromex_person_sign_out (user_id, changed_by_user_id) VALUES ($1, $2)`, [userId, actor.userId]);
          await audit.record(event('person_signed_out_everywhere', actor, clientAddress, { targetUserId: userId }), client);
        });
        await cleanUp(actor, userId, clientAddress);
        return done(client, userId, null);
      });
    },

    async resetAuthenticator(actor, userId, input, clientAddress, confirm) {
      const reason = parseStatusChangeReason(input.reason);
      if (reason === null) return { ok: false, error: 'invalid_reason' };
      const wrong = checkTypedPassword(input.password);
      if (wrong !== null) return { ok: false, error: 'invalid_input', fields: { password: wrong } };
      const made = input.password === null ? makePersonPassword() : null;

      return change(actor, clientAddress, async (client, began) => {
        const person = await target(client, actor, userId);
        if (person.status === 'disabled') throw new Refusal('person_deactivated');
        if (person.status === 'pending') throw new Refusal('no_authenticator');
        const { rows } = await client.query<{ retry_at: Date }>(
          `SELECT max(changed_at) + interval '${AUTHENTICATOR_RESET_HOURS} hours' AS retry_at
             FROM dromex_person_authenticator_reset
            WHERE user_id = $1
           HAVING max(changed_at) + interval '${AUTHENTICATOR_RESET_HOURS} hours' > clock_timestamp()`,
          [userId],
        );
        if (rows[0] !== undefined) return { ok: false, error: 'authenticator_reset_recently', retryAt: rows[0].retry_at.toISOString() };
        await requireConfirmed(confirm, userId);

        began(userId);
        await transaction(client, async () => {
          await endPersonAccess(client, userId, { status: 'disabled', withoutAuthenticator: true });
          await client.query(`INSERT INTO dromex_person_authenticator_reset (user_id, reason, changed_by_user_id) VALUES ($1, $2, $3)`, [
            userId,
            reason,
            actor.userId,
          ]);
        });
        // Deactivated from here: if this stops half way, nobody can sign in, and the Owner reactivates the person.
        await authenticators.remove(userId);
        await writePassword({ userId, signInName: person.sign_in_name }, input.password ?? made!);
        await transaction(client, async () => {
          await endPersonAccess(client, userId, { status: 'pending', password: true });
          await recordPassword(client, userId, 'authenticator_reset', actor.userId);
          await audit.record(event('person_authenticator_reset', actor, clientAddress, { targetUserId: userId }), client);
        });
        await cleanUp(actor, userId, clientAddress);
        return done(client, userId, made);
      });
    },

    async deactivate(actor, userId, rawReason, clientAddress, confirm) {
      const reason = parseStatusChangeReason(rawReason);
      if (reason === null) return { ok: false, error: 'invalid_reason' };

      return change(actor, clientAddress, async (client, began) => {
        const person = await target(client, actor, userId);
        if (person.status === 'disabled') throw new Refusal('person_deactivated');
        await requireConfirmed(confirm, userId);

        began(userId);
        await transaction(client, async () => {
          const { rows } = await client.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM "session" WHERE "userId" = $1 AND "expiresAt" > CURRENT_TIMESTAMP`,
            [userId],
          );
          await endPersonAccess(client, userId, { status: 'disabled' });
          const accountChangeId = await recordStatus(client, actor, userId, 'disabled', reason);
          await audit.record(
            event('person_deactivated', actor, clientAddress, { targetUserId: userId, accountChangeId, revokedSessionCount: rows[0]!.n }),
            client,
          );
        });
        await cleanUp(actor, userId, clientAddress);
        return done(client, userId, null);
      });
    },

    async reactivate(actor, userId, input, clientAddress, confirm) {
      const reason = parseStatusChangeReason(input.reason);
      if (reason === null) return { ok: false, error: 'invalid_reason' };
      const wrong = checkTypedPassword(input.password);
      if (wrong !== null) return { ok: false, error: 'invalid_input', fields: { password: wrong } };
      const made = input.password === null ? makePersonPassword() : null;

      return change(actor, clientAddress, async (client, began) => {
        const person = await target(client, actor, userId);
        if (person.status !== 'disabled') throw new Refusal('person_not_deactivated');
        await requireConfirmed(confirm, userId);

        began(userId);
        // Still deactivated here: if this stops half way, nobody can sign in.
        // They connect an authenticator again, whatever they had before (DEC-584).
        await transaction(client, () => endPersonAccess(client, userId, { withoutAuthenticator: true }));
        await authenticators.remove(userId);
        await writePassword({ userId, signInName: person.sign_in_name }, input.password ?? made!);
        await transaction(client, async () => {
          await endPersonAccess(client, userId, { status: 'pending', password: true });
          await recordPassword(client, userId, 'reactivated', actor.userId);
          const accountChangeId = await recordStatus(client, actor, userId, 'enabled', reason);
          await audit.record(event('person_reactivated', actor, clientAddress, { targetUserId: userId, accountChangeId }), client);
        });
        return done(client, userId, made);
      });
    },

    async setPermissions(actor, userId, input, clientAddress, confirm) {
      const reason = parseStatusChangeReason(input.reason);
      if (reason === null) return { ok: false, error: 'invalid_reason' };
      const read = readPermissions(input.permissions);
      if (!read.ok) return { ok: false, error: 'invalid_permissions', problem: read.error };
      const after: PermissionSet = { permissions: read.permissions, allProjects: input.allProjects === true };

      return change(actor, clientAddress, async (client, began) => {
        const person = await target(client, actor, userId);
        if (person.status === 'disabled') throw new Refusal('person_deactivated');
        if (input.version !== person.version) throw new Refusal('changed_elsewhere');
        const difference = comparePermissions({ permissions: person.permissions, allProjects: person.all_projects }, after);
        if (!difference.changed) throw new Refusal('no_change');
        await requireConfirmed(confirm, userId);

        began(userId);
        await transaction(client, async () => {
          const version = person.version + 1;
          await client.query(
            `INSERT INTO dromex_person_permission_set (user_id, version, all_projects, permissions)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (user_id) DO UPDATE
                SET version = EXCLUDED.version, all_projects = EXCLUDED.all_projects,
                    permissions = EXCLUDED.permissions, updated_at = CURRENT_TIMESTAMP`,
            [userId, version, after.allProjects, after.permissions],
          );
          await client.query(
            `INSERT INTO dromex_person_permission_change
               (user_id, version, permissions_before, permissions_after, all_projects_before, all_projects_after, reason, changed_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [userId, version, person.permissions, after.permissions, person.all_projects, after.allProjects, reason, actor.userId],
          );
          // DEC-427: taking something away takes effect now, not at the next expiry.
          if (difference.takesAway) await endPersonAccess(client, userId);
          await audit.record(event('person_permissions_changed', actor, clientAddress, { targetUserId: userId }), client);
        });
        if (difference.takesAway) await cleanUp(actor, userId, clientAddress);
        return done(client, userId, null);
      });
    },
  };
}
