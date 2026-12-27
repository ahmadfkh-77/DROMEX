import { OwnerProvisioningError } from './errors.ts';
import { checkOwnerEmail, checkOwnerName, checkOwnerPassword, type OwnerDraft } from './owner-input.ts';
import type { LostRecoveryAction, LostRecoveryTerminal } from './owner-lost-recovery.ts';
import type { OwnerActivationTerminal } from './owner-provisioning.ts';
import { AUTHENTICATOR_ACKNOWLEDGEMENT, RECOVERY_CODE_ACKNOWLEDGEMENT, readTerminalLine, type PromptTerminal } from './terminal-prompt.ts';
import {
  AUTHENTICATOR_AVAILABLE,
  NO_AUTHENTICATOR_AVAILABLE,
  RESET_CONFIRMATION,
  SHOW_ONE_CODE,
  type OwnerRecoveryTerminal,
} from './terminal-recovery.ts';

/**
 * Everything the Owner reads and types with the typed Owner commands, in the
 * words of the page they approved (output/owner-commands-mockup.html, DEC-727).
 *
 * The screens show and read. Every decision belongs to the services. A password
 * or a code is never shown while it is typed. A key and the recovery codes are
 * shown once, only here, and never logged; the screen is wiped after them.
 */

const ESC = String.fromCharCode(0x1b);
/** Clears the screen, asks the terminal to drop what can be scrolled back to, and goes to the top. */
const WIPE = `${ESC}[2J${ESC}[3J${ESC}[H`;
const UNSEEN = '(you see nothing while you type)';
const TRIES = 5;

const writer = (terminal: PromptTerminal) => (...lines: string[]) => void terminal.output.write(`${lines.join('\n')}\n`);
const visible = (terminal: PromptTerminal, label: string) => readTerminalLine(terminal, label, { hidden: false });
const hidden = (terminal: PromptTerminal, label: string) => readTerminalLine(terminal, label, { hidden: true });

/** Asks up to three times for exactly these words. What was typed last goes back: the service decides. */
async function askExactly(terminal: PromptTerminal, label: string, words: string): Promise<string> {
  let typed = (await visible(terminal, label)).trim();
  for (let left = 2; left > 0 && typed !== words; left -= 1) typed = (await visible(terminal, `Please type exactly these words, ${words}: `)).trim();
  return typed;
}

/** Asks again when an answer cannot be used, so that one mistake does not lose the other answers. */
async function askUntilRight<Result>(terminal: PromptTerminal, ask: () => Promise<Result>): Promise<Result> {
  for (let left = TRIES; ; left -= 1) {
    try {
      return await ask();
    } catch (cause) {
      const mistake = cause instanceof OwnerProvisioningError && cause.code !== 'cancelled' && cause.code !== 'not_interactive';
      if (!mistake || left === 1) throw cause;
      writer(terminal)(cause.message);
    }
  }
}

function choosePassword(terminal: PromptTerminal, label: string): Promise<string> {
  return askUntilRight(terminal, async () => {
    const password = await hidden(terminal, `${label}, 15 signs or more ${UNSEEN}: `);
    checkOwnerPassword(password);
    if ((await hidden(terminal, 'The same password again: ')) !== password) throw new OwnerProvisioningError('confirmation_mismatch');
    return password;
  });
}

/** The key, the code from it, and the ten recovery codes: the same for a new account and a new authenticator. */
function authenticatorScreens(terminal: PromptTerminal) {
  const write = writer(terminal);
  return {
    async presentEnrollment({ secret }: { secret: string }) {
      write(
        '',
        'Open the authenticator app on TWO devices, and type this key in both:',
        '',
        `    ${secret.replaceAll('-', ' ')}`,
        '',
      );
    },
    readCode: (attempt: number, which = 'the app') =>
      hidden(terminal, attempt === 1 ? `The code that ${which} shows now: ` : 'That code was not right. Wait for the next one, and type it here: '),
    async readDevices() {
      write('The code is right.');
      return askExactly(terminal, `When both devices have the key, type ${AUTHENTICATOR_ACKNOWLEDGEMENT}: `, AUTHENTICATOR_ACKNOWLEDGEMENT);
    },
    async presentRecoveryCodes(codes: readonly string[]) {
      write(
        '',
        `Your ${codes.length} recovery codes. You see them only now. Each one works once.`,
        'Write them on two papers, and keep the papers in two different places.',
        '',
        ...codes.map((code, index) => `  ${String(index + 1).padStart(2)}. ${code}`),
        '',
      );
    },
    readRecorded: () => askExactly(terminal, `When both papers are written, type ${RECOVERY_CODE_ACKNOWLEDGEMENT}: `, RECOVERY_CODE_ACKNOWLEDGEMENT),
    async clearScreen() {
      terminal.output.write(WIPE);
    },
  };
}

// ---------------------------------------------------------------------------
// A new Owner
// ---------------------------------------------------------------------------

export async function collectOwnerDraft(terminal: PromptTerminal): Promise<OwnerDraft> {
  const write = writer(terminal);
  write('This makes the one Owner account. If you stop half way, run the same command again.', '');
  const name = await askUntilRight(terminal, async () => checkOwnerName(await visible(terminal, 'Your name: ')));
  write('Your sign-in name. It looks like an e-mail address, but nothing is ever sent to it.');
  const email = await askUntilRight(terminal, async () => checkOwnerEmail(await visible(terminal, 'Choose one that nobody can guess: ')));
  const password = await choosePassword(terminal, 'Your password');
  return { name, email, password, passwordConfirmation: password };
}

export function createActivationTerminal(terminal: PromptTerminal): OwnerActivationTerminal {
  const screens = authenticatorScreens(terminal);
  return {
    presentEnrollment: screens.presentEnrollment,
    readTotpCode: (attempt) => screens.readCode(attempt),
    confirmAuthenticatorsAndStorage: async () => (await screens.readDevices()) === AUTHENTICATOR_ACKNOWLEDGEMENT,
    presentRecoveryCodes: screens.presentRecoveryCodes,
    confirmRecoveryCodesRecorded: async () => (await screens.readRecorded()) === RECOVERY_CODE_ACKNOWLEDGEMENT,
    clearScreen: screens.clearScreen,
  };
}

// ---------------------------------------------------------------------------
// A lost authenticator, and everything lost
// ---------------------------------------------------------------------------

const readSignInName = (terminal: PromptTerminal) => visible(terminal, 'Type the whole sign-in name: ');

function readEventNumber(terminal: PromptTerminal, now: () => Date): Promise<string> {
  const day = now().toISOString().slice(0, 10).replaceAll('-', '');
  return visible(terminal, `A number for this event, with the date of today, like INC-${day}-01: `);
}

/** `website`: the address of the dashboard, where one recovery code is used. */
export function createOwnerRecoveryTerminal(terminal: PromptTerminal, website: string, now = () => new Date()): OwnerRecoveryTerminal {
  const write = writer(terminal);
  const screens = authenticatorScreens(terminal);
  return {
    async presentTarget({ maskedEmail }) {
      write('This is for an Owner who knows the password but lost the authenticator.', '', `The account: ${maskedEmail}`);
    },
    readOwnerEmail: () => readSignInName(terminal),
    readPassword: () => hidden(terminal, `Your password ${UNSEEN}: `),
    async readAuthenticatorAvailability() {
      write('', 'Can you still read a code in an authenticator app?');
      return visible(terminal, `Type ${AUTHENTICATOR_AVAILABLE} or ${NO_AUTHENTICATOR_AVAILABLE}: `);
    },
    readTotpCode: ({ attempt, authenticator }) => screens.readCode(attempt, authenticator === 'existing' ? 'the old app' : undefined),
    async readRetrievalConfirmation() {
      write('', 'There is a recovery code that was not used yet. You see it only once.');
      return visible(terminal, `To see it, type ${SHOW_ONE_CODE}: `);
    },
    async presentRetrievedCode(code) {
      write(
        '',
        `    ${code}`,
        '',
        `Now open ${website} and choose "Lost your authenticator?".`,
        'Type this code there. The page then gives you a new key and 10 new recovery codes.',
      );
    },
    async presentResetWarning() {
      write(
        '',
        'There is no recovery code left that still works. So you get a new authenticator here, now.',
        'The old authenticator stops working, and everybody who uses your account is signed out.',
      );
    },
    readResetConfirmation: () => visible(terminal, `To go on, type ${RESET_CONFIRMATION}: `),
    readIncidentReference: () => readEventNumber(terminal, now),
    presentEnrollment: screens.presentEnrollment,
    readAuthenticatorAcknowledgement: screens.readDevices,
    presentRecoveryCodes: screens.presentRecoveryCodes,
    readRecoveryCodeAcknowledgement: screens.readRecorded,
    clearScreen: screens.clearScreen,
  };
}

const TO_DO: Record<LostRecoveryAction, string> = { start: 'To begin', cancel: 'To stop it', skip: 'To go on', apply: 'To go on' };

/** `typed` is what the second half of finishing needs, so that nobody has to type it twice. */
export function createLostRecoveryTerminal(terminal: PromptTerminal, now = () => new Date()): { terminal: LostRecoveryTerminal; typed(): { email: string; password: string } } {
  const write = writer(terminal);
  let toDo = '';
  let email = '';
  let password = '';
  return {
    typed: () => ({ email, password }),
    terminal: {
      async presentTarget({ maskedEmail, action }) {
        toDo = TO_DO[action];
        if (action === 'start') write('This is for an Owner who lost the password, the authenticator and the recovery codes.', '');
        write(`The account: ${maskedEmail}`);
      },
      readOwnerEmail: async () => (email = await readSignInName(terminal)),
      readPhrase: (expected) => visible(terminal, `${toDo}, type ${expected}: `),
      readIncidentReference: () => readEventNumber(terminal, now),
      async readNewPassword() {
        write('');
        return (password = await choosePassword(terminal, 'Your new password'));
      },
      // It was typed twice just now, until both were the same.
      readNewPasswordAgain: async () => password,
      async presentOutcome(lines) {
        write('', ...lines);
      },
    },
  };
}
