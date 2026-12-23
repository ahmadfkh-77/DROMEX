import type { CancelFailureKey } from './machine.ts';

/** Every word on the Recovery status screen, in one place (approved mockup: owner-recovery-status-mockup.html). */
export const RS = {
  title: 'Owner account recovery',
  eyebrow: 'Recovery status',
  loading: 'Loading the recovery status…',
  loadFailed: 'Could not load the recovery status. Try again.',
  network: 'Could not reach the server. Try again.',
  retry: 'Try again',
  signIn: 'Sign in again',
  notOwner: 'This page is for the Owner account only.',
  endedBody: 'Your session has ended. Sign in again to see the recovery status.',

  noneBadge: 'No recovery open',
  noneBody: 'No Owner recovery is waiting or running. Your password, authenticator and sessions are unchanged.',
  noneHelp:
    'A recovery is started only by a command typed on the server, for the case where the password, the authenticator and the recovery codes are all lost. If one is ever started, this page and every registered device show a warning, and you have 24 hours to cancel it here.',

  alertWaiting: 'An Owner recovery was started on the server. If you did not start it, cancel it now.',
  alertSkipped: 'The 24-hour wait was removed on the server. This recovery can be applied at any moment.',
  alertApplying: 'This recovery is being applied now. Nobody can sign in until it finishes.',

  badgeWaiting: 'Waiting',
  badgeNow: 'Can be applied now',
  badgeApplying: 'Applying',

  startedLabel: 'Started',
  earliestLabel: 'Earliest it can be applied',
  skippedLabel: 'Wait skipped on the server',
  yes: 'Yes',
  no: 'No',
  now: 'Now',
  serverTime: '(server time)',

  doNothingTitle: 'What happens if you do nothing',
  doNothingSteps: [
    'After the wait, the person with server access can apply it.',
    'Your password is replaced, your authenticator and recovery codes are removed, and every sign-in and device is signed out.',
    'You then run the terminal recovery once on the server to set a new authenticator and recovery codes.',
  ],
  skippedHelp:
    'Skipping the wait is a server command the Owner or whoever has server access can type. If you did not ask for it, cancel now, then change your password.',
  applyingHelp: 'It can no longer be cancelled. When it finishes, every session and device is signed out.',

  cancelButton: 'Cancel this recovery',
  cancelHelp:
    'Cancelling needs your password and an authenticator code again. It stops this recovery. It does not change your password or sessions.',

  dialogTitle: 'Cancel this recovery?',
  dialogBody: 'Enter your password and the code from your authenticator app. A recovery code is not accepted here.',
  passwordLabel: 'Password',
  codeLabel: 'Authenticator code',
  confirmButton: 'Confirm and cancel recovery',
  confirming: 'Cancelling…',
  keepButton: 'Keep it, go back',
  dialogFoot: 'The confirmation lasts 10 minutes and is used up by this one cancel.',

  cancelledTitle: 'Cancelled',
  cancelledBody:
    'The recovery was cancelled. Nothing was changed: your password, authenticator and sessions are as before.',
  cancelledHelp:
    'A server command can reopen a cancelled recovery for 7 days. After that a new one must be started, with its own 24-hour wait. If you did not expect this, change your password.',

  bannerText: 'An Owner recovery is open on the server.',
  bannerLink: 'See the recovery status',

  failures: {
    wrongCredentials: 'The password or the code was not accepted. Nothing was cancelled. You can try again.',
    codeFormat: 'Enter your password and a code of exactly six digits.',
    rateLimited: 'Too many attempts. Wait 15 minutes, then try again. You can also cancel with a command on the server.',
    confirmationExpired: 'The confirmation has expired. Enter your password and a new code to try again.',
    notAllowed: 'This account is not allowed to cancel a recovery. Nothing was cancelled.',
    applying: 'This recovery is already being applied and can no longer be cancelled. Sign-in is closed until it finishes.',
    nothingToCancel: 'There is nothing to cancel. The recovery was already cancelled or finished. The page has been refreshed.',
    network: 'Could not reach the server. Nothing was cancelled. Try again.',
    unexpected: 'Something unexpected happened. Nothing was confirmed as cancelled. Reload the page and check the status.',
  } satisfies Record<CancelFailureKey, string>,
} as const;

export function rateLimitedText(seconds: number | null): string {
  if (seconds === null) return RS.failures.rateLimited;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many attempts. Try again in about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}. You can also cancel with a command on the server.`;
}

export function waitText(hours: number, minutes: number): string {
  return hours > 0 ? `in ${hours} h ${minutes} min` : `in ${minutes} min`;
}
