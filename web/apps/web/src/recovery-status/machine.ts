/**
 * What each server answer means for the Recovery status screen (DEC-583,
 * DEC-713). Pure functions with no browser access, so they are unit tested
 * alone.
 *
 * The status route returns only an OPEN recovery (waiting or being applied).
 * A load that fails is never shown as "no recovery open": that would hide a
 * warning. Failed confirmations do not say whether the password or the code
 * was wrong, because the server does not say.
 */

export interface ApiResult {
  status: number;
  data: Record<string, unknown>;
  /** The raw `Retry-After` header, if any. */
  retryAfter: string | null;
}

export interface Notice {
  state: 'pending' | 'applying';
  startedAt: string;
  notBefore: string;
  waitSkipped: boolean;
}

export type StatusOutcome =
  | { kind: 'none' }
  | { kind: 'open'; notice: Notice }
  | { kind: 'ended' }
  | { kind: 'notOwner' }
  | { kind: 'failed'; key: 'loadFailed' | 'network' };

export type CancelFailureKey =
  | 'wrongCredentials'
  | 'codeFormat'
  | 'rateLimited'
  | 'confirmationExpired'
  | 'notAllowed'
  | 'applying'
  | 'nothingToCancel'
  | 'network'
  | 'unexpected';

export type CancelOutcome =
  | { kind: 'cancelled' }
  | { kind: 'ended' }
  | { kind: 'failed'; key: CancelFailureKey; retryAfterSeconds: number | null };

const MAX_RETRY_AFTER_SECONDS = 3600;

/** A whole number of seconds from 1 to 3600, or `null`. The server sends nothing else. */
export function parseRetryAfter(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,3}$/.test(value)) return null;
  const seconds = Number(value);
  return seconds <= MAX_RETRY_AFTER_SECONDS ? seconds : null;
}

/** Exactly six ASCII digits once spaces and hyphens a user may paste are removed. */
export function normalizeCode(raw: string): string | null {
  const cleaned = raw.replace(/[\s-]/g, '');
  return /^[0-9]{6}$/.test(cleaned) ? cleaned : null;
}

const ISO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$/;

function validTime(value: unknown): value is string {
  return typeof value === 'string' && ISO.test(value) && Number.isFinite(Date.parse(value));
}

/** The notice as the server states it, or `null` when anything is missing or malformed. */
export function parseNotice(value: unknown): Notice | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { state, startedAt, notBefore, waitSkipped } = value as Record<string, unknown>;
  if (state !== 'pending' && state !== 'applying') return null;
  if (!validTime(startedAt) || !validTime(notBefore) || typeof waitSkipped !== 'boolean') return null;
  return { state, startedAt, notBefore, waitSkipped };
}

export function statusOutcome(result: ApiResult): StatusOutcome {
  if (result.status === 0) return { kind: 'failed', key: 'network' };
  if (result.status === 401) return { kind: 'ended' };
  if (result.status === 403) return { kind: 'notOwner' };
  if (result.status !== 200 || !('recovery' in result.data)) return { kind: 'failed', key: 'loadFailed' };
  if (result.data.recovery === null) return { kind: 'none' };
  const notice = parseNotice(result.data.recovery);
  return notice === null ? { kind: 'failed', key: 'loadFailed' } : { kind: 'open', notice };
}

function failed(key: CancelFailureKey, retryAfterSeconds: number | null = null): CancelOutcome {
  return { kind: 'failed', key, retryAfterSeconds };
}

/** The password-and-code confirmation (`POST /api/owner/confirmation`). `null` means it was accepted. */
export function confirmOutcome(result: ApiResult): CancelOutcome | null {
  if (result.status === 0) return failed('network');
  if (result.status === 200) return null;
  if (result.status === 401) return { kind: 'ended' };
  if (result.status === 400) return failed('codeFormat');
  if (result.status === 403 && result.data.error === 'confirmation_failed') return failed('wrongCredentials');
  if (result.status === 403) return failed('notAllowed');
  if (result.status === 429) return failed('rateLimited', parseRetryAfter(result.retryAfter));
  return failed('unexpected');
}

/** The cancel itself (`POST /api/owner/recovery/lost/cancel`). Only an explicit `cancelled: true` counts. */
export function cancelOutcome(result: ApiResult): CancelOutcome {
  if (result.status === 0) return failed('network');
  if (result.status === 200) return result.data.cancelled === true ? { kind: 'cancelled' } : failed('unexpected');
  if (result.status === 401) return { kind: 'ended' };
  if (result.status === 409) return failed(result.data.error === 'not_pending' ? 'nothingToCancel' : 'unexpected');
  if (result.status === 403 && result.data.error === 'confirmation_required') return failed('confirmationExpired');
  if (result.status === 403) return failed('notAllowed');
  return failed('unexpected');
}

/**
 * Whether the recovery can be applied yet, from the server's timestamps and
 * the browser's clock. It is a guide only: the browser clock may be wrong, so
 * the server's times are always shown beside it.
 */
export type ApplyTiming = { kind: 'now' } | { kind: 'wait'; hours: number; minutes: number };

export function applyTiming(notice: Notice, nowMs: number): ApplyTiming {
  if (notice.waitSkipped || notice.state === 'applying') return { kind: 'now' };
  const remaining = Date.parse(notice.notBefore) - nowMs;
  if (!(remaining > 0)) return { kind: 'now' };
  const totalMinutes = Math.ceil(remaining / 60_000);
  return { kind: 'wait', hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}
