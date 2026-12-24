import type { Pool, PoolClient } from 'pg';

import type { AuthSettings } from '../auth/config.ts';
import type { PasswordAttemptLimiter } from '../auth/password-attempts.ts';
import type { PasswordPolicyReason } from '../auth/password-policy.ts';
import { securityEvent, type SecurityAudit } from '../auth/security-audit.ts';
import type { TotpReplayGuard } from '../auth/totp-replay.ts';
import type { DeviceIdentityPort } from '../devices/device-identity.ts';
import type { DeviceHolder, DeviceRegistry } from '../devices/device-registry.ts';
import { createResetIdentity, type ResetIdentityPort } from '../password-reset/reset-identity.ts';
import { checkTypedPassword } from './person-input.ts';
import type { PersonLock } from './person-lock.ts';
import { endPersonAccess, recordPassword } from './person-records.ts';

/**
 * A person changes their own password on a device they are signed in on
 * (DEC-573 (3), DEC-717, section 28.4).
 *
 * - The device's own credential says who is asking; it is checked, not
 *   exchanged. The present password and a new code are needed as well, so an
 *   unlocked phone left on a table is not enough.
 * - Tries count with the device sign-ins of the same name.
 * - Every other device must sign in again. This one stays, because the
 *   password and a code were given on it just now.
 * - The Owner's password is not changed here (section 28.4).
 *
 * An interruption fails closed: the access of every device is ended before the
 * password is saved, and this device's is confirmed only afterwards. Then the
 * person signs in again, with whichever of the two passwords was saved.
 */

export type OwnPasswordResult =
  | { ok: true }
  /** `unauthorized`: this device may no longer be used. The app asks why with its next check-in. */
  | { ok: false; error: 'unauthorized' | 'owner_not_here' | 'invalid_credentials' | 'invalid_code' | 'busy' }
  | { ok: false; error: 'new_password_refused'; reason: PasswordPolicyReason | 'same_password' }
  | { ok: false; error: 'too_many_requests'; retryAfterSeconds: number };

export interface OwnPassword {
  /** `place`: the client's network address. */
  change(input: { credential: string; password: string; newPassword: string; code: string }, place: string): Promise<OwnPasswordResult>;
}

export interface OwnPasswordDependencies {
  pool: Pool;
  settings: AuthSettings;
  audit: Pick<SecurityAudit, 'record'>;
  lock: PersonLock;
  devices: Pick<DeviceRegistry, 'holder'>;
  identity: Pick<DeviceIdentityPort, 'checkPassword' | 'checkCode'>;
  replay: TotpReplayGuard;
  /** The device sign-in's own count, by name. */
  attempts: PasswordAttemptLimiter;
  /** Test seam: production builds it from the settings. */
  passwords?: ResetIdentityPort;
}

const AUDITABLE_ADDRESS = /^[0-9A-Fa-f:.]{1,45}$/;
const WAIT_MS = 3_000;
/** As long as Better Auth locks the authenticator (createTwoFactorPlugin). */
const LOCKED_SECONDS = 900;

async function transaction(client: PoolClient, work: () => Promise<void>): Promise<void> {
  await client.query('BEGIN');
  try {
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export function createOwnPassword(deps: OwnPasswordDependencies): OwnPassword {
  const { pool, audit, lock, devices, identity, replay, attempts } = deps;
  const passwords = deps.passwords ?? createResetIdentity(deps.settings, pool);

  function event(type: 'person_own_password_changed' | 'person_own_password_refused', holder: DeviceHolder, place: string, reason: string | null) {
    const { id, name } = holder.account;
    return securityEvent(
      type,
      type === 'person_own_password_changed' ? 'success' : 'failure',
      { userId: id, name },
      null,
      AUDITABLE_ADDRESS.test(place) ? place : null,
      { reason, targetUserId: id, deviceId: holder.deviceId },
    );
  }

  async function save(client: PoolClient, holder: DeviceHolder, address: string, newPassword: string, place: string): Promise<void> {
    const userId = holder.account.id;
    await transaction(client, () => endPersonAccess(client, userId));
    const outcome = await passwords.writePassword({ userId, email: address, newPassword });
    if (outcome !== 'written') throw new Error('Better Auth refused a password the policy accepted.');
    await transaction(client, async () => {
      await endPersonAccess(client, userId, { password: true });
      // Exactly as late as the change that stops every other device. A device
      // the Owner removed meanwhile stays removed.
      await client.query(
        `UPDATE dromex_device d
            SET confirmed_at = GREATEST(COALESCE(d.confirmed_at, d.created_at), p.credentials_changed_at, p.sessions_revoked_at)
           FROM dromex_principal p
          WHERE d.id = $1 AND d.user_id = $2 AND d.revoked_at IS NULL AND p.user_id = d.user_id`,
        [holder.deviceId, userId],
      );
      await recordPassword(client, userId, 'own', userId);
      await audit.record(event('person_own_password_changed', holder, place, null), client);
    });
  }

  return {
    async change({ credential, password, newPassword, code }, place) {
      const asking = await devices.holder(credential);
      if (asking === null) return { ok: false, error: 'unauthorized' };
      if (asking.account.isOwner) return { ok: false, error: 'owner_not_here' };
      const refused = checkTypedPassword(newPassword) ?? (newPassword === password ? 'same_password' : null);
      if (refused !== null) return { ok: false, error: 'new_password_refused', reason: refused };

      const { rows } = await pool.query<{ email: string }>(`SELECT email FROM "user" WHERE id = $1`, [asking.account.id]);
      const address = rows[0]!.email;
      const reserved = await attempts.reserve(address);
      if (!reserved.allowed) return { ok: false, error: 'too_many_requests', retryAfterSeconds: reserved.retryAfterSeconds };

      const changed = await lock(async (client): Promise<OwnPasswordResult> => {
        // Again, now that nobody else can change this person.
        const holder = await devices.holder(credential);
        if (holder === null) return { ok: false, error: 'unauthorized' };
        const refuse = async (reason: string, result: OwnPasswordResult): Promise<OwnPasswordResult> => {
          await audit.record(event('person_own_password_refused', holder, place, reason));
          return result;
        };

        const checked = await identity.checkPassword(address, password);
        if (checked.kind !== 'code_needed') return refuse('invalid_credentials', { ok: false, error: 'invalid_credentials' });
        if ((await replay.record(checked.userId, code)) !== 'accepted') return refuse('code_replayed', { ok: false, error: 'invalid_code' });
        const answer = await identity.checkCode(checked.challenge, code, checked.userId);
        if (answer === 'locked') {
          return refuse('authenticator_locked', { ok: false, error: 'too_many_requests', retryAfterSeconds: LOCKED_SECONDS });
        }
        if (answer !== 'right') return refuse('invalid_code', { ok: false, error: 'invalid_code' });

        await save(client, holder, address, newPassword, place);
        return { ok: true };
      }, WAIT_MS);

      if (!changed.held) return { ok: false, error: 'busy' };
      if (changed.value.ok) await attempts.clear(address);
      return changed.value;
    },
  };
}
