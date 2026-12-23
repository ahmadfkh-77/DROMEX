import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  applyTiming,
  cancelOutcome,
  confirmOutcome,
  normalizeCode,
  parseNotice,
  parseRetryAfter,
  statusOutcome,
  type Notice,
} from './machine.ts';
import { RS, rateLimitedText, waitText } from './strings.ts';

const result = (status: number, data: Record<string, unknown> = {}, retryAfter: string | null = null) => ({ status, data, retryAfter });
const NOTICE = { state: 'pending', startedAt: '2026-12-21T10:05:00.000Z', notBefore: '2026-12-22T10:05:00.000Z', waitSkipped: false };

describe('statusOutcome', () => {
  test('null means none; a valid notice means open', () => {
    assert.deepEqual(statusOutcome(result(200, { recovery: null })), { kind: 'none' });
    assert.deepEqual(statusOutcome(result(200, { recovery: NOTICE })), { kind: 'open', notice: NOTICE });
  });
  test('a failed or malformed load is never "none"', () => {
    for (const bad of [result(500), result(200), result(200, {}), result(200, { recovery: 'x' }), result(200, { recovery: { ...NOTICE, state: 'applied' } }), result(200, { recovery: { ...NOTICE, notBefore: 'soon' } }), result(200, { recovery: { ...NOTICE, waitSkipped: 'no' } }), result(404), result(302)]) {
      const outcome = statusOutcome(bad);
      assert.equal(outcome.kind, 'failed', JSON.stringify(bad));
    }
    assert.deepEqual(statusOutcome(result(0)), { kind: 'failed', key: 'network' });
  });
  test('an ended session is "ended"; a refusal means this is not the Owner account', () => {
    assert.equal(statusOutcome(result(401)).kind, 'ended');
    assert.equal(statusOutcome(result(403)).kind, 'notOwner');
  });
});

describe('parseNotice', () => {
  test('refuses arrays, extra types and missing fields', () => {
    assert.equal(parseNotice([NOTICE]), null);
    assert.equal(parseNotice(null), null);
    assert.equal(parseNotice({ state: 'pending' }), null);
    assert.deepEqual(parseNotice({ ...NOTICE, extra: 1 }), NOTICE);
  });
});

describe('confirmOutcome', () => {
  test('only a 200 is accepted', () => {
    assert.equal(confirmOutcome(result(200, { confirmedForSeconds: 600 })), null);
  });
  test('a wrong password or code is one message that does not say which', () => {
    assert.deepEqual(confirmOutcome(result(403, { error: 'confirmation_failed' })), { kind: 'failed', key: 'wrongCredentials', retryAfterSeconds: null });
  });
  test('rate limit keeps a valid Retry-After only', () => {
    assert.deepEqual(confirmOutcome(result(429, { error: 'too_many_requests' }, '120')), { kind: 'failed', key: 'rateLimited', retryAfterSeconds: 120 });
    assert.equal((confirmOutcome(result(429, {}, 'nonsense')) as { retryAfterSeconds: number | null }).retryAfterSeconds, null);
  });
  test('other answers are failures or an ended session, never accepted', () => {
    assert.equal(confirmOutcome(result(401))!.kind, 'ended');
    assert.equal((confirmOutcome(result(403, { error: 'forbidden' })) as { key: string }).key, 'notAllowed');
    assert.equal((confirmOutcome(result(400)) as { key: string }).key, 'codeFormat');
    assert.equal((confirmOutcome(result(500)) as { key: string }).key, 'unexpected');
    assert.equal((confirmOutcome(result(0)) as { key: string }).key, 'network');
    assert.notEqual(confirmOutcome(result(204)), null);
  });
});

describe('cancelOutcome', () => {
  test('only an explicit cancelled: true counts as cancelled', () => {
    assert.deepEqual(cancelOutcome(result(200, { cancelled: true })), { kind: 'cancelled' });
    assert.equal(cancelOutcome(result(200, {})).kind, 'failed');
    assert.equal(cancelOutcome(result(200, { cancelled: 'yes' })).kind, 'failed');
  });
  test('maps every refusal', () => {
    const key = (r: ReturnType<typeof result>) => (cancelOutcome(r) as { key: string }).key;
    assert.equal(key(result(409, { error: 'not_pending' })), 'nothingToCancel');
    assert.equal(key(result(409, { error: 'other' })), 'unexpected');
    assert.equal(key(result(403, { error: 'confirmation_required' })), 'confirmationExpired');
    assert.equal(key(result(500)), 'unexpected');
    assert.equal(key(result(0)), 'network');
    assert.equal(cancelOutcome(result(401)).kind, 'ended');
    assert.equal(key(result(403, { error: 'forbidden' })), 'notAllowed');
  });
});

describe('applyTiming', () => {
  const at = (iso: string) => Date.parse(iso);
  test('counts down to the earliest apply time, rounding up', () => {
    assert.deepEqual(applyTiming(NOTICE as Notice, at('2026-12-21T10:05:00.000Z')), { kind: 'wait', hours: 24, minutes: 0 });
    assert.deepEqual(applyTiming(NOTICE as Notice, at('2026-12-22T09:00:30.000Z')), { kind: 'wait', hours: 1, minutes: 5 });
  });
  test('is "now" after the time, when the wait was skipped, or while applying', () => {
    assert.deepEqual(applyTiming(NOTICE as Notice, at('2026-12-22T10:05:00.000Z')), { kind: 'now' });
    assert.deepEqual(applyTiming({ ...NOTICE, waitSkipped: true } as Notice, 0), { kind: 'now' });
    assert.deepEqual(applyTiming({ ...NOTICE, state: 'applying' } as Notice, 0), { kind: 'now' });
  });
});

describe('helpers and words', () => {
  test('retry-after and code normalising', () => {
    assert.equal(parseRetryAfter('900'), 900);
    assert.equal(parseRetryAfter('0'), null);
    assert.equal(normalizeCode('123 456'), '123456');
    assert.equal(normalizeCode('12345'), null);
  });
  test('texts', () => {
    assert.equal(waitText(1, 5), 'in 1 h 5 min');
    assert.equal(waitText(0, 9), 'in 9 min');
    assert.match(rateLimitedText(900), /15 minutes/);
    assert.match(rateLimitedText(null), /15 minutes/);
  });
  test('the failure messages never say which of the password or code was wrong', () => {
    assert.match(RS.failures.wrongCredentials, /password or the code/);
    for (const text of Object.values(RS.failures)) assert.doesNotMatch(text, /password is wrong|code is wrong|incorrect (password|code)/i);
  });
});
