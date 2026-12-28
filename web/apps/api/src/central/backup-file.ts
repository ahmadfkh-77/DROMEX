import { createHash } from 'node:crypto';

import type { AppRules, BackupContents } from './app-rules.ts';
import { openPhoneDatabase, type PhoneDatabase } from './phone-database.ts';
import { LOGO_COLUMNS } from './tables.ts';

/**
 * Opens an encrypted DROMEX backup with the app's own code, in memory only:
 * nothing of it is written to the disk, protected or not.
 */

/** Refused on purpose. The message is safe to show: it never holds a record. */
export class RecordsRefused extends Error {}

export interface Logo {
  /** SHA-256 of the file. */
  fingerprint: string;
  extension: string;
  bytes: Uint8Array;
}

export interface OpenedBackup {
  /** The records, brought up to the version of the app's rules. A logo is its fingerprint here, not a path. */
  phone: PhoneDatabase;
  /** SHA-256 of the encrypted file. */
  fingerprint: string;
  madeAt: string;
  /** The version of the database in the file. */
  databaseVersion: number;
  /** By fingerprint. */
  logos: ReadonlyMap<string, Logo>;
  /** With it the QR codes of the receipts that were printed so far can be checked (DEC-541). Null: there is none in the file. */
  receiptKey: string | null;
}

/** Where the app keeps that key. */
export const RECEIPT_KEY = 'dromex.receipt-qr-key.v1';

const NEWER = 'This backup was made by a newer DROMEX version. Update the server first.';
const DAMAGED = 'The database in the backup is damaged.';

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function openBackup(encrypted: Uint8Array, password: string, rules: AppRules): Promise<OpenedBackup> {
  let contents: BackupContents;
  try {
    contents = rules.decodeBackupArchive(await rules.decryptBackupBytes(encrypted, password));
  } catch (cause) {
    // The app's own words, the same as on the phone.
    throw new RecordsRefused((cause as Error).message);
  }
  const { manifest, databaseBytes, files, preferences } = contents;
  if (manifest.databaseVersion > rules.DATABASE_VERSION) throw new RecordsRefused(NEWER);

  let phone: PhoneDatabase | undefined;
  try {
    phone = openPhoneDatabase(rules.openableImage(databaseBytes));
    const inside = await phone.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (inside!.user_version > rules.DATABASE_VERSION) throw new RecordsRefused(NEWER);
    await refuseDamage(phone);

    const logos = await placeLogos(phone, manifest.media, files);
    await rules.migrateDatabase(phone);
    const key = preferences.find(([name]) => name === RECEIPT_KEY)?.[1] ?? '';
    return { phone, fingerprint: sha256(encrypted), madeAt: manifest.createdAt, databaseVersion: inside!.user_version, logos, receiptKey: /^[0-9a-f]{64}$/.test(key) ? key : null };
  } catch (cause) {
    phone?.close();
    // The words of SQLite can hold a value.
    throw cause instanceof RecordsRefused ? cause : new RecordsRefused(DAMAGED);
  }
}

/** The file itself: pages, indexes. What the records say is checked later, all of it at once. */
async function refuseDamage(phone: PhoneDatabase): Promise<void> {
  const found = await phone.getAllAsync<{ integrity_check: string }>('PRAGMA integrity_check(1000)');
  const damage = found.map((row) => row.integrity_check).filter((line) => line !== 'ok' && !/^(CHECK constraint failed in|NULL value in|TEXT value in|NUMERIC value in|non-\w+ value in) /i.test(line));
  if (damage.length > 0) throw new RecordsRefused(DAMAGED);
}

/**
 * In the file a logo is a path on the phone; the package says which file that
 * was. Done before the app's migrations, so a path they copy is right too.
 */
async function placeLogos(phone: PhoneDatabase, places: BackupContents['manifest']['media'], files: Record<string, Uint8Array>): Promise<Map<string, Logo>> {
  const logos = new Map<string, Logo>();
  for (const { table, recordId, column, archivePath } of places) {
    if (!LOGO_COLUMNS[table]?.includes(column)) continue;
    const bytes = files[archivePath]!;
    const extension = archivePath.split('.').pop()!;
    if (!/^[a-z0-9]{1,8}$/.test(extension)) throw new RecordsRefused('The logos in the backup are damaged.');
    const fingerprint = sha256(bytes);
    if (!logos.has(fingerprint)) logos.set(fingerprint, { fingerprint, extension, bytes });
    const { changes } = await phone.runAsync(`UPDATE "${table}" SET "${column}" = ? WHERE id = ?`, fingerprint, recordId);
    if (changes !== 1) throw new RecordsRefused('The logos in the backup are damaged.');
  }
  // To the app an empty path is no logo.
  for (const [table, columns] of Object.entries(LOGO_COLUMNS)) {
    for (const column of columns) {
      const known = await phone.getFirstAsync('SELECT 1 FROM pragma_table_info(?) WHERE name = ?', table, column);
      if (known !== null) await phone.runAsync(`UPDATE "${table}" SET "${column}" = NULL WHERE trim("${column}") = ''`);
    }
  }
  return logos;
}
