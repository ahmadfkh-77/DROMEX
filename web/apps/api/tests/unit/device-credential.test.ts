import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  DEVICE_IDLE_EXPIRY_DAYS,
  PREVIOUS_CREDENTIAL_SECONDS,
  decidePresentation,
  deriveNextCredential,
  deviceUsableFor,
  endOf,
  stopReasonOf,
  hashDeviceCredential,
  issueFirstCredential,
  parseDeviceCredential,
  repeatCredential,
  verifyCredentialTag,
  type AccessEnd,
  type DeviceKeys,
  type DeviceState,
} from '../../src/devices/device-credential.ts';

// Slice 3, the credential itself (section 26.2): random 256-bit, only a hash
// stored, replaced on use, the previous one still valid until the new one is
// used and answering with the same new one, an older one revoking the device.
// All of this is pure, so it is proved here with Docker stopped.

const KEYS: DeviceKeys = { next: [Buffer.alloc(32, 1)], tag: [Buffer.alloc(32, 2)] };
const ROTATED: DeviceKeys = { next: [Buffer.alloc(32, 3), ...KEYS.next], tag: [Buffer.alloc(32, 4), ...KEYS.tag] };
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-19T12:00:00.000Z');

function parsed(text: string) {
  const value = parseDeviceCredential(text);
  if (value === null) throw new Error('expected a well-formed credential');
  return value;
}

function stateAfter(credentials: string[], overrides: Partial<DeviceState> = {}): DeviceState {
  const current = credentials[credentials.length - 1]!;
  const previous = credentials.length > 1 ? credentials[credentials.length - 2]! : null;
  return {
    id: '41',
    userId: 'user_owner',
    generation: parsed(current).generation,
    currentHash: hashDeviceCredential(current),
    previousHash: previous === null ? null : hashDeviceCredential(previous),
    createdAt: new Date(NOW - DAY),
    confirmedAt: null,
    lastUsedAt: new Date(NOW - 60_000),
    rotatedAt: previous === null ? null : new Date(NOW - 60_000),
    revokedAt: null,
    ...overrides,
  };
}

/** A chain of credentials as the server would issue them: first, then each rotation. */
function chain(length: number, keys = KEYS): string[] {
  const out = [issueFirstCredential('41', keys)];
  while (out.length < length) out.push(deriveNextCredential(parsed(out[out.length - 1]!), keys, 0));
  return out;
}

describe('device credential format', () => {
  it('carries the device, the generation, 256 random bits, and a server tag, and nothing else', () => {
    const text = issueFirstCredential('41', KEYS);
    expect(text).toMatch(/^dxc1\.41\.1\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    const value = parsed(text);
    expect(value.deviceId).toBe('41');
    expect(value.generation).toBe(1);
    expect(value.secret).toHaveLength(32);
    expect(issueFirstCredential('41', KEYS)).not.toBe(text);
  });

  it('refuses anything malformed, including a Better Auth session token and padding or extra parts', () => {
    const good = issueFirstCredential('41', KEYS);
    for (const bad of [
      '',
      'raw-session-token-value',
      `${good}.extra`,
      good.replace('dxc1.', 'dxc2.'),
      good.replace('.41.', '.041.'),
      good.replace('.1.', '.0.'),
      `${good}=`,
      ` ${good}`,
      'dxc1.41.1.short.short',
      42,
      null,
      { credential: good },
    ]) {
      expect(parseDeviceCredential(bad as never), String(bad)).toBeNull();
    }
  });

  it('stores only a SHA-256 hash of the whole credential', () => {
    const text = issueFirstCredential('41', KEYS);
    expect(hashDeviceCredential(text).equals(createHash('sha256').update(text, 'utf8').digest())).toBe(true);
  });

  it('accepts only a tag made with a server key, under any retained secret version', () => {
    const text = issueFirstCredential('41', KEYS);
    expect(verifyCredentialTag(parsed(text), KEYS)).toBe(true);
    expect(verifyCredentialTag(parsed(text), ROTATED)).toBe(true);
    expect(verifyCredentialTag(parsed(text), { next: [Buffer.alloc(32, 8)], tag: [Buffer.alloc(32, 9)] })).toBe(false);

    const forged = text.slice(0, text.lastIndexOf('.') + 1) + 'A'.repeat(43);
    expect(verifyCredentialTag(parsed(forged), KEYS)).toBe(false);
    // The tag binds the device and the generation: moving them breaks it.
    expect(verifyCredentialTag(parsed(text.replace('.41.', '.42.')), KEYS)).toBe(false);
    expect(verifyCredentialTag(parsed(text.replace('.41.1.', '.41.2.')), KEYS)).toBe(false);
  });

  it('derives the next credential from the presented one with a server key, so the same input always gives the same output', () => {
    const [first] = chain(1);
    const a = deriveNextCredential(parsed(first!), KEYS, 0);
    const b = deriveNextCredential(parsed(first!), KEYS, 0);
    expect(a).toBe(b);
    expect(parsed(a).generation).toBe(2);
    expect(verifyCredentialTag(parsed(a), KEYS)).toBe(true);
    // Without the server key the next credential cannot be computed.
    expect(deriveNextCredential(parsed(first!), { next: [Buffer.alloc(32, 7)], tag: KEYS.tag }, 0)).not.toBe(a);
  });

  it('finds the same new credential again after a secret rotation, by trying every retained key', () => {
    const [first, second] = chain(2);
    const state = stateAfter([first!, second!]);
    expect(repeatCredential(parsed(first!), state, ROTATED)).toBe(second);
    expect(repeatCredential(parsed(first!), state, { next: [Buffer.alloc(32, 7)], tag: [Buffer.alloc(32, 8)] })).toBeNull();
  });
});

describe('presenting a device credential', () => {
  it('rotates on the current credential', () => {
    const [first] = chain(1);
    const state = stateAfter([first!]);
    expect(decidePresentation(state, parsed(first!), NOW)).toEqual({ kind: 'rotate' });
  });

  it('answers the previous credential with the same new one while the new one is unused', () => {
    const [first, second] = chain(2);
    expect(decidePresentation(stateAfter([first!, second!]), parsed(first!), NOW)).toEqual({ kind: 'repeat' });
  });

  it('treats an older, superseded credential as reuse, which revokes the device', () => {
    const credentials = chain(4);
    const state = stateAfter(credentials);
    expect(decidePresentation(state, parsed(credentials[0]!), NOW)).toEqual({ kind: 'reuse', reason: 'superseded_credential' });
    expect(decidePresentation(state, parsed(credentials[1]!), NOW)).toEqual({ kind: 'reuse', reason: 'superseded_credential' });
  });

  it('treats a tagged credential that does not match the stored hash as reuse', () => {
    const [first] = chain(1);
    const [other] = chain(1);
    expect(decidePresentation(stateAfter([first!]), parsed(other!), NOW)).toEqual({ kind: 'reuse', reason: 'credential_mismatch' });
  });

  it('refuses a genuine credential newer than the stored one (the server database was restored) without treating it as theft', () => {
    const credentials = chain(3);
    // The database went back to the state after the first credential; the device already holds the third.
    const restored = stateAfter(credentials.slice(0, 1));
    expect(decidePresentation(restored, parsed(credentials[2]!), NOW)).toEqual({ kind: 'refuse' });
    expect(decidePresentation(restored, parsed(credentials[1]!), NOW)).toEqual({ kind: 'refuse' });
  });

  it('refuses every credential of a revoked device and changes nothing', () => {
    const [first] = chain(1);
    expect(decidePresentation(stateAfter([first!], { revokedAt: new Date(NOW - 1000) }), parsed(first!), NOW)).toEqual({ kind: 'refuse' });
  });

  it('expires a device after 180 days without use, and not a moment before', () => {
    expect(DEVICE_IDLE_EXPIRY_DAYS).toBe(180);
    const [first] = chain(1);
    const at = (idleMs: number) =>
      decidePresentation(stateAfter([first!], { lastUsedAt: new Date(NOW - idleMs) }), parsed(first!), NOW);
    expect(at(180 * DAY)).toEqual({ kind: 'rotate' });
    expect(at(180 * DAY + 1)).toEqual({ kind: 'expired' });
  });
});

describe('who may use a device', () => {
  const owner = {
    status: 'active' as const,
    isOwner: true,
    mfaCompletedAt: new Date(NOW - 2 * DAY),
    credentialsChangedAt: null,
    sessionsRevokedAt: null,
  };
  const device = { createdAt: new Date(NOW - DAY) };

  it('admits only the active, MFA-complete Owner', () => {
    expect(deviceUsableFor(owner, device)).toBe(true);
    expect(deviceUsableFor(null, device)).toBe(false);
    expect(deviceUsableFor({ ...owner, status: 'disabled' }, device)).toBe(false);
    expect(deviceUsableFor({ ...owner, isOwner: false }, device)).toBe(false);
    expect(deviceUsableFor({ ...owner, mfaCompletedAt: null }, device)).toBe(false);
  });

  it('admits a person the Owner created only while staff sign-in is on, under the same rules (DEC-717)', () => {
    const person = { ...owner, isOwner: false };
    expect(deviceUsableFor(person, device, false)).toBe(false);
    expect(deviceUsableFor(person, device, true)).toBe(true);
    expect(deviceUsableFor(owner, device, false)).toBe(true);
    for (const change of [{ status: 'disabled' as const }, { status: 'pending' as const }, { mfaCompletedAt: null }, { credentialsChangedAt: new Date(NOW) }]) {
      expect(deviceUsableFor({ ...person, ...change }, device, true)).toBe(false);
    }
  });

  it('says why a device stopped, and a deactivated person comes before anything else', () => {
    const held = { createdAt: device.createdAt, revokedReason: null };
    const later = new Date(NOW - 1000);
    expect(stopReasonOf(owner, { ...held, revokedReason: 'owner_revoked' })).toBe('removed');
    expect(stopReasonOf(owner, { ...held, revokedReason: 'expired' })).toBe('unused');
    expect(stopReasonOf({ ...owner, credentialsChangedAt: later }, held)).toBe('password_changed');
    expect(stopReasonOf({ ...owner, mfaCompletedAt: later }, held)).toBe('authenticator_replaced');
    for (const revokedReason of [null, 'owner_revoked', 'expired', 'credential_reuse'] as const) {
      expect(stopReasonOf({ ...owner, status: 'disabled', credentialsChangedAt: later }, { ...held, revokedReason })).toBe('deactivated');
    }
    // Everything else, a copied credential included, only asks for a new sign-in.
    for (const revokedReason of [null, 'credential_reuse', 'signed_out', 'registration_incomplete'] as const) {
      expect(stopReasonOf(owner, { ...held, revokedReason })).toBe('sign_in_again');
    }
    expect(stopReasonOf(null, held)).toBe('sign_in_again');
    // The Owner reset the authenticator, or reactivated the person: they connect one again.
    expect(stopReasonOf({ ...owner, status: 'pending', mfaCompletedAt: null }, held)).toBe('authenticator_replaced');
    expect(stopReasonOf({ ...owner, status: 'pending', mfaCompletedAt: null }, { ...held, revokedReason: 'owner_revoked' })).toBe('removed');
  });

  it('keeps the one device a person changed their password on, and no other (DEC-717)', () => {
    const changedAt = new Date(NOW - 1000);
    const changed = { ...owner, credentialsChangedAt: changedAt, sessionsRevokedAt: changedAt };
    expect(deviceUsableFor(changed, { ...device, confirmedAt: changedAt })).toBe(true);
    expect(deviceUsableFor(changed, { ...device, confirmedAt: null })).toBe(false);
    expect(deviceUsableFor(changed, { ...device, confirmedAt: new Date(NOW - 1001) })).toBe(false);
    // A later change stops it like any other, and says why.
    const again = { ...changed, credentialsChangedAt: new Date(NOW) };
    expect(deviceUsableFor(again, { ...device, confirmedAt: changedAt })).toBe(false);
    expect(stopReasonOf(again, { ...device, confirmedAt: changedAt, revokedReason: null })).toBe('password_changed');
    expect(stopReasonOf(changed, { ...device, confirmedAt: changedAt, revokedReason: null })).toBe('sign_in_again');
  });

  describe('why it is no longer signed in, for the Owner’s list', () => {
    const at = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000);
    const listed = { ...device, createdAt: at(100), confirmedAt: null, revokedAt: null, revokedReason: null, unusedSince: null };
    const ended = (reason: AccessEnd['reason'], secondsAgo: number): AccessEnd => ({ reason, at: at(secondsAgo) });
    // As the account is now, after everything below happened.
    const now = { userId: 'user_owner', ...owner, status: 'disabled' as const, credentialsChangedAt: at(10), sessionsRevokedAt: at(5) };

    it('says what ended the sign-in first, whatever happened to the person later and in whatever order it is given', () => {
      const all = [ended('deactivated', 5), ended('password_changed', 40), ended('authenticator_replaced', 10), ended('signed_out_everywhere', 200)];
      expect(endOf(now, listed, all)).toEqual({ reason: 'password_changed', at: at(40) });
      expect(endOf(now, listed, [...all].reverse())).toEqual({ reason: 'password_changed', at: at(40) });
      // One added after that is told what ended it.
      expect(endOf(now, { ...listed, createdAt: at(30) }, all)).toEqual({ reason: 'authenticator_replaced', at: at(10) });
      // So is the device a person changed their own password on, which stayed signed in then.
      expect(endOf(now, { ...listed, confirmedAt: at(40) }, all)).toEqual({ reason: 'authenticator_replaced', at: at(10) });
    });

    it('keeps what happened to the device itself when that came first, and not when it came later', () => {
      const signedOut = { ...listed, revokedAt: at(50), revokedReason: 'signed_out' };
      expect(endOf(now, signedOut, [ended('password_changed', 40)])).toEqual({ reason: 'signed_out', at: at(50) });
      expect(endOf(now, { ...signedOut, revokedAt: at(20) }, [ended('password_changed', 40)])).toEqual({ reason: 'password_changed', at: at(40) });
      const unused = { ...listed, unusedSince: at(50) };
      expect(endOf(now, unused, [ended('deactivated', 5)])).toEqual({ reason: 'unused', at: at(50) });
      expect(endOf(now, unused, [ended('deactivated', 60)])).toEqual({ reason: 'deactivated', at: at(60) });
    });

    it('never hides a copied sign-in behind something else', () => {
      const copied = { ...listed, revokedAt: at(20), revokedReason: 'credential_reuse' };
      expect(endOf(now, copied, [ended('password_changed', 40)])).toEqual({ reason: 'copied', at: at(20) });
    });

    it('falls back on the account as it is when the history says nothing', () => {
      expect(endOf(now, listed, [])).toEqual({ reason: 'deactivated', at: at(5) });
      expect(endOf({ ...now, status: 'active' }, { ...listed, createdAt: at(1) }, [ended('password_changed', 40)])).toEqual({ reason: 'sign_in_again', at: null });
    });
  });

  it('refuses a device registered before the authenticator was replaced, the password changed, or every session was ended', () => {
    expect(deviceUsableFor({ ...owner, mfaCompletedAt: new Date(NOW - 1000) }, device)).toBe(false);
    expect(deviceUsableFor({ ...owner, credentialsChangedAt: new Date(NOW - 1000) }, device)).toBe(false);
    expect(deviceUsableFor({ ...owner, sessionsRevokedAt: new Date(NOW - 1000) }, device)).toBe(false);
  });

  it('keeps the replaced key for fifteen minutes from the swap, then refuses it without revoking', () => {
    const credentials = ['41', '41'];
    const first = issueFirstCredential(credentials[0]!, KEYS);
    const second = deriveNextCredential(parsed(first), KEYS, 0);
    const windowMs = PREVIOUS_CREDENTIAL_SECONDS * 1000;
    const swapped = (ageMs: number | null) => stateAfter([first, second], { rotatedAt: ageMs === null ? null : new Date(NOW - ageMs) });

    expect(PREVIOUS_CREDENTIAL_SECONDS).toBe(900);
    expect(decidePresentation(swapped(windowMs), parsed(first), NOW)).toEqual({ kind: 'repeat' });
    expect(decidePresentation(swapped(windowMs + 1), parsed(first), NOW)).toEqual({ kind: 'refuse' });
    expect(decidePresentation(swapped(null), parsed(first), NOW)).toEqual({ kind: 'refuse' });
    expect(decidePresentation(swapped(windowMs + 1), parsed(second), NOW)).toEqual({ kind: 'rotate' });
  });
});
