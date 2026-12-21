import type { Pool, PoolClient } from 'pg';

import type { Principal } from '../auth/principal.ts';
import { securityEvent, type SecurityAudit, type SecurityAuditActor } from '../auth/security-audit.ts';
import {
  DEVICE_IDLE_EXPIRY_MS,
  decidePresentation,
  deriveNextCredential,
  deviceUsableFor,
  hashDeviceCredential,
  issueFirstCredential,
  parseDeviceCredential,
  repeatCredential,
  verifyCredentialTag,
  type DeviceKeys,
  type DeviceState,
} from './device-credential.ts';

/**
 * The device registry (section 26.2, DEC-580, DEC-709): the only DROMEX path
 * into `dromex_device`. It registers the Owner's devices, lists and revokes
 * them for the Owner, and exchanges a device credential for the next one.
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
export type DeviceRevocationReason = 'owner_revoked' | 'credential_reuse' | 'expired' | 'registration_incomplete';

/** At most this many usable devices per Owner. The Owner uses a phone and a Windows program. */
export const MAX_ACTIVE_DEVICES = 10;

export interface DeviceView {
  id: string;
  platform: DevicePlatform;
  name: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  status: DeviceStatus;
  revokedReason: DeviceRevocationReason | null;
}

export interface DeviceRegistry {
  register(
    actor: SecurityAuditActor,
    input: { name: string; platform: DevicePlatform },
    clientAddress: string | null,
  ): Promise<{ ok: true; deviceId: string; credential: string; expiresAt: Date } | { ok: false; error: 'forbidden' | 'device_limit' }>;
  /** Revokes a device whose registration could not be completed. */
  abandonRegistration(actor: SecurityAuditActor, deviceId: string, clientAddress: string | null): Promise<void>;
  list(actor: SecurityAuditActor): Promise<{ ok: true; devices: DeviceView[] } | { ok: false; error: 'forbidden' }>;
  revoke(
    actor: SecurityAuditActor,
    deviceId: string,
    clientAddress: string | null,
  ): Promise<{ ok: true; device: DeviceView } | { ok: false; error: 'forbidden' | 'not_found' | 'not_active' }>;
  /** Exchanges a device credential for the next one, or refuses. Throws only on a fault. */
  present(credential: string, clientAddress: string | null): Promise<{ ok: true; credential: string; expiresAt: Date } | { ok: false }>;
  recordRefusal(
    actor: SecurityAuditActor,
    type: 'device_registration_refused' | 'device_revocation_refused',
    reason: string,
    clientAddress: string | null,
    deviceId: string | null,
  ): Promise<void>;
}

export interface DeviceRegistryDependencies {
  pool: Pool;
  audit: SecurityAudit;
  keys: DeviceKeys;
}

interface PrincipalRow {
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
  last_used_at: Date;
  rotated_at: Date | null;
  revoked_at: Date | null;
  revoked_reason: DeviceRevocationReason | null;
  db_now: Date;
}

const PRINCIPAL = `SELECT status, is_owner, mfa_completed_at, credentials_changed_at, sessions_revoked_at
                     FROM dromex_principal WHERE user_id = $1`;
const DEVICE_COLUMNS = `id::text AS id, user_id, platform, name, credential_generation::text AS credential_generation,
                        current_credential_hash, previous_credential_hash, created_at, last_used_at, rotated_at, revoked_at,
                        revoked_reason, clock_timestamp() AS db_now`;
const DATABASE_ID = /^[1-9][0-9]{0,17}$/;

function principalOf(row: PrincipalRow | undefined) {
  if (row === undefined) return null;
  return {
    status: row.status,
    isOwner: row.is_owner === true,
    mfaCompletedAt: row.mfa_completed_at instanceof Date ? row.mfa_completed_at : null,
    credentialsChangedAt: row.credentials_changed_at instanceof Date ? row.credentials_changed_at : null,
    sessionsRevokedAt: row.sessions_revoked_at instanceof Date ? row.sessions_revoked_at : null,
  };
}

function isActiveOwner(principal: ReturnType<typeof principalOf>): boolean {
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
    lastUsedAt: row.last_used_at,
    rotatedAt: row.rotated_at,
    revokedAt: row.revoked_at,
  };
}

function viewOf(row: DeviceRow, principal: ReturnType<typeof principalOf>): DeviceView {
  const expiresAt = new Date(row.last_used_at.getTime() + DEVICE_IDLE_EXPIRY_MS);
  let status: DeviceStatus = 'active';
  if (row.revoked_at !== null) status = 'revoked';
  else if (row.db_now.getTime() > expiresAt.getTime()) status = 'expired';
  else if (!deviceUsableFor(principal, { createdAt: row.created_at })) status = 'invalidated';
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at.toISOString(),
    expiresAt: expiresAt.toISOString(),
    status,
    revokedReason: row.revoked_reason,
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

export function createDeviceRegistry({ pool, audit, keys }: DeviceRegistryDependencies): DeviceRegistry {
  if (typeof audit?.record !== 'function') throw new Error('The device registry requires the security audit.');
  if (!Array.isArray(keys?.next) || keys.next.length === 0 || keys.next.length !== keys.tag?.length) {
    throw new Error('The device registry requires aligned server keys.');
  }

  async function lockOwner(client: PoolClient, userId: string) {
    const { rows } = await client.query<PrincipalRow>(`${PRINCIPAL} FOR UPDATE`, [userId]);
    return principalOf(rows[0]);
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
    async register(actor, input, clientAddress) {
      return settle(pool, async (client) => {
        const principal = await lockOwner(client, actor.userId);
        if (!isActiveOwner(principal)) throw new Outcome({ ok: false as const, error: 'forbidden' as const });

        const { rows: counted } = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM dromex_device
            WHERE user_id = $1 AND revoked_at IS NULL
              AND last_used_at >= CURRENT_TIMESTAMP - make_interval(secs => $2)`,
          [actor.userId, DEVICE_IDLE_EXPIRY_MS / 1000],
        );
        if (counted[0]!.n >= MAX_ACTIVE_DEVICES) {
          await audit.record(
            securityEvent('device_registration_refused', 'failure', actor, null, clientAddress, { reason: 'device_limit' }),
            client,
          );
          return { ok: false as const, error: 'device_limit' as const };
        }

        const { rows: reserved } = await client.query<{ id: string }>(
          `SELECT nextval(pg_get_serial_sequence('dromex_device', 'id'))::text AS id`,
          [],
        );
        const deviceId = reserved[0]!.id;
        const credential = issueFirstCredential(deviceId, keys);
        const { rows: inserted } = await client.query<{ last_used_at: Date }>(
          `INSERT INTO dromex_device (id, user_id, platform, name, credential_generation, current_credential_hash)
           OVERRIDING SYSTEM VALUE
           VALUES ($1, $2, $3, $4, 1, $5)
           RETURNING last_used_at`,
          [deviceId, actor.userId, input.platform, input.name, hashDeviceCredential(credential)],
        );
        await audit.record(securityEvent('device_registered', 'success', actor, null, clientAddress, { deviceId }), client);
        return {
          ok: true as const,
          deviceId,
          credential,
          expiresAt: new Date(inserted[0]!.last_used_at.getTime() + DEVICE_IDLE_EXPIRY_MS),
        };
      });
    },

    async abandonRegistration(actor, deviceId, clientAddress) {
      if (!DATABASE_ID.test(deviceId)) return;
      await settle(pool, async (client) => {
        await lockOwner(client, actor.userId);
        const { rows } = await client.query<DeviceRow>(
          `SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE id = $1 AND user_id = $2 FOR UPDATE`,
          [deviceId, actor.userId],
        );
        const row = rows[0];
        if (row === undefined || row.revoked_at !== null) return;
        await revokeWithin(client, actor, row, 'registration_incomplete', clientAddress);
      });
    },

    async list(actor) {
      const { rows: principals } = await pool.query<PrincipalRow>(PRINCIPAL, [actor.userId]);
      const principal = principalOf(principals[0]);
      if (!isActiveOwner(principal)) return { ok: false, error: 'forbidden' };
      const { rows } = await pool.query<DeviceRow>(
        `SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
        [actor.userId],
      );
      return { ok: true, devices: rows.map((row) => viewOf(row, principal)) };
    },

    async revoke(actor, deviceId, clientAddress) {
      if (!DATABASE_ID.test(deviceId)) return { ok: false, error: 'not_found' };
      return settle(pool, async (client) => {
        const principal = await lockOwner(client, actor.userId);
        if (!isActiveOwner(principal)) throw new Outcome({ ok: false as const, error: 'forbidden' as const });
        const { rows } = await client.query<DeviceRow>(
          `SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE id = $1 AND user_id = $2 FOR UPDATE`,
          [deviceId, actor.userId],
        );
        const row = rows[0];
        if (row === undefined) throw new Outcome({ ok: false as const, error: 'not_found' as const });
        if (row.revoked_at !== null) throw new Outcome({ ok: false as const, error: 'not_active' as const });
        const updated = await revokeWithin(client, actor, row, 'owner_revoked', clientAddress);
        return { ok: true as const, device: viewOf(updated, principal) };
      });
    },

    async present(credential, clientAddress) {
      const parsed = parseDeviceCredential(credential);
      // Shape and tag first: a forged credential costs no database work and can
      // never revoke anyone's device.
      if (parsed === null || !verifyCredentialTag(parsed, keys)) return { ok: false };

      let reused: DeviceRow | null = null;
      try {
        return await settle(pool, async (client) => {
          // Principal first, then device, as every other path locks them. The
          // owner of a device never changes (the guard trigger), so reading it
          // before the lock is safe.
          const { rows: owners } = await client.query<{ user_id: string }>(`SELECT user_id FROM dromex_device WHERE id = $1`, [
            parsed.deviceId,
          ]);
          if (owners[0] === undefined) throw new Outcome({ ok: false as const });
          const { rows: principals } = await client.query<PrincipalRow>(`${PRINCIPAL} FOR SHARE`, [owners[0].user_id]);
          const { rows } = await client.query<DeviceRow>(`SELECT ${DEVICE_COLUMNS} FROM dromex_device WHERE id = $1 FOR UPDATE`, [
            parsed.deviceId,
          ]);
          const row = rows[0];
          if (row === undefined) throw new Outcome({ ok: false as const });
          const state = stateOf(row);
          const decision = decidePresentation(state, parsed, row.db_now.getTime());

          if (decision.kind === 'refuse') throw new Outcome({ ok: false as const });
          if (decision.kind === 'expired') {
            await revokeWithin(client, null, row, 'expired', clientAddress);
            return { ok: false as const };
          }
          if (decision.kind === 'reuse') {
            reused = row;
            await revokeWithin(client, null, row, 'credential_reuse', clientAddress);
            reused = null;
            return { ok: false as const };
          }

          if (!deviceUsableFor(principalOf(principals[0]), state)) throw new Outcome({ ok: false as const });

          const next = decision.kind === 'rotate' ? deriveNextCredential(parsed, keys, 0) : repeatCredential(parsed, state, keys);
          if (next === null) throw new Outcome({ ok: false as const });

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
          return { ok: true as const, credential: next, expiresAt: new Date(used[0].last_used_at.getTime() + DEVICE_IDLE_EXPIRY_MS) };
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

    async recordRefusal(actor, type, reason, clientAddress, deviceId) {
      await audit.record(
        securityEvent(type, 'failure', actor, null, clientAddress, { reason, deviceId: deviceId !== null && DATABASE_ID.test(deviceId) ? deviceId : null }),
      );
    },
  };
}
