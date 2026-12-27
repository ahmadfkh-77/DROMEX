import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

import { holdsPassword, withUserAndPassword } from '../config/database-address.ts';
import { SecretFileError } from '../config/secret-file.ts';
import { EXIT_REFUSED, EXIT_USAGE, type CommandIO } from '../provisioning/owner-command.ts';
import { PreparationStopped, prepareDatabase } from './database.ts';
import { SECRET_FILES, SecretsRefused, giveToGroup, makeSecrets, type GiveToGroup } from './secrets.ts';

/**
 * Prepares a machine for DROMEX: makes its secrets, then its database.
 *
 * It never shows a secret and never takes one: not typed, not in the address,
 * not from the environment. It makes no account; the command for the Owner's
 * account is another one, and stays switched off until it is approved.
 */

const HELP = `DROMEX: prepare the server

Usage:
  setup-command.ts make-secrets     --secrets-folder <folder>
  setup-command.ts prepare-database --secrets-folder <folder> --database-url <address>

Actions:
  make-secrets      Makes the passwords and the server secret, once, in a new folder.
                    Never replaces any, and never shows one. For the administrator only.
  prepare-database  Makes the database users, the tables and their rights, or brings them
                    up to date. Can run again at any time. Makes no account and no record.

Options:
  --secrets-folder <folder>  The full path of the folder with the secrets.
  --database-url <address>   The database and its administrator, without the password:
                             postgresql://postgres@computer:5432/database
  --help, -h                 Show this help.
`;

const FLAGS = ['--secrets-folder', '--database-url'] as const;
const NEEDS = {
  'make-secrets': ['--secrets-folder'],
  'prepare-database': FLAGS,
} as const satisfies Record<string, readonly (typeof FLAGS)[number][]>;
type Action = keyof typeof NEEDS;

class Usage extends Error {}

function readArguments(argv: readonly string[]): { action: Action; folder: string; address: string } {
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
  for (const flag of given.keys()) if (!needed.includes(flag)) throw new Usage(`${action} does not use ${flag}.`);

  const folder = given.get('--secrets-folder')!;
  if (!isAbsolute(folder)) throw new Usage('--secrets-folder must be a full path.');
  const address = given.get('--database-url') ?? '';
  if (needed.includes('--database-url')) {
    if (holdsPassword(address)) throw new Usage('--database-url must not hold a password: it is read from its file. The address is not shown.');
    if (withUserAndPassword(address, '') === null) throw new Usage('--database-url must look like postgresql://postgres@computer:5432/database.');
  }
  return { action, folder, address };
}

/** What depends on the machine, so that tests can stand in for it. */
export interface SetupMachine {
  isAdministrator(): boolean;
  giveToGroup: GiveToGroup;
}
const thisMachine: SetupMachine = { isAdministrator: () => process.getuid?.() === 0, giveToGroup };

export async function runSetupCommand(argv: readonly string[], io: CommandIO, machine: SetupMachine = thisMachine): Promise<number> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    io.stdout.write(HELP);
    return 0;
  }
  try {
    const { action, folder, address } = readArguments(argv);
    if (action === 'make-secrets') {
      if (!machine.isAdministrator()) throw new SecretsRefused('Only the administrator (root) of a Linux machine can make the secrets. Nothing was changed.');
      await makeSecrets(folder, machine.giveToGroup);
      io.stdout.write(`The ${Object.keys(SECRET_FILES).length} secrets are made. None is shown here.\n`);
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
  return 'Something unexpected went wrong. No details are shown.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSetupCommand(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr });
}
