/**
 * What is inside a backup of the server, before it is locked: one line that
 * says what follows, and then the files one after the other.
 *
 * It is never unpacked by name: only the names below exist, so a file can
 * never land somewhere else.
 */

/** Refused on purpose. The message is safe to show: it never holds a record. */
export class BackupRefused extends Error {}

export const DATABASE_FILE = 'database.dump';
export const COUNTS_FILE = 'counts.txt';
/** Named by its fingerprint, as in the logo folder (`src/central/logo-folder.ts`). */
export const LOGO_NAME = /^[0-9a-f]{64}\.[a-z0-9]{1,8}$/;

export interface ServerBackup {
  /** The moment of the records, not of the file. */
  madeAt: string;
  /** The version of DROMEX that made it. */
  release: string;
  files: ReadonlyMap<string, Uint8Array>;
}

const FORMAT = 'dromex-server-backup';
const VERSION = 1;
const LINE_END = 10;

const allowed = (name: string) => name === DATABASE_FILE || name === COUNTS_FILE || (name.startsWith('logos/') && LOGO_NAME.test(name.slice('logos/'.length)));

const notOne = () => new BackupRefused('This is not a backup of the DROMEX server, or it is damaged.');

export function packServerBackup({ madeAt, release, files }: ServerBackup): Uint8Array {
  if (![...files.keys()].every(allowed)) throw new BackupRefused('A file with a name that does not belong in a backup was left out. Nothing was made.');
  const list = [...files].map(([name, bytes]) => ({ name, size: bytes.length }));
  const first = Buffer.from(`${JSON.stringify({ format: FORMAT, version: VERSION, madeAt, release, files: list })}\n`);
  return new Uint8Array(Buffer.concat([first, ...files.values()]));
}

export function unpackServerBackup(bytes: Uint8Array): ServerBackup {
  const end = bytes.indexOf(LINE_END);
  if (end < 0) throw notOne();
  let first: { format?: unknown; version?: unknown; madeAt?: unknown; release?: unknown; files?: unknown };
  try {
    first = JSON.parse(Buffer.from(bytes.subarray(0, end)).toString('utf8')) as typeof first;
  } catch {
    throw notOne();
  }
  if (first.format !== FORMAT || !Array.isArray(first.files)) throw notOne();
  if (first.version !== VERSION) throw new BackupRefused('This backup was made by a newer DROMEX version. Update the server first.');

  const files = new Map<string, Uint8Array>();
  let place = end + 1;
  for (const { name, size } of first.files as Array<{ name?: unknown; size?: unknown }>) {
    if (typeof name !== 'string' || !allowed(name) || files.has(name) || !Number.isSafeInteger(size) || (size as number) < 0) throw notOne();
    files.set(name, bytes.subarray(place, place + (size as number)));
    place += size as number;
  }
  if (place !== bytes.length || !files.has(DATABASE_FILE) || !files.has(COUNTS_FILE)) throw notOne();
  return { madeAt: String(first.madeAt), release: String(first.release), files };
}
