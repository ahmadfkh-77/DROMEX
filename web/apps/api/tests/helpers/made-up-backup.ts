import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { AppRules } from '../../src/central/app-rules.ts';
import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { BUSINESS_TABLES } from '../../src/central/tables.ts';
import { bundleAppCode } from '../../tools/build-app-rules.ts';
import { emptyPhoneDatabase, formatOf, readPhoneTables, smallestRow, wordsFor, type PhoneColumn, type PhoneTable, type Row } from './phone-schema.ts';

/**
 * Backups with made-up records only: the three the app's own scripts make, and
 * one that fills every table and every column with values that are easily
 * spoiled.
 */

export const MADE_UP_PASSWORD = 'made-up-sample-only';
const ITERATIONS = 10_000;

interface MadeUpRecords {
  generateDemoBackup(options: object): Promise<unknown>;
  generateCustomerTestBackup(options: object): Promise<unknown>;
  generateStepDTestBackup(options: object): Promise<unknown>;
  unzipSync(bytes: Uint8Array): Record<string, Uint8Array>;
  zipSync(files: Record<string, Uint8Array>): Uint8Array;
}

let scripts: Promise<MadeUpRecords> | undefined;

function madeUpRecords(): Promise<MadeUpRecords> {
  scripts ??= inFolder(async (folder) => {
    const file = join(folder, 'made-up-records.mjs');
    await bundleAppCode(fileURLToPath(new URL('../fixtures/made-up-records.entry.mjs', import.meta.url)), file, ['scripts']);
    return (await import(pathToFileURL(file).href)) as MadeUpRecords;
  });
  return scripts;
}

async function inFolder<Result>(action: (folder: string) => Promise<Result>): Promise<Result> {
  const folder = await mkdtemp(join(tmpdir(), 'dromex-made-up-'));
  try {
    return await action(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** A backup by one of the app's own scripts. */
export async function scriptedBackup(which: 'large' | 'customer' | 'whole project'): Promise<Uint8Array> {
  const make = await madeUpRecords();
  return inFolder(async (folder) => {
    const options = { output: join(folder, 'made-up.dromexbackup'), password: MADE_UP_PASSWORD, now: new Date('2026-09-15T09:00:00.000Z'), encryptionIterations: ITERATIONS };
    if (which === 'large') await make.generateDemoBackup({ ...options, loadCount: 300 });
    else if (which === 'customer') await make.generateCustomerTestBackup(options);
    else await make.generateStepDTestBackup(options);
    return new Uint8Array(await readFile(options.output));
  });
}

/** Files "on the phone", by the path in the record. Two photos have the same content on purpose. */
const PHONE = 'file:///data/user/0/com.dromex.management/files';
export const LOGO = { path: `${PHONE}/logo.png`, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]) };
export const MINISTRY_LOGO = { path: `${PHONE}/ministry.JPG`, bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9]) };
export const PHOTO = { path: `${PHONE}/photo-secret-name.jpg`, bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 7, 7, 7]) };

/** An ordinary encrypted backup of this database, made by the app's own code. */
export async function backupOf(rules: AppRules, db: PhoneDatabase, preferences: Array<[string, string]> = [['dromex.made-up', 'yes']]): Promise<Uint8Array> {
  for (const file of [LOGO, MINISTRY_LOGO, PHOTO]) rules.filesInMemory.set(file.path, file.bytes);
  const { bytes } = await rules.createBackupArchive(db, preferences, randomUUID(), '2026-11-01T06:30:00.000Z');
  return rules.encryptBackupBytes(bytes, MADE_UP_PASSWORD, { iterations: ITERATIONS });
}

/** The same backup with one of its files changed or taken out. */
export async function changedBackup(rules: AppRules, backup: Uint8Array, change: (files: Record<string, Uint8Array>) => void): Promise<Uint8Array> {
  const make = await madeUpRecords();
  const files = make.unzipSync(await rules.decryptBackupBytes(backup, MADE_UP_PASSWORD));
  change(files);
  return rules.encryptBackupBytes(make.zipSync(files), MADE_UP_PASSWORD, { iterations: ITERATIONS });
}

const WORDS = 'مشروع "Road 5" – Beirut\n\\ \'x\' {,} NULL 🏗';
const NUMBERS = [0.1 + 0.2, 143.551, 12.5, 1e-7, 123456789.123456, 1 / 3];

/** What the server must keep exactly, for a column that may be empty. */
function oddValue(table: PhoneTable, column: PhoneColumn, place: number): string | number {
  const format = formatOf(column);
  if (format === 'json') return `[ {"b":1.0, "a":"${'م'.repeat(3)}"} ]`;
  if (format === 'day') return '2028-02-29';
  if (format === 'moment') return '2026-10-25T01:30:00.123Z';
  if (format === 'clock') return '23:59';
  if (column.name === 'notes') return WORDS.repeat(table.name === 'loads' ? 1000 : 20);
  if (column.type === 'TEXT') return wordsFor(table, column.name)[0] ?? WORDS;
  if (column.type === 'REAL') return NUMBERS[place % NUMBERS.length]!;
  return /_(cents|kg)$/.test(column.name) ? 90_071_992_547_409 : 2;
}

/**
 * A phone database with one or two records in every table the server has, and
 * photos. The first record of a table has a value in every column the phone
 * allows together; the second has as little as possible, with empty text where
 * nothing would also do.
 */
export async function everyTableFilled(rules: AppRules): Promise<PhoneDatabase> {
  const db = await emptyPhoneDatabase(rules);
  const every = new Map((await readPhoneTables(db)).map((table) => [table.name, table]));
  const filled = [...every.values()].filter((table) => BUSINESS_TABLES[table.name] !== undefined || table.name === 'project_media');
  for (const table of filled) await db.runAsync(`DELETE FROM "${table.name}"`);

  const keyOf = (name: string, n: number): string | number => {
    const table = every.get(name)!;
    const key = table.columns.find((column) => column.key === 1)!;
    const link = table.links.find((each) => each.column === key.name);
    if (link !== undefined) return keyOf(link.table, n);
    if (key.type !== 'TEXT') return n + 1;
    return wordsFor(table, key.name)[0] ?? `${name}-${n}`;
  };
  const tryRow = async (table: PhoneTable, row: Row): Promise<boolean> => {
    const columns = Object.keys(row);
    const sql = `INSERT INTO "${table.name}" (${columns.map((column) => `"${column}"`).join()}) VALUES (${columns.map(() => '?').join()})`;
    return db.runAsync(sql, ...Object.values(row)).then(() => true, () => false);
  };

  for (const table of filled) {
    const unique = new Set(table.uniques.flatMap((rule) => rule.columns.map((column) => column.split(' ')[0]!)));
    // A table with one row for the whole company, or one row for each, by its key.
    for (const n of keyOf(table.name, 0) === keyOf(table.name, 1) ? [0] : [0, 1]) {
      const row = smallestRow(table);
      for (const column of table.columns) {
        const link = table.links.find((each) => each.column === column.name);
        if (link !== undefined && row[column.name] !== null) row[column.name] = keyOf(link.table, n);
        else if (column.key === 1) row[column.name] = keyOf(table.name, n);
        else if (n === 1 && /^is_/.test(column.name)) row[column.name] = 0;
        else if (column.name === 'sequence') row[column.name] = n + 1;
        else if (column.name === 'year') row[column.name] = 2026;
        else if (unique.has(column.name) && row[column.name] === 'x') row[column.name] = `${column.name}-${n}`;
      }
      if (table.name === 'load_number_series') Object.assign(row, { prefix: ['ASP', 'CONC'][n], prefix_key: ['ASP', 'CONC'][n] });
      if (table.name === 'load_number_issues') row['prefix'] = ['ASP', 'CONC'][n]!;
      if (table.name === 'business_document_records') row['record_key'] = `company_load:${row['load_id']}`;

      for (const [place, column] of table.columns.entries()) {
        if (row[column.name] !== null) continue;
        const link = table.links.find((each) => each.column === column.name);
        const value = n === 1 ? (column.type === 'TEXT' && link === undefined && formatOf(column) === null ? '' : null) : link !== undefined ? keyOf(link.table, 0) : oddValue(table, column, place);
        if (value === null || column.name.endsWith('_uri')) continue;
        await db.execAsync('SAVEPOINT tried');
        const fits = await tryRow(table, { ...row, [column.name]: value });
        await db.execAsync('ROLLBACK TO tried; RELEASE tried');
        if (fits) row[column.name] = value;
      }
      if (!(await tryRow(table, row))) throw new Error(`The phone refuses the made-up record of ${table.name}.`);
    }
  }

  await db.runAsync('UPDATE company_settings SET logo_uri = ?, ministry_logo_uri = ?', LOGO.path, MINISTRY_LOGO.path);
  await db.runAsync('UPDATE loads SET company_logo_uri = ?', LOGO.path);
  await db.runAsync('UPDATE quick_text_documents SET company_logo_uri = ?', LOGO.path);
  await db.runAsync('UPDATE project_company_profile SET logo_uri = ?', LOGO.path);
  await db.runAsync(`UPDATE business_documents SET logo_uri = ? WHERE id = 'business_documents-0'`, LOGO.path);
  await db.runAsync(`UPDATE daily_project_reports SET photos_json = ? WHERE id = 'daily_project_reports-0'`, JSON.stringify([PHOTO.path, PHOTO.path]));
  await db.runAsync(`UPDATE quarry_purchases SET photos_json = ? WHERE id = 'quarry_purchases-0'`, JSON.stringify([PHOTO.path]));
  await db.runAsync(`UPDATE project_media SET uri = ?, project_id = 'projects-0'`, PHOTO.path);

  await db.execAsync(`
    INSERT INTO load_number_counters VALUES ('ASP', 0, 7), ('ASP', 2026, 3), ('CONC', 0, 2);
    INSERT INTO business_document_counters VALUES ('INV', 2026, 5), ('INV', 2027, 2), ('DRAFT', 0, 9);
    INSERT INTO fuel_batch_counters VALUES (2026, 4);
    INSERT INTO bitumen_batch_counters VALUES (2026, 6);
    UPDATE device_state SET next_quarry_sequence = 57, next_quick_text_sequence = 12, next_load_sequence = 301`);

  const broken = await db.getAllAsync('PRAGMA foreign_key_check');
  if (broken.length > 0) throw new Error(`The made-up records have broken links: ${JSON.stringify(broken.slice(0, 5))}`);
  return db;
}
