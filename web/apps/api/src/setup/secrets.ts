import { randomBytes } from 'node:crypto';
import { chown, lstat, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * The secrets of the real server. They are made on that machine, once, and
 * nothing here shows one.
 */
export const SECRET_FILES = {
  /** The administrator of the PostgreSQL. Only for making the three users. */
  admin: 'database-admin-password',
  master: 'database-master-password',
  server: 'database-server-password',
  reader: 'database-reader-password',
  /**
   * Signs the sessions and locks the authenticator and recovery codes. Without
   * it a restored database lets nobody in, so the Owner keeps it on paper too.
   */
  auth: 'auth-secrets',
} as const;

/** The number of the group, and of the user, that the server runs as in its container (Dockerfile). */
export const SERVER_GROUP = 10001;

/** What the running server reads itself. The others are for the administrator only. */
const FOR_THE_SERVER: ReadonlySet<string> = new Set([SECRET_FILES.server, SECRET_FILES.auth]);

/** 32 signs without i, l, o and u, so that a copy on paper can be read again. */
const SIGNS = '0123456789abcdefghjkmnpqrstvwxyz';

/** 52 signs of 5 bits each. */
const makeSecret = () => Array.from(randomBytes(52), (byte) => SIGNS[byte & 31]).join('');

export class SecretsRefused extends Error {}

/** Leaves the owner as it is, and gives the file to this group. */
export type GiveToGroup = (path: string, group: number) => Promise<void>;
export const giveToGroup: GiveToGroup = (path, group) => chown(path, -1, group);

async function writeSecret(path: string, secret: string, group: number | undefined, give: GiveToGroup): Promise<void> {
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(secret);
    if (group !== undefined) await give(path, group);
    await file.chmod(group === undefined ? 0o400 : 0o440);
    await file.sync();
  } finally {
    await file.close();
  }
}

/**
 * All of them or none, and never over others: they are written beside the
 * folder, which then gets its name in one move.
 */
export async function makeSecrets(folder: string, give: GiveToGroup = giveToGroup): Promise<void> {
  const taken = await lstat(folder).then(() => true, () => false);
  if (taken) throw new SecretsRefused('There is already something at the place for the secrets. Nothing was changed.');

  let made: string | undefined;
  try {
    // Only for its owner, whatever the machine's own setting is.
    made = await mkdtemp(`${folder}.new-`);
    for (const file of Object.values(SECRET_FILES)) {
      const secret = file === SECRET_FILES.auth ? `1:${makeSecret()}` : makeSecret();
      await writeSecret(join(made, file), secret, FOR_THE_SERVER.has(file) ? SERVER_GROUP : undefined, give);
    }
    await rename(made, folder);
  } catch {
    if (made !== undefined) await rm(made, { recursive: true, force: true });
    throw new SecretsRefused('The secrets could not be written there. Nothing was changed.');
  }
  // The new name itself also has to reach the disk. Windows has no such thing.
  const parent = await open(dirname(folder), 'r').catch(() => undefined);
  await parent?.sync().catch(() => undefined);
  await parent?.close();
}
