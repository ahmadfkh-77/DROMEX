import { checkNewPassword } from '../auth/password-policy.ts';
import { OwnerProvisioningError } from './errors.ts';

/** What an operator enters. */
export interface OwnerDraft {
  name: string;
  email: string;
  password: string;
  passwordConfirmation: string;
}

/** A validated draft. The confirmation has served its purpose and is gone. */
export interface OwnerInput {
  name: string;
  /** Trimmed and lower-cased, exactly as Better Auth stores it. */
  email: string;
  /** Exactly as entered: never trimmed, normalised, or case-folded. */
  password: string;
}

const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;

/**
 * A deliberately conservative address shape, and a strict subset of the
 * address syntax Better Auth itself accepts, so an address that passes here
 * is never rejected by Better Auth after provisioning has started writing.
 */
const EMAIL_SHAPE =
  /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

const CONTROL_CHARACTER = /\p{Cc}/u;

/** The name as it is stored: without spaces around it. */
export function checkOwnerName(typed: unknown): string {
  const name = typeof typed === 'string' ? typed.trim() : '';
  if (name.length === 0 || name.length > MAX_NAME_LENGTH || CONTROL_CHARACTER.test(name)) {
    throw new OwnerProvisioningError('invalid_name');
  }
  return name;
}

/** The sign-in name as it is stored: in small letters, without spaces around it. */
export function checkOwnerEmail(typed: unknown): string {
  const email = typeof typed === 'string' ? typed.trim().toLowerCase() : '';
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_SHAPE.test(email)) {
    throw new OwnerProvisioningError('invalid_email');
  }
  return email;
}

/**
 * The shared policy (DEC-488): length exactly as Better Auth measures it, then
 * the common-password blocklist. Surrounding whitespace in a password is
 * permitted and preserved, matching the existing policy: `hashPassword` passes
 * passwords through unchanged, and trimming here would silently change it.
 */
export function checkOwnerPassword(password: string): void {
  const policy = checkNewPassword(password);
  if (!policy.ok) {
    throw new OwnerProvisioningError(policy.reason === 'common' ? 'common_password' : 'invalid_password');
  }
}

/**
 * Validates an Owner draft completely before any database connection or
 * Better Auth call is made.
 */
export function validateOwnerDraft(draft: OwnerDraft): OwnerInput {
  const name = checkOwnerName(draft.name);
  const email = checkOwnerEmail(draft.email);
  const { password, passwordConfirmation } = draft;
  checkOwnerPassword(password);
  if (passwordConfirmation !== password) {
    throw new OwnerProvisioningError('confirmation_mismatch');
  }
  return { name, email, password };
}
