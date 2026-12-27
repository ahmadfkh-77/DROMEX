import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { holdsPassword, withUserAndPassword } from '../config/database-address.ts';
import { readSecretFile, SecretFileError } from '../config/secret-file.ts';
import { OwnerProvisioningError } from '../provisioning/errors.ts';
import { EXIT_REFUSED, EXIT_USAGE, type CommandIO } from '../provisioning/command-io.ts';
import { readTerminalLine } from '../provisioning/terminal-prompt.ts';
import { endSignInsAfterRestore } from './after-restore.ts';
import { PreparationStopped, prepareDatabase } from './database.ts';
import { fromPaper, toPaper } from './paper.ts';
import { AUTH_SECRET, BACKUP_PASSWORD_LENGTH, SECRET_FILES, SECRET_LENGTH, SecretsRefused, giveToGroup, makeSecrets, type GiveToGroup, type PaperSecrets } from './secrets.ts';

/**
 * Prepares a machine for DROMEX: makes its secrets, then its database.
 *
 * It never shows a secret and never takes one, not in the address and not from
 * the environment. The one exception is the paper: two secrets are shown to the
 * person at the screen, or typed by them, and the screen is then cleared. It makes no account; the command for the Owner's
 * account is another one, and stays switched off until it is approved.
 */

const HELP = `DROMEX: prepare the server

Usage:
  setup-command.ts make-secrets     --secrets-folder <folder> [--from-paper yes]
  setup-command.ts prepare-database --secrets-folder <folder> --database-url <address>
  setup-command.ts end-sign-ins     --secrets-folder <folder> --database-url <address> --compare-with <address>
  setup-command.ts show-paper       --secrets-folder <folder>
  setup-command.ts check-paper      --secrets-folder <folder>

Actions:
  make-secrets      Makes the passwords and the server secret, once, in a new folder.
                    Never replaces any, and never shows one. For the administrator only.
                    With --from-paper yes it asks for the two that are on paper: for a
                    new server that takes over the backups of an old one.
  prepare-database  Makes the database users, the tables and their rights, or brings them
                    up to date. Can run again at any time. Makes no account and no record.
  end-sign-ins      After a backup was put back: ends every sign-in in it, and names the people who
                    were changed since, compared with the database that is still in use.
  show-paper        Shows the two secrets that the Owner keeps on paper, then clears the screen.
  check-paper       Asks for what is on the paper and says whether it is right.

Options:
  --secrets-folder <folder>  The full path of the folder with the secrets.
  --database-url <address>   The database and its administrator, without the password:
                             postgresql://postgres@computer:5432/database
  --compare-with <address>   The database that is still in use, in the same form.
  --help, -h                 Show this help.
`;

const FLAGS = ['--secrets-folder', '--database-url', '--compare-with', '--from-paper'] as const;
const NEEDS = {
  'make-secrets': ['--secrets-folder'],
  'prepare-database': ['--secrets-folder', '--database-url'],
  'end-sign-ins': ['--secrets-folder', '--database-url', '--compare-with'],
  'show-paper': ['--secrets-folder'],
  'check-paper': ['--secrets-folder'],
} as const satisfies Record<string, readonly (typeof FLAGS)[number][]>;
type Action = keyof typeof NEEDS;

class Usage extends Error {}

function readArguments(argv: readonly string[]): { action: Action; folder: string; address: string; present: string; fromPaper: boolean } {
  let action: Action | undefined;
  const given = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if ((FLAGS as readonly string[]).includes(argument)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith('-')) throw new Usage(`${argument} requires a value.`);
      if (given.has(argument)) throw new Usage(`${argument} may be given only once.`);
      given.set(argument, value);
    } else if (Object.hasOwn(NEEDS, argument)) {
      if (action !== undefined) throw new Usage('Only one action may be given.');
      action = argument as Action;
    } else {
      throw new Usage(`Unrecognised argument at position ${index + 1}. It is not repeated here: it could be a password.`);
    }
  }
  if (action === undefined) throw new Usage(`An action is required: ${Object.keys(NEEDS).join(', ')}.`);
  const needed: readonly string[] = NEEDS[action];
  for (const flag of needed) if (!given.has(flag)) throw new Usage(`${flag} is required.`);
  for (const flag of given.keys()) if (!needed.includes(flag) && !(action === 'make-secrets' && flag === '--from-paper')) throw new Usage(`${action} does not use ${flag}.`);

  const folder = given.get('--secrets-folder')!;
  if (!isAbsolute(folder)) throw new Usage('--secrets-folder must be a full path.');
  const [address, present] = ['--database-url', '--compare-with'].map((flag) => {
    const typed = given.get(flag) ?? '';
    if (needed.includes(flag)) {
      if (holdsPassword(typed)) throw new Usage(`${flag} must not hold a password: it is read from its file. The address is not shown.`);
      if (withUserAndPassword(typed, '') === null) throw new Usage(`${flag} must look like postgresql://postgres@computer:5432/database.`);
    }
    return typed;
  }) as [string, string];
  const paper = given.get('--from-paper');
  if (paper !== undefined && paper !== 'yes') throw new Usage('--from-paper can only be yes.');
  return { action, folder, address, present, fromPaper: paper === 'yes' };
}

/** What depends on the machine, so that tests can stand in for it. */
export interface SetupMachine {
  isAdministrator(): boolean;
  giveToGroup: GiveToGroup;
  readSecret?(name: string, path: string): string;
  /** Asks the person at the screen, and clears the screen when they have answered. */
  ask?(label: string): Promise<string>;
}
const CLEAR_SCREEN = '\u001b[2J\u001b[3J\u001b[H';
const thisMachine = {
  isAdministrator: () => process.getuid?.() === 0,
  giveToGroup,
  readSecret: readSecretFile,
  ask: async (label: string) => {
    try {
      return await readTerminalLine({ input: process.stdin, output: process.stdout }, label, { hidden: false });
    } finally {
      if (process.stdout.isTTY) process.stdout.write(CLEAR_SCREEN);
    }
  },
} satisfies SetupMachine;

const ON_PAPER = [
  { what: 'Password of the backups', length: BACKUP_PASSWORD_LENGTH, of: (paper: PaperSecrets) => paper.backup },
  { what: 'Secret of the server', length: SECRET_LENGTH, of: (paper: PaperSecrets) => paper.auth },
] as const;

/** The two secrets as they are in their files. */
function readPaperSecrets(folder: string, read: typeof readSecretFile): PaperSecrets {
  const backup = read(SECRET_FILES.backup, join(folder, SECRET_FILES.backup));
  const auth = AUTH_SECRET.exec(read(SECRET_FILES.auth, join(folder, SECRET_FILES.auth)))?.[1];
  if (auth === undefined) throw new SecretsRefused('The secret of the server has another form than this command knows. Nothing is shown.');
  return { backup, auth };
}

/** Three tries for each, because a mistake is found at once. */
async function askForPaper(ask: NonNullable<SetupMachine['ask']>): Promise<PaperSecrets> {
  const typed: string[] = [];
  for (const { what, length } of ON_PAPER) {
    let secret: string | null = null;
    for (let left = 3; secret === null; left -= 1) {
      if (left === 0) throw new SecretsRefused('That is not what is on the paper. Nothing was changed.');
      secret = fromPaper(await ask(`${left < 3 ? 'There is a mistake in it. Please look at every sign and type it again.\n\n' : ''}${what}, from the paper (capital letters and spaces do not matter):\n`), length);
    }
    typed.push(secret);
  }
  return { backup: typed[0]!, auth: typed[1]! };
}

async function showPaper(folder: string, read: typeof readSecretFile, ask: NonNullable<SetupMachine['ask']>): Promise<void> {
  const paper = readPaperSecrets(folder, read);
  const lines = ON_PAPER.map(({ what, of }, index) => `${index + 1}. ${what}\n\n     ${toPaper(of(paper))}\n\n`);
  await ask(`Write these two on paper, and keep the paper away from the server and the laptop.
Never take a photo of them, and never send them in a chat or an email.

${lines.join('')}Without the first, no backup can be opened.
Without the second, nobody can sign in after a disaster.

Press Enter when you have written them down. The screen is then cleared. `);
}

async function checkPaper(folder: string, read: typeof readSecretFile, ask: NonNullable<SetupMachine['ask']>): Promise<void> {
  const real = readPaperSecrets(folder, read);
  for (const { what, length, of } of ON_PAPER) {
    if (fromPaper(await ask(`${what}, from the paper (capital letters and spaces do not matter):\n`), length) !== of(real)) {
      throw new SecretsRefused(`${what}: what you typed is not the same as on the server. Look at the paper again, or write a new one with show-paper.`);
    }
  }
}

export async function runSetupCommand(argv: readonly string[], io: CommandIO, machine: SetupMachine = thisMachine): Promise<number> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    io.stdout.write(HELP);
    return 0;
  }
  try {
    const { action, folder, address, present, fromPaper: withPaper } = readArguments(argv);
    const { readSecret: read = readSecretFile, ask = thisMachine.ask } = machine;
    if (action === 'make-secrets') {
      if (!machine.isAdministrator()) throw new SecretsRefused('Only the administrator (root) of a Linux machine can make the secrets. Nothing was changed.');
      await makeSecrets(folder, machine.giveToGroup, withPaper ? () => askForPaper(ask) : undefined);
      io.stdout.write(`The ${Object.keys(SECRET_FILES).length} secrets are made. None is shown here.\n`);
      return 0;
    }
    if (action === 'show-paper' || action === 'check-paper') {
      await (action === 'show-paper' ? showPaper : checkPaper)(folder, read, ask);
      io.stdout.write(action === 'show-paper' ? 'Now check the paper: sudo dromex paper check\n' : 'The paper is right.\n');
      return 0;
    }
    if (action === 'end-sign-ins') {
      io.stdout.write(await endSignInsAfterRestore(address, present, folder));
      return 0;
    }
    const { signInTables, changes, changesBefore } = await prepareDatabase(address, folder);
    const many = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
    io.stdout.write(`Users: ready.
Sign-in tables: ${signInTables === 0 ? 'already there' : 'made'}.
Tables: ${changes === 0 ? 'already there, nothing new' : `${many(changes, 'step')} done now, ${changesBefore} already there`}.
Rights: set.
The key of the server works, and cannot change tables.
The database is ready.
`);
    return 0;
  } catch (cause) {
    if (cause instanceof Usage) {
      io.stderr.write(`${cause.message} Run with --help for usage.\n`);
      return EXIT_USAGE;
    }
    io.stderr.write(`${inPlainWords(cause)}\n`);
    return EXIT_REFUSED;
  }
}

function inPlainWords(cause: unknown): string {
  if (cause instanceof PreparationStopped) {
    if (cause.step === 'users' && cause.code === '28P01') return `The database refuses its administrator: ${SECRET_FILES.admin} is not the password this database was made with. Nothing was changed.`;
    return `Stopped at this step: ${cause.step} (code ${cause.code ?? 'none'}). The steps before it stay done. After the reason is solved, run the same command again.`;
  }
  if (cause instanceof SecretsRefused || cause instanceof SecretFileError) return cause.message;
  if (cause instanceof OwnerProvisioningError && cause.code === 'not_interactive') return 'This works only at a terminal, with a person in front of it. Nothing was changed.';
  if (cause instanceof OwnerProvisioningError && cause.code === 'cancelled') return 'Cancelled. Nothing was changed.';
  return 'Something unexpected went wrong. No details are shown.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSetupCommand(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr });
}
