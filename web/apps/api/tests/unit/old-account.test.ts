import { symmetricDecrypt } from 'better-auth/crypto';
import { createOTP } from '@better-auth/utils/otp';
import { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAuth } from '../../src/auth/instance.ts';

/**
 * The account of the Owner on the real server was made with Better Auth 1.7.4.
 * Whoever updates that package must not lock the Owner out: the key of the
 * authenticator and the recovery codes, as 1.7.4 saved them, must still open.
 *
 * Everything here is made up. The two locked texts were made once, with 1.7.4.
 */

const MADE_UP_SECRET = 'made-up-secret-of-a-test-not-of-any-server-0001';
const AUTHENTICATOR = 'MadeUpAuthenticatorKeyOfATest001';
const CODES = ['MADEUP-CODE-ONE', 'MADEUP-CODE-TWO'];
const LOCKED_AUTHENTICATOR = '$ba$1$12ff7ac0b5586f0699ae83f8c75e27e6e275cee5882b5f17850b03b3d899a2145ac661fa3da7ac205dc85c5652abc9291b8f46237ec66a9c19e26e4e083d4ceab2fe15ad9cb75b51';
const LOCKED_CODES = '$ba$1$6647c89a34c7f60607414ec145e99bb4c72eff55591fb1670719886a6db9ea95794d79e516fd3489f8b7ff11e8935a77beabe6f3d6dff4bdf66c6be569a2aff7471c5752d48c4265cda68254b7';
/** What an authenticator showed for that key at noon on 28 December 2026. */
const NOON = Date.UTC(2026, 11, 28, 12, 0, 0);
const SHOWN = '279003';

const pool = new Pool({ connectionString: 'postgresql://127.0.0.1:1/unused' });
const keys = async () => {
  const auth = createAuth({
    environment: 'development',
    secrets: [{ version: 1, value: MADE_UP_SECRET }],
    baseURL: 'http://127.0.0.1:3000',
    trustedOrigins: ['http://127.0.0.1:5173'],
    database: pool,
  });
  return (await auth.$context).secretConfig;
};

afterEach(() => void vi.useRealTimers());

describe('an account that was made with the first version', () => {
  it('keeps its authenticator and its recovery codes', async () => {
    const key = await keys();
    expect(await symmetricDecrypt({ key, data: LOCKED_AUTHENTICATOR })).toBe(AUTHENTICATOR);
    expect(JSON.parse(await symmetricDecrypt({ key, data: LOCKED_CODES }))).toEqual(CODES);
  });

  it('gets the same codes from its authenticator, and no code lives longer than before', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOON });
    const otp = createOTP(AUTHENTICATOR, { digits: 6, period: 30 });
    expect(await otp.totp()).toBe(SHOWN);
    const taken: number[] = [];
    for (const seconds of [-60, -31, -30, 0, 30, 59, 60, 90]) {
      vi.setSystemTime(NOON + seconds * 1000);
      if (await otp.verify(SHOWN)) taken.push(seconds);
    }
    expect(taken).toEqual([-30, 0, 30, 59]);
  });
});
