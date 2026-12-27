/**
 * The one error terminal Owner recovery raises (DEC-437).
 *
 * Every message is a fixed string chosen by code. No message, stack, or
 * property ever carries a password, code, TOTP secret, cookie, email, user id,
 * connection string, SQL text, or an underlying driver, Better Auth, or
 * terminal error: an unexpected failure is reported as `failed` and its cause
 * is dropped, so nothing sensitive can reach a terminal or a log this way.
 */

export type TerminalRecoveryCode =
  | 'not_interactive'
  | 'cancelled'
  | 'in_progress'
  | 'not_eligible'
  | 'version_mismatch'
  | 'schema_mismatch'
  | 'throttled'
  | 'not_confirmed'
  | 'verification_failed'
  | 'totp_attempts_exhausted'
  | 'totp_locked'
  | 'factor_changed'
  | 'session_remains'
  | 'failed';

const CLOSED = 'Your account stays closed until you run the same command again to the end.';
const PERHAPS_CLOSED = 'If your password was accepted, your account stays closed until you run the same command again to the end.';

const MESSAGES: Record<TerminalRecoveryCode, string> = {
  not_interactive: 'This works only at a screen, with a person in front of it. Nothing was changed.',
  cancelled: `Stopped. ${PERHAPS_CLOSED}`,
  in_progress: 'This command is already running in another window. Nothing was changed.',
  not_eligible: 'There is not exactly one Owner account that can be used. Nothing was changed.',
  version_mismatch: 'The sign-in part of this version is not the one that was tested. Nothing was changed.',
  schema_mismatch: 'The tables of the database do not belong to this version. Nothing was changed.',
  throttled: 'The password was wrong too often. Wait 15 minutes, then run the same command again. Nothing was changed.',
  not_confirmed: `What you typed was not right. ${PERHAPS_CLOSED}`,
  verification_failed: 'That password is not right. Nothing was changed. If you do not know it any more: sudo dromex owner lost-everything',
  totp_attempts_exhausted: `The code was wrong five times. ${CLOSED}`,
  totp_locked: `Too many wrong codes. Wait 15 minutes. ${CLOSED}`,
  factor_changed: 'Something else changed the account at the same moment. Nothing was taken away. Run the same command again.',
  session_remains: `A sign-in could not be ended. ${CLOSED}`,
  failed: `Something went wrong. ${CLOSED}`,
};

export class TerminalRecoveryError extends Error {
  readonly code: TerminalRecoveryCode;

  constructor(code: TerminalRecoveryCode) {
    super(MESSAGES[code]);
    this.name = 'TerminalRecoveryError';
    this.code = code;
  }
}
