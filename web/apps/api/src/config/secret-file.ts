import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { posix } from 'node:path';

/**
 * Reads one secret from a file, the only way the real server gets one.
 *
 * The file is opened once, without following a link and without waiting for a
 * pipe, and what was opened is what is checked. It must be an ordinary file
 * that nobody else can read or change. One group may read it: the files belong
 * to the administrator, and the server reads its own two as a member of a group
 * (`src/setup/secrets.ts`).
 *
 * A message names the setting and never the path or the content: somebody may
 * have put the secret itself where the path belongs.
 */

/** Its words are fixed: they hold the name of the setting, and neither the path nor the content. */
export class SecretFileError extends Error {}

const MAX_BYTES = 4096;
/** Everything for others, and changing for the group. */
const TOO_OPEN = 0o027;
const ONE_LINE = /^([\x21-\x7e]+)\n?$/;

function readUpToLimit(file: number): Buffer {
  const buffer = Buffer.alloc(MAX_BYTES + 1);
  let total = 0;
  while (total < buffer.length) {
    const count = readSync(file, buffer, total, buffer.length - total, total);
    if (count === 0) break;
    total += count;
  }
  return buffer.subarray(0, total);
}

export function readSecretFile(name: string, path: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') throw new SecretFileError(`${name} works on Linux only: Windows cannot protect the file in the same way.`);
  if (!posix.isAbsolute(path)) throw new SecretFileError(`${name} must be the full path of a file. The value itself is not shown.`);

  const notAFile = () => new SecretFileError(`${name} does not lead to an ordinary file that can be read here. The path is not shown.`);
  let file: number;
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw notAFile();
  }
  try {
    const info = fstatSync(file);
    if (!info.isFile()) throw notAFile();
    if ((info.mode & TOO_OPEN) !== 0) throw new SecretFileError(`The file of ${name} can be read or changed by others. Only its owner and one group may read it.`);
    const bytes = info.size > MAX_BYTES ? Buffer.alloc(0) : readUpToLimit(file);
    const secret = bytes.length > MAX_BYTES ? undefined : ONE_LINE.exec(bytes.toString('latin1'))?.[1];
    bytes.fill(0);
    if (secret === undefined) throw new SecretFileError(`The file of ${name} must hold exactly one secret on one line, and nothing else. The content is not shown.`);
    return secret;
  } finally {
    closeSync(file);
  }
}
