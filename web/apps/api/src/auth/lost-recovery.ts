import type { Pool, PoolClient } from 'pg';

import { securityEvent, type SecurityAudit, type SecurityAuditActor } from './security-audit.ts';

/**
 * Server-only Owner recovery when the password, the authenticator and every
 * recovery code are lost (DEC-583, DEC-709): the records.
 *
 * Starting a recovery only writes a row. Nothing about the account changes
 * until it is applied, which cannot happen before 24 hours have passed unless
 * the server operator skips the wait. While it is open, the dashboard and
 * signed-in devices can show a warning, and the Owner can cancel it on the
 * dashboard (after the password-and-code confirmation). The operator can also
 * cancel it on the server, and can skip the wait even after a cancel (DEC-583).
 *
 * Every change commits together with its audit event, so a change that cannot
 * be audited does not happen. The database clock stamps and judges every time.
 *
 * This module is reachable from the running server (the warning and the
 * cancel route); the command that starts, skips, and applies a recovery is
 * not, and lives in `provisioning/`. Nothing here reads or writes a Better
 * Auth table or holds a password, code, or token.
 */

export const LOST_RECOVERY_WAIT_HOURS = 24;
/** A cancelled recovery can be reopened with the wait skipped for this long after the cancel (DEC-714). */
export const LOST_RECOVERY_REOPEN_DAYS = 7;

export type LostRecoveryState = 'pending' | 'applying' | 'applied' | 'cancelled';
export type LostRecoveryCancelledBy = 'dashboard' | 'server';

/** What the dashboard and a device may be told. Never a secret: there is none to tell. */
export interface LostRecoveryNotice {
  state: 'pending' | 'applying';
  startedAt: string;
  /** The earliest time it can be applied, unless the wait is skipped. */
  notBefore: string;
  waitSkipped: boolean;
}

export type LostRecoveryStartResult =
  | { ok: true; notice: LostRecoveryNotice }
  | { ok: false; error: 'not_eligible' | 'already_open' };
export type LostRecoveryCancelResult = { ok: true } | { ok: false; error: 'not_eligible' | 'not_pending' };
export type LostRecoverySkipResult = { ok: true; reopened: boolean } | { ok: false; error: 'not_eligible' | 'nothing_to_skip' | 'too_old' };
export type LostRecoveryClaim =
  | { kind: 'claimed'; incidentReference: string }
  | { kind: 'none' }
  | { kind: 'not_due'; notBefore: string };

export interface LostRecoveryStore {
  /** The open recovery, if any: what a warning shows. */
  open(): Promise<LostRecoveryNotice | null>;
  start(actor: SecurityAuditActor, incidentReference: string): Promise<LostRecoveryStartResult>;
  cancel(actor: SecurityAuditActor, by: LostRecoveryCancelledBy, clientAddress: string | null): Promise<LostRecoveryCancelResult>;
  /** Skips the wait on an open recovery, or reopens the latest cancelled one with the wait skipped. */
  skipWait(actor: SecurityAuditActor): Promise<LostRecoverySkipResult>;
  /**
   * Begins applying: only when the wait is over or skipped. In the same
   * transaction it blocks business access, ends every session and device
   * registration by stamping the principal, and marks the recovery
   * `applying`. A recovery already `applying` is claimed again, so an
   * interrupted run can be repeated.
   */
  claimApply(actor: SecurityAuditActor): Promise<LostRecoveryClaim>;
  /** Records that the password and factor were replaced. */
  finishApply(actor: SecurityAuditActor): Promise<void>;
  /** Records that an apply stopped, with a short lower-case reason. The recovery stays open. */
  recordFailure(actor: SecurityAuditActor, reason: string): Promise<void>;
  recordRefusal(actor: SecurityAuditActor | null, reason: string, clientAddress: string | null): Promise<void>;
}

interface OpenRow {
  id: string;
  state: 'pending' | 'applying';
  incident_reference: string;
  started_at: Date;
  not_before: Date;
  wait_skipped_at: Date | null;
  due: boolean;
}

const OPEN_COLUMNS = `id::text AS id, state, incident_reference, started_at, not_before, wait_skipped_at,
                      (wait_skipped_at IS NOT NULL OR clock_timestamp() >= not_before) AS due`;

function noticeOf(row: OpenRow): LostRecoveryNotice {
  return {
    state: row.state,
    startedAt: row.started_at.toISOString(),
    notBefore: row.not_before.toISOString(),
    waitSkipped: row.wait_skipped_at !== null,
  };
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (cause) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw cause;
  } finally {
    client.release();
  }
}

/** Thrown inside a transaction to roll it back and answer with a fixed result. */
class Outcome<T> {
  readonly value: T;
  constructor(value: T) {
    this.value = value;
  }
}

async function settle<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  try {
    return await inTransaction(pool, work);
  } catch (cause) {
    if (cause instanceof Outcome) return cause.value as T;
    throw cause;
  }
}

/** Locks the principal and confirms it is the active Owner (DEC-428, checked inside the transaction). */
async function lockOwner(client: PoolClient, userId: string): Promise<boolean> {
  const { rows } = await client.query<{ status: string; is_owner: boolean }>(
    `SELECT status, is_owner FROM dromex_principal WHERE user_id = $1 FOR UPDATE`,
    [userId],
  );
  return rows[0]?.status === 'active' && rows[0].is_owner === true;
}

export function createLostRecoveryStore(pool: Pool, audit: SecurityAudit): LostRecoveryStore {
  return {
    async open() {
      const { rows } = await pool.query<OpenRow>(
        `SELECT ${OPEN_COLUMNS} FROM dromex_lost_recovery WHERE state IN ('pending', 'applying') ORDER BY id DESC LIMIT 1`,
      );
      return rows[0] === undefined ? null : noticeOf(rows[0]);
    },

    async start(actor, incidentReference) {
      return settle(pool, async (client): Promise<LostRecoveryStartResult> => {
        if (!(await lockOwner(client, actor.userId))) throw new Outcome({ ok: false as const, error: 'not_eligible' as const });
        const { rows: existing } = await client.query(
          `SELECT 1 FROM dromex_lost_recovery WHERE user_id = $1 AND state IN ('pending', 'applying')`,
          [actor.userId],
        );
        if (existing.length > 0) throw new Outcome({ ok: false as const, error: 'already_open' as const });
        const { rows } = await client.query<OpenRow>(
          `INSERT INTO dromex_lost_recovery (user_id, state, incident_reference, started_at, not_before)
           SELECT $1, 'pending', $2, t, t + make_interval(hours => $3) FROM (SELECT clock_timestamp() AS t) AS now
           RETURNING ${OPEN_COLUMNS}`,
          [actor.userId, incidentReference, LOST_RECOVERY_WAIT_HOURS],
        );
        await audit.record(
          securityEvent('lost_recovery_started', 'success', actor, null, null, { incidentReference }),
          client,
        );
        return { ok: true, notice: noticeOf(rows[0]!) };
      });
    },

    async cancel(actor, by, clientAddress) {
      return settle(pool, async (client): Promise<LostRecoveryCancelResult> => {
        if (!(await lockOwner(client, actor.userId))) throw new Outcome({ ok: false as const, error: 'not_eligible' as const });
        const { rows } = await client.query<{ incident_reference: string }>(
          `UPDATE dromex_lost_recovery
              SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = $2
            WHERE user_id = $1 AND state = 'pending'
            RETURNING incident_reference`,
          [actor.userId, by],
        );
        if (rows.length !== 1) throw new Outcome({ ok: false as const, error: 'not_pending' as const });
        await audit.record(
          securityEvent('lost_recovery_cancelled', 'success', actor, null, clientAddress, {
            reason: by === 'dashboard' ? 'cancelled_on_dashboard' : 'cancelled_on_server',
            incidentReference: rows[0]!.incident_reference,
          }),
          client,
        );
        return { ok: true };
      });
    },

    async skipWait(actor) {
      return settle(pool, async (client): Promise<LostRecoverySkipResult> => {
        if (!(await lockOwner(client, actor.userId))) throw new Outcome({ ok: false as const, error: 'not_eligible' as const });
        const { rows } = await client.query<{ id: string; state: LostRecoveryState; incident_reference: string; recent: boolean }>(
          `SELECT id::text AS id, state, incident_reference,
                  (cancelled_at IS NOT NULL AND cancelled_at > clock_timestamp() - make_interval(days => $2)) AS recent
             FROM dromex_lost_recovery
            WHERE user_id = $1 ORDER BY id DESC LIMIT 1 FOR UPDATE`,
          [actor.userId, LOST_RECOVERY_REOPEN_DAYS],
        );
        const latest = rows[0];
        // Only the newest recovery, and only one still pending or cancelled.
        if (latest === undefined || (latest.state !== 'pending' && latest.state !== 'cancelled')) {
          throw new Outcome({ ok: false as const, error: 'nothing_to_skip' as const });
        }
        const reopened = latest.state === 'cancelled';
        // A cancel older than seven days is final: a new recovery has to be started.
        if (reopened && !latest.recent) throw new Outcome({ ok: false as const, error: 'too_old' as const });
        await client.query(
          `UPDATE dromex_lost_recovery SET state = 'pending', wait_skipped_at = coalesce(wait_skipped_at, clock_timestamp())
            WHERE id = $1`,
          [latest.id],
        );
        await audit.record(
          securityEvent('lost_recovery_wait_skipped', 'success', actor, null, null, {
            reason: reopened ? 'after_cancel' : 'while_pending',
            incidentReference: latest.incident_reference,
          }),
          client,
        );
        return { ok: true, reopened };
      });
    },

    async claimApply(actor) {
      return settle(pool, async (client): Promise<LostRecoveryClaim> => {
        if (!(await lockOwner(client, actor.userId))) throw new Outcome<LostRecoveryClaim>({ kind: 'none' });
        const { rows } = await client.query<OpenRow>(
          `SELECT ${OPEN_COLUMNS} FROM dromex_lost_recovery
            WHERE user_id = $1 AND state IN ('pending', 'applying') FOR UPDATE`,
          [actor.userId],
        );
        const row = rows[0];
        if (row === undefined) throw new Outcome<LostRecoveryClaim>({ kind: 'none' });
        // A recovery already applying has passed this check once; it stays due.
        if (row.state === 'pending' && !row.due) {
          throw new Outcome<LostRecoveryClaim>({ kind: 'not_due', notBefore: row.not_before.toISOString() });
        }

        // Business access stops, and every session and device registration made
        // before this moment stops working: both gates compare against these.
        await client.query(
          `UPDATE dromex_principal
              SET mfa_completed_at = NULL, credentials_changed_at = clock_timestamp(),
                  sessions_revoked_at = clock_timestamp(), updated_at = CURRENT_TIMESTAMP
            WHERE user_id = $1`,
          [actor.userId],
        );
        // A web recovery in progress would otherwise outlive this one.
        await client.query(`UPDATE dromex_owner_recovery SET step = 'abandoned', ended_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND ended_at IS NULL`, [
          actor.userId,
        ]);
        await client.query(`UPDATE dromex_lost_recovery SET state = 'applying' WHERE id = $1`, [row.id]);
        await audit.record(
          securityEvent('lost_recovery_apply_started', 'success', actor, null, null, { incidentReference: row.incident_reference }),
          client,
        );
        return { kind: 'claimed', incidentReference: row.incident_reference };
      });
    },

    async finishApply(actor) {
      await settle(pool, async (client) => {
        const { rows } = await client.query<{ incident_reference: string }>(
          `UPDATE dromex_lost_recovery SET state = 'applied', applied_at = clock_timestamp()
            WHERE user_id = $1 AND state = 'applying' RETURNING incident_reference`,
          [actor.userId],
        );
        if (rows.length !== 1) throw new Error('No recovery was being applied.');
        await audit.record(
          securityEvent('lost_recovery_applied', 'success', actor, null, null, { incidentReference: rows[0]!.incident_reference }),
          client,
        );
      });
    },

    async recordFailure(actor, reason) {
      await audit.record(securityEvent('lost_recovery_failed', 'failure', actor, null, null, { reason })).catch(() => undefined);
    },

    async recordRefusal(actor, reason, clientAddress) {
      await audit.record(securityEvent('lost_recovery_refused', 'failure', actor, null, clientAddress, { reason })).catch(() => undefined);
    },
  };
}
