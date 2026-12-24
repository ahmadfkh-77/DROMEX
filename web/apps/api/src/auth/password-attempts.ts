import { createHmac } from 'node:crypto';

import { parseStoredCount, parseStoredMillis } from './rate-limit-storage.ts';

/**
 * The per-account password attempt limit (section 26.2 of the authentication
 * document, DEC-708): at most 10 password attempts per sign-in name in a
 * 15-minute window, across every client address.
 *
 * Four properties shape it.
 *
 * 1. **No enumeration.** The key is the name the caller typed, never the
 *    account it might belong to, so a name with an account and a name without
 *    one are counted, refused, and answered identically.
 *
 * 2. **No stored address.** The key is an HMAC-SHA-256 of the normalised name
 *    under a server key derived from the authentication secret. A list of
 *    guessed addresses cannot be matched against stored keys without that key.
 *
 * 3. **Reserve, then verify.** An attempt is counted before the password is
 *    checked, in one atomic statement, so concurrent attempts can never verify
 *    more than the limit. A verified password clears the count.
 *
 * 4. **Temporary only.** A refused attempt changes nothing, so it cannot
 *    extend a block, and a window that has passed restarts at one. A window
 *    that starts more than one window ahead of this request's clock (the
 *    clock was stepped back) restarts too; one only slightly ahead is a
 *    concurrent request that read the clock a moment later and must not reset
 *    the count. So no block outlasts two windows (30 minutes), even across a
 *    clock step, and there is no permanent lock.
 *
 * 5. **Only attempts that reach a password check.** The reservation runs in a
 *    Better Auth before hook, which Better Auth calls only after its own
 *    per-address limit admitted the request (see sign-in-attempt-gate.ts), so
 *    a request that limit refuses is never counted here.
 *
 * Accepted risk, stated plainly: anyone who knows the Owner's sign-in name can
 * keep the password sign-in blocked by repeating 10 wrong attempts every 15
 * minutes. Registered devices keep syncing, because a device credential never
 * passes through this limit.
 */

export const PASSWORD_ATTEMPT_LIMIT = 10;
export const PASSWORD_ATTEMPT_WINDOW_SECONDS = 15 * 60;
const WINDOW_MS = PASSWORD_ATTEMPT_WINDOW_SECONDS * 1000;
const KEY_BYTES = 32;
const KEY_CONTEXT = 'dromex-password-attempt-v1\u0000';

/** Rows idle this long after their window are deleted, a bounded batch at a time. */
const PRUNE_AFTER_MS = WINDOW_MS + 60 * 60 * 1000;
const PRUNE_BATCH = 500;
/** A run keeps deleting while batches come back full, up to this many batches. */
const PRUNE_MAX_BATCHES = 40;
const PRUNE_INTERVAL_MS = 60 * 1000;

export type PasswordAttemptReservation =
  | { allowed: true; reachedLimit: boolean }
  | { allowed: false; retryAfterSeconds: number };

export interface PasswordAttemptLimiter {
  /** Counts one attempt for the typed name, or refuses it. Throws on any failure. */
  reserve(typedName: string): Promise<PasswordAttemptReservation>;
  /** Forgets the typed name's count after a verified password. Throws on any failure. */
  clear(typedName: string): Promise<void>;
}

/** For a count shared by many people, such as one per address: a right try is returned instead of forgetting the wrong ones. */
export interface ReturningAttemptLimiter extends PasswordAttemptLimiter {
  /** Takes back one attempt without touching the window. Throws on any failure. */
  giveBack(key: string): Promise<void>;
}

/** Anything that runs a parameterised statement. */
export interface AttemptQueryable {
  query(text: string, values: unknown[]): Promise<unknown>;
}

/**
 * Better Auth looks an account up by `email.toLowerCase()`. Every further step
 * here is deterministic and applied after that, so two names Better Auth
 * treats as one account always share one key; the extra steps can only merge
 * keys, never split them.
 */
export function normalizeSignInName(typed: string): string {
  return typed.toLowerCase().normalize('NFKC').trim().toLowerCase();
}

export function passwordAttemptKey(serverKey: Buffer, typed: string): Buffer {
  return createHmac('sha256', serverKey).update(KEY_CONTEXT, 'utf8').update(normalizeSignInName(typed), 'utf8').digest();
}

const RESERVE = `
  INSERT INTO dromex_password_attempt AS a (account_key, failed_count, window_started_ms)
  VALUES ($1, 1, $2::bigint)
  ON CONFLICT (account_key) DO UPDATE SET
    failed_count = CASE WHEN a.window_started_ms <= $3::bigint OR a.window_started_ms > $5::bigint
                        THEN 1 ELSE a.failed_count + 1 END,
    window_started_ms = CASE WHEN a.window_started_ms <= $3::bigint OR a.window_started_ms > $5::bigint
                             THEN $2::bigint ELSE a.window_started_ms END
  WHERE a.window_started_ms <= $3::bigint OR a.window_started_ms > $5::bigint OR a.failed_count < $4
  RETURNING failed_count`;

const READ_WINDOW = `SELECT window_started_ms FROM dromex_password_attempt WHERE account_key = $1`;
const CLEAR = `DELETE FROM dromex_password_attempt WHERE account_key = $1`;
/** A row never holds zero, so the last attempt takes the row with it. */
const GIVE_BACK = `
  WITH only_attempt AS (DELETE FROM dromex_password_attempt WHERE account_key = $1 AND failed_count = 1)
  UPDATE dromex_password_attempt SET failed_count = failed_count - 1
   WHERE account_key = $1 AND failed_count > 1`;
const PRUNE = `
  DELETE FROM dromex_password_attempt WHERE account_key IN (
    SELECT account_key FROM dromex_password_attempt
     WHERE window_started_ms < $1::bigint
     LIMIT $2
     FOR UPDATE SKIP LOCKED)`;

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

export interface PasswordAttemptLimiterOptions {
  /** Called with a fixed code, never a detail, when a background prune fails. */
  onPruneError?: (code: 'password_attempt_prune_failed') => void;
  /** `null` disables background pruning (unit tests). Defaults to one minute. */
  pruneIntervalMs?: number | null;
}

export function createPasswordAttemptLimiter(
  db: AttemptQueryable,
  serverKey: Buffer,
  now: () => number = Date.now,
  options: PasswordAttemptLimiterOptions = {},
): ReturningAttemptLimiter {
  if (!Buffer.isBuffer(serverKey) || serverKey.length !== KEY_BYTES) {
    throw new Error('The password attempt limit requires a 32-byte server key.');
  }
  const pruneIntervalMs = options.pruneIntervalMs === undefined ? PRUNE_INTERVAL_MS : options.pruneIntervalMs;
  let lastPrune: number | null = null;
  let pruning = false;

  function clock(): number {
    const current = now();
    if (!Number.isSafeInteger(current) || current < 0) throw new Error('The password attempt clock is invalid.');
    return current;
  }

  /**
   * In the background, at most one run at a time and one start per interval.
   * A run keeps deleting while batches come back full, so pruning keeps up
   * with heavy traffic, but stops after a bounded number of batches. Never
   * affects a decision.
   */
  function pruneWhenDue(current: number): void {
    if (pruneIntervalMs === null || pruning) return;
    if (lastPrune !== null && current >= lastPrune && current - lastPrune < pruneIntervalMs) return;
    const first = lastPrune === null;
    lastPrune = current;
    if (first) return;
    const cutoff = current - PRUNE_AFTER_MS;
    if (cutoff <= 0) return;
    pruning = true;
    void (async () => {
      for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
        const result = (await db.query(PRUNE, [String(cutoff), PRUNE_BATCH])) as { rowCount?: unknown } | null;
        if (typeof result?.rowCount !== 'number' || result.rowCount < PRUNE_BATCH) return;
      }
    })()
      .catch(() => {
        try {
          options.onPruneError?.('password_attempt_prune_failed');
        } catch {
          // Reporting must never become a second failure.
        }
      })
      .finally(() => {
        pruning = false;
      });
  }

  async function reserveOnce(key: Buffer, current: number): Promise<PasswordAttemptReservation | null> {
    const reserved = rowsOf(
      await db.query(RESERVE, [key, String(current), String(current - WINDOW_MS), PASSWORD_ATTEMPT_LIMIT, String(current + WINDOW_MS)]),
    );
    if (reserved.length > 0) {
      const count = parseStoredCount(reserved[0]!.failed_count);
      return { allowed: true, reachedLimit: count >= PASSWORD_ATTEMPT_LIMIT };
    }
    const window = rowsOf(await db.query(READ_WINDOW, [key]));
    if (window.length === 0) return null;
    const started = parseStoredMillis(window[0]!.window_started_ms);
    const seconds = Math.ceil((started + WINDOW_MS - current) / 1000);
    return { allowed: false, retryAfterSeconds: Math.min(PASSWORD_ATTEMPT_WINDOW_SECONDS, Math.max(1, seconds)) };
  }

  return {
    async reserve(typedName) {
      const key = passwordAttemptKey(serverKey, typedName);
      const current = clock();
      // A row pruned between the two statements is a row that expired: try once more.
      const decision = (await reserveOnce(key, current)) ?? (await reserveOnce(key, current));
      if (decision === null) throw new Error('A password attempt could not be reserved.');
      pruneWhenDue(current);
      return decision;
    },

    async clear(typedName) {
      await db.query(CLEAR, [passwordAttemptKey(serverKey, typedName)]);
    },

    async giveBack(typedName) {
      await db.query(GIVE_BACK, [passwordAttemptKey(serverKey, typedName)]);
    },
  };
}
