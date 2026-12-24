import { randomInt } from 'node:crypto';

import { checkNewPassword, type PasswordPolicyReason } from '../auth/password-policy.ts';

/**
 * What the Owner types when creating a person (DEC-716), and the passwords the
 * server makes. Pure functions: no database, no logging, no echo of a value.
 */

/** Added by the server. `.invalid` is reserved and can never receive mail (DEC-578 (4)). */
export const PERSON_ADDRESS_ENDING = '@staff.dromex.invalid';

/** Mirrored by the check on `dromex_person.sign_in_name` (migration 0015). */
const SIGN_IN_NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const SIGN_IN_NAME_LENGTH = { min: 3, max: 32 } as const;
const NAME_LENGTH = { min: 2, max: 100 } as const;
/** Controls, bidirectional formatting that could disguise a name, and lone surrogates. */
const UNSAFE_IN_NAME = /[\p{Cc}\u202A-\u202E\u2066-\u2069\p{Cs}]/u;

/** Without 0, O, o, 1, l, I and i, so it can be read out or copied by hand. */
const PASSWORD_CHARACTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const PASSWORD_GROUPS = 4;
const PASSWORD_GROUP_LENGTH = 5;

export interface PersonInputErrors {
  name?: 'invalid';
  signInName?: 'invalid';
  password?: PasswordPolicyReason;
}

export interface NewPerson {
  name: string;
  signInName: string;
  /** `null` when the server is to make one. */
  password: string | null;
}

export function personAddress(signInName: string): string {
  return `${signInName}${PERSON_ADDRESS_ENDING}`;
}

/** Whether an address belongs to a created person, whatever its letter case. */
export function isPersonAddress(address: string): boolean {
  return address.trim().toLowerCase().endsWith(PERSON_ADDRESS_ENDING);
}

/** Twenty random characters in groups of five: about 115 bits. */
export function makePersonPassword(): string {
  const group = () =>
    Array.from({ length: PASSWORD_GROUP_LENGTH }, () => PASSWORD_CHARACTERS[randomInt(PASSWORD_CHARACTERS.length)]).join('');
  return Array.from({ length: PASSWORD_GROUPS }, group).join('-');
}

export function checkTypedPassword(password: string | null): PasswordPolicyReason | null {
  if (password === null) return null;
  const result = checkNewPassword(password);
  return result.ok ? null : result.reason;
}

/** The values as stored, or every field that must be corrected. Never throws. */
export function readNewPerson(input: {
  name: unknown;
  signInName: unknown;
  password: string | null;
}): { ok: true; person: NewPerson } | { ok: false; fields: PersonInputErrors } {
  const fields: PersonInputErrors = {};

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const nameLength = Array.from(name).length;
  if (nameLength < NAME_LENGTH.min || nameLength > NAME_LENGTH.max || UNSAFE_IN_NAME.test(name)) fields.name = 'invalid';

  const signInName = typeof input.signInName === 'string' ? input.signInName.trim().toLowerCase() : '';
  if (
    signInName.length < SIGN_IN_NAME_LENGTH.min ||
    signInName.length > SIGN_IN_NAME_LENGTH.max ||
    !SIGN_IN_NAME.test(signInName)
  ) {
    fields.signInName = 'invalid';
  }

  const password = checkTypedPassword(input.password);
  if (password !== null) fields.password = password;

  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, person: { name, signInName, password: input.password } };
}
