import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Principal } from '../auth/principal.ts';

/**
 * The DROMEX device credential (section 26.2, DEC-580): what keeps the Owner's
 * phone or Windows program signed in to send and receive records, and nothing
 * more. Pure functions only; the registry owns the database.
 *
 * Format: `dxc1.<device id>.<generation>.<secret>.<tag>`, where the secret is
 * 32 bytes and the tag is an HMAC-SHA-256 over the device, the generation, and
 * the secret under a server key. Both are base64url without padding.
 *
 * - **Random and hashed.** The first secret is 256 random bits. The server
 *   stores only the SHA-256 of the whole credential, for the current one and
 *   the one before it.
 *
 * - **Replaced on use, and a lost reply never locks out.** Each use returns
 *   the next credential, whose secret is an HMAC of the presented secret under
 *   a server key. Because it is derived, not stored, the server can answer a
 *   repeat of the previous credential with exactly the same new one while
 *   storing only hashes. Without the server key, holding one credential never
 *   lets anyone compute the next.
 *
 * - **An older one is reuse.** The tag proves a credential was issued by this
 *   server for this device and generation, so a credential older than the
 *   previous one is recognised as genuine and superseded, and revokes the
 *   device. A credential with a bad tag is refused before any database work,
 *   so nobody can revoke a device by guessing its number.
 *
 * - **Never a session.** The prefix, the format, and the route that accepts it
 *   are disjoint from Better Auth's session tokens and cookies.
 */

export const DEVICE_CREDENTIAL_VERSION = 'dxc1';
/** How long a replaced credential still repeats that swap (DEC-712). */
export const PREVIOUS_CREDENTIAL_SECONDS = 15 * 60;

export const DEVICE_IDLE_EXPIRY_DAYS = 180;
export const DEVICE_IDLE_EXPIRY_MS = DEVICE_IDLE_EXPIRY_DAYS * 24 * 60 * 60 * 1000;

const SECRET_BYTES = 32;
const FORMAT = /^dxc1\.([1-9][0-9]{0,17})\.([1-9][0-9]{0,8})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;
const NEXT_CONTEXT = 'dromex-device-next-v1';
const TAG_CONTEXT = 'dromex-device-tag-v1';

/** Server keys, newest secret version first, aligned by version: `next[i]` and `tag[i]` belong together. */
export interface DeviceKeys {
  next: readonly Buffer[];
  tag: readonly Buffer[];
}

export interface ParsedDeviceCredential {
  deviceId: string;
  generation: number;
  secret: Buffer;
  tag: Buffer;
  /** The credential exactly as presented, for hashing. */
  text: string;
}

/** What the server holds for one device. Hashes only. */
export interface DeviceState {
  id: string;
  userId: string;
  generation: number;
  currentHash: Buffer;
  previousHash: Buffer | null;
  createdAt: Date;
  /** When its person last gave password and code on it again, to change their password (DEC-717). */
  confirmedAt: Date | null;
  lastUsedAt: Date;
  /** When the current credential replaced the previous one. */
  rotatedAt: Date | null;
  revokedAt: Date | null;
}

export type PresentationDecision =
  | { kind: 'rotate' }
  | { kind: 'repeat' }
  | { kind: 'reuse'; reason: 'superseded_credential' | 'credential_mismatch' }
  | { kind: 'expired' }
  | { kind: 'refuse' };

function toBase64Url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

function fromBase64Url(text: string): Buffer | null {
  const bytes = Buffer.from(text, 'base64url');
  // Only the canonical spelling is accepted, so one credential has one form.
  return bytes.length === SECRET_BYTES && toBase64Url(bytes) === text ? bytes : null;
}

function mac(key: Buffer, context: string, deviceId: string, generation: number, secret: Buffer): Buffer {
  return createHmac('sha256', key)
    .update(`${context}\u0000${deviceId}\u0000${generation}\u0000`, 'utf8')
    .update(secret)
    .digest();
}

function format(deviceId: string, generation: number, secret: Buffer, tagKey: Buffer): string {
  const tag = mac(tagKey, TAG_CONTEXT, deviceId, generation, secret);
  return `${DEVICE_CREDENTIAL_VERSION}.${deviceId}.${generation}.${toBase64Url(secret)}.${toBase64Url(tag)}`;
}

function assertKeys(keys: DeviceKeys): void {
  if (keys.next.length === 0 || keys.next.length !== keys.tag.length) {
    throw new Error('Device credentials require aligned server keys.');
  }
}

export function parseDeviceCredential(value: unknown): ParsedDeviceCredential | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  const match = FORMAT.exec(value);
  if (match === null) return null;
  const secret = fromBase64Url(match[3]!);
  const tag = fromBase64Url(match[4]!);
  if (secret === null || tag === null) return null;
  return { deviceId: match[1]!, generation: Number(match[2]!), secret, tag, text: value };
}

export function hashDeviceCredential(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

/** True when any retained server key made this tag. Constant time per key. */
export function verifyCredentialTag(parsed: ParsedDeviceCredential, keys: DeviceKeys): boolean {
  assertKeys(keys);
  let valid = false;
  for (const key of keys.tag) {
    const expected = mac(key, TAG_CONTEXT, parsed.deviceId, parsed.generation, parsed.secret);
    if (timingSafeEqual(expected, parsed.tag)) valid = true;
  }
  return valid;
}

/** Generation 1: 256 random bits, tagged with the newest key. */
export function issueFirstCredential(deviceId: string, keys: DeviceKeys): string {
  assertKeys(keys);
  return format(deviceId, 1, randomBytes(SECRET_BYTES), keys.tag[0]!);
}

/** The credential that follows `parsed`, under the key version at `keyIndex`. Deterministic. */
export function deriveNextCredential(parsed: ParsedDeviceCredential, keys: DeviceKeys, keyIndex: number): string {
  assertKeys(keys);
  const nextKey = keys.next[keyIndex];
  const tagKey = keys.tag[keyIndex];
  if (nextKey === undefined || tagKey === undefined) throw new Error('No such server key version.');
  const generation = parsed.generation + 1;
  const secret = mac(nextKey, NEXT_CONTEXT, parsed.deviceId, generation, parsed.secret);
  return format(parsed.deviceId, generation, secret, tagKey);
}

/**
 * The current credential re-derived from the previous one, trying every
 * retained key version, or `null` when none reproduces the stored hash (for
 * example after the secret it was made with was retired).
 */
export function repeatCredential(previous: ParsedDeviceCredential, state: DeviceState, keys: DeviceKeys): string | null {
  for (let index = 0; index < keys.next.length; index += 1) {
    const candidate = deriveNextCredential(previous, keys, index);
    if (timingSafeEqual(hashDeviceCredential(candidate), state.currentHash)) return candidate;
  }
  return null;
}

function sameHash(a: Buffer, b: Buffer | null): boolean {
  return b !== null && a.length === b.length && timingSafeEqual(a, b);
}

/**
 * What presenting a well-formed, correctly tagged credential means for this
 * device. Revocation is final; expiry is checked before anything else changes.
 */
export function decidePresentation(state: DeviceState, parsed: ParsedDeviceCredential, nowMs: number): PresentationDecision {
  if (state.revokedAt !== null) return { kind: 'refuse' };
  if (nowMs - state.lastUsedAt.getTime() > DEVICE_IDLE_EXPIRY_MS) return { kind: 'expired' };

  const presented = hashDeviceCredential(parsed.text);
  if (parsed.generation === state.generation) {
    return sameHash(presented, state.currentHash) ? { kind: 'rotate' } : { kind: 'reuse', reason: 'credential_mismatch' };
  }
  if (parsed.generation === state.generation - 1) {
    if (!sameHash(presented, state.previousHash)) return { kind: 'reuse', reason: 'credential_mismatch' };
    // A lost reply is answered again only for a short window from the swap.
    // After it the old credential is refused, which alone is not theft.
    const age = state.rotatedAt === null ? Number.POSITIVE_INFINITY : nowMs - state.rotatedAt.getTime();
    return age <= PREVIOUS_CREDENTIAL_SECONDS * 1000 ? { kind: 'repeat' } : { kind: 'refuse' };
  }
  if (parsed.generation < state.generation - 1) return { kind: 'reuse', reason: 'superseded_credential' };
  // A genuine credential newer than anything stored: the server database was
  // restored from before the device last rotated. That is not theft, so the
  // device is not revoked; it is refused and must be registered again.
  return { kind: 'refuse' };
}

/** What a device's sign-in time is compared as: the last time its person gave password and code on it. */
type SignedInDevice = Pick<DeviceState, 'createdAt'> & Partial<Pick<DeviceState, 'confirmedAt'>>;

function signedInAt(device: SignedInDevice): number {
  return Math.max(device.createdAt.getTime(), device.confirmedAt?.getTime() ?? Number.NEGATIVE_INFINITY);
}

/**
 * Whether the account a device belongs to may use it now: an active account
 * with MFA complete, and no authenticator replacement, password change, or
 * sign-out-everywhere since the device was registered, or confirmed again by
 * the person who changed their password on it. Anyone but the Owner
 * also needs the staff switch to be on (DEC-717); leaving it out means off. A
 * refusal here changes nothing.
 */
export function deviceUsableFor(
  principal: Pick<Principal, 'status' | 'isOwner' | 'mfaCompletedAt' | 'credentialsChangedAt' | 'sessionsRevokedAt'> | null,
  device: SignedInDevice,
  staffAllowed = false,
): boolean {
  if (principal === null || principal.status !== 'active') return false;
  if (principal.isOwner !== true && staffAllowed !== true) return false;
  if (!(principal.mfaCompletedAt instanceof Date)) return false;
  const registered = signedInAt(device);
  if (!Number.isFinite(registered) || registered < principal.mfaCompletedAt.getTime()) return false;
  if (principal.credentialsChangedAt !== null && registered < principal.credentialsChangedAt.getTime()) return false;
  if (principal.sessionsRevokedAt !== null && registered < principal.sessionsRevokedAt.getTime()) return false;
  return true;
}

/** Why a device stopped, as the app is told it. */
export type DeviceStopReason =
  | 'removed'
  | 'unused'
  | 'password_changed'
  | 'authenticator_replaced'
  | 'deactivated'
  | 'sign_in_again';

/** Why a device is no longer signed in, as the Owner is told. */
export type DeviceEndReason = DeviceStopReason | 'copied' | 'signed_out' | 'permissions_changed' | 'signed_out_everywhere';

/** Something in a person's history that signed every device of theirs out. */
export interface AccessEnd {
  reason: Extract<DeviceEndReason, 'password_changed' | 'authenticator_replaced' | 'deactivated' | 'permissions_changed' | 'signed_out_everywhere'>;
  at: Date;
}

/**
 * Why and when a device stopped working, for the Owner's list: the first thing
 * that ended its sign-in, which nothing that happens later changes. Only a
 * copied credential is told whatever came before it, because it is a warning.
 * `ends` is the history of its person, in any order. Without anything there the
 * account as it is now has to do, and `at` is `null` when no moment is
 * recorded, as while staff sign-in is switched off.
 */
export function endOf(
  principal: Principal,
  device: SignedInDevice & { revokedAt: Date | null; revokedReason: string | null; unusedSince: Date | null },
  ends: readonly AccessEnd[],
): { reason: DeviceEndReason; at: Date | null } {
  let own: { reason: DeviceEndReason; at: Date } | null = null;
  if (device.revokedAt !== null) {
    const reasons: Record<string, DeviceEndReason> = { owner_revoked: 'removed', credential_reuse: 'copied', expired: 'unused', signed_out: 'signed_out' };
    own = { reason: reasons[device.revokedReason ?? ''] ?? 'sign_in_again', at: device.revokedAt };
  } else if (device.unusedSince !== null) {
    own = { reason: 'unused', at: device.unusedSince };
  }
  if (own?.reason === 'copied') return own;

  const since = signedInAt(device);
  let first = own;
  for (const { reason, at } of ends) {
    if (at.getTime() > since && (first === null || at.getTime() < first.at.getTime())) first = { reason, at };
  }
  if (first !== null) return first;

  const reason = stopReasonOf(principal, device);
  const at = {
    password_changed: principal.credentialsChangedAt,
    // A person's reset stamps both; the Owner's own replacement is the new authenticator itself.
    authenticator_replaced: principal.mfaCompletedAt ?? principal.credentialsChangedAt,
  }[reason as string] ?? principal.sessionsRevokedAt;
  return { reason, at: at !== null && at.getTime() > signedInAt(device) ? at : null };
}

/**
 * What to tell the holder of a genuine credential about a device that may no
 * longer be used (DEC-717, section 28.4). A deactivated person comes first,
 * whatever else happened, because that is the one reason that locks the app
 * (DEC-573 (5)). A copied credential is not named: the one asking may be the
 * one who copied it, and the Owner sees it on the dashboard.
 */
export function stopReasonOf(
  principal: Pick<Principal, 'status' | 'mfaCompletedAt' | 'credentialsChangedAt'> | null,
  device: SignedInDevice & { revokedReason: string | null },
): DeviceStopReason {
  if (principal?.status === 'disabled') return 'deactivated';
  if (device.revokedReason === 'owner_revoked') return 'removed';
  if (device.revokedReason === 'expired') return 'unused';
  if (device.revokedReason !== null || principal === null) return 'sign_in_again';
  // Waiting to connect an authenticator again: the Owner reset it, or reactivated the person.
  if (principal.status === 'pending') return 'authenticator_replaced';
  const registered = signedInAt(device);
  if (principal.credentialsChangedAt !== null && registered < principal.credentialsChangedAt.getTime()) return 'password_changed';
  if (principal.mfaCompletedAt !== null && registered < principal.mfaCompletedAt.getTime()) return 'authenticator_replaced';
  return 'sign_in_again';
}
