import { describe, expect, it } from 'vitest';

import { OwnerProvisioningError } from '../../src/provisioning/errors.ts';
import { collectOwnerDraft, createActivationTerminal } from '../../src/provisioning/owner-screens.ts';
import { fakeTerminal } from '../helpers/fake-terminal.ts';
import { personAtScreen } from '../helpers/person-at-screen.ts';

/** The words are those of the page the Owner approved (output/owner-commands-mockup.html, DEC-727). */

const ESC = String.fromCharCode(0x1b);
const SECRET = 'MFRG-GZDF-MZTW-Q2LK-NNWG-23TP-OBYX-E43U-OR2X-M5TY-PB4X-U6RQ-GIZT';
const URI = 'otpauth://totp/DROMEX:owner%40synthetic.invalid?secret=MFRGGZDF&issuer=DROMEX&digits=6&period=30';
const PASSWORD = 'synthetic owner phrase';
const PASSWORD_QUESTION = 'Your password, 15 signs or more';
const AGAIN = 'The same password again';

describe('the screens of a new Owner', () => {
  it('asks for the name, the sign-in name and the password, and never shows the password', async () => {
    const person = personAtScreen([
      ['Your name: ', 'Example Owner'],
      ['Choose one that nobody can guess: ', 'river-lamp-47@synthetic.invalid'],
      [PASSWORD_QUESTION, PASSWORD],
      [AGAIN, PASSWORD],
    ]);

    await expect(collectOwnerDraft(person.terminal)).resolves.toEqual({
      name: 'Example Owner',
      email: 'river-lamp-47@synthetic.invalid',
      password: PASSWORD,
      passwordConfirmation: PASSWORD,
    });
    expect(person.screen()).toBe(`This makes the one Owner account. If you stop half way, run the same command again.

Your name: Example Owner
Your sign-in name. It looks like an e-mail address, but nothing is ever sent to it.
Choose one that nobody can guess: river-lamp-47@synthetic.invalid
Your password, 15 signs or more (you see nothing while you type): 
The same password again: 
`);
  });

  it('asks again for the one thing that was not right, and says what was wrong', async () => {
    const person = personAtScreen([
      ['Your name: ', '   '],
      ['Your name: ', 'Example Owner'],
      ['Choose one that nobody can guess: ', 'river lamp'],
      ['Choose one that nobody can guess: ', 'river-lamp-47@synthetic.invalid'],
      [PASSWORD_QUESTION, 'too short'],
      [PASSWORD_QUESTION, 'passwordpassword'],
      [PASSWORD_QUESTION, PASSWORD],
      [AGAIN, 'synthetic owner phrasf'],
      [PASSWORD_QUESTION, PASSWORD],
      [AGAIN, PASSWORD],
    ]);

    await expect(collectOwnerDraft(person.terminal)).resolves.toMatchObject({ name: 'Example Owner', email: 'river-lamp-47@synthetic.invalid', password: PASSWORD });
    expect(person.left()).toEqual([]);
    for (const words of ['must look like an e-mail address', '15 to 128 signs', 'too easy to guess', 'are not the same']) expect(person.screen()).toContain(words);
    expect(person.screen()).not.toContain('too short');
    expect(person.screen()).not.toContain('phras');
  });

  it('gives up after five wrong answers to the same question', async () => {
    const person = personAtScreen(Array.from({ length: 5 }, () => ['Your name: ', ''] as const));
    await expect(collectOwnerDraft(person.terminal)).rejects.toMatchObject({ code: 'invalid_name' });
  });

  it('shows the key once, in groups without lines between them, and not the long address', async () => {
    const { output, input } = fakeTerminal();
    await createActivationTerminal({ input, output }).presentEnrollment({ secret: SECRET, uri: URI });

    expect(output.written).toBe(`
Open the authenticator app on TWO devices, and type this key in both:

    ${SECRET.replaceAll('-', ' ')}

`);
  });

  it('asks for the code without showing it, and says when the one before was wrong', async () => {
    const person = personAtScreen([
      ['The code that the app shows now: ', '481516'],
      ['That code was not right. Wait for the next one, and type it here: ', '234200'],
    ]);
    const terminal = createActivationTerminal(person.terminal);

    await expect(terminal.readTotpCode(1, 5)).resolves.toBe('481516');
    await expect(terminal.readTotpCode(2, 5)).resolves.toBe('234200');
    expect(person.screen()).not.toMatch(/481516|234200/);
  });

  it.each([
    ['TWO DEVICES ENROLLED', () => createActivationTerminal, 'confirmAuthenticatorsAndStorage', 'When both devices have the key, type TWO DEVICES ENROLLED: '],
    ['CODES RECORDED', () => createActivationTerminal, 'confirmRecoveryCodesRecorded', 'When both papers are written, type CODES RECORDED: '],
  ] as const)('goes on only after exactly the words %s, and asks for them three times', async (phrase, create, step, question) => {
    const again = `Please type exactly these words, ${phrase}: `;
    for (const [typed, expected] of [
      [[phrase], true],
      [[`  ${phrase} `], true],
      [[phrase.toLowerCase(), phrase], true],
      [['yes', '', phrase.toLowerCase()], false],
    ] as const) {
      const person = personAtScreen(typed.map((one, index) => [index === 0 ? question : again, one] as const));
      await expect(create()(person.terminal)[step](), JSON.stringify(typed)).resolves.toBe(expected);
      expect(person.left()).toEqual([]);
    }
  });

  it('shows all ten recovery codes once, and says to write them on two papers', async () => {
    const { output, input } = fakeTerminal();
    const codes = Array.from({ length: 10 }, (_, index) => `AAAA-BBBB-CCCC-DDDD-EEEE-FF${String(index).padStart(2, '0')}`);
    await createActivationTerminal({ input, output }).presentRecoveryCodes(codes);

    expect(output.written).toBe(`
Your 10 recovery codes. You see them only now. Each one works once.
Write them on two papers, and keep the papers in two different places.

${codes.map((code, index) => `  ${String(index + 1).padStart(2)}. ${code}`).join('\n')}

`);
  });

  it('wipes the screen, and what can be scrolled back to', async () => {
    const { output, input } = fakeTerminal();
    await createActivationTerminal({ input, output }).clearScreen();
    expect(output.written).toBe(`${ESC}[2J${ESC}[3J${ESC}[H`);
  });

  it('asks nothing when nobody is at a screen', async () => {
    const io = fakeTerminal(false);
    const terminal = createActivationTerminal(io);
    for (const prompt of [
      () => collectOwnerDraft(io),
      () => terminal.readTotpCode(1, 5),
      () => terminal.confirmAuthenticatorsAndStorage(),
      () => terminal.confirmRecoveryCodesRecorded(),
    ]) {
      const error = await prompt().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(OwnerProvisioningError);
      expect((error as OwnerProvisioningError).code).toBe('not_interactive');
    }
  });
});
