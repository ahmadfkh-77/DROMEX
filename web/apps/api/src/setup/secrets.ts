import { randomBytes } from 'node:crypto';
import { chown, lstat, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { SIGNS } from './paper.ts';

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
  /** Locks the backups. The Owner keeps this one on paper too. */
  backup: 'backup-password',
} as const;

/** The number of the group, and of the user, that the server runs as in its container (Dockerfile). */
export const SERVER_GROUP = 10001;

/** What the running server reads itself. The others are for the administrator only. */
const FOR_THE_SERVER: ReadonlySet<string> = new Set([SECRET_FILES.server, SECRET_FILES.auth]);

/** Each sign is 5 bits: 260 bits, and 140 for the one that a person types more often. */
export const SECRET_LENGTH = 52;
export const BACKUP_PASSWORD_LENGTH = 28;
const makeSecret = (length: number) => Array.from(randomBytes(length), (byte) => SIGNS[byte & 31]).join('');

/** The form of the server secret in its file, and the secret itself in it. */
export const AUTH_SECRET = new RegExp(`^1:([${SIGNS}]{${SECRET_LENGTH}})$`);

/** What the Owner has on paper. A new server that takes over old backups needs both. */
export interface PaperSecrets {
  backup: string;
  auth: string;
}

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
export async function makeSecrets(folder: string, give: GiveToGroup = giveToGroup, askPaper?: () => Promise<PaperSecrets>): Promise<void> {
  const taken = await lstat(folder).then(() => true, () => false);
  if (taken) throw new SecretsRefused('There is already something at the place for the secrets. Nothing was changed.');
  const paper = await askPaper?.();
  const contentOf = (file: string) => {
    if (file === SECRET_FILES.auth) return `1:${paper?.auth ?? makeSecret(SECRET_LENGTH)}`;
    if (file === SECRET_FILES.backup) return paper?.backup ?? makeSecret(BACKUP_PASSWORD_LENGTH);
    return makeSecret(SECRET_LENGTH);
  };

  let made: string | undefined;
  try {
    // Only for its owner, whatever the machine's own setting is.
    made = await mkdtemp(`${folder}.new-`);
    for (const file of Object.values(SECRET_FILES)) {
      await writeSecret(join(made, file), contentOf(file), FOR_THE_SERVER.has(file) ? SERVER_GROUP : undefined, give);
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
