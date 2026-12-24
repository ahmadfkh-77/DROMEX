import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import type { SecurityAudit } from '../../src/auth/security-audit.ts';
import {
  deriveNextCredential,
  hashDeviceCredential,
  issueFirstCredential,
  parseDeviceCredential,
  type DeviceKeys,
} from '../../src/devices/device-credential.ts';
import { createDeviceRegistry } from '../../src/devices/device-registry.ts';

// Slice 3, the registry's statements, with a scripted database: lock order
// and the forward-only clock. That the statements behave under real
// concurrency is proved by tests/integration/device-signin.test.ts.

const KEYS: DeviceKeys = { next: [Buffer.alloc(32, 1)], tag: [Buffer.alloc(32, 2)] };
const NOW = new Date('2026-12-19T12:00:00.000Z');
const ACTOR = { userId: 'user_owner', name: 'Synthetic Owner' };

interface Statement {
  text: string;
  values: unknown[];
}

const PRINCIPAL_ROW = {
  user_id: 'user_owner',
  user_name: 'Synthetic Owner',
  status: 'active',
  is_owner: true,
  mfa_completed_at: new Date(NOW.getTime() - 2 * 86_400_000),
  credentials_changed_at: null,
  sessions_revoked_at: null,
};

function deviceRow(credential: string, overrides: Record<string, unknown> = {}) {
  const parsed = parseDeviceCredential(credential)!;
  return {
    id: parsed.deviceId,
    user_id: 'user_owner',
    platform: 'android',
    name: 'Owner phone',
    credential_generation: String(parsed.generation),
    current_credential_hash: hashDeviceCredential(credential),
    previous_credential_hash: null,
    created_at: new Date(NOW.getTime() - 86_400_000),
    last_used_at: new Date(NOW.getTime() - 60_000),
    rotated_at: null,
    revoked_at: null,
    revoked_reason: null,
    db_now: NOW,
    ...overrides,
  };
}

/** Answers by statement shape and records every statement in order. */
function scriptedPool(device: Record<string, unknown>) {
  const statements: Statement[] = [];
  const answer = async (text: string, values: unknown[] = []) => {
    statements.push({ text, values });
    if (/FROM dromex_principal/.test(text)) return { rows: [PRINCIPAL_ROW] };
    if (/SELECT user_id FROM dromex_device/.test(text)) return { rows: [{ user_id: device.user_id }] };
    if (/FROM dromex_device WHERE id = \$1/.test(text)) return { rows: [device] };
    if (/^\s*UPDATE dromex_device/.test(text)) return { rows: [{ ...device, last_used_at: NOW, revoked_at: NOW, revoked_reason: 'owner_revoked' }] };
    return { rows: [] };
  };
  const pool = {
    query: answer,
    connect: async () => ({ query: answer, release: () => undefined }),
  } as unknown as Pool;
  return { pool, statements };
}

const audit: SecurityAudit = { record: async () => undefined } as unknown as SecurityAudit;

function lockOrder(statements: Statement[]): string[] {
  return statements
    .filter((statement) => /FOR (UPDATE|SHARE)/.test(statement.text))
    .map((statement) => (/FROM dromex_principal/.test(statement.text) ? 'principal' : 'device'));
}

describe('device registry statements', () => {
  it('locks the principal before the device when a credential is presented, as revoke does', async () => {
    const first = issueFirstCredential('41', KEYS);

    const presented = scriptedPool(deviceRow(first));
    expect((await createDeviceRegistry({ pool: presented.pool, audit, keys: KEYS, staffAllowed: false }).present(first, null)).ok).toBe(true);

    const revoked = scriptedPool(deviceRow(first));
    expect((await createDeviceRegistry({ pool: revoked.pool, audit, keys: KEYS, staffAllowed: false }).revoke(ACTOR, '41', null)).ok).toBe(true);

    expect(lockOrder(presented.statements)).toEqual(['principal', 'device']);
    expect(lockOrder(revoked.statements)).toEqual(['principal', 'device']);
  });

  it('moves last_used_at forward on the statement clock, never back to the transaction start', async () => {
    const first = issueFirstCredential('41', KEYS);
    const rotated = scriptedPool(deviceRow(first));
    await createDeviceRegistry({ pool: rotated.pool, audit, keys: KEYS, staffAllowed: false }).present(first, null);

    const second = deriveNextCredential(parseDeviceCredential(first)!, KEYS, 0);
    const repeated = scriptedPool(
      deviceRow(second, { previous_credential_hash: hashDeviceCredential(first), rotated_at: new Date(NOW.getTime() - 60_000) }),
    );
    await createDeviceRegistry({ pool: repeated.pool, audit, keys: KEYS, staffAllowed: false }).present(first, null);

    for (const { statements } of [rotated, repeated]) {
      const update = statements.find((statement) => /^\s*UPDATE dromex_device/.test(statement.text));
      expect(update?.text).toMatch(/last_used_at = GREATEST\(last_used_at, clock_timestamp\(\)\)/);
      expect(update?.text).not.toMatch(/last_used_at = CURRENT_TIMESTAMP/);
    }
  });

  it('refuses a genuine credential newer than the stored one without revoking the device', async () => {
    const first = issueFirstCredential('41', KEYS);
    const third = deriveNextCredential(parseDeviceCredential(deriveNextCredential(parseDeviceCredential(first)!, KEYS, 0))!, KEYS, 0);
    const restored = scriptedPool(deviceRow(first));

    expect(await createDeviceRegistry({ pool: restored.pool, audit, keys: KEYS, staffAllowed: false }).present(third, null)).toEqual({ ok: false, reason: 'sign_in_again' });
    expect(restored.statements.some((statement) => /^\s*UPDATE dromex_device/.test(statement.text))).toBe(false);
  });
});
