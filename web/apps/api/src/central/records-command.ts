import { access, open, readFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { Client, Pool } from 'pg';

import { OwnerProvisioningError } from '../provisioning/errors.ts';
import { EXIT_REFUSED, EXIT_USAGE, type CommandIO } from '../provisioning/command-io.ts';
import { readTerminalLine } from '../provisioning/terminal-prompt.ts';
import { loadAppRules } from './app-rules.ts';
import { openBackup, RecordsRefused } from './backup-file.ts';
import { bringIn, type BroughtIn } from './bring-in.ts';
import { takeOut, type TakenOut } from './take-out.ts';

/**
 * The typed command that brings a backup of the phone into the server's empty
 * database, and takes the records out again as a backup (DEC-718 steps 4 and 5).
 *
 * - It runs on the computer of the database, never over the network, and has no
 *   web address of any kind.
 * - The password of the backup is typed and not shown. It is never an argument,
 *   in a file, or in the environment, which is not read at all.
 * - It shows how many records there are and which columns have a problem. It
 *   never shows a record, an argument it refused, or the words of the database.
 */

export interface RecordsCommandIO extends CommandIO {
  /** Asks without showing what is typed. */
  askPassword(label: string): Promise<string>;
}

const HELP = `DROMEX records (typed command, on the computer of the database)

Usage:
  node apps/api/src/central/records-command.ts <action> --backup <file> --database-url-file <file> --logo-folder <folder>
  node apps/api/src/central/records-command.ts --help

Actions:
  check      Does everything bring-in does, and then undoes it.
  bring-in   Brings the records of a DROMEX backup into an empty database.
             All of them are compared afterwards; one difference undoes everything.
  take-out   Makes a new DROMEX backup of the records on the server.
             It is opened again and compared before the file is kept.

Options:
  --backup <file>             The .dromexbackup file. It is only read; take-out makes
                              it, and never writes over a file.
  --database-url-file <file>  File with the address of the database, for the master user.
                              For take-out the reader user is enough.
  --logo-folder <folder>      Where the server keeps the company logos.
  --help, -h                  Show this help.

Photos stay on the phone. So do its preferences: the chosen printer and half-typed forms.
Only the secret that checks the QR code of a receipt comes along with bring-in, because
every device needs the same one (DEC-541, DEC-734). A backup from here does not hold it,
and does not replace the backup of the phone.
Restoring a backup replaces everything on a device, its photos too: never restore one
from here over a device that still holds photos without that device's own backup.
The password of the backup is typed when asked for, and not shown.
`;

const ACTIONS = ['check', 'bring-in', 'take-out'] as const;
type Action = (typeof ACTIONS)[number];

const FLAGS = { '--backup': 'backup', '--database-url-file': 'databaseUrlFile', '--logo-folder': 'logoFolder' } as const;

class Usage extends Error {}

interface Request {
  action: Action;
  backup: string;
  databaseUrlFile: string;
  logoFolder: string;
}

function readArguments(argv: readonly string[]): Request {
  let action: Action | undefined;
  const given: Partial<Record<string, string>> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (Object.hasOwn(FLAGS, argument)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith('-')) throw new Usage(`${argument} requires a path.`);
      if (given[argument] !== undefined) throw new Usage(`${argument} may be given only once.`);
      given[argument] = value;
    } else if ((ACTIONS as readonly string[]).includes(argument)) {
      if (action !== undefined) throw new Usage('Only one action may be given.');
      action = argument as Action;
    } else {
      throw new Usage(`Unrecognised argument at position ${index + 1}. It is not repeated here: passwords and database addresses are never accepted as arguments.`);
    }
  }
  if (action === undefined) throw new Usage(`An action is required: ${ACTIONS.join(', ')}.`);
  for (const flag of Object.keys(FLAGS)) if (given[flag] === undefined) throw new Usage(`${flag} is required.`);
  return { action, ...(Object.fromEntries(Object.entries(FLAGS).map(([flag, name]) => [name, given[flag]])) as Omit<Request, 'action'>) };
}

const read = <Content>(what: string, reading: Promise<Content>) =>
  reading.catch(() => {
    throw new RecordsRefused(`${what} cannot be read. Nothing was changed.`);
  });

/** The address of a database on this computer. Anything else is refused before a connection is made. */
async function databaseHere(file: string): Promise<string> {
  const address = (await read('The file with the database address', readFile(file, 'utf8'))).trim();
  if (!/^postgres(ql)?:\/\//.test(address) || !URL.canParse(address)) throw new RecordsRefused('The file does not hold a database address. Nothing was changed.');
  // Where the driver would really connect: an address can name a second host further on.
  const { host } = new Client({ connectionString: address });
  if (!['localhost', '127.0.0.1', '::1'].includes(host) && !host.startsWith('/')) {
    throw new RecordsRefused('This works only with a database on this computer. Nothing was changed.');
  }
  return address;
}

const counted = (n: number) => n.toLocaleString('en-US');

function listTables({ tables, values }: BroughtIn | TakenOut, stdout: CommandIO['stdout']): void {
  const filled = Object.entries(tables).filter(([, count]) => count > 0);
  for (const [table, count] of filled) stdout.write(`${table.padEnd(34)}${counted(count).padStart(8)}\n`);
  stdout.write(`${'all records'.padEnd(34)}${counted(filled.reduce((sum, [, count]) => sum + count, 0)).padStart(8)}\n\n`);
  stdout.write(`${counted(values)} values were compared, and every one is the same.\n`);
}

function report(result: BroughtIn, { stdout, stderr }: CommandIO): number {
  if (result.problems.length > 0) {
    stderr.write('Nothing was saved. This backup has problems:\n');
    for (const { count, what, where } of result.problems) stderr.write(`  ${counted(count)} x ${what}: ${where}\n`);
    return EXIT_REFUSED;
  }
  listTables(result, stdout);
  stdout.write(`${counted(result.photosLeftOut)} photos stay on the phone; the server only knows how many there are.\nLogos: ${result.logos}.\n`);
  stdout.write(result.saved ? 'The records are on the server.\n' : 'This was only a check. Nothing was saved.\n');
  return 0;
}

async function bringFrom(request: Request, database: Pool, io: RecordsCommandIO): Promise<number> {
  const encrypted = new Uint8Array(await read('The backup file', readFile(request.backup)));
  const backup = await openBackup(encrypted, await io.askPassword('Password of the backup (not shown): '), await loadAppRules());
  try {
    return report(await bringIn({ master: database, backup, logoFolder: request.logoFolder, checkOnly: request.action === 'check' }), io);
  } finally {
    backup.phone.close();
  }
}

async function takeTo(request: Request, database: Pool, io: RecordsCommandIO): Promise<number> {
  const exists = await access(request.backup).then(() => true, () => false);
  if (exists) throw new RecordsRefused('There is already a file with the name of the new backup. Nothing was changed.');
  const password = await io.askPassword('Password for the new backup, at least 12 characters (not shown): ');
  if ((await io.askPassword('The same password again (not shown): ')) !== password) throw new RecordsRefused('The two passwords are not the same. Nothing was changed.');
  const result = await takeOut({ database, logoFolder: request.logoFolder, password, rules: await loadAppRules(), now: new Date() });
  await keep(request.backup, result.backup);
  listTables(result, io.stdout);
  io.stdout.write(`${counted(result.photosLeftOut)} photos are not in this backup. They are on the devices that added them.\nLogos: ${result.logos}.\n`);
  io.stdout.write("The backup is made. Restoring it replaces everything on a device, its photos too.\nNever restore it over a device that still holds photos without that device's own backup.\nA device that has only this backup cannot check the QR codes of receipts printed before.\n");
  return 0;
}

/** Writes a new file that only this user can read, and looks at what is really on the disk. */
async function keep(path: string, bytes: Uint8Array): Promise<void> {
  const file = await open(path, 'wx', 0o600).catch(() => {
    throw new RecordsRefused('The new backup cannot be written there. Nothing was changed.');
  });
  try {
    await file.writeFile(bytes);
    await file.sync();
    await file.close();
    if (!(await readFile(path)).equals(bytes)) throw new Error('not the same');
  } catch {
    await file.close().catch(() => undefined);
    await rm(path, { force: true });
    throw new RecordsRefused('The new backup could not be written completely. The file was removed.');
  }
}

export async function runRecordsCommand(argv: readonly string[], io: RecordsCommandIO): Promise<number> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    io.stdout.write(HELP);
    return 0;
  }
  try {
    const request = readArguments(argv);
    const address = await databaseHere(request.databaseUrlFile);
    // Connects when it is first used, after the file and the password.
    const database = new Pool({ connectionString: address, max: 1 });
    // Reported by the question that was being asked.
    database.on('error', () => undefined);
    try {
      return await (request.action === 'take-out' ? takeTo : bringFrom)(request, database, io);
    } finally {
      await database.end();
    }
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
  if (cause instanceof RecordsRefused) return cause.message;
  if (cause instanceof OwnerProvisioningError && cause.code === 'not_interactive') return 'The password can only be typed at a terminal. Nothing was changed.';
  if (cause instanceof OwnerProvisioningError && cause.code === 'cancelled') return 'Cancelled. Nothing was changed.';
  // Its words could hold a record or the address.
  return 'Something unexpected went wrong. No details are shown. Nothing was saved.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runRecordsCommand(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
    askPassword: (label) => readTerminalLine({ input: process.stdin, output: process.stdout }, label, { hidden: true }),
  });
}
