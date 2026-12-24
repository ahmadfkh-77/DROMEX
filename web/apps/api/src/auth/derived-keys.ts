import { hkdfSync } from 'node:crypto';

import type { AuthSecret } from './config.ts';

/**
 * Purpose-bound server keys derived from the versioned authentication secret
 * (DEC-434). Each purpose gets its own HKDF-SHA-256 key, so a key used for one
 * job can never be replayed for another, and none of them is the secret
 * itself, which Better Auth uses to sign cookies.
 *
 * Keys are returned newest version first. A caller that only creates values
 * uses the first; a caller that must recognise values made before a rotation
 * tries every one.
 *
 * Nothing here logs, stores, or returns a secret value, and errors never
 * include one.
 */

export type ServerKeyPurpose =
  | 'password-attempt'
  | 'confirmation-attempt'
  | 'recovery-attempt'
  | 'recovery-address-attempt'
  | 'device-sign-in-name-attempt'
  | 'device-sign-in-address-attempt'
  | 'device-sign-in-ticket'
  | 'device-credential-next'
  | 'device-credential-tag';

const SALT = Buffer.from('dromex-server-key-v1', 'utf8');
const KEY_BYTES = 32;

export function deriveServerKeys(secrets: readonly AuthSecret[], purpose: ServerKeyPurpose): Buffer[] {
  if (!Array.isArray(secrets) || secrets.length === 0) {
    throw new Error('Server keys require at least one authentication secret.');
  }
  return [...secrets]
    .sort((a, b) => b.version - a.version)
    .map((secret) => {
      if (typeof secret.value !== 'string' || secret.value.length === 0) {
        throw new Error('A server key cannot be derived from an empty secret.');
      }
      return Buffer.from(hkdfSync('sha256', Buffer.from(secret.value, 'utf8'), SALT, `dromex:${purpose}`, KEY_BYTES));
    });
}
