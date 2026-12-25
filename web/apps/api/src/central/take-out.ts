import { randomUUID } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';

import type { AppRules } from './app-rules.ts';
import { openBackup, RecordsRefused } from './backup-file.ts';
import { readLogo } from './logo-folder.ts';
import { countOnPhone } from './numbers.ts';
import { openPhoneDatabase, type PhoneDatabase } from './phone-database.ts';
import { addPhoneRows, compareRows, phoneRows, readTables, serverRows, type Row } from './records.ts';
import { LOGO_COLUMNS } from './tables.ts';

/**
 * Takes the records of the server out as an ordinary encrypted DROMEX backup,
 * which the phone and the Windows program can restore (DEC-718 step 5). The
 * photos are not in it: the server never had them (DEC-719). The result is
 * opened again and compared value by value before anybody gets it.
 */

export interface TakeOutOptions {
  /** Only read from, so the key of the reader is enough. */
  database: Pool;
  logoFolder: string;
  /** For the new backup. */
  password: string;
  rules: AppRules;
  now: Date;
  /** How slow guessing the password is made. As in the app, unless a test says otherwise. */
  iterations?: number;
}

export interface TakenOut {
  /** The encrypted file. */
  backup: Uint8Array;
  tables: Record<string, number>;
  /** How many values were compared. All of them were the same. */
  values: number;
  photosLeftOut: number;
  logos: number;
}

export async function takeOut(options: TakeOutOptions): Promise<TakenOut> {
  const { database, rules, password } = options;
  try {
    rules.validateNewBackupPassword(password);
  } catch (cause) {
    throw new RecordsRefused((cause as Error).message);
  }
  const client = await database.connect().catch(() => {
    throw new RecordsRefused('The database does not answer. Nothing was changed.');
  });
  client.on('error', ignore);
  const phone = openPhoneDatabase();
  try {
    // Everything as it is at one moment, however long the reading takes.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return await fill(client, phone, options);
  } finally {
    rules.filesInMemory.clear();
    phone.close();
    await client.query('ROLLBACK').catch(ignore);
    client.off('error', ignore);
    client.release();
  }
}

const ignore = () => undefined;

async function fill(client: PoolClient, phone: PhoneDatabase, { rules, password, logoFolder, now, iterations }: TakeOutOptions): Promise<TakenOut> {
  // The first question fixes the moment.
  await client.query('SELECT 1');
  await rules.migrateDatabase(phone);
  const tables = await readTables(client, phone);

  const logos = await logosOf(client, rules, logoFolder);
  const records = new Map<string, Row[]>();
  // A new phone begins with some lists and settings of its own. The links are checked at the end.
  await phone.execAsync('PRAGMA foreign_keys = OFF');
  for (const table of tables) {
    const rows = await serverRows(client, table);
    records.set(table.name, rows);
    const logoColumns = LOGO_COLUMNS[table.name] ?? [];
    await phone.execAsync(`DELETE FROM "${table.name}"`);
    await addPhoneRows(phone, table, logoColumns.length === 0 ? rows : rows.map((row) => ({ ...row, ...Object.fromEntries(logoColumns.map((column) => [column, logos.get(row[column] as string) ?? null])) })));
  }
  if ([...records.values()].every((rows) => rows.length === 0)) throw new RecordsRefused('This database has no records. Nothing was saved.');
  await countOnPhone(client, phone);

  const plain = await rules.createBackupArchive(phone, [], randomUUID(), now.toISOString());
  const backup = await rules.encryptBackupBytes(plain.bytes, password, iterations === undefined ? {} : { iterations });

  // From here on only the finished file counts, opened as anybody else would.
  const again = await openBackup(backup, password, rules);
  try {
    if ((await again.phone.getAllAsync('PRAGMA foreign_key_check')).length > 0) throw new RecordsRefused('A link between two records is broken in the backup. Nothing was saved.');
    let values = 0;
    for (const table of tables) values += compareRows(table, records.get(table.name)!, await phoneRows(again.phone, table), 'in the backup');
    const { rows } = await client.query<{ photos: number }>('SELECT COALESCE(sum(photo_count), 0)::int AS photos FROM dromex_photo_note');
    return { backup, tables: Object.fromEntries([...records].map(([name, found]) => [name, found.length])), values, photosLeftOut: rows[0]!.photos, logos: again.logos.size };
  } finally {
    again.phone.close();
  }
}

/** The logos as files "on the phone": the path of each, by its fingerprint. */
async function logosOf(client: PoolClient, rules: AppRules, folder: string): Promise<Map<string, string>> {
  const { rows } = await client.query<{ fingerprint: string; extension: string }>('SELECT fingerprint, extension FROM dromex_media');
  const paths = new Map<string, string>();
  for (const logo of rows) {
    const path = `file:///logos/${logo.fingerprint}.${logo.extension}`;
    rules.filesInMemory.set(path, await readLogo(folder, logo));
    paths.set(logo.fingerprint, path);
  }
  return paths;
}
