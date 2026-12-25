import type { Pool } from 'pg';

import type { AuthSettings } from '../../src/auth/config.ts';
import { OwnerProvisioningError } from '../../src/provisioning/errors.ts';
import { createOwnerProvisioningIdentity } from '../../src/provisioning/owner-identity.ts';
import type { OwnerDraft } from '../../src/provisioning/owner-input.ts';
import { provisionOwner } from '../../src/provisioning/owner-provisioning.ts';
import {
  AUTHENTICATOR_ACKNOWLEDGEMENT,
  RECOVERY_CODE_ACKNOWLEDGEMENT,
  collectOwnerDraft,
  createActivationTerminal,
} from '../../src/provisioning/terminal-prompt.ts';
import { fakeTerminal } from '../helpers/fake-terminal.ts';
import { TotpSequence } from '../helpers/totp.ts';

/**
 * DEMONSTRATION only. The Owner activation, with the real prompts and the real
 * activation service, a scripted person at a fake terminal, and the disposable
 * database. The real command (`owner-command.ts`) is not run and stays switched
 * off: it refuses every run.
 *
 * The screens it returns are for a public report, so the authenticator secret
 * and the recovery codes are blanked before they leave this file.
 */

export interface ActivationScreen {
  title: string;
  text: string;
}

export interface Activation {
  totpSecret: string;
  screens: ActivationScreen[];
}

const HIDDEN = '[hidden in this report]';
const TITLES = [
  'The Owner types a name, a sign-in address and a password',
  'The Owner connects an authenticator and types a code from it',
  'The Owner confirms two devices',
  'The ten recovery codes are shown once',
  'The screen is cleared and the Owner exists',
];

/** What the activation service writes when each next screen begins. */
const NEXT_SCREEN = ['\nAuthenticator enrolment\n', '\nConfirm that the secret is enrolled', '\nRecovery codes. These are shown once', 'The screen was cleared.'];

function screensOf(written: string): ActivationScreen[] {
  const starts = NEXT_SCREEN.map((mark) => written.indexOf(mark));
  if (starts.some((at, i) => at < 0 || (i > 0 && at <= starts[i - 1]!))) throw new Error('The demo seed refuses to run: the activation screens changed.');
  const edges = [0, ...starts, written.length];
  return TITLES.map((title, i) => ({
    title,
    text: written
      .slice(edges[i], edges[i + 1])
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
      .replace(/(Secret for manual entry: ).*/, `$1${HIDDEN}`)
      .replace(/(otpauth URI: ).*/, `$1${HIDDEN}`)
      .replace(/^(\d+\. ).*$/gm, `$1${HIDDEN}`)
      .trim(),
  }));
}

export async function activateSyntheticOwner(pool: Pool, settings: AuthSettings, draft: Omit<OwnerDraft, 'passwordConfirmation'>): Promise<Activation> {
  const terminal = fakeTerminal();
  const { input, output } = terminal;
  let totp: TotpSequence | null = null;

  const answers: Array<[prompt: string, answer: () => string | Promise<string>]> = [
    ['Owner name: ', () => draft.name],
    ['Owner email: ', () => draft.email],
    ['Owner password (not shown): ', () => draft.password],
    ['Confirm password (not shown): ', () => draft.password],
    [
      '(not shown): ',
      () => {
        const shown = /Secret for manual entry: (\S+)/.exec(output.written);
        if (shown === null) throw new Error('no authenticator secret was shown');
        totp = new TotpSequence(shown[1]!.replaceAll('-', ''));
        return totp.next();
      },
    ],
    ['Confirmation: ', () => AUTHENTICATOR_ACKNOWLEDGEMENT],
    ['Confirmation: ', () => RECOVERY_CODE_ACKNOWLEDGEMENT],
  ];

  // The person answers each question as it appears, after the prompt began to listen.
  const show = output.write.bind(output);
  output.write = (chunk: string): boolean => {
    show(chunk);
    const next = answers[0];
    if (next !== undefined && chunk.endsWith(next[0])) {
      answers.shift();
      setImmediate(() => void Promise.resolve(next[1]()).then((text) => input.type(`${text}\r`)));
    }
    return true;
  };

  const typed = await collectOwnerDraft(terminal);
  await provisionOwner({ pool, identity: createOwnerProvisioningIdentity(settings, pool), terminal: createActivationTerminal(terminal) }, typed);

  // A second Owner is refused before anything is asked.
  let second = 'was NOT refused';
  try {
    await provisionOwner(
      { pool, identity: createOwnerProvisioningIdentity(settings, pool), terminal: createActivationTerminal(fakeTerminal()) },
      { ...typed, email: `second-${draft.email}` },
    );
  } catch (error) {
    if (!(error instanceof OwnerProvisioningError)) throw error;
    second = `was refused: ${error.message}`;
  }

  return {
    totpSecret: totp!.secret,
    screens: [
      ...screensOf(output.written),
      { title: 'A second Owner is refused', text: `The same activation was started again for another person.\nIt ${second}` },
    ],
  };
}
