import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  PASSWORD_ATTEMPT_LIMIT,
  PASSWORD_ATTEMPT_WINDOW_SECONDS,
  createPasswordAttemptLimiter,
  normalizeSignInName,
  passwordAttemptKey,
} from '../../src/auth/password-attempts.ts';
import { deriveServerKeys } from '../../src/auth/derived-keys.ts';

// Slice 1: the per-account password attempt limit. These tests use a fake
// database, so they prove the key derivation and the decision mapping with
// Docker stopped. Atomicity under concurrency is a PostgreSQL property and is
// proved by tests/integration/password-attempt-limit.test.ts.

const NOW = 1_800_000_000_000;
const SERVER_KEY = Buffer.alloc(32, 7);
const SYNTHETIC_NAME = 'owner@synthetic.invalid';

interface Statement {
  text: string;
  values: unknown[];
}

/** Answers each statement with the next queued result and records every statement. */
function fakeDatabase(results: Array<{ rows: Array<Record<string, unknown>> } | Error>) {
  const statements: Statement[] = [];
  return {
    statements,
    db: {
      async query(text: string, values: unknown[]) {
        statements.push({ text, values });
        const next = results.shift() ?? { rows: [] };
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

describe('password attempt key (no enumeration, no stored address)', () => {
  it('fixes the proposed limit: 10 failed attempts in 15 minutes, never longer', () => {
    expect(PASSWORD_ATTEMPT_LIMIT).toBe(10);
    expect(PASSWORD_ATTEMPT_WINDOW_SECONDS).toBe(900);
  });

  it('treats every spelling Better Auth treats as one account as one key', () => {
    const variants = ['Owner@Synthetic.Invalid', 'OWNER@SYNTHETIC.INVALID', 'owner@synthetic.invalid'];
    const keys = variants.map((name) => passwordAttemptKey(SERVER_KEY, name).toString('hex'));
    expect(new Set(keys).size).toBe(1);
  });

  it('merges, never splits: surrounding space and compatibility forms map to the same key', () => {
    const base = passwordAttemptKey(SERVER_KEY, SYNTHETIC_NAME).toString('hex');
    expect(passwordAttemptKey(SERVER_KEY, `  ${SYNTHETIC_NAME} `).toString('hex')).toBe(base);
    // U+FF4F FULLWIDTH LATIN SMALL LETTER O normalises (NFKC) to "o".
    expect(passwordAttemptKey(SERVER_KEY, '\uFF4Fwner@synthetic.invalid').toString('hex')).toBe(base);
    expect(normalizeSignInName(' A@B.Invalid ')).toBe('a@b.invalid');
  });

  it('gives different names different keys, and is a 32-byte keyed hash that never contains the name', () => {
    const a = passwordAttemptKey(SERVER_KEY, SYNTHETIC_NAME);
    const b = passwordAttemptKey(SERVER_KEY, 'other@synthetic.invalid');
    expect(a).toHaveLength(32);
    expect(a.equals(b)).toBe(false);
    expect(a.toString('utf8')).not.toContain('owner');
    expect(a.toString('hex')).not.toContain(Buffer.from('owner').toString('hex'));
  });

  it('depends on the server key, so a list of guessed addresses cannot be matched against stored keys', () => {
    const other = Buffer.alloc(32, 9);
    expect(passwordAttemptKey(SERVER_KEY, SYNTHETIC_NAME).equals(passwordAttemptKey(other, SYNTHETIC_NAME))).toBe(false);
  });

  it('derives purpose-separated 32-byte server keys from every secret version, newest first', () => {
    const secrets = [
      { version: 1, value: randomBytes(32).toString('hex') },
      { version: 3, value: randomBytes(32).toString('hex') },
      { version: 2, value: randomBytes(32).toString('hex') },
    ];
    const attempts = deriveServerKeys(secrets, 'password-attempt');
    const tags = deriveServerKeys(secrets, 'device-credential-tag');
    expect(attempts).toHaveLength(3);
    expect(attempts.every((key) => key.length === 32)).toBe(true);
    // Newest first: the version 3 key equals the single-secret derivation of version 3.
    expect(attempts[0]!.equals(deriveServerKeys([secrets[1]!], 'password-attempt')[0]!)).toBe(true);
    expect(attempts[0]!.equals(tags[0]!)).toBe(false);
    expect(() => deriveServerKeys([], 'password-attempt')).toThrow();
  });
});

describe('password attempt limiter decisions', () => {
  it('reserves with one atomic statement keyed by the keyed hash, never by the typed name', async () => {
    const { db, statements } = fakeDatabase([{ rows: [{ failed_count: 1 }] }]);
    const limiter = createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW);

    expect(await limiter.reserve(SYNTHETIC_NAME)).toEqual({ allowed: true, reachedLimit: false });

    expect(statements).toHaveLength(1);
    expect(statements[0]!.text).toMatch(/INSERT INTO dromex_password_attempt[\s\S]*ON CONFLICT[\s\S]*DO UPDATE/);
    expect(statements[0]!.values[0]).toEqual(passwordAttemptKey(SERVER_KEY, SYNTHETIC_NAME));
    const flat = JSON.stringify(statements);
    expect(flat).not.toContain('owner');
    expect(flat).not.toContain('synthetic.invalid');
  });

  it('reports the reservation that reaches the limit, so the block is logged once per window', async () => {
    const { db } = fakeDatabase([{ rows: [{ failed_count: PASSWORD_ATTEMPT_LIMIT }] }]);
    const limiter = createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW);
    expect(await limiter.reserve(SYNTHETIC_NAME)).toEqual({ allowed: true, reachedLimit: true });
  });

  it('refuses once the window is full, with a retry time no longer than the window', async () => {
    const started = NOW - 60_000;
    const { db } = fakeDatabase([{ rows: [] }, { rows: [{ window_started_ms: String(started) }] }]);
    const limiter = createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW);
    expect(await limiter.reserve(SYNTHETIC_NAME)).toEqual({
      allowed: false,
      retryAfterSeconds: PASSWORD_ATTEMPT_WINDOW_SECONDS - 60,
    });
  });

  it('never reports a retry time beyond the window, even for a start time in the future', async () => {
    const { db } = fakeDatabase([{ rows: [] }, { rows: [{ window_started_ms: String(NOW + 10 * 86_400_000) }] }]);
    const limiter = createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW);
    const decision = await limiter.reserve(SYNTHETIC_NAME);
    expect(decision.allowed).toBe(false);
    expect(decision.allowed === false && decision.retryAfterSeconds).toBeLessThanOrEqual(PASSWORD_ATTEMPT_WINDOW_SECONDS);
  });

  it('passes the window cut-off, the current time, and a future cut-off one window ahead', async () => {
    const { db, statements } = fakeDatabase([{ rows: [{ failed_count: 1 }] }]);
    await createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW).reserve(SYNTHETIC_NAME);
    const [, now, cutoff, limit, future] = statements[0]!.values;
    expect(now).toBe(String(NOW));
    expect(cutoff).toBe(String(NOW - PASSWORD_ATTEMPT_WINDOW_SECONDS * 1000));
    expect(limit).toBe(PASSWORD_ATTEMPT_LIMIT);
    expect(future).toBe(String(NOW + PASSWORD_ATTEMPT_WINDOW_SECONDS * 1000));
    // A window only a little ahead of this request's clock is a concurrent
    // request that read the clock later, not a clock step: it must not reset
    // the count. Only a start more than a window ahead (the clock stepped back)
    // restarts, so no block outlives two windows.
    expect(statements[0]!.text).not.toMatch(/window_started_ms\s*>\s*\$2::bigint/);
    expect(statements[0]!.text).toMatch(/window_started_ms\s*>\s*\$5::bigint/);
  });

  it('keeps pruning in further batches while a batch comes back full, and runs one prune at a time', async () => {
    let clock = NOW;
    const statements: Statement[] = [];
    let pruneCalls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const db = {
      async query(text: string, values: unknown[]) {
        statements.push({ text, values });
        if (/^\s*DELETE FROM dromex_password_attempt WHERE account_key IN/.test(text)) {
          pruneCalls += 1;
          if (pruneCalls === 1) await gate;
          return { rows: [], rowCount: pruneCalls <= 3 ? values[1] : 3 };
        }
        return { rows: [{ failed_count: 1 }] };
      },
    };
    const limiter = createPasswordAttemptLimiter(db, SERVER_KEY, () => clock, { pruneIntervalMs: 1 });

    await limiter.reserve(SYNTHETIC_NAME); // arms the schedule
    clock += 5;
    await limiter.reserve(SYNTHETIC_NAME); // starts a prune, which is held open
    clock += 5;
    await limiter.reserve(SYNTHETIC_NAME); // must not start a second prune meanwhile
    expect(pruneCalls).toBe(1);

    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Three full batches, then a short one ends the run.
    expect(pruneCalls).toBe(4);
  });

  it('clears the key on success with one parameterised delete', async () => {
    const { db, statements } = fakeDatabase([{ rows: [] }]);
    await createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW).clear(SYNTHETIC_NAME);
    expect(statements).toHaveLength(1);
    expect(statements[0]!.text).toMatch(/DELETE FROM dromex_password_attempt WHERE account_key = \$1/);
    expect(statements[0]!.values).toEqual([passwordAttemptKey(SERVER_KEY, SYNTHETIC_NAME)]);
  });

  it('gives one attempt back without touching the window, and forgets a name whose only attempt was given back', async () => {
    const { db, statements } = fakeDatabase([{ rows: [] }]);
    await createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW).giveBack(SYNTHETIC_NAME);
    expect(statements).toHaveLength(1);
    expect(statements[0]!.text).toMatch(/DELETE FROM dromex_password_attempt WHERE account_key = \$1 AND failed_count = 1/);
    expect(statements[0]!.text).toMatch(/UPDATE dromex_password_attempt SET failed_count = failed_count - 1\s+WHERE account_key = \$1 AND failed_count > 1/);
    expect(statements[0]!.values).toEqual([passwordAttemptKey(SERVER_KEY, SYNTHETIC_NAME)]);
  });

  it('propagates a database failure, so the caller fails closed', async () => {
    const { db } = fakeDatabase([new Error('synthetic database failure')]);
    await expect(createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW).reserve(SYNTHETIC_NAME)).rejects.toThrow();
  });

  it('refuses a server key that is not 32 bytes', () => {
    const { db } = fakeDatabase([]);
    expect(() => createPasswordAttemptLimiter(db, Buffer.alloc(8), () => NOW)).toThrow();
  });

  it('keys even a very long typed name to 32 bytes, so no input length escapes the limit', async () => {
    const { db, statements } = fakeDatabase([{ rows: [{ failed_count: 1 }] }]);
    await createPasswordAttemptLimiter(db, SERVER_KEY, () => NOW).reserve('a'.repeat(10_000));
    expect((statements[0]!.values[0] as Buffer).length).toBe(32);
  });
});
