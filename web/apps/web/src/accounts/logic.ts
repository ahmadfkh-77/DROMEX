/**
 * The rules the Accounts screens apply before asking the server, and the words
 * they use for its answers. Pure, so they are unit tested alone. The server
 * checks every one of them again.
 */

import type { ApiResult } from '../recovery-status/machine.ts';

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
  changed_elsewhere: 'These permissions were changed in another window. Your changes were not saved. Go back and open them again.',
  no_change: 'Nothing is different from what is saved.',
};

/** Why a change was not made. Only an answer we know says that nothing was changed. */
export function refusalMessage(result: ApiResult): string {
  if (result.status === 0) return NO_ANSWER;
  if (result.status === 401) return SESSION_ENDED;
  const code = typeof result.data.error === 'string' ? result.data.error : '';
  return REFUSALS[code] ?? 'The change could not be confirmed. Open the person again and check the history before you repeat it.';
}
