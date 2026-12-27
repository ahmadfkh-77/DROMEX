import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { Pool } from 'pg';

import { createPasswordWriter } from '../accounts/password-writer.ts';
import { createSessionControl } from '../accounts/session-control.ts';
import type { AuthSettings } from '../auth/config.ts';
import { createAuth } from '../auth/instance.ts';
import { createLostRecoveryStore } from '../auth/lost-recovery.ts';
import { checkNewPassword } from '../auth/password-policy.ts';
import { createSecurityAudit } from '../auth/security-audit.ts';
import { holdsPassword, withUserAndPassword } from '../config/database-address.ts';
import { loadRuntimeConfig, type SecretReader } from '../config/runtime.ts';
import { readSecretFile } from '../config/secret-file.ts';
import { SECRET_FILES } from '../setup/secrets.ts';
import { EXIT_REFUSED, EXIT_USAGE, type CommandIO } from './command-io.ts';
import { OwnerProvisioningError } from './errors.ts';
import { OWNER_COMMANDS_UNLOCKED } from './lock.ts';
import { createOwnerProvisioningIdentity } from './owner-identity.ts';
import { LostRecoveryError, momentText, runLostRecovery, type LostRecoveryAction } from './owner-lost-recovery.ts';
import { ownerExists, provisionOwner } from './owner-provisioning.ts';
import { collectOwnerDraft, createActivationTerminal, createLostRecoveryTerminal, createOwnerRecoveryTerminal } from './owner-screens.ts';
import type { PromptTerminal } from './terminal-prompt.ts';
import { TerminalRecoveryError } from './terminal-recovery-errors.ts';
import { createTerminalRecoveryIdentity } from './terminal-recovery-identity.ts';
import { recoverOwnerFromTerminal } from './terminal-recovery.ts';

/**
 * The typed commands for the Owner's own account: "sudo dromex owner" on the
 * server (DEC-434, DEC-437, DEC-583, DEC-727). They make the account, replace a
 * lost authenticator, and give the Owner a new login when everything is lost.
 *
 * - They have no web address, and run only with a person at the screen.
 * - One word closes them all again (lock.ts).
 * - A password or a code is only typed: never an argument, never from the
 *   environment, which is not read at all. A refused argument is never shown
 *   again, because it may be one.
 * - They use the master key, not the key of the running server. Its password
 *   and the secret of the server come from their files.
 */

const HELP = `DROMEX: the account of the Owner. On the server it is typed as: sudo dromex owner <action>

Usage:
  owner-command.ts <action> --secrets-folder <folder> --database-url <address> --website <address>

Actions:
  create             Makes the one Owner account. After an interruption, run it again.
  new-authenticator  For an Owner who knows the password but lost the authenticator.
  lost-everything    For an Owner who lost the password too. It begins a wait of 24 hours.
  finish             After the wait: a new password, a new authenticator and new codes.
  stop               Stops what lost-everything began.
  skip-wait          Takes the wait of 24 hours away.

Options:
  --secrets-folder <folder>  The full path of the folder with the secrets.
  --database-url <address>   The database, without the password:
                             postgresql://dromex_master@computer:5432/database
  --website <address>        The dashboard of the Owner: https://owner.example.com
  --help, -h                 Show this help.
`;

const LOCKED = 'This command is still locked. Nothing was changed.';
const ACTIONS = ['create', 'new-authenticator', 'lost-everything', 'finish', 'stop', 'skip-wait'] as const;
type Action = (typeof ACTIONS)[number];
const FLAGS = ['--secrets-folder', '--database-url', '--website'] as const;

class Usage extends Error {}

interface Typed {
  action: Action;
  folder: string;
  address: string;
  website: string;
}

function readArguments(argv: readonly string[]): Typed {
  let action: Action | undefined;
  const given = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if ((FLAGS as readonly string[]).includes(argument)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith('-')) throw new Usage(`${argument} requires a value.`);
      if (given.has(argument)) throw new Usage(`${argument} may be given only once.`);
      given.set(argument, value);
    } else if ((ACTIONS as readonly string[]).includes(argument)) {
      if (action !== undefined) throw new Usage('Only one action may be given.');
      action = argument as Action;
    } else {
      throw new Usage(`Unrecognised argument at position ${index + 1}. It is not repeated here: it could be a password.`);
    }
  }
  if (action === undefined) throw new Usage(`An action is required: ${ACTIONS.join(', ')}.`);
  for (const flag of FLAGS) if (!given.has(flag)) throw new Usage(`${flag} is required.`);

  const [folder, address, website] = FLAGS.map((flag) => given.get(flag)!) as [string, string, string];
  if (!isAbsolute(folder)) throw new Usage('--secrets-folder must be a full path.');
  if (holdsPassword(address)) throw new Usage('--database-url must not hold a password: it is read from its file. The address is not shown.');
  if (withUserAndPassword(address, '') === null) throw new Usage('--database-url must look like postgresql://dromex_master@computer:5432/database.');
  if (!URL.canParse(website) || new URL(website).origin !== website || !website.startsWith('https://')) throw new Usage('--website must look like https://owner.example.com');
  return { action, folder, address, website };
}

/** What depends on the machine, so that tests can stand in for it. */
export interface OwnerMachine {
  unlocked: boolean;
  terminal: PromptTerminal;
  readSecret: SecretReader;
}
const thisMachine: OwnerMachine = {
  unlocked: OWNER_COMMANDS_UNLOCKED,
  terminal: { input: process.stdin, output: process.stdout },
  readSecret: readSecretFile,
};

/** The settings of the real server, read in the same way, but with the master key. */
function settingsOf({ folder, address, website }: Typed, readSecret: SecretReader): { databaseUrl: string; auth: AuthSettings } {
  return loadRuntimeConfig(
    {
      DROMEX_ENVIRONMENT: 'production',
      DATABASE_URL: address,
      DATABASE_PASSWORD_FILE: join(folder, SECRET_FILES.master),
      DROMEX_AUTH_SECRETS_FILE: join(folder, SECRET_FILES.auth),
      DROMEX_AUTH_BASE_URL: website,
      DROMEX_AUTH_TRUSTED_ORIGINS: website,
      // Required, and of no use here: no visitor ever reaches this program.
      DROMEX_FRONT_DOOR: '127.0.0.1',
      DROMEX_APP_ORIGIN: 'https://app.example.invalid',
      DROMEX_LOGO_FOLDER: '/nowhere',
    },
    readSecret,
  );
}

interface Run {
  pool: Pool;
  settings: AuthSettings;
  terminal: PromptTerminal;
  website: string;
}

const ENVIRONMENT = 'production';

async function create({ pool, settings, terminal, website }: Run): Promise<string> {
  // Before anything is asked: whoever has an account needs no questions.
  if (await ownerExists(pool)) throw new OwnerProvisioningError('owner_exists');
  const draft = await collectOwnerDraft(terminal);
  await provisionOwner({ pool, identity: createOwnerProvisioningIdentity(settings, pool), terminal: createActivationTerminal(terminal) }, draft);
  return `Done. Your Owner account is ready.\n${closing(website)}`;
}

const closing = (website: string) => `Close this window now. Then sign in at ${website}\n`;

/** `known` when the new password was typed a moment ago, as the second half of finishing. */
async function newAuthenticator({ pool, settings, terminal, website }: Run, known?: { email: string; password: string }): Promise<string> {
  const screens = createOwnerRecoveryTerminal(terminal, website);
  const result = await recoverOwnerFromTerminal({
    pool,
    identity: createTerminalRecoveryIdentity(settings, pool),
    environment: ENVIRONMENT,
    terminal:
      known === undefined
        ? screens
        : {
            ...screens,
            presentTarget: async () => void terminal.output.write('Now the new authenticator.\n'),
            readOwnerEmail: async () => known.email,
            readPassword: async () => known.password,
          },
  });
  // One recovery code was shown, with what to do with it: the website does the rest.
  return result.status === 'code_retrieved' ? '' : `Done. Your new authenticator works.\n${closing(website)}`;
}

async function lostEverything(action: LostRecoveryAction, { pool, settings, terminal }: Run): Promise<{ email: string; password: string }> {
  const screens = createLostRecoveryTerminal(terminal);
  await runLostRecovery(action, {
    pool,
    terminal: screens.terminal,
    sessions: createSessionControl(createAuth({ ...settings, database: pool })),
    passwords: createPasswordWriter(settings, pool),
    passwordAcceptable: (password) => checkNewPassword(password).ok,
    environment: ENVIRONMENT,
  });
  return screens.typed();
}

/** Said before anything is asked, so that nobody chooses a new password for nothing. */
class NotYet extends Error {}

async function finish(run: Run): Promise<string> {
  const open = await createLostRecoveryStore(run.pool, createSecurityAudit(run.pool)).open();
  if (open === null) throw new LostRecoveryError('no_recovery');
  if (open.state === 'pending' && !open.waitSkipped && Date.parse(open.notBefore) > Date.now()) {
    throw new NotYet(`The 24 hours are not over yet. You can finish it after ${momentText(open.notBefore)}. Nothing was changed.`);
  }
  const known = await lostEverything('apply', run);
  try {
    return await newAuthenticator(run, known);
  } catch (cause) {
    throw new NotYet(`${inPlainWords(cause)}\nYour new password is saved. For the new authenticator: sudo dromex owner new-authenticator`);
  }
}

const RUN: Record<Action, (run: Run) => Promise<string>> = {
  create,
  'new-authenticator': (run) => newAuthenticator(run),
  'lost-everything': async (run) => (await lostEverything('start', run), ''),
  finish,
  stop: async (run) => (await lostEverything('cancel', run), ''),
  'skip-wait': async (run) => (await lostEverything('skip', run), ''),
};

/** Only our own words: any other cause may hold a secret, and is dropped. */
function inPlainWords(cause: unknown): string {
  const ours = cause instanceof OwnerProvisioningError || cause instanceof TerminalRecoveryError || cause instanceof LostRecoveryError || cause instanceof NotYet;
  return ours ? cause.message : 'Something went wrong. No details are shown.';
}

export async function runOwnerCommand(argv: readonly string[], io: CommandIO, machine: OwnerMachine = thisMachine): Promise<number> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    io.stdout.write(HELP);
    return 0;
  }
  let pool: Pool | undefined;
  try {
    const typed = readArguments(argv);
    if (!machine.unlocked) {
      io.stderr.write(`${LOCKED}\n`);
      return EXIT_REFUSED;
    }
    const { terminal } = machine;
    if (terminal.input.isTTY !== true || terminal.output.isTTY !== true) throw new OwnerProvisioningError('not_interactive');
    const { databaseUrl, auth: settings } = settingsOf(typed, machine.readSecret);
    pool = new Pool({ connectionString: databaseUrl, max: 5, connectionTimeoutMillis: 10_000 });
    // Reported by the question that was being asked.
    pool.on('error', () => undefined);
    io.stdout.write(await RUN[typed.action]({ pool, settings, terminal, website: typed.website }));
    return 0;
  } catch (cause) {
    if (cause instanceof Usage) {
      io.stderr.write(`${cause.message} Run with --help for usage.\n`);
      return EXIT_USAGE;
    }
    io.stderr.write(`${inPlainWords(cause)}\n`);
    return EXIT_REFUSED;
  } finally {
    await pool?.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runOwnerCommand(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr });
}
