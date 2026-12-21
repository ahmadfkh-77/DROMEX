import { describe, expect, it, vi } from 'vitest';

import { lostRecoveryApplying } from '../../src/auth/principal.ts';

// DEC-714: the check every session start makes while a server-started Owner
// recovery is being applied. It must ask for this account and only the
// 'applying' state, and it must fail closed on anything but a clear "no".

function db(rows: Array<{ busy: boolean }>) {
  return { query: vi.fn(async () => ({ rows })) as never };
}

describe('lostRecoveryApplying (DEC-714)', () => {
  it('is true only when the database says an apply is running for that account', async () => {
    const running = { query: vi.fn(async () => ({ rows: [{ busy: true }] })) };
    expect(await lostRecoveryApplying(running as never, 'user_owner')).toBe(true);
    expect(await lostRecoveryApplying(db([{ busy: false }]), 'user_owner')).toBe(false);
    const [text, values] = running.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(text).toMatch(/dromex_lost_recovery/);
    expect(text).toMatch(/state = 'applying'/);
    expect(values).toEqual(['user_owner']);
  });

  it('lets an error through, so the session is not created', async () => {
    const broken = { query: vi.fn(async () => Promise.reject(new Error('synthetic fault'))) } as never;
    await expect(lostRecoveryApplying(broken, 'user_owner')).rejects.toThrow('synthetic fault');
  });
});
