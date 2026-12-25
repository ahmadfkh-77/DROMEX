import type { Pool, PoolClient } from 'pg';

import { recordPasswordUse } from '../accounts/password-use.ts';
import type { Principal } from '../auth/principal.ts';
import { securityEvent, type SecurityAudit, type SecurityAuditActor } from '../auth/security-audit.ts';
import {
  DEVICE_IDLE_EXPIRY_MS,
  decidePresentation,
  deriveNextCredential,
  deviceUsableFor,
  endOf,
  hashDeviceCredential,
  issueFirstCredential,
  parseDeviceCredential,
  repeatCredential,
  stopReasonOf,
  verifyCredentialTag,
  type AccessEnd,
  type DeviceEndReason,
  type DeviceKeys,
  type DeviceState,
  type DeviceStopReason,
} from './device-credential.ts';

/**
 * The device registry (section 26.2, DEC-580, DEC-717): the only DROMEX path
 * into `dromex_device`. It adds the device somebody has just signed in on,
 * lists and removes everybody's devices for the Owner, exchanges a device
 * credential for the next one, and signs a device out.
 *
 * - Every change and its audit event commit together, as account management
 *   does: a registration or a revocation that cannot be audited does not
 *   happen. The one exception is credential reuse: the device is revoked even
 *   when the audit write fails, because a stolen credential must stop working.
 * - Every Owner action re-checks the Owner inside its transaction (DEC-428).
 * - Device times come from the database clock. That is the clock that stamps
 *   `mfa_completed_at`, but not every time a device is compared with:
 *   `credentials_changed_at` and `sessions_revoked_at` are written from the
 *   API process clock, and the freshness of the registering sign-in compares
 *   Better Auth's session time with the API clock too. The API and the
 *   database run side by side, so their skew is expected to be small; a large
 *   skew could let a device registered just before a password change or a
 *   sign-out-everywhere keep working, or refuse one registered just after.
 * - `last_used_at` is set with `GREATEST(last_used_at, clock_timestamp())`:
 *   the statement clock, never the transaction start, so a transaction that
 *   began earlier but took the row lock later never moves it backwards (the
 *   guard trigger refuses that).
 * - Locks are always taken principal first, then device, by every path.
 * - A credential with a bad shape or tag is refused before any database work.
 * - Nothing here logs. Errors carry no credential, hash, or name.
 */

export type DevicePlatform = 'android' | 'windows';
export type DeviceStatus = 'active' | 'revoked' | 'expired' | 'invalidated';
/** `registration_incomplete` is history: it ended devices added through the website, which is no longer possible. */
export type DeviceRevocationReason = 'owner_revoked' | 'credential_reuse' | 'expired' | 'registration_incomplete' | 'signed_out';

/** At most this many usable devices each (DEC-717). */
export const MAX_ACTIVE_DEVICES = { owner: 10, staff: 3 } as const;

/** Whose device it is. Never an address. */
export interface DeviceAccount {
  id: string;
  name: string;
  isOwner: boolean;
}

/** A device that may be used now, and whose it is. */
export interface DeviceHolder {
  deviceId: string;
  account: DeviceAccount;
}

/** What the app says about itself. */
export interface NewDevice {
  name: string;
  platform: DevicePlatform;
  /** The account that signed in on this device before, if any. */
  heldBy: string | null;
  /** Whether the app already holds records. */
  hasRecords: boolean;
}

export type RegisterResult =
  | { ok: true; credential: string; account: DeviceAccount }
  | { ok: false; error: 'not_permitted' | 'device_limit' | 'device_taken' };

export interface DeviceView {
  id: string;
  platform: DevicePlatform;
  name: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  status: DeviceStatus;
  revokedReason: DeviceRevocationReason | null;
  /** Why and when it stopped, or `null` while it works. */
  ended: { reason: DeviceEndReason; at: string | null } | null;
  person: DeviceAccount;
}

export interface DeviceRegistry {
  /**
   * Adds the device a person has just signed in on. `signedInAt` is when their
   * password was checked: a change to the account since then refuses them. The
   * caller has just confirmed their authenticator, so a person the Owner
   * created who was waiting for that becomes active with this device.
   */
  register(signedIn: { userId: string; signedInAt: Date }, device: NewDevice, clientAddress: string | null): Promise<RegisterResult>;
  list(actor: SecurityAuditActor): Promise<{ ok: true; devices: DeviceView[] } | { ok: false; error: 'forbidden' }>;
  revoke(
    actor: SecurityAuditActor,
    deviceId: string,
    clientAddress: string | null,
  ): Promise<{ ok: true; device: DeviceView } | { ok: false; error: 'forbidden' | 'not_found' | 'not_active' }>;
  /**
   * Exchanges a device credential for the next one, or refuses. The reason is
   * given only for a credential this server made for this device; anything
   * else gets `null`. Throws only on a fault.
   */
  present(
    credential: string,
    clientAddress: string | null,
  ): Promise<{ ok: true; credential: string; isOwner: boolean } | { ok: false; reason: DeviceStopReason | null }>;
  /** Whose usable device this credential is, or `null`. Changes nothing and exchanges nothing. Throws only on a fault. */
  holder(credential: string): Promise<DeviceHolder | null>;
  /** Ends the device with its own credential. True also when it had already ended. Throws only on a fault. */
  signOut(credential: string, clientAddress: string | null): Promise<boolean>;
  /** Records an Owner's refused removal. */
  recordRefusal(actor: SecurityAuditActor, reason: string, clientAddress: string | null, deviceId: string | null): Promise<void>;
}

export interface DeviceRegistryDependencies {
  pool: Pool;
  audit: SecurityAudit;
  keys: DeviceKeys;
  /** The staff switch. */
  staffAllowed: boolean;
}

interface PrincipalRow {
  user_id: string;
  user_name: string;
  status: Principal['status'];
  is_owner: boolean;
  mfa_completed_at: Date | null;
  credentials_changed_at: Date | null;
  sessions_revoked_at: Date | null;
}

interface DeviceRow {
  id: string;
  user_id: string;
  platform: DevicePlatform;
  name: string;
  credential_generation: string;
  current_credential_hash: Buffer;
  previous_credential_hash: Buffer | null;
  created_at: Date;
  confirmed_at: Date | null;
  last_used_at: Date;
  rotated_at: Date | null;
  revoked_at: Date | null;
  revoked_reason: DeviceRevocationReason | null;
  db_now: Date;
}

const PRINCIPAL = `SELECT p.user_id, u.name AS user_name, p.status, p.is_owner, p.mfa_completed_at, p.credentials_changed_at, p.sessions_revoked_at
                     FROM dromex_principal p JOIN "user" u ON u.id = p.user_id`;
const ONE_PRINCIPAL = `${PRINCIPAL} WHERE p.user_id = $1`;
const DEVICE_COLUMNS = `id::text AS id, user_id, platform, name, credential_generation::text AS credential_generation,
                        current_credential_hash, previous_credential_hash, created_at, confirmed_at, last_used_at, rotated_at, revoked_at,
                        revoked_reason, clock_timestamp() AS db_now`;
const DATABASE_ID = /^[1-9][0-9]{0,17}$/;

/**
 * Everything that ever signed all devices of somebody out, from the histories
 * that keep it: a new password, a new authenticator, a deactivation, something
 * taken away, and "Sign out everywhere". Of one account, or of all with `null`.
 * A reset authenticator also sets a password: that is the same moment, not a second one.
 */
const ACCESS_ENDS = `
  SELECT user_id, reason, at FROM (
    SELECT user_id, 'password_changed' AS reason, changed_at AS at
      FROM dromex_person_password_change WHERE kind IN ('reset', 'reactivated', 'own')
    UNION ALL
    SELECT user_id, 'authenticator_replaced', changed_at FROM dromex_person_authenticator_reset
    UNION ALL
    SELECT user_id, 'deactivated', changed_at FROM dromex_account_status_change WHERE action = 'disabled'
    UNION ALL
    SELECT user_id, 'permissions_changed', changed_at FROM dromex_person_permission_change
     WHERE NOT permissions_before <@ permissions_after OR (all_projects_before AND NOT all_projects_after)
    UNION ALL
    SELECT user_id, 'signed_out_everywhere', changed_at FROM dromex_person_sign_out
    UNION ALL
    SELECT user_id, 'authenticator_replaced', ended_at FROM dromex_owner_recovery WHERE step = 'completed'
    UNION ALL
    SELECT user_id, 'authenticator_replaced', ended_at FROM dromex_terminal_recovery
     WHERE state = 'completed' AND path IN ('replacement', 'reset')
    UNION ALL
    SELECT user_id, 'password_changed', applied_at FROM dromex_lost_recovery WHERE state = 'applied'
  ) ends
   WHERE $1::text IS NULL OR user_id = $1`;

interface AccessEndRow extends AccessEnd {
  user_id: string;
}

async function accessEndsOf(db: Pool | PoolClient, userId: string | null): Promise<Map<string, AccessEnd[]>> {
  const { rows } = await db.query<AccessEndRow>(ACCESS_ENDS, [userId]);
  const people = new Map<string, AccessEnd[]>();
  for (const { user_id, reason, at } of rows) people.set(user_id, [...(people.get(user_id) ?? []), { reason, at }]);
  return people;
}

function principalOf(row: PrincipalRow | undefined) {
  if (row === undefined) return null;
  return {
    userId: row.user_id,
    name: row.user_name,
    status: row.status,
    isOwner: row.is_owner === true,
    mfaCompletedAt: row.mfa_completed_at instanceof Date ? row.mfa_completed_at : null,
    credentialsChangedAt: row.credentials_changed_at instanceof Date ? row.credentials_changed_at : null,
    sessionsRevokedAt: row.sessions_revoked_at instanceof Date ? row.sessions_revoked_at : null,
  };
}

type DevicePrincipal = NonNullable<ReturnType<typeof principalOf>>;

function accountOf(principal: DevicePrincipal): DeviceAccount {
  return { id: principal.userId, name: principal.name, isOwner: principal.isOwner };
}

function actorOf(principal: DevicePrincipal): SecurityAuditActor {
  return { userId: principal.userId, name: principal.name };
}

function isActiveOwner(principal: DevicePrincipal | null): principal is DevicePrincipal {
  return principal !== null && principal.status === 'active' && principal.isOwner && principal.mfaCompletedAt !== null;
}

function stateOf(row: DeviceRow): DeviceState {
  return {
    id: row.id,
    userId: row.user_id,
    generation: Number(row.credential_generation),
    currentHash: row.current_credential_hash,
    previousHash: row.previous_credential_hash,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    lastUsedAt: row.last_used_at,
    rotatedAt: row.rotated_at,
    revokedAt: row.revoked_at,
  };
}

const expiryOf = (row: DeviceRow) => new Date(row.last_used_at.getTime() + DEVICE_IDLE_EXPIRY_MS);

function statusOf(row: DeviceRow, principal: DevicePrincipal, staffAllowed: boolean): DeviceStatus {
  if (row.revoked_at !== null) return 'revoked';
  if (row.db_now.getTime() > expiryOf(row).getTime()) return 'expired';
  return deviceUsableFor(principal, stateOf(row), staffAllowed) ? 'active' : 'invalidated';
}

function viewOf(row: DeviceRow, principal: DevicePrincipal, staffAllowed: boolean, ends: readonly AccessEnd[]): DeviceView {
  const expiresAt = expiryOf(row);
  const status = statusOf(row, principal, staffAllowed);
  const ended =
    status === 'active'
      ? null
      : endOf(principal, { ...stateOf(row), revokedReason: row.revoked_reason, unusedSince: status === 'expired' ? expiresAt : null }, ends);
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at.toISOString(),
    expiresAt: expiresAt.toISOString(),
    status,
    revokedReason: row.revoked_reason,
    ended: ended === null ? null : { reason: ended.reason, at: ended.at?.toISOString() ?? null },
    person: accountOf(principal),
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

export function createDeviceRegistry({ pool, audit, keys, staffAllowed }: DeviceRegistryDependencies): DeviceRegistry {
  if (typeof audit?.record !== 'function') throw new Error('The device registry requires the security audit.');
  if (!Array.isArray(keys?.next) || keys.next.length === 0 || keys.next.length !== keys.tag?.length) {
    throw new Error('The device registry requires aligned server keys.');
  }

  async function principalFor(db: Pool | PoolClient, userId: string, lock: 'FOR UPDATE' | 'FOR SHARE' | null) {
    const { rows } = await db.query<PrincipalRow>(lock === null ? ONE_PRINCIPAL : `${ONE_PRINCIPAL} ${lock} OF p`, [userId]);
    return principalOf(rows[0]);
  }

  /**
   * The device a genuine credential names, locked, with its person: principal
   * first, then device, as every other path locks them. Whose device it is
   * never changes (the guard trigger), so reading that before the lock is safe.
   */
  async function lockDevice(client: PoolClient, deviceId: string) {
    const { rows: holders } = await client.query<{ user_id: string }>(`SELECT user_id FROM dromex_device WHERE id = $1`, [deviceId]);
    if (holders[0] === undefined) return null;
    const principal = await principalFor(client, holders[0].user_id, 'FOR SHARE');
    const { rows } = await client.query<DeviceRow>(`SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE id = $1 FOR UPDATE`, [deviceId]);
    return rows[0] === undefined ? null : { principal, row: rows[0] };
  }

  async function isCreatedPerson(client: PoolClient, userId: string): Promise<boolean> {
    const { rowCount } = await client.query(`SELECT 1 FROM dromex_person WHERE user_id = $1 AND completed_at IS NOT NULL`, [userId]);
    return rowCount === 1;
  }

  async function revokeWithin(
    client: PoolClient,
    actor: SecurityAuditActor | null,
    row: DeviceRow,
    reason: DeviceRevocationReason,
    clientAddress: string | null,
  ): Promise<DeviceRow> {
    const { rows } = await client.query<DeviceRow>(
      `UPDATE dromex_device SET revoked_at = clock_timestamp(), revoked_reason = $2
        WHERE id = $1 AND revoked_at IS NULL
        RETURNING ${DEVICE_COLUMNS}`,
      [row.id, reason],
    );
    const updated = rows[0];
    if (updated === undefined) throw new Error('A device revocation was not applied.');
    await audit.record(
      reason === 'credential_reuse'
        ? securityEvent('device_credential_reused', 'failure', null, null, clientAddress, { targetUserId: row.user_id, deviceId: row.id })
        : securityEvent('device_revoked', 'success', actor, null, clientAddress, { reason, targetUserId: row.user_id, deviceId: row.id }),
      client,
    );
    return updated;
  }

  return {
    async register({ userId, signedInAt }, device, clientAddress) {
      return settle(pool, async (client): Promise<RegisterResult> => {
        const found = await principalFor(client, userId, 'FOR UPDATE');
        // Somebody the Owner created, whose authenticator was confirmed just now, is judged as they are about to be.
        const waiting = found?.status === 'pending' && (await isCreatedPerson(client, userId));
        const principal: DevicePrincipal | null = found !== null && waiting ? { ...found, status: 'active', mfaCompletedAt: signedInAt } : found;
        if (principal === null || !deviceUsableFor(principal, { createdAt: signedInAt }, staffAllowed)) {
          return { ok: false, error: 'not_permitted' };
        }
        const refuse = async (error: 'device_limit' | 'device_taken'): Promise<RegisterResult> => {
          await audit.record(
            securityEvent('device_registration_refused', 'failure', actorOf(principal), null, clientAddress, { reason: error, targetUserId: userId }),
            client,
          );
          return { ok: false, error };
        };

        // Choice S4 (section 28.3): a device belongs to the first person who
        // signs in on it, and one that already held records before that is the
        // Owner's. The app says so about itself, so this keeps honest apps
        // apart, not a forged one: a forged app has no records to show anybody.
        if (device.heldBy !== null ? device.heldBy !== userId : device.hasRecords && !principal.isOwner) return refuse('device_taken');

        // Only devices that still work count: a new password ends the others.
        const { rows: held } = await client.query<DeviceRow>(`SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE user_id = $1 AND revoked_at IS NULL`, [
          userId,
        ]);
        // Judged as the person was before: until now, somebody waiting had none that worked.
        const working = held.filter((row) => statusOf(row, found!, staffAllowed) === 'active').length;
        if (working >= (principal.isOwner ? MAX_ACTIVE_DEVICES.owner : MAX_ACTIVE_DEVICES.staff)) return refuse('device_limit');

        if (waiting) {
          await client.query(
            `UPDATE dromex_principal SET status = 'active', mfa_completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1`,
            [userId],
          );
        }
        const { rows: reserved } = await client.query<{ id: string }>(
          `SELECT nextval(pg_get_serial_sequence('dromex_device', 'id'))::text AS id`,
          [],
        );
        const deviceId = reserved[0]!.id;
        const credential = issueFirstCredential(deviceId, keys);
        await client.query(
          `INSERT INTO dromex_device (id, user_id, platform, name, credential_generation, current_credential_hash)
           OVERRIDING SYSTEM VALUE
           VALUES ($1, $2, $3, $4, 1, $5)`,
          [deviceId, userId, device.platform, device.name, hashDeviceCredential(credential)],
        );
        await recordPasswordUse(client, userId, deviceId, waiting);
        const actor = actorOf(principal);
        if (waiting) await audit.record(securityEvent('person_set_up', 'success', actor, null, clientAddress, { targetUserId: userId, deviceId }), client);
        await audit.record(securityEvent('device_registered', 'success', actor, null, clientAddress, { deviceId }), client);
        return { ok: true, credential, account: accountOf(principal) };
      });
    },

    async list(actor) {
      if (!isActiveOwner(await principalFor(pool, actor.userId, null))) return { ok: false, error: 'forbidden' };
      const { rows: principals } = await pool.query<PrincipalRow>(PRINCIPAL, []);
      const people = new Map(principals.map((row) => [row.user_id, principalOf(row)!]));
      const { rows } = await pool.query<DeviceRow>(`SELECT ${DEVICE_COLUMNS} FROM dromex_device ORDER BY created_at DESC, id DESC`, []);
      const ends = await accessEndsOf(pool, null);
      return {
        ok: true,
        devices: rows.flatMap((row) => {
          // A person added between the two reads: their device shows the next time.
          const person = people.get(row.user_id);
          return person === undefined ? [] : [viewOf(row, person, staffAllowed, ends.get(row.user_id) ?? [])];
        }),
      };
    },

    async revoke(actor, deviceId, clientAddress) {
      if (!DATABASE_ID.test(deviceId)) return { ok: false, error: 'not_found' };
      return settle(pool, async (client) => {
        const owner = await principalFor(client, actor.userId, 'FOR UPDATE');
        if (!isActiveOwner(owner)) throw new Outcome({ ok: false as const, error: 'forbidden' as const });
        const { rows } = await client.query<DeviceRow>(`SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE id = $1 FOR UPDATE`, [deviceId]);
        const row = rows[0];
        // For showing only, so read without a lock: locking a second person here could meet another path half way.
        const person = row === undefined || row.user_id === owner.userId ? owner : await principalFor(client, row.user_id, null);
        if (row === undefined || person === null) throw new Outcome({ ok: false as const, error: 'not_found' as const });
        if (row.revoked_at !== null) throw new Outcome({ ok: false as const, error: 'not_active' as const });
        const updated = await revokeWithin(client, actor, row, 'owner_revoked', clientAddress);
        const ends = await accessEndsOf(client, person.userId);
        return { ok: true as const, device: viewOf(updated, person, staffAllowed, ends.get(person.userId) ?? []) };
      });
    },

    async present(credential, clientAddress) {
      const parsed = parseDeviceCredential(credential);
      // Shape and tag first: a forged credential costs no database work and can
      // never revoke anyone's device.
      if (parsed === null || !verifyCredentialTag(parsed, keys)) return { ok: false, reason: null };

      let reused: DeviceRow | null = null;
      try {
        return await settle(pool, async (client) => {
          const found = await lockDevice(client, parsed.deviceId);
          if (found === null) throw new Outcome({ ok: false as const, reason: null });
          const { principal, row } = found;
          const state = stateOf(row);
          const stopped = (revokedReason: DeviceRevocationReason | null) => ({
            ok: false as const,
            reason: stopReasonOf(principal, { ...state, revokedReason }),
          });
          const decision = decidePresentation(state, parsed, row.db_now.getTime());

          if (decision.kind === 'refuse') throw new Outcome(stopped(row.revoked_reason));
          if (decision.kind === 'expired') {
            await revokeWithin(client, null, row, 'expired', clientAddress);
            return stopped('expired');
          }
          if (decision.kind === 'reuse') {
            reused = row;
            await revokeWithin(client, null, row, 'credential_reuse', clientAddress);
            reused = null;
            return stopped('credential_reuse');
          }

          if (principal === null || !deviceUsableFor(principal, state, staffAllowed)) throw new Outcome(stopped(null));

          const next = decision.kind === 'rotate' ? deriveNextCredential(parsed, keys, 0) : repeatCredential(parsed, state, keys);
          if (next === null) throw new Outcome(stopped(null));

          const { rows: used } =
            decision.kind === 'rotate'
              ? await client.query<{ last_used_at: Date }>(
                  `UPDATE dromex_device
                      SET credential_generation = credential_generation + 1,
                          previous_credential_hash = current_credential_hash,
                          current_credential_hash = $2,
                          rotated_at = clock_timestamp(),
                          last_used_at = GREATEST(last_used_at, clock_timestamp())
                    WHERE id = $1 AND revoked_at IS NULL AND credential_generation = $3
                    RETURNING last_used_at`,
                  [row.id, hashDeviceCredential(next), row.credential_generation],
                )
              : await client.query<{ last_used_at: Date }>(
                  `UPDATE dromex_device SET last_used_at = GREATEST(last_used_at, clock_timestamp())
                    WHERE id = $1 AND revoked_at IS NULL RETURNING last_used_at`,
                  [row.id],
                );
          if (used[0] === undefined) throw new Error('A device credential exchange was not applied.');
          return { ok: true as const, credential: next, isOwner: principal.isOwner };
        });
      } catch (cause) {
        // Reuse must revoke even when its audit write failed: revoke alone, then report the fault.
        const pending = reused as DeviceRow | null;
        if (pending !== null) {
          await pool
            .query(
              `UPDATE dromex_device SET revoked_at = clock_timestamp(), revoked_reason = 'credential_reuse'
                WHERE id = $1 AND revoked_at IS NULL`,
              [pending.id],
            )
            .catch(() => undefined);
        }
        throw cause;
      }
    },

    async holder(credential) {
      const parsed = parseDeviceCredential(credential);
      if (parsed === null || !verifyCredentialTag(parsed, keys)) return null;
      const { rows } = await pool.query<DeviceRow>(`SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE id = $1`, [parsed.deviceId]);
      const row = rows[0];
      if (row === undefined) return null;
      const state = stateOf(row);
      const { kind } = decidePresentation(state, parsed, row.db_now.getTime());
      if (kind !== 'rotate' && kind !== 'repeat') return null;
      const principal = await principalFor(pool, row.user_id, null);
      if (principal === null || !deviceUsableFor(principal, state, staffAllowed)) return null;
      return { deviceId: row.id, account: accountOf(principal) };
    },

    async signOut(credential, clientAddress) {
      const parsed = parseDeviceCredential(credential);
      if (parsed === null || !verifyCredentialTag(parsed, keys)) return false;
      return settle(pool, async (client) => {
        const found = await lockDevice(client, parsed.deviceId);
        if (found === null) return false;
        const { principal, row } = found;
        if (row.revoked_at !== null) return true;
        const decision = decidePresentation(stateOf(row), parsed, row.db_now.getTime());
        // A credential replaced long ago, or one newer than a restored database holds, is not this device's to end it with.
        if (decision.kind === 'refuse') return false;
        const actor = principal === null ? null : actorOf(principal);
        if (decision.kind === 'reuse') await revokeWithin(client, null, row, 'credential_reuse', clientAddress);
        else if (decision.kind === 'expired') await revokeWithin(client, null, row, 'expired', clientAddress);
        else await revokeWithin(client, actor, row, 'signed_out', clientAddress);
        return decision.kind !== 'reuse';
      });
    },

    async recordRefusal(actor, reason, clientAddress, deviceId) {
      await audit.record(
        securityEvent('device_revocation_refused', 'failure', actor, null, clientAddress, { reason, deviceId: deviceId !== null && DATABASE_ID.test(deviceId) ? deviceId : null }),
      );
    },
  };
}
