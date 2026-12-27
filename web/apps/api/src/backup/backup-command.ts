import { createHash } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadAppRules } from '../central/app-rules.ts';
import { readSecretFile, SecretFileError } from '../config/secret-file.ts';
import { EXIT_REFUSED, EXIT_USAGE, type CommandIO } from '../provisioning/owner-command.ts';
import { backupsToDelete, momentOf, nameOfBackup, newestFirst } from './keep.ts';
import { BackupRefused, COUNTS_FILE, DATABASE_FILE, LOGO_NAME, packServerBackup, unpackServerBackup } from './server-backup.ts';

/**
 * Locks a copy of the database and the logos into one file, and opens it again
 * (DEC-720). The `dromex` command on the server takes the copy out of the
 * database and puts it back; this part never talks to a database.
 *
 * The lock is the one of the phone's backups, with the app's own code. The
 * password comes from its file. Nothing here shows it, or a record.
 */

const HELP = `DROMEX backups of the server (used by the dromex command)

Usage:
  backup-command.ts make   --work-folder <folder> --logo-folder <folder> --backup-folder <folder>
                           --password-file <file> --release <version>
  backup-command.ts open   --backup <file> --work-folder <folder> --password-file <file>
  backup-command.ts report --backup-folder <folder>
                           [--tested good|failed --tested-backup <name> --tested-at <moment>]

Actions:
  make    Locks ${DATABASE_FILE} and ${COUNTS_FILE} from the work folder, and the logos, into a new
          backup, opens it again to be sure, and then takes away old ones.
  open    Checks a backup and puts what is in it into the work folder.
  report  Writes status.txt, which the laptop reads.
`;

const NEEDS = {
  make: { needed: ['--work-folder', '--logo-folder', '--backup-folder', '--password-file', '--release'], possible: [] },
  open: { needed: ['--backup', '--work-folder', '--password-file'], possible: [] },
  report: { needed: ['--backup-folder'], possible: ['--tested', '--tested-backup', '--tested-at'] },
} as const;
type Action = keyof typeof NEEDS;
type Given = Record<string, string | undefined>;
const FLAGS = new Set<string>(Object.values(NEEDS).flatMap(({ needed, possible }) => [...needed, ...possible]));

const REPORT = 'status.txt';
/** For its owner and the group of the folder, which the laptop's key belongs to. */
const READABLE = 0o640;

class Usage extends Error {}

function readArguments(argv: readonly string[]): { action: Action; given: Given } {
  let action: Action | undefined;
  const given: Given = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (FLAGS.has(argument)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith('-')) throw new Usage(`${argument} requires a value.`);
      if (given[argument] !== undefined) throw new Usage(`${argument} may be given only once.`);
      given[argument] = value;
    } else if (Object.hasOwn(NEEDS, argument)) {
      if (action !== undefined) throw new Usage('Only one action may be given.');
      action = argument as Action;
    } else {
      throw new Usage(`Unrecognised argument at position ${index + 1}. It is not repeated here: it could be a password.`);
    }
  }
  if (action === undefined) throw new Usage(`An action is required: ${Object.keys(NEEDS).join(', ')}.`);
  const { needed, possible } = NEEDS[action];
  for (const flag of needed) if (given[flag] === undefined) throw new Usage(`${flag} is required.`);
  for (const flag of Object.keys(given)) if (![...needed, ...possible].includes(flag as never)) throw new Usage(`${action} does not use ${flag}.`);
  if (given['--tested'] !== undefined && !['good', 'failed'].includes(given['--tested'])) throw new Usage('--tested must be good or failed.');
  return { action, given };
}

/** What depends on the machine, so that tests can stand in for it. */
export interface BackupMachine {
  readSecret(name: string, path: string): string;
  /** How much of the disk is free, in percent. */
  freeDisk(folder: string): Promise<number>;
}
const thisMachine: BackupMachine = {
  readSecret: readSecretFile,
  freeDisk: async (folder) => {
    const { bavail, blocks } = await statfs(folder);
    return Math.floor((100 * bavail) / blocks);
  },
};

const read = async (path: string, what: string) =>
  new Uint8Array(
    await readFile(path).catch(() => {
      throw new BackupRefused(`${what} cannot be read.`);
    }),
  );

/** Under its name only when it is complete and on the disk. */
async function writeWhole(path: string, bytes: Uint8Array | string): Promise<void> {
  const partial = `${path}.partial`;
  await rm(partial, { force: true });
  try {
    const file = await open(partial, 'wx', READABLE);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(partial, path);
  } catch {
    await rm(partial, { force: true });
    throw new BackupRefused('The file could not be written completely. Is the disk full?');
  }
}

/** The first line says when the records were read; each other line is a table and how many rows it has. */
function momentOfRecords(counts: string): Date {
  const [first, ...tables] = counts.trimEnd().split('\n');
  const moment = /^made\|(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(first ?? '')?.[1];
  const date = new Date(moment ?? '');
  if (Number.isNaN(date.getTime()) || tables.length === 0 || !tables.every((line) => /^[^|]+\|\d+$/.test(line))) throw new BackupRefused('The database was not copied completely. No backup was made.');
  return date;
}

async function make(given: Given, machine: BackupMachine): Promise<string> {
  const work = given['--work-folder']!;
  const folder = given['--backup-folder']!;
  const dump = await read(join(work, DATABASE_FILE), 'The copy of the database');
  const counts = await read(join(work, COUNTS_FILE), 'The counts of the database');
  const madeAt = momentOfRecords(Buffer.from(counts).toString('utf8'));
  if (Buffer.from(dump.subarray(0, 5)).toString('latin1') !== 'PGDMP') throw new BackupRefused('The database was not copied completely. No backup was made.');

  const files = new Map([[DATABASE_FILE, dump], [COUNTS_FILE, counts]]);
  for (const name of (await readdir(given['--logo-folder']!)).filter((entry) => LOGO_NAME.test(entry)).sort()) {
    files.set(`logos/${name}`, await read(join(given['--logo-folder']!, name), 'A logo'));
  }

  const name = nameOfBackup(madeAt);
  const path = join(folder, name);
  if ((await readdir(folder)).includes(name)) throw new BackupRefused('There is already a backup of this moment. Nothing was changed.');

  const password = machine.readSecret('--password-file', given['--password-file']!);
  const rules = await loadAppRules();
  const plain = packServerBackup({ madeAt: `${madeAt.toISOString().slice(0, 19)}Z`, release: given['--release']!, files });
  await writeWhole(path, await rules.encryptBackupBytes(plain, password));
  // What is on the disk is what counts, so that is what is opened.
  const again = await rules.decryptBackupBytes(await read(path, 'The new backup'), password).catch(() => new Uint8Array());
  if (!Buffer.from(again).equals(plain)) {
    await rm(path, { force: true });
    throw new BackupRefused('The new backup could not be opened again, so it was removed.');
  }

  for (const old of backupsToDelete(await readdir(folder))) await rm(join(folder, old), { force: true });
  await report({ ...given, '--release': given['--release'] }, machine);
  return `${name}\n`;
}

async function openBackup(given: Given, machine: BackupMachine): Promise<string> {
  const encrypted = await read(given['--backup']!, 'The backup');
  const password = machine.readSecret('--password-file', given['--password-file']!);
  const rules = await loadAppRules();
  const plain = await rules.decryptBackupBytes(encrypted, password).catch((cause: Error) => {
    // The app's own words, the same as on the phone.
    throw new BackupRefused(cause.message);
  });
  const { madeAt, release, files } = unpackServerBackup(plain);
  await mkdir(join(given['--work-folder']!, 'logos'), { recursive: true });
  for (const [name, bytes] of files) await writeFile(join(given['--work-folder']!, name), bytes, { flag: 'wx', mode: 0o600 });
  return `made=${madeAt}\nrelease=${release}\n`;
}

/** Simple lines, for the laptop and for `dromex status`. It holds no record and no secret. */
async function report(given: Given, machine: BackupMachine): Promise<string> {
  const folder = given['--backup-folder']!;
  const newest = newestFirst(await readdir(folder))[0];
  if (newest === undefined) throw new BackupRefused('There is no backup yet.');
  const before = Object.fromEntries((await readFile(join(folder, REPORT), 'utf8').catch(() => '')).split('\n').map((line) => line.split('=')));
  const bytes = await read(join(folder, newest), 'The newest backup');
  const lines = {
    format: '1',
    release: given['--release'] ?? before['release'] ?? 'unknown',
    newest,
    made: `${momentOf(newest)!.toISOString().slice(0, 19)}Z`,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    free: await machine.freeDisk(folder),
    tested: given['--tested-at'] ?? before['tested'] ?? 'never',
    testedBackup: basename(given['--tested-backup'] ?? before['testedBackup'] ?? 'none'),
    testResult: given['--tested'] ?? before['testResult'] ?? 'none',
  };
  await writeWhole(join(folder, REPORT), Object.entries(lines).map(([name, value]) => `${name}=${value}\n`).join(''));
  return '';
}

const ACTIONS: Record<Action, (given: Given, machine: BackupMachine) => Promise<string>> = { make, open: openBackup, report };

export async function runBackupCommand(argv: readonly string[], io: CommandIO, machine: BackupMachine = thisMachine): Promise<number> {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    io.stdout.write(HELP);
    return 0;
  }
  try {
    const { action, given } = readArguments(argv);
    io.stdout.write(await ACTIONS[action](given, machine));
    return 0;
  } catch (cause) {
    if (cause instanceof Usage) {
      io.stderr.write(`${cause.message} Run with --help for usage.\n`);
      return EXIT_USAGE;
    }
    const known = cause instanceof BackupRefused || cause instanceof SecretFileError;
    // Other words could hold a path or a record.
    io.stderr.write(`${known ? cause.message : 'Something unexpected went wrong. No details are shown.'}\n`);
    return EXIT_REFUSED;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runBackupCommand(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr });
}
