/**
 * The rules the Accounts screens apply before asking the server, and the words
 * they use for its answers. Pure, so they are unit tested alone. The server
 * checks every one of them again.
 */

import type { ApiResult } from '../recovery-status/machine.ts';
import type { Device, HistoryEntry, PersonSummary } from './api.ts';

export interface Area {
  id: string;
  label: string;
  actions: Array<{ key: string; label: string }>;
}

// -- What the Owner types ----------------------------------------------------

/** One line, 3 to 500 characters, no control or bidirectional formatting character. */
const REFUSED = /[\p{Cc}\u202A-\u202E\u2066-\u2069\p{Cs}]/u;

export function checkReason(value: string): string | null {
  if (REFUSED.test(value)) return null;
  const reason = value.trim();
  const length = Array.from(reason).length;
  return length >= 3 && length <= 500 ? reason : null;
}

export interface Draft {
  name: string;
  signInName: string;
  typeOwn: boolean;
  password: string;
}

export interface DraftErrors {
  name?: string;
  signInName?: string;
  password?: string;
}

export const NAME_MESSAGE = 'Type the person’s name, 2 to 100 characters.';
export const SIGN_IN_NAME_MESSAGE = 'Use 3 to 32 letters a to z or numbers, with single dots or dashes between them.';
export const NAME_TAKEN_MESSAGE = 'This name is already used, or was used before. Choose another.';
export const PASSWORD_MESSAGES: Record<string, string> = {
  too_short: 'Too short. Use at least 15 characters.',
  too_long: 'Too long. Use at most 128 characters.',
  common: 'This password is too common. Choose another.',
};

const SIGN_IN_NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

export function checkDraft(draft: Draft): { draft: Draft; errors: DraftErrors } {
  const clean = { ...draft, name: draft.name.trim(), signInName: draft.signInName.trim().toLowerCase() };
  const errors: DraftErrors = {};
  const length = Array.from(clean.name).length;
  if (length < 2 || length > 100 || REFUSED.test(clean.name)) errors.name = NAME_MESSAGE;
  if (clean.signInName.length < 3 || clean.signInName.length > 32 || !SIGN_IN_NAME.test(clean.signInName)) errors.signInName = SIGN_IN_NAME_MESSAGE;
  if (clean.typeOwn && clean.password.length < 15) errors.password = PASSWORD_MESSAGES['too_short']!;
  if (clean.typeOwn && clean.password.length > 128) errors.password = PASSWORD_MESSAGES['too_long']!;
  return { draft: clean, errors };
}

// -- Ticks -------------------------------------------------------------------

/**
 * The list after one box is ticked or unticked, keeping the server's rules:
 * every action needs View, and Change prices needs See prices.
 */
export function toggleTick(ticks: ReadonlySet<string>, key: string, on: boolean): Set<string> {
  const next = new Set(ticks);
  const [area, action] = key.split('.') as [string, string];
  if (on) {
    next.add(key).add(`${area}.view`);
    if (action === 'change_prices') next.add(`${area}.see_prices`);
  } else {
    next.delete(key);
    if (action === 'view') for (const tick of [...next]) if (tick.startsWith(`${area}.`)) next.delete(tick);
    if (action === 'see_prices') next.delete(`${area}.change_prices`);
  }
  return next;
}

export interface Difference {
  given: string[];
  taken: string[];
}

/** What a save would give and take away, in plain words. */
export function difference(
  areas: readonly Area[],
  before: { ticks: ReadonlySet<string>; all: boolean },
  after: { ticks: ReadonlySet<string>; all: boolean },
): Difference {
  const result: Difference = { given: [], taken: [] };
  for (const area of areas) {
    for (const { key, label } of area.actions) {
      if (after.ticks.has(key) && !before.ticks.has(key)) result.given.push(`${area.label}: ${label}`);
      if (before.ticks.has(key) && !after.ticks.has(key)) result.taken.push(`${area.label}: ${label}`);
    }
  }
  if (after.all && !before.all) result.given.push('All projects');
  if (before.all && !after.all) result.taken.push('All projects');
  return result;
}

/** One line for each area with something ticked, as the person page reads it. */
export function summarize(areas: readonly Area[], ticks: ReadonlySet<string>): Array<{ area: string; actions: string; pricesHidden: boolean }> {
  return areas.flatMap((area) => {
    const on = area.actions.filter((action) => ticks.has(action.key));
    if (on.length === 0) return [];
    const pricesHidden = area.actions.some((action) => action.key.endsWith('.see_prices') && !ticks.has(action.key));
    return [{ area: area.label, actions: on.map((action) => action.label.toLowerCase()).join(', '), pricesHidden }];
  });
}

// -- People and devices in words ----------------------------------------------

export type PersonStatus = 'waiting' | 'again' | 'expired' | 'active' | 'deactivated';

/** What the page calls a person's state. An expired password comes first: nobody can sign in with it. */
export function statusOf(person: Pick<PersonSummary, 'state' | 'firstSignInAt' | 'passwordExpired'>): PersonStatus {
  if (person.state === 'deactivated') return 'deactivated';
  if (person.passwordExpired) return 'expired';
  if (person.state === 'waiting' && person.firstSignInAt !== null) return 'again';
  return person.state;
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

function dated(iso: unknown): Date | null {
  const date = typeof iso === 'string' ? new Date(iso) : null;
  return date !== null && Number.isFinite(date.getTime()) ? date : null;
}

/** Why a device is no longer signed in. */
export function endedText(device: Pick<Device, 'ended'>): string {
  const at = dated(device.ended?.at);
  const on = at === null ? '' : ` on ${DATE.format(at)}`;
  switch (device.ended?.reason) {
    case 'removed':
      return `Removed by you${on}`;
    case 'signed_out':
      return `Signed out${on}`;
    case 'copied':
      return `Stopped${on}. An old copy of its sign-in was used, so someone may have copied it.`;
    case 'unused':
      return `Stopped${on}. It was not used for 180 days.`;
    case 'password_changed':
      return `New password${on}`;
    case 'authenticator_replaced':
      return `Authenticator reset${on}`;
    case 'deactivated':
      return `Deactivated${on}`;
    case 'permissions_changed':
      return `Permissions taken away${on}`;
    case 'signed_out_everywhere':
      return `Signed out everywhere${on}`;
    default:
      return `Must sign in again${at === null ? '' : `, since ${DATE.format(at)}`}`;
  }
}

export interface DeviceSignIns {
  device: Device;
  /** Older sign-ins of the same device, newest first. */
  earlier: Device[];
}

/**
 * One row for each device, from a list that is newest first. Every sign-in is
 * its own record on the server, and the same device is known only by its
 * person, kind and name. So one that still works always keeps its own row,
 * and only what came before it is folded under it.
 */
export function onePerDevice(devices: readonly Device[]): DeviceSignIns[] {
  const rows: DeviceSignIns[] = [];
  const latest = new Map<string, DeviceSignIns>();
  for (const device of devices) {
    const key = JSON.stringify([device.person.id, device.platform, device.name]);
    const same = latest.get(key);
    if (same !== undefined && device.status !== 'active') {
      same.earlier.push(device);
      continue;
    }
    const row = { device, earlier: [] };
    rows.push(row);
    if (same?.device.status !== 'active') latest.set(key, row);
  }
  return rows;
}

const HISTORY: Record<HistoryEntry['kind'], (device: string) => string> = {
  created: () => 'Account created',
  password_reset: () => 'New password made',
  authenticator_reset: () => 'Authenticator reset, new password made',
  first_sign_in: (device) => `First sign-in finished on ${device}`,
  authenticator_connected: (device) => `Authenticator connected again on ${device}`,
  device_added: (device) => `Signed in on a new device: ${device}`,
  own_password: () => 'Changed their own password',
  signed_out_everywhere: () => 'Signed out everywhere',
  deactivated: () => 'Deactivated',
  reactivated: () => 'Reactivated',
  permissions_changed: () => 'Permissions changed',
};

export const historyText = ({ kind, device }: Pick<HistoryEntry, 'kind' | 'device'>): string => HISTORY[kind]?.(device ?? 'a device') ?? 'Changed';

// -- The server's answers ----------------------------------------------------

export const NO_ANSWER = 'No answer from the server. Open the person again and check the history before you repeat it.';
export const SESSION_ENDED = 'Your session has ended. Sign in again as the Owner.';

const REFUSALS: Record<string, string> = {
  forbidden: 'Only the Owner can manage accounts. Nothing was changed.',
  confirmation_required: 'The confirmation was not accepted. Type your password and a new code.',
  busy: 'Another change is being saved. Wait a moment and try again. Nothing was changed.',
  not_found: 'This person was not found. Nothing was changed.',
  owner_protected: 'The Owner account cannot be changed here.',
  name_taken: NAME_TAKEN_MESSAGE,
  invalid_reason: 'Type a short reason, on one line.',
  person_deactivated: 'This person is deactivated. Nothing was changed. Go back and open them again.',
  person_not_deactivated: 'This person is not deactivated. Nothing was changed. Go back and open them again.',
  no_authenticator: 'This person has no authenticator to reset. Nothing was changed. Go back and open them again.',
  not_active: 'This device had already stopped. Nothing was changed.',
  changed_elsewhere: 'These permissions were changed in another window. Your changes were not saved. Go back and open them again.',
  no_change: 'Nothing is different from what is saved.',
};

/** For how many seconds the same change would be refused again, or 0. */
export function refusedForSeconds(result: ApiResult, now = Date.now()): number {
  const at = result.data['error'] === 'authenticator_reset_recently' ? dated(result.data['retryAt']) : null;
  return at === null ? 0 : Math.max(0, Math.ceil((at.getTime() - now) / 1000));
}

/** Why a change was not made. Only an answer we know says that nothing was changed. */
export function refusalMessage(result: ApiResult): string {
  if (result.status === 0) return NO_ANSWER;
  if (result.status === 401) return SESSION_ENDED;
  const code = typeof result.data.error === 'string' ? result.data.error : '';
  if (code === 'authenticator_reset_recently') {
    const at = dated(result.data['retryAt']);
    const when = at === null ? 'tomorrow' : `${DATE.format(at)} at ${TIME.format(at)}`;
    return `This person’s authenticator was already reset in the last 24 hours. Try again ${when}. Nothing was changed.`;
  }
  return REFUSALS[code] ?? 'The change could not be confirmed. Open the person again and check the history before you repeat it.';
}
