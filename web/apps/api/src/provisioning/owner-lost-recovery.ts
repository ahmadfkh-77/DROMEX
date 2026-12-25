import type { Pool, PoolClient } from 'pg';

import { PASSWORD_MAX_LENGTH } from '../auth/config.ts';
import { createLostRecoveryStore, type LostRecoveryStore } from '../auth/lost-recovery.ts';
import { createSecurityAudit, securityEvent, type SecurityAudit, type SecurityAuditActor } from '../auth/security-audit.ts';
import { loadDromexMigrations } from '../db/dromex-migrations.ts';
import { OwnerProvisioningError } from './errors.ts';
import {
  FactorResetRefused,
  checkBetterAuthCompatibility,
  installedBetterAuthVersion,
  readFactorSnapshot,
  resetOwnerFactor,
} from './owner-mfa-reset.ts';

/**
 * Server-only Owner recovery when the password, the authenticator and every
 * recovery code are lost (DEC-583, DEC-709): the operator's four actions.
 *
 * **Not routable and not enabled.** This module is unreachable from the
 * server entry point (a boundary test proves it), and its command refuses
 * every run until a separate reviewed decision enables it. It is tested only
 * against disposable databases, with a scripted terminal.
 *
 * - `start` records a pending recovery and nothing else. It needs the Owner's
 *   sign-in name, a typed phrase, and a dated incident number.
 * - `cancel` ends a pending recovery, as a backup to the dashboard.
 * - `skip` removes the 24-hour wait, also from a recovery that was cancelled
 *   (DEC-583), and does nothing else.
 * - `apply` runs only after the wait is over or skipped. It blocks business
 *   access, ends every session and device registration, writes the new
 *   password through the server-internal password capability, and removes the
 *   lost authenticator and recovery codes by the one statement pair DEC-437
 *   allows. It never signs anyone in. The Owner then runs terminal Owner
 *   recovery once with the new password to enrol a new authenticator and
 *   receive new recovery codes; business access returns only then.
 *
 * Nothing proves the operator is the Owner except control of the server, which
 * is the accepted risk of DEC-583. An apply that stops half way leaves the
 * recovery open, business access blocked, and can simply be run again. The
 * password is typed at the terminal only, never accepted as an argument, kept
 * in memory for the run, and never written to the database, audit, or log.
 */

/** Distinct from the migrator's, the provisioning command's and terminal recovery's keys. */
export const OWNER_LOST_RECOVERY_LOCK_KEY = 4_173_967_204;

export const START_PHRASE = 'START OWNER RECOVERY';
export const CANCEL_PHRASE = 'CANCEL OWNER RECOVERY';
export const SKIP_PHRASE = 'SKIP THE 24 HOUR WAIT';
export const APPLY_PHRASE = 'REPLACE OWNER LOGIN';

const INCIDENT_REFERENCE = /^INC-[0-9]{8}-[0-9]{2}$/;

export type LostRecoveryAction = 'start' | 'cancel' | 'skip' | 'apply';

export type LostRecoveryErrorCode =
  | 'in_progress'
  | 'not_eligible'
  | 'version_mismatch'
  | 'schema_mismatch'
  | 'not_confirmed'
  | 'already_open'
  | 'not_pending'
  | 'nothing_to_skip'
  | 'too_old'
  | 'no_recovery'
  | 'wait_not_over'
  | 'password_rejected'
  | 'cancelled'
  | 'not_interactive'
  | 'failed';

const MESSAGES: Record<LostRecoveryErrorCode, string> = {
  in_progress: 'Another Owner recovery command is already running. Nothing was changed.',
  not_eligible: 'There is not exactly one active Owner, or the Owner could not be used. Nothing was changed.',
  version_mismatch: 'The authentication library is not the verified version. Nothing was changed.',
  schema_mismatch: 'The database does not match the verified layout. Nothing was changed.',
  not_confirmed: 'A typed confirmation did not match. Nothing was changed.',
  already_open: 'An Owner recovery is already open. Nothing was changed.',
  not_pending: 'There is no pending Owner recovery to cancel. Nothing was changed.',
  nothing_to_skip: 'There is no pending or cancelled Owner recovery whose wait can be skipped. Nothing was changed.',
  too_old: 'The recovery was cancelled more than 7 days ago and cannot be reopened. Start a new one. Nothing was changed.',
  no_recovery: 'There is no open Owner recovery to apply. Nothing was changed.',
  wait_not_over: 'The 24-hour wait is not over. Nothing was changed.',
  password_rejected: 'The new password was refused: it must match twice and meet the password rules. Nothing was changed.',
  cancelled: 'The command was cancelled.',
  not_interactive: 'The command needs an interactive terminal. Nothing was changed.',
  failed: 'Owner recovery failed. No details are shown. If it had begun applying, business access stays blocked and the command can be run again.',
};

export class LostRecoveryError extends Error {
  readonly code: LostRecoveryErrorCode;
  constructor(code: LostRecoveryErrorCode) {
    super(MESSAGES[code]);
    this.name = 'LostRecoveryError';
    this.code = code;
  }
}

/** The operator's terminal: it displays and reads, and every decision is made here. */
export interface LostRecoveryTerminal {
  presentTarget(target: { maskedEmail: string; environment: string; action: LostRecoveryAction }): Promise<void>;
  readOwnerEmail(): Promise<string>;
  /** The typed phrase for the chosen action, read once. */
  readPhrase(expected: string): Promise<string>;
  readIncidentReference(): Promise<string>;
  readNewPassword(): Promise<string>;
  readNewPasswordAgain(): Promise<string>;
  presentOutcome(lines: readonly string[]): Promise<void>;
}

/** The server-internal password write: structurally `PasswordWriter`, which only the server's own account services may import. */
export interface PasswordWritePort {
  writePassword(input: { userId: string; email: string; newPassword: string }): Promise<'written' | 'rejected'>;
}

export interface LostRecoveryDependencies {
  pool: Pool;
  terminal: LostRecoveryTerminal;
  /** Deletes Better Auth sessions: the `createSessionControl` port. */
  sessions: { revokeAllSessions(userId: string): Promise<{ remaining: number }> };
  passwords: PasswordWritePort;
  /** The shared password policy, so a refused password is caught before anything changes. */
  passwordAcceptable(password: string): boolean;
  environment: string;
  /** Overrides the installed Better Auth version; for tests of the version pin. */
  betterAuthVersion?: string;
}

export type LostRecoveryOutcome =
  | { status: 'started'; notBefore: string }
  | { status: 'cancelled' }
  | { status: 'skipped'; reopened: boolean }
  | { status: 'applied' };

interface Owner {
  userId: string;
  email: string;
  name: string;
}

export async function runLostRecovery(action: LostRecoveryAction, deps: LostRecoveryDependencies): Promise<LostRecoveryOutcome> {
  const audit = createSecurityAudit(deps.pool);
  let client: PoolClient;
  try {
    client = await deps.pool.connect();
  } catch {
    throw new LostRecoveryError('failed');
  }

  // As terminal recovery: a connection that dies at a prompt must not raise an
  // unhandled error event; the next query fails and the run ends generically.
  const ignoreConnectionError = (): void => undefined;
  client.on('error', ignoreConnectionError);

  let locked = false;
  let discardConnection = false;
  try {
    const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [OWNER_LOST_RECOVERY_LOCK_KEY]);
    locked = rows[0]?.locked === true;
    if (!locked) throw new LostRecoveryError('in_progress');
    return await runWhileLocked(action, deps, client, audit);
  } catch (error) {
    throw toError(error);
  } finally {
    if (locked) {
      await client.query('SELECT pg_advisory_unlock($1)', [OWNER_LOST_RECOVERY_LOCK_KEY]).catch(() => {
        discardConnection = true;
      });
    }
    client.removeListener('error', ignoreConnectionError);
    client.release(discardConnection);
  }
}

/** Only fixed messages leave: every other cause is dropped, since it may carry a secret. */
function toError(error: unknown): LostRecoveryError {
  if (error instanceof LostRecoveryError) return error;
  if (error instanceof OwnerProvisioningError && (error.code === 'cancelled' || error.code === 'not_interactive')) {
    return new LostRecoveryError(error.code);
  }
  return new LostRecoveryError('failed');
}

function typed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at <= 0 ? '***' : `${email.slice(0, 1)}***${email.slice(at)}`;
}

const PHRASES: Record<LostRecoveryAction, string> = {
  start: START_PHRASE,
  cancel: CANCEL_PHRASE,
  skip: SKIP_PHRASE,
  apply: APPLY_PHRASE,
};

async function runWhileLocked(
  action: LostRecoveryAction,
  deps: LostRecoveryDependencies,
  client: PoolClient,
  audit: SecurityAudit,
): Promise<LostRecoveryOutcome> {
  const store = createLostRecoveryStore(deps.pool, audit);
  const refuse = async (code: LostRecoveryErrorCode, actor: SecurityAuditActor | null): Promise<never> => {
    await store.recordRefusal(actor, code, null);
    throw new LostRecoveryError(code);
  };

  const compatibility = await checkBetterAuthCompatibility(client, deps.betterAuthVersion ?? installedBetterAuthVersion());
  if (compatibility !== 'compatible') return refuse(compatibility, null);
  if (!(await ledgerIsComplete(client))) return refuse('schema_mismatch', null);

  const owner = await singleActiveOwner(client);
  if (owner === null) return refuse('not_eligible', null);
  const actor: SecurityAuditActor = { userId: owner.userId, name: owner.name.slice(0, 200) };

  await deps.terminal.presentTarget({ maskedEmail: maskEmail(owner.email), environment: deps.environment, action });
  if (typed(await deps.terminal.readOwnerEmail()).toLowerCase() !== owner.email) return refuse('not_confirmed', actor);
  if (typed(await deps.terminal.readPhrase(PHRASES[action])) !== PHRASES[action]) return refuse('not_confirmed', actor);

  switch (action) {
    case 'start': {
      const incident = typed(await deps.terminal.readIncidentReference());
      if (!INCIDENT_REFERENCE.test(incident)) return refuse('not_confirmed', actor);
      const started = await store.start(actor, incident);
      if (!started.ok) return refuse(started.error, actor);
      await deps.terminal.presentOutcome([
        'Owner recovery is recorded. Nothing about the account has changed.',
        `It can be applied after ${started.notice.notBefore}, unless the wait is skipped.`,
        'Signed-in devices and the dashboard now warn about it. The Owner can cancel it on the dashboard.',
      ]);
      return { status: 'started', notBefore: started.notice.notBefore };
    }
    case 'cancel': {
      const cancelled = await store.cancel(actor, 'server', null);
      if (!cancelled.ok) return refuse(cancelled.error, actor);
      await deps.terminal.presentOutcome(['The pending Owner recovery was cancelled.']);
      return { status: 'cancelled' };
    }
    case 'skip': {
      const skipped = await store.skipWait(actor);
      if (!skipped.ok) return refuse(skipped.error, actor);
      await deps.terminal.presentOutcome([
        skipped.reopened ? 'The cancelled recovery is open again and its wait is skipped.' : 'The wait is skipped.',
        'Nothing about the account has changed yet. Run the apply action to replace the Owner login.',
      ]);
      return { status: 'skipped', reopened: skipped.reopened };
    }
    case 'apply':
      return apply(deps, client, audit, store, owner, actor);
  }
}

async function apply(
  deps: LostRecoveryDependencies,
  client: PoolClient,
  audit: SecurityAudit,
  store: LostRecoveryStore,
  owner: Owner,
  actor: SecurityAuditActor,
): Promise<LostRecoveryOutcome> {
  const refuse = async (code: LostRecoveryErrorCode): Promise<never> => {
    await store.recordRefusal(actor, code, null);
    throw new LostRecoveryError(code);
  };

  // The password is chosen before anything changes, so a mistake costs nothing.
  const first = await deps.terminal.readNewPassword();
  const second = await deps.terminal.readNewPasswordAgain();
  if (
    typeof first !== 'string' ||
    first.length === 0 ||
    first.length > PASSWORD_MAX_LENGTH ||
    first !== second ||
    !deps.passwordAcceptable(first)
  ) {
    return refuse('password_rejected');
  }

  const claim = await store.claimApply(actor);
  if (claim.kind === 'none') return refuse('no_recovery');
  if (claim.kind === 'not_due') return refuse('wait_not_over');

  try {
    await deps.sessions.revokeAllSessions(owner.userId);
    const written = await deps.passwords.writePassword({ userId: owner.userId, email: owner.email, newPassword: first });
    if (written !== 'written') throw new LostRecoveryError('password_rejected');

    // The lost authenticator and its recovery codes go by the DEC-437 pair of
    // statements, and only when they exist.
    const snapshot = await readFactorSnapshot(client, owner.userId);
    if (snapshot.enabled) {
      await resetOwnerFactor(client, {
        userId: owner.userId,
        fingerprint: snapshot.fingerprint,
        record: async () => {
          await audit.record(
            securityEvent('owner_emergency_mfa_reset', 'success', actor, null, null, {
              incidentReference: claim.incidentReference,
              reason: 'lost_recovery',
            }),
            client,
          );
        },
      });
    } else if (snapshot.factorRows > 0) {
      throw new LostRecoveryError('failed');
    }

    // Nothing may stay signed in: the password write signs everyone out, and this checks it.
    const { remaining } = await deps.sessions.revokeAllSessions(owner.userId);
    if (remaining !== 0) throw new LostRecoveryError('failed');
    await store.finishApply(actor);
  } catch (error) {
    const code = error instanceof FactorResetRefused ? 'factor_changed' : toError(error).code;
    await store.recordFailure(actor, code);
    throw toError(error);
  }

  await deps.terminal.presentOutcome([
    'The Owner password was replaced, every session and device was signed out, and the old authenticator and recovery codes were removed.',
    'Business access stays blocked. Run terminal Owner recovery now, with the new password, to enrol a new authenticator and receive new recovery codes.',
  ]);
  return { status: 'applied' };
}

async function ledgerIsComplete(client: PoolClient): Promise<boolean> {
  const expected = (await loadDromexMigrations()).map((migration) => migration.id);
  const { rows } = await client.query<{ id: string }>(`SELECT id FROM dromex_migration ORDER BY id`);
  return rows.length === expected.length && rows.every((row, index) => row.id === expected[index]);
}

/** The single active Owner, or null for none, several, or a disabled one. */
async function singleActiveOwner(client: PoolClient): Promise<Owner | null> {
  const { rows } = await client.query<{ user_id: string; status: string; email: string; name: string }>(
    `SELECT p.user_id, p.status, u.email, u.name
       FROM dromex_principal p JOIN "user" u ON u.id = p.user_id
      WHERE p.is_owner
      LIMIT 2`,
  );
  if (rows.length !== 1 || rows[0]!.status !== 'active') return null;
  return { userId: rows[0]!.user_id, email: rows[0]!.email, name: rows[0]!.name };
}
