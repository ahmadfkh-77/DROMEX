import { DatabaseError, type Pool, type PoolClient } from 'pg';

import { RECEIPT_KEY } from '../app-site/settings.ts';
import { ADVISORY_LOCK_KEY } from '../db/migrator.ts';
import { RecordsRefused, type OpenedBackup } from './backup-file.ts';
import { findProblems, type Problem } from './check-records.ts';
import { addLogos } from './logo-folder.ts';
import { seriesOf, startSeries } from './numbers.ts';
import { addServerRows, compareRows, phoneRows, readTables, serverRows, type Table } from './records.ts';
import { isRecord } from './tables.ts';

/**
 * Brings the records of one backup into an empty server database (DEC-718 step
 * 4). Everything happens in one transaction: it is checked, saved, read back
 * and compared value by value, and one difference undoes all of it. Photos stay
 * on the phone; only how many there are is written down (DEC-719). The key that
 * checks the QR code of a receipt becomes the key of the whole company: every
 * device gets it from the server (DEC-734).
 */

export interface BringInOptions {
  /** With the master key: the server's own key may not do this. */
  master: Pool;
  backup: OpenedBackup;
  logoFolder: string;
  /** Does everything, and then undoes it. */
  checkOnly: boolean;
  onStep?: (step: 'checking' | 'saving' | 'comparing' | 'finishing') => void | Promise<void>;
}

export interface BroughtIn {
  saved: boolean;
  /** With any of these nothing is saved. */
  problems: Problem[];
  /** How many records of each table. */
  tables: Record<string, number>;
  /** How many values were compared. All of them were the same. */
  values: number;
  photosLeftOut: number;
  logos: number;
}

const FULL = 'This database already has records. A backup is only brought into an empty one. Nothing was changed.';

export async function bringIn(options: BringInOptions): Promise<BroughtIn> {
  const { master, backup, onStep = () => undefined } = options;
  const client = await master.connect().catch(() => {
    throw new RecordsRefused('The database does not answer. Nothing was changed.');
  });
  // A connection that breaks between two questions reports it here; the next question fails.
  let lost = false;
  const onLost = () => {
    lost = true;
  };
  client.on('error', onLost);

  let undoLogos = async () => {};
  let committing = false;
  try {
    await client.query('BEGIN');
    // The same lock as the migrations: never at the same time, and never twice.
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
    const tables = await readTables(client, backup.phone);
    if (await hasRecords(client, tables)) throw new RecordsRefused(FULL);

    await onStep('checking');
    const problems = await findProblems(client, backup, tables);
    const photos = await countPhotos(backup);
    const found: BroughtIn = { saved: false, problems, tables: {}, values: 0, photosLeftOut: photos.reduce((sum, each) => sum + each.count, 0), logos: backup.logos.size };
    if (problems.length > 0) {
      await client.query('ROLLBACK');
      return found;
    }

    await onStep('saving');
    for (const logo of backup.logos.values()) {
      await client.query('INSERT INTO dromex_media (fingerprint, extension, byte_count) VALUES ($1, $2, $3)', [logo.fingerprint, logo.extension, logo.bytes.length]);
    }
    for (const table of tables) {
      const rows = await phoneRows(backup.phone, table);
      await naming(table.name, () => addServerRows(client, table, rows));
      found.tables[table.name] = rows.length;
    }
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');

    await onStep('comparing');
    for (const table of tables) {
      found.values += compareRows(table, await phoneRows(backup.phone, table), await serverRows(client, table), 'on the server');
    }
    await writeDown(client, backup, tables, found, photos);

    await onStep('finishing');
    if (options.checkOnly) {
      await client.query('ROLLBACK');
      return found;
    }
    undoLogos = await addLogos(options.logoFolder, backup.logos.values());
    // Still there? Once COMMIT is sent, no answer could mean either.
    await client.query('SELECT 1');
    committing = true;
    await client.query('COMMIT');
    return { ...found, saved: true };
  } catch (cause) {
    lost ||= isLostConnection(cause);
    if (lost && committing) {
      // The logos stay: they would be missed if it was saved, and are in nobody's way if not.
      throw new RecordsRefused('The connection was lost at the very last moment. Whether the records were saved is not known: a check will tell.');
    }
    await undoLogos();
    if (lost) throw new RecordsRefused('The connection to the database was lost. Nothing was saved.');
    await client.query('ROLLBACK').catch(() => undefined);
    throw cause;
  } finally {
    client.off('error', onLost);
    client.release(lost);
  }
}

const isLostConnection = (cause: unknown) => {
  const { code, message } = cause as { code?: string; message?: string };
  return code === '57P01' || /^(ECONNRESET|EPIPE|ETIMEDOUT)$/.test(code ?? '') || /^Connection terminated/.test(message ?? '');
};

async function hasRecords(client: PoolClient, tables: readonly Table[]): Promise<boolean> {
  const places = [...tables.map((table) => `business."${table.name}"`), 'dromex_record', 'dromex_import'];
  const { rows } = await client.query<{ found: boolean }>(`SELECT ${places.map((place) => `EXISTS (SELECT 1 FROM ${place})`).join(' OR ')} AS found`);
  return rows[0]!.found;
}

/** PostgreSQL names the rule that was broken; the value, which it names too, is left out. */
async function naming<Result>(table: string, action: () => Promise<Result>): Promise<Result> {
  try {
    return await action();
  } catch (cause) {
    if (!(cause instanceof DatabaseError) || isLostConnection(cause)) throw cause;
    throw new RecordsRefused(`The server's rules refuse the records of ${table} (${cause.constraint ?? cause.code}). Nothing was saved.`);
  }
}

interface Photos {
  table: string;
  id: string;
  count: number;
}

/** Records with photos on the phone. The list of a project is a table of its own there. */
function countPhotos({ phone }: OpenedBackup): Promise<Photos[]> {
  return phone.getAllAsync<Photos>(`
    SELECT 'daily_project_reports' AS "table", id, json_array_length(photos_json) AS count FROM daily_project_reports WHERE json_valid(photos_json) AND json_array_length(photos_json) > 0
    UNION ALL
    SELECT 'projects', project_id, count(*) FROM project_media GROUP BY project_id
    UNION ALL
    SELECT 'quarry_purchases', id, json_array_length(photos_json) FROM quarry_purchases WHERE json_valid(photos_json) AND json_array_length(photos_json) > 0`);
}

/** Where the records came from, their first version, and where the numbers go on. */
async function writeDown(client: PoolClient, backup: OpenedBackup, tables: readonly Table[], found: BroughtIn, photos: readonly Photos[]): Promise<void> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO dromex_import (backup_fingerprint, backup_made_at, phone_database_version, counts_json, values_compared, photos_left_out)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [backup.fingerprint, backup.madeAt, backup.databaseVersion, JSON.stringify(found.tables), found.values, found.photosLeftOut],
  );
  const importId = rows[0]!.id;
  for (const table of tables) {
    if (!isRecord(table.name)) continue;
    await client.query(`INSERT INTO dromex_record (table_name, record_id, import_id) SELECT $1, "${table.key}"::text, $2 FROM business."${table.name}"`, [table.name, importId]);
  }
  for (const { table, id, count } of photos) {
    await client.query('INSERT INTO dromex_photo_note (table_name, record_id, import_id, photo_count) VALUES ($1, $2, $3, $4)', [table, id, importId, count]);
  }
  if (backup.receiptKey !== null) {
    // The server may have made one by itself, but no receipt was printed with it: there were no records.
    await client.query(
      `INSERT INTO dromex_app_setting (user_id, name, value) VALUES (NULL, $1, $2)
       ON CONFLICT ON CONSTRAINT dromex_app_setting_once DO UPDATE SET value = EXCLUDED.value, saved_at = now()`,
      [RECEIPT_KEY, backup.receiptKey],
    );
  }
  const series = await seriesOf(backup.phone);
  await naming('dromex_number_series', () => startSeries(client, series));
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
}
