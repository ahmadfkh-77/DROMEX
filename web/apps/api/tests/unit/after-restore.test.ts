import { describe, expect, it } from 'vitest';

import { afterRestoreText, changedPeople, type PersonThen } from '../../src/setup/after-restore.ts';

/**
 * What the Owner is told after an older backup was put back (DEC-727): who has
 * to be removed or changed once more. Every name is made up.
 */

const DAY = (day: number) => new Date(Date.UTC(2026, 0, day));

function person(name: string, change: Partial<PersonThen> = {}): PersonThen {
  return { name, removed: false, passwordAt: DAY(1), authenticatorAt: null, permissionsAt: null, ...change };
}
const people = (...list: PersonThen[]) => new Map(list.map((one) => [one.name.toLowerCase(), one]));

describe('who changed after the backup', () => {
  it('names each person once, with everything that has to be done again', () => {
    const backup = people(
      person('Adam'),
      person('Bella'),
      person('Clara', { authenticatorAt: DAY(2) }),
      person('Dina', { permissionsAt: DAY(2) }),
      person('Elias', { removed: true }),
      person('Fadi'),
      person('Gina', { passwordAt: DAY(3), permissionsAt: DAY(3), authenticatorAt: DAY(3) }),
    );
    const now = people(
      person('Adam', { removed: true, passwordAt: DAY(9) }),
      person('Bella', { passwordAt: DAY(9) }),
      person('Clara', { authenticatorAt: DAY(9), passwordAt: DAY(9) }),
      person('Dina', { permissionsAt: DAY(9) }),
      person('Elias', { passwordAt: DAY(9) }),
      person('Fadi', { passwordAt: DAY(9), permissionsAt: DAY(9) }),
      person('Gina', { passwordAt: DAY(3), permissionsAt: DAY(3), authenticatorAt: DAY(3) }),
      person('Hana'),
    );
    expect(changedPeople(now, backup)).toEqual([
      { name: 'Adam', what: 'was removed' },
      { name: 'Bella', what: 'got a new password' },
      { name: 'Clara', what: 'got a new authenticator' },
      { name: 'Dina', what: 'got other permissions' },
      { name: 'Elias', what: 'was brought back' },
      { name: 'Fadi', what: 'got a new password and other permissions' },
      { name: 'Hana', what: 'was added' },
    ]);
  });

  it('says nothing about what the backup already knows, or knows better', () => {
    const newer = people(person('Adam', { removed: true }), person('Bella', { passwordAt: DAY(9), permissionsAt: DAY(9) }));
    const older = people(person('Bella'));
    expect(changedPeople(newer, newer)).toEqual([]);
    // Going forward again to a backup that is newer than what is there.
    expect(changedPeople(older, newer)).toEqual([]);
  });
});

describe('the words after a backup was put back', () => {
  it('says that everybody is signed out, and whom to change again', () => {
    expect(afterRestoreText([{ name: 'Rami Example', what: 'was removed' }, { name: 'Nour Example', what: 'got a new password' }])).toBe(`Everybody is signed out, on every phone and computer.
Sign in with the password and the authenticator you had on that day.

You changed these people after that day. Please do it again now:
  Rami Example     was removed
  Nour Example     got a new password
`);
  });

  it('keeps the list straight with long names', () => {
    const lines = afterRestoreText([{ name: 'A very long synthetic name', what: 'was added' }, { name: 'Nour', what: 'was removed' }]).split('\n').slice(-3);
    expect(lines).toEqual(['  A very long synthetic name     was added', '  Nour                           was removed', '']);
  });

  it('says nothing about people when nobody changed, and says so when it cannot know', () => {
    const signedOut = `Everybody is signed out, on every phone and computer.
Sign in with the password and the authenticator you had on that day.
`;
    expect(afterRestoreText([])).toBe(signedOut);
    // On a new server there is nothing to compare with.
    expect(afterRestoreText(null)).toBe(`${signedOut}
This server does not know which people you changed after that day.
Please look at the list of people now.
`);
  });
});
