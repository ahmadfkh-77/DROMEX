import type { SecurityAuditEventType } from '../auth/security-audit.ts';
import type { Tone, Words } from './record-words.ts';

/**
 * Sign-ins, accounts and devices in plain words (DEC-582, DEC-741). Every
 * event the server can write has words, also those it no longer writes: the
 * old ones may still be kept.
 */

export type EventKind = 'sign_in' | 'account';
/** Where it was done. `server`: a typed command, or the server by itself. */
export type EventPlace = 'website' | 'owner_website' | 'device' | 'server';

export interface AuditedEvent {
  type: SecurityAuditEventType;
  reason: string | null;
  actorName: string | null;
  targetName: string | null;
  deviceName: string | null;
}
export interface EventWords extends Words {
  kind: EventKind;
  place: EventPlace;
}

type Given = Omit<AuditedEvent, 'type'>;
type Says = string | ((event: Given) => string);
interface Entry {
  kind: EventKind;
  place: EventPlace;
  tag: string;
  tone: Tone;
  title: Says;
  sub?: Says;
}

const whose = ({ targetName, actorName }: Given) => targetName ?? actorName ?? 'a person';
const device = ({ deviceName }: Given) => deviceName ?? 'a phone or laptop';
const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

const REFUSED: Record<string, string> = {
  invalid_credentials: 'Wrong password',
  invalid_password: 'Wrong password',
  invalid_code: 'Wrong code',
  sign_in_expired: 'The sign-in took too long',
  not_permitted: 'This account may not sign in here',
  device_limit: 'Too many phones and laptops',
  device_taken: 'The device holds the records of somebody else',
};
const refused = ({ reason }: Given) => REFUSED[reason ?? ''] ?? 'Sign-in refused';
const tried = ({ reason, targetName, actorName }: Given) => {
  const name = targetName ?? actorName;
  if (name !== null) return `Somebody tried to sign in as ${name}`;
  return reason === 'invalid_credentials' ? 'No account has the name that was typed' : 'Nothing was opened';
};

const signIn = (place: EventPlace, tag: string, tone: Tone, title: Says, sub?: Says): Entry => ({ kind: 'sign_in', place, tag, tone, title, ...(sub === undefined ? {} : { sub }) });
const account = (tag: string, tone: Tone, title: Says, sub?: Says, place: EventPlace = 'owner_website'): Entry => ({ kind: 'account', place, tag, tone, title, ...(sub === undefined ? {} : { sub }) });

/** The Owner's own way back in with a recovery code, on the website. */
const recovery = (tag: string, tone: Tone, title: string) => account(tag, tone, title, 'The Owner got back in with a recovery code', 'website');
/** The typed commands on the server. */
const command = (tag: string, tone: Tone, title: string) => account(tag, tone, title, 'With a typed command on the server', 'server');
/** Not written any more since DEC-722. */
const old = (title: string) => account('Earlier', 'calm', title, 'From the invitations and emails that are no longer used');

export const EVENT_WORDS: Readonly<Record<SecurityAuditEventType, Entry>> = {
  sign_in_succeeded: signIn('website', 'Signed in', 'calm', (event) => `${capital(whose(event))} signed in`, 'With the password and the code'),
  sign_in_failed: signIn('website', 'Refused', 'stop', refused, tried),
  sign_in_blocked: signIn('website', 'Blocked', 'stop', 'Too many wrong passwords', tried),
  signed_out: signIn('website', 'Signed out', 'calm', (event) => `${capital(whose(event))} signed out`),
  device_registered: signIn('device', 'Signed in', 'calm', (event) => `${capital(whose(event))} signed in on ${device(event)}`, 'With the password and the code'),
  device_registration_refused: signIn('device', 'Refused', 'stop', refused, tried),
  device_sign_in_failed: signIn('device', 'Refused', 'stop', refused, tried),
  device_sign_in_blocked: signIn('device', 'Blocked', 'stop', 'Too many wrong passwords', tried),
  person_set_up: signIn('device', 'Signed in', 'calm', (event) => `${capital(whose(event))} connected an authenticator`, 'A sign-in now needs its code'),
  owner_route_refused: signIn('owner_website', 'Refused', 'stop', 'A page of the Owner was refused', 'Somebody who is not the Owner asked for it'),

  device_revoked: account('Removed', 'stop', (event) => capital(device(event)), 'It can no longer send or get records'),
  device_revocation_refused: account('Refused', 'stop', 'A device was not removed', 'Nothing was changed'),
  device_credential_reused: account('Stopped', 'stop', (event) => capital(device(event)), 'An old copy of its sign-in was used, so it was signed out for safety', 'device'),
  owner_confirmed: account('Confirmed', 'calm', 'Password and code of the Owner'),
  owner_confirmation_failed: account('Refused', 'stop', refused, 'Asked before a change. Nothing was changed'),
  person_create_started: account('Started', 'calm', 'A new account'),
  person_created: account('Added', 'good', (event) => `Account of ${whose(event)}`),
  person_password_changed: account('Changed', 'edit', (event) => `New password for ${whose(event)}`, 'The password itself is never shown'),
  person_deactivated: account('Switched off', 'stop', (event) => `Account of ${whose(event)}`, 'This person can no longer sign in'),
  person_reactivated: account('Switched on', 'good', (event) => `Account of ${whose(event)}`, 'This person can sign in again'),
  person_change_refused: account('Refused', 'stop', 'A change of an account was refused', 'Nothing was changed'),
  person_change_failed: account('Not finished', 'stop', 'A change of an account was interrupted', 'Open the person under Accounts and look'),
  person_permissions_changed: account('Changed', 'edit', (event) => `Permissions of ${whose(event)}`, 'What changed stands with the person, under Accounts'),
  person_authenticator_reset: account('Changed', 'edit', (event) => `Authenticator of ${whose(event)}`, 'They connect a new one at the next sign-in'),
  person_own_password_changed: account('Changed', 'edit', (event) => `Password of ${whose(event)}`, 'By this person. The password itself is never shown', 'device'),
  person_own_password_refused: account('Refused', 'stop', (event) => `New password of ${whose(event)}`, 'Nothing was changed', 'device'),
  person_signed_out_everywhere: account('Signed out', 'stop', (event) => `${capital(whose(event))}, on every phone and laptop`),
  backup_put_back: account('Put back', 'edit', 'An older backup', 'Every sign-in ended', 'server'),
  admin_account_disabled: account('Switched off', 'stop', (event) => `Account of ${whose(event)}`),
  admin_account_enabled: account('Switched on', 'good', (event) => `Account of ${whose(event)}`),
  admin_account_sessions_revoked: account('Signed out', 'stop', (event) => capital(whose(event))),
  admin_account_session_revoked: account('Signed out', 'stop', (event) => capital(whose(event))),
  admin_account_session_cleanup_incomplete: account('Not finished', 'stop', (event) => `Old sign-ins of ${whose(event)}`, 'Some could not be cleared. They no longer open anything'),
  admin_account_action_refused: account('Refused', 'stop', 'A change of an account was refused', 'Nothing was changed'),

  recovery_code_accepted: recovery('Recovery', 'edit', 'A recovery code was used'),
  recovery_code_rejected: account('Refused', 'stop', 'Wrong recovery code', 'Nothing was opened', 'website'),
  recovery_session_created: recovery('Recovery', 'edit', 'The Owner began to connect a new authenticator'),
  other_sessions_revoked: recovery('Signed out', 'stop', 'Every other sign-in of the Owner'),
  replacement_started: recovery('Recovery', 'edit', 'A new authenticator was offered'),
  old_factor_disabled: recovery('Removed', 'stop', 'The old authenticator of the Owner'),
  new_totp_rejected: account('Refused', 'stop', 'Wrong code of the new authenticator', 'It was not connected yet', 'website'),
  new_totp_verified: recovery('Recovery', 'edit', 'The new authenticator gave the right code'),
  replacement_completed: recovery('Changed', 'edit', 'Authenticator of the Owner'),
  replacement_failed: account('Not finished', 'stop', 'A new authenticator for the Owner', 'It was not connected', 'website'),
  recovery_expired: account('Not finished', 'calm', 'The recovery of the Owner took too long', 'It ended by itself', 'website'),
  recovery_abandoned: account('Not finished', 'calm', 'The recovery of the Owner was given up', undefined, 'website'),
  recovery_sessions_revoked: recovery('Signed out', 'stop', 'Every sign-in of the recovery'),
  terminal_recovery_required: account('Recovery', 'stop', 'The Owner needs the command on the server', 'The old authenticator is gone and the new one was not connected', 'website'),

  terminal_recovery_requested: command('Recovery', 'edit', 'A recovery of the Owner began'),
  terminal_identity_verified: command('Recovery', 'edit', 'The password of the Owner was right'),
  terminal_password_rejected: command('Refused', 'stop', 'Wrong password of the Owner'),
  terminal_recovery_concurrent_refused: command('Refused', 'stop', 'A second recovery at the same time'),
  terminal_stale_recovery_cleared: command('Recovery', 'calm', 'An old, unfinished recovery was cleared'),
  terminal_recovery_refused: command('Refused', 'stop', 'A recovery of the Owner'),
  recovery_code_retrieved: command('Recovery', 'edit', 'A recovery code of the Owner was shown'),
  owner_emergency_mfa_reset: command('Removed', 'stop', 'The authenticator of the Owner'),
  terminal_replacement_started: command('Recovery', 'edit', 'A new authenticator was offered'),
  terminal_old_factor_removed: command('Removed', 'stop', 'The old authenticator of the Owner'),
  terminal_new_totp_rejected: command('Refused', 'stop', 'Wrong code of the new authenticator'),
  terminal_new_totp_verified: command('Recovery', 'edit', 'The new authenticator gave the right code'),
  terminal_recovery_codes_issued: command('Recovery', 'edit', 'New recovery codes were made'),
  terminal_sessions_revoked: command('Signed out', 'stop', 'Every sign-in of the Owner'),
  terminal_recovery_completed: command('Changed', 'edit', 'The recovery of the Owner is finished'),
  terminal_recovery_failed: command('Not finished', 'stop', 'The recovery of the Owner'),
  terminal_recovery_abandoned: command('Not finished', 'calm', 'The recovery of the Owner was given up'),
  lost_recovery_started: command('Recovery', 'stop', 'Somebody began to replace the password and the authenticator of the Owner'),
  lost_recovery_cancelled: account('Stopped', 'good', 'The replacement of the Owner’s password and authenticator'),
  lost_recovery_wait_skipped: command('Recovery', 'edit', 'The waiting time of the recovery was skipped'),
  lost_recovery_apply_started: command('Recovery', 'edit', 'The recovery of the Owner is being carried out'),
  lost_recovery_applied: command('Changed', 'stop', 'Password and authenticator of the Owner'),
  lost_recovery_failed: command('Not finished', 'stop', 'The recovery of the Owner'),
  lost_recovery_refused: command('Refused', 'stop', 'A recovery of the Owner'),

  admin_invitation_created: old('An invitation was made'),
  admin_invitation_resent: old('An invitation was sent again'),
  admin_invitation_superseded: old('An invitation was replaced'),
  admin_invitation_cancelled: old('An invitation was cancelled'),
  admin_invitation_expired: old('An invitation ended'),
  admin_invitation_delivery_accepted: old('An invitation was sent'),
  admin_invitation_delivery_failed: old('An invitation was not sent'),
  admin_invitation_refused: old('An invitation was refused'),
  admin_invitation_acceptance_refused: old('An invitation was not accepted'),
  admin_invitation_identity_created: old('An invited account was made'),
  admin_invitation_identity_resumed: old('An invited person went on'),
  admin_invitation_password_rejected: old('A password was refused'),
  admin_invitation_totp_enrolment_started: old('An authenticator was offered'),
  admin_invitation_totp_rejected: old('A wrong code'),
  admin_invitation_totp_verified: old('An authenticator was connected'),
  admin_invitation_recovery_codes_issued: old('Recovery codes were made'),
  admin_invitation_sessions_revoked: old('Sign-ins ended'),
  admin_invitation_accepted: old('An invitation was accepted'),
  password_reset_requested: old('A new password was asked for'),
  password_reset_request_suppressed: old('A new password was asked for again'),
  password_reset_superseded: old('A password link was replaced'),
  password_reset_expired: old('A password link ended'),
  password_reset_delivery_accepted: old('A password link was sent'),
  password_reset_delivery_failed: old('A password link was not sent'),
  password_reset_rejected: old('A password link was refused'),
  password_reset_claimed: old('A password link was used'),
  password_reset_failed: old('A new password was not saved'),
  password_reset_sessions_revoked: old('Sign-ins ended'),
  password_reset_session_revocation_incomplete: old('Some sign-ins did not end'),
  password_reset_completed: old('A new password was saved'),
  password_changed_notification_accepted: old('A message about a new password was sent'),
  password_changed_notification_failed: old('A message about a new password was not sent'),
};

/** Said again, with more, by the line that follows them. A wrong password or code is not hidden. */
export const HIDDEN_EVENTS: readonly SecurityAuditEventType[] = ['owner_confirmed', 'person_create_started'];

/** A device that ended without the Owner: signed out on it, not used for long, or stopped for safety. */
const ENDED: Record<string, Pick<Entry, 'tag' | 'tone' | 'sub' | 'kind'>> = {
  signed_out: { kind: 'sign_in', tag: 'Signed out', tone: 'calm', sub: 'On the device itself' },
  expired: { kind: 'sign_in', tag: 'Ended', tone: 'calm', sub: 'It was not used for a long time' },
  credential_reuse: { kind: 'account', tag: 'Stopped', tone: 'stop', sub: 'An old copy of its sign-in was used, so it was signed out for safety' },
};
/** The reasons of `device_revoked` that count as sign-ins done on the device, for the questions to the database. */
export const ENDED_ON_DEVICE: readonly string[] = ['signed_out', 'expired'];

const say = (says: Says | undefined, event: Given) => (typeof says === 'function' ? says(event) : says);

export function wordsForEvent({ type, ...event }: AuditedEvent): EventWords {
  const entry = EVENT_WORDS[type];
  const ended = type === 'device_revoked' ? ENDED[event.reason ?? ''] : undefined;
  const sub = say(ended?.sub ?? entry.sub, event);
  return {
    kind: ended?.kind ?? entry.kind,
    place: ENDED_ON_DEVICE.includes(event.reason ?? '') && ended !== undefined ? 'device' : entry.place,
    tag: ended?.tag ?? entry.tag,
    tone: ended?.tone ?? entry.tone,
    title: say(entry.title, event)!,
    sub: sub === undefined ? [] : [sub],
    facts: [],
    changes: [],
  };
}

/** The events somebody means who types these words. */
export function eventsCalled(typed: string): SecurityAuditEventType[] {
  const words = typed.trim().toLowerCase();
  if (words === '') return [];
  const nobody: Given = { reason: null, actorName: null, targetName: null, deviceName: null };
  return (Object.keys(EVENT_WORDS) as SecurityAuditEventType[]).filter((type) => {
    const { tag, title, sub } = EVENT_WORDS[type];
    return `${tag} ${say(title, nobody)} ${say(sub, nobody) ?? ''}`.toLowerCase().includes(words);
  });
}
