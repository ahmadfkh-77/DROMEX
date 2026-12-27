/**
 * The one error Owner provisioning raises.
 *
 * Every message is a fixed string chosen by code. No message, stack, or
 * property ever carries a password, confirmation, email, name, user id,
 * connection string, SQL text, or an underlying driver or Better Auth error:
 * an unexpected failure is reported as `failed` and its cause is dropped, so
 * nothing sensitive can reach a terminal or a log by way of an error.
 */

export type OwnerProvisioningCode =
  | 'invalid_name'
  | 'invalid_email'
  | 'invalid_password'
  | 'common_password'
  | 'confirmation_mismatch'
  | 'not_interactive'
  | 'cancelled'
  | 'owner_exists'
  | 'in_progress'
  | 'different_pending_email'
  | 'identity_conflict'
  | 'verification_failed'
  | 'session_remains'
  | 'totp_attempts_exhausted'
  | 'totp_locked'
  | 'failed';

const MESSAGES: Record<OwnerProvisioningCode, string> = {
  invalid_name: 'Your name must have 1 to 100 signs.',
  invalid_email: 'The sign-in name must look like an e-mail address, for example river-lamp-47@example.com',
  invalid_password: 'A password must have 15 to 128 signs.',
  common_password: 'That password is too easy to guess. Please choose another one.',
  confirmation_mismatch: 'The two passwords are not the same. Please type both again.',
  not_interactive: 'This works only at a screen, with a person in front of it. Nothing was changed.',
  cancelled: 'Stopped. There is no Owner account yet. To go on, run the same command again.',
  owner_exists: 'There is already an Owner account. Nothing was changed.',
  in_progress: 'This command is already running in another window. Nothing was changed.',
  different_pending_email: 'The account was begun with another sign-in name. Please use that one. Nothing was changed.',
  identity_conflict: 'That sign-in name is already used. Please choose another one. Nothing was changed.',
  verification_failed: 'That is not the password you chose the first time. Nothing was changed.',
  session_remains: 'A sign-in could not be ended, so the account is not ready yet. Run the same command again.',
  totp_attempts_exhausted: 'The code was wrong five times. The account is not ready yet. Run the same command again.',
  totp_locked: 'Too many wrong codes. The account is not ready yet. Wait 15 minutes, then run the same command again.',
  failed: 'Something went wrong. The account is not ready yet. Run the same command again.',
};

export class OwnerProvisioningError extends Error {
  readonly code: OwnerProvisioningCode;

  constructor(code: OwnerProvisioningCode) {
    super(MESSAGES[code]);
    this.name = 'OwnerProvisioningError';
    this.code = code;
  }
}
