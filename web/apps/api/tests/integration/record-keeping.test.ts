import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';

/**
 * What the server keeps about the records (migration 0019, DEC-718): versions,
 * changes, backups that were brought in, logos, notes about photos and
 * numbers. The rules hold for the master key too. Everything is undone.
 */

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

let database: EphemeralDatabase;
let master: Pool;
let client: PoolClient;
let device: string;

beforeAll(async () => {
  database = await createEphemeralDatabase();
  master = new Pool({ connectionString: database.uri });
  await migrateAuthSchema(master);
  await master.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('person', 'Made Up', 'person@example.test', true)`);
  const { rows } = await master.query<{ id: string }>(
    `INSERT INTO dromex_device (user_id, platform, name, credential_generation, current_credential_hash)
     VALUES ('person', 'android', 'Made-up phone', 1, sha256('one')) RETURNING id::text`,
  );
  device = rows[0]!.id;
});

afterAll(async () => {
  await master?.end();
  await database?.drop();
});

beforeEach(async () => {
  client = await master.connect();
  await client.query('BEGIN');
});

afterEach(async () => {
  await client.query('ROLLBACK');
  client.release();
});

/** What went wrong, or null when it worked. What was tried is undone. */
async function outcome(sql: string, values: unknown[] = []): Promise<string | null> {
  await client.query('SAVEPOINT tried');
  const wrong = await client.query(sql, values).then(
    () => null,
    (error: { code: string; constraint?: string }) => (error.constraint === undefined ? error.code : `${error.code} ${error.constraint}`),
  );
  await client.query('ROLLBACK TO tried');
  return wrong;
}

async function broughtIn(fingerprint = A): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO dromex_import (backup_fingerprint, backup_made_at, phone_database_version, counts_json, values_compared, photos_left_out)
     VALUES ($1, now(), 74, '{"loads":2}', 200, 3) RETURNING id::text`,
    [fingerprint],
  );
  return rows[0]!.id;
}

const fromBackup = async (id = 'load-1', table = 'loads') =>
  client.query('INSERT INTO dromex_record (table_name, record_id, import_id) VALUES ($1, $2, $3)', [table, id, await broughtIn(id === 'load-1' ? A : B)]);

describe('the version of a record', () => {
  it('starts at one, from a backup or from a person, and never from nowhere', async () => {
    await fromBackup();
    await client.query(`INSERT INTO dromex_record (table_name, record_id, changed_by_user_id, changed_on_device_id) VALUES ('loads', 'load-2', 'person', $1)`, [device]);
    const { rows } = await client.query('SELECT version, removed FROM dromex_record');
    expect(rows).toEqual([{ version: 1, removed: false }, { version: 1, removed: false }]);
    expect(await outcome(`INSERT INTO dromex_record (table_name, record_id) VALUES ('loads', 'load-3')`)).toBe('23514 dromex_record_origin');
    expect(await outcome(`INSERT INTO dromex_record (table_name, record_id, import_id, changed_on_device_id) SELECT 'loads', 'load-3', id, ${device} FROM dromex_import`)).toBe('23514 dromex_record_device');
    expect(await outcome(`INSERT INTO dromex_record (table_name, record_id, changed_by_user_id) VALUES ('loads', 'load-1', 'person')`)).toBe('23505 dromex_record_pkey');
  });

  it('goes up by one, with the person who changed it, and never back or further', async () => {
    await fromBackup();
    expect(await outcome('UPDATE dromex_record SET version = 2')).toBe('23514 dromex_record_changed_by');
    await client.query(`UPDATE dromex_record SET version = 2, changed_by_user_id = 'person', changed_on_device_id = $1`, [device]);
    for (const change of ['version = 1', 'version = 2, removed = true', 'version = 4', `version = 3, record_id = 'load-9'`, `version = 3, table_name = 'walls'`, 'version = 3, import_id = NULL']) {
      expect(await outcome(`UPDATE dromex_record SET ${change}`), change).toBe('23000');
    }
    await client.query('UPDATE dromex_record SET version = 3, removed = true');
  });

  it('stays, also after the record itself is removed', async () => {
    expect(await outcome('TRUNCATE dromex_record CASCADE')).toBe('42501');
    await client.query(`INSERT INTO dromex_record (table_name, record_id, changed_by_user_id, changed_on_device_id) VALUES ('loads', 'load-2', 'person', $1)`, [device]);
    expect(await outcome('DELETE FROM dromex_record')).toBe('42501');
  });
});

describe('the list of changes', () => {
  const add = `INSERT INTO dromex_change (table_name, record_id, version, kind, before_json, after_json, changed_by_user_id, made_at) VALUES`;

  it('says what a record was before and after, and keeps the text as it was written', async () => {
    await fromBackup();
    await client.query(`${add} ('loads', 'load-1', 2, 'changed', '{"b":1.0,  "a":"م"}', '{"b":2}', 'person', now())`);
    const { rows } = await client.query('SELECT before_json, after_json FROM dromex_change');
    expect(rows).toEqual([{ before_json: '{"b":1.0,  "a":"م"}', after_json: '{"b":2}' }]);
  });

  it('is complete: added has no before, removed has no after, and a version has one line', async () => {
    await fromBackup();
    expect(await outcome(`${add} ('loads', 'load-1', 1, 'added', '{}', '{}', 'person', now())`)).toBe('23514 dromex_change_before');
    expect(await outcome(`${add} ('loads', 'load-1', 2, 'changed', NULL, '{}', 'person', now())`)).toBe('23514 dromex_change_before');
    expect(await outcome(`${add} ('loads', 'load-1', 2, 'removed', '{}', '{}', 'person', now())`)).toBe('23514 dromex_change_after');
    expect(await outcome(`${add} ('loads', 'load-1', 2, 'changed', '{}', NULL, 'person', now())`)).toBe('23514 dromex_change_after');
    expect(await outcome(`${add} ('loads', 'load-1', 2, 'changed', '[]', '{}', 'person', now())`)).toBe('23514 dromex_change_before_json_check');
    expect(await outcome(`${add} ('loads', 'load-1', 2, 'changed', '{}', 'x', 'person', now())`)).toBe('23514 dromex_change_after_json_check');
    await client.query(`${add} ('loads', 'load-1', 2, 'changed', '{}', '{}', 'person', now())`);
    expect(await outcome(`${add} ('loads', 'load-1', 2, 'removed', '{}', NULL, 'person', now())`)).toBe('23505 dromex_change_once');
  });

  it('needs its record at the end, not before', async () => {
    await client.query(`${add} ('loads', 'load-7', 1, 'added', NULL, '{}', 'person', now())`);
    expect(await outcome('SET CONSTRAINTS ALL IMMEDIATE')).toBe('23503 dromex_change_record');
    await client.query(`INSERT INTO dromex_record (table_name, record_id, changed_by_user_id) VALUES ('loads', 'load-7', 'person')`);
    expect(await outcome('SET CONSTRAINTS ALL IMMEDIATE')).toBeNull();
  });

  it('is never rewritten, not even with the master key', async () => {
    expect(await outcome('TRUNCATE dromex_change')).toBe('42501');
    await fromBackup();
    await client.query(`${add} ('loads', 'load-1', 2, 'changed', '{}', '{}', 'person', now())`);
    expect(await outcome(`UPDATE dromex_change SET reason = 'other'`)).toBe('42501');
    expect(await outcome('DELETE FROM dromex_change')).toBe('42501');
  });
});

describe('backups that were brought in', () => {
  it('are written down once each, and that line stays', async () => {
    expect(await outcome('TRUNCATE dromex_import CASCADE')).toBe('42501');
    await broughtIn();
    await client.query('SAVEPOINT again');
    await expect(broughtIn()).rejects.toMatchObject({ code: '23505' });
    await client.query('ROLLBACK TO again');
    expect(await outcome('UPDATE dromex_import SET values_compared = 1')).toBe('42501');
    expect(await outcome('DELETE FROM dromex_import')).toBe('42501');
  });

  it('are not written down when nothing was compared', async () => {
    expect(
      await outcome(`INSERT INTO dromex_import (backup_fingerprint, backup_made_at, phone_database_version, counts_json, values_compared, photos_left_out) VALUES ($1, now(), 74, '{}', 0, 0)`, [A]),
    ).toBe('23514 dromex_import_values_compared_check');
  });
});

describe('logos and photos', () => {
  it('a logo is known by its fingerprint and never replaced', async () => {
    expect(await outcome('TRUNCATE dromex_media CASCADE')).toBe('42501');
    const add = 'INSERT INTO dromex_media (fingerprint, extension, byte_count) VALUES ($1, $2, $3)';
    await client.query(add, [A, 'png', 10]);
    expect(await outcome(add, [A, 'jpg', 11])).toBe('23505 dromex_media_pkey');
    for (const [fingerprint, extension, bytes] of [['../logo', 'png', 10], [B.toUpperCase(), 'png', 10], [B, '../x', 10], [B, 'png', 0]]) {
      expect(await outcome(add, [fingerprint, extension, bytes])).toMatch(/^23514 /);
    }
    expect(await outcome('UPDATE dromex_media SET byte_count = 11')).toBe('42501');
    expect(await outcome('DELETE FROM dromex_media')).toBe('42501');
  });

  it('a photo is only a number and a place: one device, or the backup it was made on', async () => {
    const { rows } = await client.query<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'dromex_photo_note' ORDER BY ordinal_position`);
    expect(rows.map((column) => column.name)).toEqual(['id', 'table_name', 'record_id', 'device_id', 'import_id', 'photo_count', 'noted_at']);
    await fromBackup('report-1', 'daily_project_reports');
    const add = `INSERT INTO dromex_photo_note (table_name, record_id, device_id, import_id, photo_count) SELECT 'daily_project_reports', 'report-1', $1, id, 2 FROM dromex_import`;
    const onDevice = `INSERT INTO dromex_photo_note (table_name, record_id, device_id, photo_count) VALUES ('daily_project_reports', 'report-1', $1, 2)`;
    expect(await outcome(add, [device])).toBe('23514 dromex_photo_note_one_place');
    expect(await outcome(onDevice, [null])).toBe('23514 dromex_photo_note_one_place');
    await client.query(add, [null]);
    expect(await outcome(add, [null])).toBe('23505 dromex_photo_note_once');
    await client.query(onDevice, [device]);
    expect(await outcome(onDevice, [device])).toBe('23505 dromex_photo_note_once');
    expect(await outcome(`INSERT INTO dromex_photo_note (table_name, record_id, device_id, photo_count) VALUES ('loads', 'load-1', $1, 1)`, [device])).toBe('23514 dromex_photo_note_table_name_check');
  });
});

describe('numbers', () => {
  const issue = `INSERT INTO dromex_number_issue (kind, prefix, year, number, full_number, record_id) VALUES ('invoice', 'INV', 2026, $1, $2, $3)`;

  beforeEach(async () => {
    await client.query(`INSERT INTO dromex_number_series (kind, prefix, year, next_number) VALUES ('invoice', 'INV', 2026, 7)`);
  });

  it('the next number only goes up, and the series stays what it is', async () => {
    for (const change of ['next_number = 7', 'next_number = 6', `next_number = 8, prefix = 'BILL'`, 'next_number = 8, year = 2027', `next_number = 8, kind = 'bill'`]) {
      expect(await outcome(`UPDATE dromex_number_series SET ${change}`), change).toBe('23000');
    }
    await client.query('UPDATE dromex_number_series SET next_number = 8');
    expect(await outcome('DELETE FROM dromex_number_series')).toBe('42501');
  });

  it('a number is given once, to one record, and never taken back', async () => {
    await client.query(issue, [7, 'INV-2026-0007', 'document-1']);
    expect(await outcome(issue, [7, 'INV-2026-7', 'document-2'])).toBe('23505 dromex_number_issue_pkey');
    expect(await outcome(issue, [8, 'INV-2026-0007', 'document-2'])).toBe('23505 dromex_number_issue_printed_once');
    expect(await outcome(issue, [8, 'INV-2026-0008', 'document-1'])).toBe('23505 dromex_number_issue_one_per_record');
    expect(await outcome(`UPDATE dromex_number_issue SET record_id = 'document-2'`)).toBe('42501');
    expect(await outcome('DELETE FROM dromex_number_issue')).toBe('42501');
  });

  it('a number belongs to a series, and neither list is emptied', async () => {
    expect(await outcome(`INSERT INTO dromex_number_issue (kind, prefix, year, number, full_number, record_id) VALUES ('invoice', 'INV', 2027, 1, 'INV-2027-0001', 'document-3')`)).toBe('23503 dromex_number_issue_series');
    expect(await outcome('TRUNCATE dromex_number_issue')).toBe('42501');
    expect(await outcome('TRUNCATE dromex_number_series CASCADE')).toBe('42501');
  });
});
