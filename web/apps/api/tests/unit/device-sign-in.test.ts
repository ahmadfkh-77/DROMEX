import { describe, expect, it, vi } from 'vitest';

import type { SecurityAuditEvent } from '../../src/auth/security-audit.ts';
import type { DeviceIdentityPort } from '../../src/devices/device-identity.ts';
import type { RegisterResult } from '../../src/devices/device-registry.ts';
import { createDeviceSignIn, type DeviceSignInDependencies } from '../../src/devices/device-sign-in.ts';
import { openSignInTicket } from '../../src/devices/sign-in-ticket.ts';

// DEC-717: name and password, then one code. The order of the checks, what is
// counted, and what each refusal says. The parts are stand-ins here; the same
// rules with the real Better Auth and PostgreSQL are in
// tests/integration/device-app-sign-in.test.ts.

const KEYS = [Buffer.alloc(32, 7)];
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const PLACE = '203.0.113.9';
const DEVICE = { name: 'Rami phone', platform: 'android' as const, heldBy: null, hasRecords: false };
const ACCOUNT = { id: 'user_rami', name: 'Rami Haddad', isOwner: false };

function setup(overrides: Partial<{ password: unknown; code: unknown; replay: unknown; register: unknown; now: () => number }> = {}) {
  const calls: string[] = [];
  const events: SecurityAuditEvent[] = [];
  const counts = new Map<string, number>();
  const limiter = (kind: 'name' | 'place') => ({
    reserve: vi.fn(async (key: string) => {
      const used = (counts.get(`${kind}:${key}`) ?? 0) + 1;
      if (used > 10) return { allowed: false as const, retryAfterSeconds: 600 };
      calls.push(`count ${kind}`);
      counts.set(`${kind}:${key}`, used);
      return { allowed: true as const, reachedLimit: used === 10 };
    }),
    clear: vi.fn(async (key: string) => {
      counts.delete(`${kind}:${key}`);
    }),
    giveBack: vi.fn(async (key: string) => {
      counts.set(`${kind}:${key}`, (counts.get(`${kind}:${key}`) ?? 1) - 1);
    }),
  });
  const attempts = { name: limiter('name'), place: limiter('place') };
  const answer = <T>(label: string, value: unknown, usual: T) =>
    vi.fn(async (): Promise<T> => {
      calls.push(label);
      if (value instanceof Error) throw value;
      return (value ?? usual) as T;
    });
  const identity = {
    checkPassword: answer('password', overrides.password, { kind: 'code_needed' as const, challenge: 'synthetic-challenge', userId: ACCOUNT.id }),
    checkCode: answer('code', overrides.code, 'right' as const),
  };
  const replay = { record: answer('replay', overrides.replay, 'accepted' as const) };
  const registry = { register: answer<RegisterResult>('register', overrides.register, { ok: true, credential: 'synthetic-credential', account: ACCOUNT }) };
  const service = createDeviceSignIn({
    identity: identity as unknown as DeviceIdentityPort,
    registry,
    replay,
    ticketKeys: KEYS,
    attempts,
    audit: { record: async (event) => void events.push(event) },
    targetOf: async (address) => (address === 'rami@staff.dromex.invalid' ? ACCOUNT.id : null),
    now: overrides.now ?? (() => NOW),
  } satisfies DeviceSignInDependencies);
  return { service, calls, events, counts, identity, replay, registry, attempts };
}

async function begin(parts: ReturnType<typeof setup>, name = 'rami'): Promise<string> {
  const started = await parts.service.start({ name, password: 'synthetic passphrase' }, PLACE);
  if (!started.ok) throw new Error(started.error);
  return started.signIn;
}

const finish = (parts: ReturnType<typeof setup>, signIn: string, code = '123456', device = DEVICE) =>
  parts.service.finish({ signIn, code, device }, PLACE);
const logged = (parts: ReturnType<typeof setup>) => parts.events.map((event) => [event.type, event.reason, event.targetUserId]);

describe('name and password', () => {
  it('counts the place, then the name, before the password is looked at, and answers with a sealed ticket', async () => {
    const parts = setup();
    const signIn = await begin(parts);
    expect(parts.calls).toEqual(['count place', 'count name', 'password']);
    expect(openSignInTicket(signIn, KEYS, NOW)).toEqual({
      challenge: 'synthetic-challenge',
      userId: ACCOUNT.id,
      address: 'rami@staff.dromex.invalid',
      startedAtMs: NOW,
    });
    expect(parts.events).toEqual([]);
  });

  it('reads the Owner’s email as it is and a short name as a created person, whatever the capitals or spaces', async () => {
    const parts = setup();
    for (const typed of ['Rami', '  rami ', 'RAMI@staff.dromex.invalid', 'Owner@Synthetic.invalid']) await begin(parts, typed);
    expect(vi.mocked(parts.identity.checkPassword).mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      'rami@staff.dromex.invalid',
      'rami@staff.dromex.invalid',
      'rami@staff.dromex.invalid',
      'owner@synthetic.invalid',
    ]);
  });

  it('answers a wrong password and a person who may not sign in exactly alike, and logs which it was', async () => {
    const wrong = setup({ password: { kind: 'wrong' } });
    const refused = setup({ password: { kind: 'refused' } });
    const answers = await Promise.all([wrong, refused].map((parts) => parts.service.start({ name: 'rami', password: 'x' }, PLACE)));
    expect(answers).toEqual([{ ok: false, error: 'invalid_credentials' }, { ok: false, error: 'invalid_credentials' }]);
    expect(logged(wrong)).toEqual([['device_sign_in_failed', 'invalid_credentials', ACCOUNT.id]]);
    expect(logged(refused)).toEqual([['device_sign_in_failed', 'not_permitted', ACCOUNT.id]]);
    expect([...wrong.counts]).toEqual([...refused.counts]);
  });

  it('stops a name after ten wrong tries without looking at the password again, and logs the pause once', async () => {
    const parts = setup({ password: { kind: 'wrong' } });
    let place = 0;
    const attempt = () => parts.service.start({ name: 'rami', password: 'x' }, `203.0.113.${(place += 1)}`);
    for (let count = 0; count < 10; count += 1) expect(await attempt()).toEqual({ ok: false, error: 'invalid_credentials' });
    for (let count = 0; count < 3; count += 1) expect(await attempt()).toEqual({ ok: false, error: 'too_many_requests', retryAfterSeconds: 600 });
    expect(parts.identity.checkPassword).toHaveBeenCalledTimes(10);
    expect(logged(parts).filter(([type]) => type === 'device_sign_in_blocked')).toEqual([['device_sign_in_blocked', 'name_attempt_limit', ACCOUNT.id]]);
  });

  it('stops a place after ten wrong tries on any names, and such a try is not held against the name', async () => {
    const parts = setup({ password: { kind: 'wrong' } });
    for (let count = 0; count < 10; count += 1) await parts.service.start({ name: `person${count}`, password: 'x' }, PLACE);
    expect(await parts.service.start({ name: 'rami', password: 'x' }, PLACE)).toEqual({ ok: false, error: 'too_many_requests', retryAfterSeconds: 600 });
    expect(parts.counts.has('name:rami@staff.dromex.invalid')).toBe(false);
    expect(logged(parts).at(-1)).toEqual(['device_sign_in_blocked', 'place_attempt_limit', null]);
  });

  it('does not count a right password against the place, but keeps it against the name until the code is right', async () => {
    const parts = setup();
    for (let count = 0; count < 10; count += 1) await begin(parts);
    expect(parts.counts.get(`place:${PLACE}`)).toBe(0);
    expect((await parts.service.start({ name: 'rami', password: 'x' }, PLACE)).ok).toBe(false);
  });
});

describe('the code', () => {
  it('checks the count, then whether the code was used, then the code, and only then adds the device', async () => {
    const parts = setup();
    const signIn = await begin(parts);
    parts.calls.length = 0;
    expect(await finish(parts, signIn)).toEqual({ ok: true, credential: 'synthetic-credential', account: ACCOUNT });
    expect(parts.calls).toEqual(['count name', 'replay', 'code', 'register']);
    expect(vi.mocked(parts.registry.register).mock.calls).toEqual([[{ userId: ACCOUNT.id, signedInAt: new Date(NOW) }, DEVICE, PLACE]]);
    expect(parts.counts.has('name:rami@staff.dromex.invalid')).toBe(false);
  });

  it('refuses a wrong code and a used code alike, adds nothing, and says which in the log', async () => {
    const wrong = setup({ code: 'wrong' });
    const used = setup({ replay: 'replayed' });
    for (const parts of [wrong, used]) {
      expect(await finish(parts, await begin(parts))).toEqual({ ok: false, error: 'invalid_code' });
      expect(parts.registry.register).not.toHaveBeenCalled();
    }
    // A used code is stopped before the check, so the person can wait for the next one.
    expect(used.identity.checkCode).not.toHaveBeenCalled();
    expect(logged(wrong)).toEqual([['device_sign_in_failed', 'invalid_code', ACCOUNT.id]]);
    expect(logged(used)).toEqual([['device_sign_in_failed', 'code_replayed', ACCOUNT.id]]);
  });

  it('counts wrong codes with wrong passwords', async () => {
    const parts = setup({ code: 'wrong' });
    const signIn = await begin(parts);
    for (let count = 0; count < 9; count += 1) expect(await finish(parts, signIn)).toEqual({ ok: false, error: 'invalid_code' });
    expect(await finish(parts, signIn)).toEqual({ ok: false, error: 'too_many_requests', retryAfterSeconds: 600 });
    expect(logged(parts).at(-1)).toEqual(['device_sign_in_blocked', 'name_attempt_limit', ACCOUNT.id]);
    expect(parts.identity.checkCode).toHaveBeenCalledTimes(9);
  });

  it('asks to start again after ten minutes, for an invented ticket, and when the person may no longer sign in', async () => {
    let now = NOW;
    const late = setup({ now: () => now });
    const signIn = await begin(late);
    now += 600_001;
    late.calls.length = 0;
    for (const text of [signIn, 'dxs1.invented']) expect(await finish(late, text)).toEqual({ ok: false, error: 'sign_in_expired' });
    expect(late.calls).toEqual([]);

    for (const [options, reason] of [
      [{ code: 'refused' }, 'not_permitted'],
      [{ code: 'over' }, 'sign_in_over'],
      [{ register: { ok: false, error: 'not_permitted' } }, 'not_permitted'],
    ] as const) {
      const parts = setup(options);
      expect(await finish(parts, await begin(parts))).toEqual({ ok: false, error: 'sign_in_expired' });
      expect(logged(parts)).toEqual([['device_sign_in_failed', reason, ACCOUNT.id]]);
    }
  });

  it('pauses, and logs it, when the authenticator itself is locked after too many wrong codes', async () => {
    const parts = setup({ code: 'locked' });
    expect(await finish(parts, await begin(parts))).toEqual({ ok: false, error: 'too_many_requests', retryAfterSeconds: 900 });
    expect(logged(parts)).toEqual([['device_sign_in_blocked', 'authenticator_locked', ACCOUNT.id]]);
    expect(parts.registry.register).not.toHaveBeenCalled();
  });

  it('passes on that the person has enough devices or that the device is someone else’s', async () => {
    for (const error of ['device_limit', 'device_taken'] as const) {
      const parts = setup({ register: { ok: false, error } });
      expect(await finish(parts, await begin(parts))).toEqual({ ok: false, error });
    }
  });

  it('fails when a part fails, and never answers with a device', async () => {
    for (const options of [{ code: new Error('synthetic') }, { replay: new Error('synthetic') }, { register: new Error('synthetic') }]) {
      const parts = setup(options);
      await expect(finish(parts, await begin(parts))).rejects.toThrow('synthetic');
    }
  });
});
