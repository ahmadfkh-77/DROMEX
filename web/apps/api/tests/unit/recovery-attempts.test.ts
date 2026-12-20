import { describe, expect, it, vi } from 'vitest';

import { createRecoveryAttemptLimit } from '../../src/auth/recovery-attempts.ts';

// DEC-603: recovery counts its password attempts apart from sign-in, per
// account and per client address.

function counter(refuse = false) {
  return {
    reserve: vi.fn(async () =>
      refuse ? { allowed: false as const, retryAfterSeconds: 60 } : { allowed: true as const, reachedLimit: false },
    ),
    clear: vi.fn(async () => undefined),
  };
}

describe('recovery attempt limit', () => {
  it('counts the address and the account, and clears only the account', async () => {
    const account = counter();
    const address = counter();
    const limit = createRecoveryAttemptLimit(account, address);

    expect(await limit.reserve('user_owner', '198.51.100.7')).toMatchObject({ allowed: true });
    await limit.clear('user_owner');

    expect(address.reserve).toHaveBeenCalledWith('198.51.100.7');
    expect(account.reserve).toHaveBeenCalledWith('user_owner');
    expect(account.clear).toHaveBeenCalledWith('user_owner');
    expect(address.clear).not.toHaveBeenCalled();
  });

  it('does not count against the account from a blocked address', async () => {
    const account = counter();
    const limit = createRecoveryAttemptLimit(account, counter(true));

    expect(await limit.reserve('user_owner', '198.51.100.7')).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(account.reserve).not.toHaveBeenCalled();
  });

  it('refuses a blocked account from any address', async () => {
    const limit = createRecoveryAttemptLimit(counter(true), counter());
    expect(await limit.reserve('user_owner', '203.0.113.9')).toMatchObject({ allowed: false });
  });
});
