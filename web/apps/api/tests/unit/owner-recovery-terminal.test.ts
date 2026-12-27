import { describe, expect, it } from 'vitest';

import { OwnerProvisioningError } from '../../src/provisioning/errors.ts';
import { createLostRecoveryTerminal, createOwnerRecoveryTerminal } from '../../src/provisioning/owner-screens.ts';
import { fakeTerminal } from '../helpers/fake-terminal.ts';
import { personAtScreen } from '../helpers/person-at-screen.ts';

/** The words are those of the page the Owner approved (output/owner-commands-mockup.html, DEC-727). */

const WEBSITE = 'https://owner.example.test';
const CODE = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01';
const TARGET = { maskedEmail: 'r***@example.test', environment: 'production' };
const NEW_PASSWORD = 'a synthetic new passphrase';
const TODAY = new Date('2026-12-27T09:40:00Z');

describe('the screens for a lost authenticator', () => {
  it('shows one recovery code, and what to do with it on the website', async () => {
    const person = personAtScreen([
      ['Type the whole sign-in name: ', 'river@example.test'],
      ['Your password (you see nothing while you type): ', 'synthetic hidden passphrase'],
      ['Type AUTHENTICATOR AVAILABLE or NO AUTHENTICATOR AVAILABLE: ', 'NO AUTHENTICATOR AVAILABLE'],
      ['To see it, type SHOW ONE CODE: ', 'SHOW ONE CODE'],
    ]);
    const terminal = createOwnerRecoveryTerminal(person.terminal, WEBSITE);

    await terminal.presentTarget(TARGET);
    expect(await terminal.readOwnerEmail()).toBe('river@example.test');
    expect(await terminal.readPassword()).toBe('synthetic hidden passphrase');
    expect(await terminal.readAuthenticatorAvailability()).toBe('NO AUTHENTICATOR AVAILABLE');
    expect(await terminal.readRetrievalConfirmation()).toBe('SHOW ONE CODE');
    await terminal.presentRetrievedCode(CODE);

    expect(person.screen()).toBe(`This is for an Owner who knows the password but lost the authenticator.

The account: r***@example.test
Type the whole sign-in name: river@example.test
Your password (you see nothing while you type): 

Can you still read a code in an authenticator app?
Type AUTHENTICATOR AVAILABLE or NO AUTHENTICATOR AVAILABLE: NO AUTHENTICATOR AVAILABLE

There is a recovery code that was not used yet. You see it only once.
To see it, type SHOW ONE CODE: SHOW ONE CODE

    ${CODE}

Now open ${WEBSITE} and choose "Lost your authenticator?".
Type this code there. The page then gives you a new key and 10 new recovery codes.
`);
  });

  it('says what a new authenticator without any code takes away, and gives an example of today', async () => {
    const person = personAtScreen([
      ['type RESET OWNER MFA: ', 'RESET OWNER MFA'],
      ['like INC-20261227-01: ', 'INC-20261227-01'],
    ]);
    const terminal = createOwnerRecoveryTerminal(person.terminal, WEBSITE, () => TODAY);

    await terminal.presentResetWarning();
    expect(await terminal.readResetConfirmation()).toBe('RESET OWNER MFA');
    expect(await terminal.readIncidentReference()).toBe('INC-20261227-01');
    expect(person.screen()).toMatch(/no recovery code left/);
    expect(person.screen()).toMatch(/old authenticator stops working/);
    expect(person.screen()).toMatch(/signed out/);
  });

  it('asks for the code of the old and of the new authenticator in different words, and shows neither', async () => {
    const person = personAtScreen([
      ['The code that the old app shows now: ', '481516'],
      ['The code that the app shows now: ', '234200'],
      ['That code was not right. Wait for the next one, and type it here: ', '108108'],
    ]);
    const terminal = createOwnerRecoveryTerminal(person.terminal, WEBSITE);
    expect(await terminal.readTotpCode({ attempt: 1, maxAttempts: 5, authenticator: 'existing' })).toBe('481516');
    expect(await terminal.readTotpCode({ attempt: 1, maxAttempts: 5, authenticator: 'new' })).toBe('234200');
    expect(await terminal.readTotpCode({ attempt: 2, maxAttempts: 5, authenticator: 'new' })).toBe('108108');
    expect(person.screen()).not.toMatch(/481516|234200|108108/);
  });

  it('gives back what was typed when the words are not exact, so that the service refuses', async () => {
    const person = personAtScreen([
      ['type TWO DEVICES ENROLLED: ', 'yes'],
      ['Please type exactly these words, TWO DEVICES ENROLLED: ', 'ok'],
      ['Please type exactly these words, TWO DEVICES ENROLLED: ', 'done'],
      ['type CODES RECORDED: ', 'CODES RECORDED'],
    ]);
    const terminal = createOwnerRecoveryTerminal(person.terminal, WEBSITE);
    expect(await terminal.readAuthenticatorAcknowledgement()).toBe('done');
    expect(await terminal.readRecoveryCodeAcknowledgement()).toBe('CODES RECORDED');
  });
});

describe('the screens when everything is lost', () => {
  it('begins with the account, the words and a number for the event', async () => {
    const person = personAtScreen([
      ['Type the whole sign-in name: ', 'river@example.test'],
      ['To begin, type START OWNER RECOVERY: ', 'START OWNER RECOVERY'],
      ['like INC-20261227-01: ', 'INC-20261227-01'],
    ]);
    const { terminal } = createLostRecoveryTerminal(person.terminal, () => TODAY);

    await terminal.presentTarget({ ...TARGET, action: 'start' });
    expect(await terminal.readOwnerEmail()).toBe('river@example.test');
    expect(await terminal.readPhrase('START OWNER RECOVERY')).toBe('START OWNER RECOVERY');
    expect(await terminal.readIncidentReference()).toBe('INC-20261227-01');
    await terminal.presentOutcome(['It is written down.', 'Second line.']);

    expect(person.screen()).toBe(`This is for an Owner who lost the password, the authenticator and the recovery codes.

The account: r***@example.test
Type the whole sign-in name: river@example.test
To begin, type START OWNER RECOVERY: START OWNER RECOVERY
A number for this event, with the date of today, like INC-20261227-01: INC-20261227-01

It is written down.
Second line.
`);
  });

  it.each([
    ['cancel', 'CANCEL OWNER RECOVERY', 'To stop it, type CANCEL OWNER RECOVERY: '],
    ['skip', 'SKIP THE 24 HOUR WAIT', 'To go on, type SKIP THE 24 HOUR WAIT: '],
    ['apply', 'REPLACE OWNER LOGIN', 'To go on, type REPLACE OWNER LOGIN: '],
  ] as const)('asks for the words of %s once', async (action, phrase, question) => {
    const person = personAtScreen([[question, 'something else']]);
    const { terminal } = createLostRecoveryTerminal(person.terminal);
    await terminal.presentTarget({ ...TARGET, action });
    expect(await terminal.readPhrase(phrase)).toBe('something else');
    expect(person.screen().startsWith('The account: r***@example.test\n')).toBe(true);
  });

  it('asks for the new password until both are the same, and keeps it for the second half', async () => {
    const person = personAtScreen([
      ['Type the whole sign-in name: ', 'River@example.test'],
      ['Your new password, 15 signs or more', NEW_PASSWORD],
      ['The same password again', 'a synthetic new passphrasf'],
      ['Your new password, 15 signs or more', NEW_PASSWORD],
      ['The same password again', NEW_PASSWORD],
    ]);
    const { terminal, typed } = createLostRecoveryTerminal(person.terminal);
    await terminal.readOwnerEmail();
    expect(await terminal.readNewPassword()).toBe(NEW_PASSWORD);
    expect(await terminal.readNewPasswordAgain()).toBe(NEW_PASSWORD);
    expect(typed()).toEqual({ email: 'River@example.test', password: NEW_PASSWORD });
    expect(person.screen()).not.toContain('passphras');
  });
});

it('asks nothing when nobody is at a screen', async () => {
  const io = fakeTerminal(false);
  const recovery = createOwnerRecoveryTerminal(io, WEBSITE);
  const lost = createLostRecoveryTerminal(io).terminal;
  for (const prompt of [
    () => recovery.readOwnerEmail(),
    () => recovery.readPassword(),
    () => recovery.readAuthenticatorAvailability(),
    () => recovery.readTotpCode({ attempt: 1, maxAttempts: 5, authenticator: 'new' }),
    () => recovery.readRetrievalConfirmation(),
    () => recovery.readResetConfirmation(),
    () => recovery.readIncidentReference(),
    () => recovery.readAuthenticatorAcknowledgement(),
    () => recovery.readRecoveryCodeAcknowledgement(),
    () => lost.readOwnerEmail(),
    () => lost.readPhrase('START OWNER RECOVERY'),
    () => lost.readIncidentReference(),
    () => lost.readNewPassword(),
  ]) {
    const error = await prompt().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OwnerProvisioningError);
    expect((error as OwnerProvisioningError).code).toBe('not_interactive');
  }
});
