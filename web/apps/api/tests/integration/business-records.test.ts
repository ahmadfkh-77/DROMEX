import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { BUSINESS_TABLES, STAYS_ON_THE_DEVICE } from '../../src/central/tables.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { acceptedRows, emptyPhoneDatabase, formatOf, freshAppRules, readPhoneTables, serverType, smallestRow, type PhoneTable, type Row } from '../helpers/phone-schema.ts';

/**
 * What the business tables do with records (DEC-718 step 3): values come back
 * exactly, broken links are refused, and what happened cannot be rewritten, not
 * even with the master key. Every record is made up and nothing is kept.
 */

const PROTECTED = expect.stringMatching(/^(42501|23000)$/);

let database: EphemeralDatabase;
let master: Pool;
let server: Pool;
let phone: PhoneDatabase;
let tables: Map<string, PhoneTable>;
let client: PoolClient;

beforeAll(async () => {
  phone = await emptyPhoneDatabase(await freshAppRules());
  const every = await readPhoneTables(phone);
  for (const table of every) await phone.runAsync(`DELETE FROM "${table.name}"`);
  tables = new Map(every.filter((table) => STAYS_ON_THE_DEVICE[table.name] === undefined).map((table) => [table.name, table]));
  database = await createEphemeralDatabase();
  master = new Pool({ connectionString: database.uri });
  server = new Pool({ connectionString: database.serverUri });
  await migrateAuthSchema(master);
});

afterAll(async () => {
  phone?.close();
  await Promise.all([master?.end(), server?.end()]);
  await database?.drop();
});

// Links are checked at the end of a transaction, and these never get there:
// every test may use a record without the records it links to.
beforeEach(async () => {
  client = await master.connect();
  await client.query('BEGIN');
});

afterEach(async () => {
  await client.query('ROLLBACK');
  client.release();
});

const columnsOf = (row: Row) => Object.keys(row).filter((column) => column !== 'photos_json');

async function add(table: string, row: Row, on: { query: PoolClient['query'] } = client): Promise<void> {
  const columns = columnsOf(row);
  await on.query(
    `INSERT INTO business.${table} (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${columns.map((_column, i) => `$${i + 1}`).join(', ')})`,
    columns.map((column) => row[column]),
  );
}

/** The error code, or null when it worked. What was tried is undone. */
async function outcome(sql: string, values: unknown[] = []): Promise<string | null> {
  await client.query('SAVEPOINT tried');
  const code = await client.query(sql, values).then(
    () => null,
    (error: { code: string }) => error.code,
  );
  await client.query('ROLLBACK TO tried');
  return code;
}

const smallest = (table: string, also: Row = {}): Row => ({ ...smallestRow(tables.get(table)!), ...also });

describe('values', () => {
  it('come back exactly as the phone wrote them, in every column of every table', async () => {
    const words = 'مشروع "Road 5" – Beirut\n\\ \'x\' 🏗';
    const numbers = [0.1 + 0.2, 143.551, 12.5, 1e-7, 123456789.123456, 0.3333333333333333];
    let compared = 0;
    for (const [name, table] of tables) {
      const [accepted] = acceptedRows(table);
      const row: Row = { ...accepted! };
      for (const [i, column] of table.columns.entries()) {
        // Fill in what the value rules leave free.
        if (row[column.name] !== null || column.name === 'photos_json') continue;
        const type = serverType(name, column);
        const value =
          formatOf(column) === 'json' ? `[ {"b":1.0, "a":"${'م'.repeat(3)}"} ]`
          : formatOf(column) === 'day' ? '2028-02-29'
          : formatOf(column) === 'moment' ? '2026-10-25T01:30:00.123Z'
          : formatOf(column) === 'clock' ? '23:59'
          : type === 'text' ? words
          : type === 'double precision' ? numbers[i % numbers.length]!
          : type === 'bigint' ? 90_071_992_547_409 : 2;
        await client.query('SAVEPOINT filled');
        const fits = await add(name, { ...row, [column.name]: value }).then(() => true, () => false);
        await client.query('ROLLBACK TO filled');
        if (fits) row[column.name] = value;
      }
      await add(name, row);
      const { rows } = await client.query<Record<string, unknown>>(`SELECT * FROM business.${name}`);
      expect(rows).toHaveLength(1);
      for (const column of columnsOf(row)) {
        const back = rows[0]![column];
        const type = serverType(name, table.columns.find((each) => each.name === column)!);
        // The driver hands a bigint over as text.
        expect(type === 'bigint' && back !== null ? Number(back) : back, `${name}.${column}`).toBe(row[column]);
        if (back !== null) compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(900);
  });

  it('refuses half a cent and half a kilogram instead of rounding them', async () => {
    const payment = smallest('payment_entries');
    await client.query('SAVEPOINT half');
    await expect(add('payment_entries', { ...payment, amount_usd_cents: 100.5 })).rejects.toMatchObject({ code: '22P02' });
    await client.query('ROLLBACK TO half');
    await expect(add('loads', { ...smallest('loads'), empty_weight_kg: 1.5 })).rejects.toMatchObject({ code: '22P02' });
  });

  it('treats capital and small letters alike where the phone does, and only from A to Z', async () => {
    const alike = [...tables].flatMap(([name, table]) => table.uniques.filter((rule) => rule.columns[0]!.endsWith('(capitals alike)')).map((rule) => [name, rule.columns[0]!.split(' ')[0]!] as const));
    expect(alike.map(([name, column]) => `${name}.${column}`).sort()).toEqual([
      'catalog_items.internal_code', 'categories.name', 'conversion_options.name', 'machine_profiles.identifier', 'machine_profiles.name',
      'measurement_units.name', 'measurement_units.symbol', 'truck_profiles.plate',
    ]);
    for (const [name, column] of alike) {
      for (const [first, second, same] of [['b 1234 xY', 'B 1234 Xy', true], ['café', 'CAFÉ', false], ['i', 'İ', false], ['x', 'x ', false]] as const) {
        const [one, two] = [smallest(name), smallest(name, { id: 'second' })];
        for (const other of alike) if (other[0] === name) Object.assign(two, { [other[1]]: 'other' });
        one[column] = first;
        two[column] = second;
        const insert = async (row: Row) => phone.runAsync(`INSERT INTO ${name} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`, ...Object.values(row));
        await phone.execAsync('BEGIN');
        await insert(one);
        const onPhone = await insert(two).then(() => true, () => false);
        await phone.execAsync('ROLLBACK');
        await client.query('SAVEPOINT pair');
        await add(name, one);
        const onServer = await add(name, two).then(() => true, () => false);
        await client.query('ROLLBACK TO pair');
        expect({ name, column, first, second, onServer }).toEqual({ name, column, first, second, onServer: onPhone });
        expect(onPhone).toBe(!same);
      }
    }
  });
});

describe('links', () => {
  it('may arrive before the record they point to, but not without it', async () => {
    await add('projects', smallest('projects', { id: 'project', customer_id: 'customer' }));
    expect(await outcome('SET CONSTRAINTS ALL IMMEDIATE')).toBe('23503');
    await add('customers', smallest('customers', { id: 'customer' }));
    expect(await outcome('SET CONSTRAINTS ALL IMMEDIATE')).toBeNull();
  });

  it('keep a record that another one still needs', async () => {
    await add('customers', smallest('customers', { id: 'customer' }));
    await add('projects', smallest('projects', { id: 'project', customer_id: 'customer' }));
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
    expect(await outcome(`DELETE FROM business.customers WHERE id = 'customer'`)).toBe('23503');
  });

  it('take a logo only when its picture is on the server, so a path on a phone never gets in', async () => {
    const fingerprint = 'a'.repeat(64);
    await client.query(`INSERT INTO dromex_media (fingerprint, extension, byte_count) VALUES ($1, 'png', 10)`, [fingerprint]);
    await add('company_settings', smallest('company_settings', { logo_uri: fingerprint }));
    expect(await outcome('SET CONSTRAINTS ALL IMMEDIATE')).toBeNull();
    await client.query(`UPDATE business.company_settings SET logo_uri = 'file:///data/user/0/logo.png'`);
    expect(await outcome('SET CONSTRAINTS ALL IMMEDIATE')).toBe('23503');
    expect(await outcome(`INSERT INTO dromex_media (fingerprint, extension, byte_count) VALUES ('file:///data/user/0/logo.png', 'png', 10)`)).toBe('23514');
  });
});

describe('what happened stays as it was, even for the master key', () => {
  const NEVER = [...Object.keys(BUSINESS_TABLES).filter((table) => BUSINESS_TABLES[table] === 'history'), 'bitumen_fill_portions'];

  it.each(NEVER)('%s is only added to', async (table) => {
    // Before anything is added: PostgreSQL empties no table while links are still to be checked.
    expect(await outcome(`TRUNCATE business.${table} CASCADE`)).toBe('42501');
    await add(table, smallest(table));
    for (const column of tables.get(table)!.columns) {
      expect(await outcome(`UPDATE business.${table} SET "${column.name}" = "${column.name}"`), column.name).toBe('42501');
    }
    expect(await outcome(`DELETE FROM business.${table}`)).toBe('42501');
  });

  it('the server refuses every change that the phone refuses', async () => {
    const guarded = await phone.getAllAsync<{ name: string }>(`SELECT DISTINCT tbl_name AS name FROM sqlite_schema WHERE type = 'trigger' ORDER BY 1`);
    expect(guarded.length).toBeGreaterThan(9);
    let refusedByPhone = 0;
    for (const { name } of guarded) {
      const table = tables.get(name)!;
      for (const status of table.columns.some((column) => column.name === 'status') ? ['Active', 'Cancelled'] : [null]) {
        const row = smallest(name, { ...(status === null ? {} : { status }), ...(name === 'loads' ? { load_number: 'ASP-2026-0001' } : {}) });
        const other: Row = { load_number: 'ASP-2026-0002', total_kg: 2, fill_date: '2026-01-06', confirmed_at: '2026-01-06T08:00:00Z', created_at: '2026-01-06T08:00:00Z', destination_type: 'unassigned' };
        await client.query('SAVEPOINT fresh');
        await add(name, row);
        await phone.execAsync('BEGIN');
        await phone.runAsync(`INSERT INTO ${name} (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`, ...Object.values(row));
        const changes = table.columns
          .filter((column) => column.name !== 'photos_json')
          .map((column) => [`UPDATE %${name} SET "${column.name}" = ?`, other[column.name] ?? row[column.name] ?? null] as const);
        for (const [sql, value] of [...changes, [`DELETE FROM %${name}`, undefined] as const]) {
          await phone.execAsync('SAVEPOINT tried');
          const refused = await phone.runAsync(sql.replace('%', ''), ...(value === undefined ? [] : [value])).then(() => false, () => true);
          await phone.execAsync('ROLLBACK TO tried');
          if (!refused) continue;
          refusedByPhone += 1;
          expect(await outcome(sql.replace('%', 'business.').replace('?', '$1'), value === undefined ? [] : [value]), `${sql} (${status})`).toEqual(PROTECTED);
        }
        await phone.execAsync('ROLLBACK');
        await client.query('ROLLBACK TO fresh');
      }
    }
    expect(refusedByPhone).toBeGreaterThan(80);
  });

  it('a bitumen fill is cancelled once and then stays as it is; a load keeps the number it was given', async () => {
    await add('bitumen_fills', smallest('bitumen_fills'));
    await client.query(`UPDATE business.bitumen_fills SET status = 'Cancelled', cancellation_reason = 'made up'`);
    expect(await outcome(`UPDATE business.bitumen_fills SET status = 'Active'`)).toEqual(PROTECTED);

    await add('loads', smallest('loads'));
    await client.query(`UPDATE business.loads SET load_number = 'ASP-2026-0001'`);
    await client.query(`UPDATE business.loads SET notes = 'a correction', load_number = 'ASP-2026-0001'`);
    expect(await outcome(`UPDATE business.loads SET load_number = NULL`)).toEqual(PROTECTED);
  });
});

describe('money and documents', () => {
  /** Each column on its own gets another value; the ones that may change are the answer. */
  async function changeable(table: string, row: Row, other: Row = {}): Promise<string[]> {
    await client.query('SAVEPOINT fresh');
    await add(table, row);
    const may: string[] = [];
    for (const column of tables.get(table)!.columns) {
      const type = serverType(table, column);
      const format = formatOf(column);
      const value = other[column.name] ?? (format === 'json' ? '[1]' : format === 'day' ? '2026-01-09' : format === 'moment' ? '2026-01-09T08:00:00Z' : type === 'text' ? 'other' : 9);
      const code = await outcome(`UPDATE business.${table} SET "${column.name}" = $1`, [value]);
      if (code === null) may.push(column.name);
      else expect(code, `${table}.${column.name}`).toMatch(/^(42501|23000|23514)$/);
    }
    await client.query('ROLLBACK TO fresh');
    return may.sort();
  }

  it('a payment and an opening balance can be cancelled, and nothing else in them changes', async () => {
    const cancel = ['cancellation_reason', 'cancelled_at', 'status'];
    expect(await changeable('payment_entries', smallest('payment_entries'), { status: 'Cancelled' })).toEqual(cancel);
    expect(await changeable('account_payments', smallest('account_payments'), { status: 'Cancelled' })).toEqual(cancel);
    expect(await changeable('opening_balances', smallest('opening_balances'), { status: 'Cancelled', payment_status: 'Paid' })).toEqual([...cancel, 'payment_status', 'status_before_cancellation'].sort());
  });

  it('a draft changes freely, an issued document is only cancelled, and a cancelled one stays as it is', async () => {
    const issued = { status: 'Issued', document_number: 'INV-2026-0001' };
    const draft = await changeable('business_documents', smallest('business_documents'));
    expect(draft).toEqual(expect.arrayContaining(['due_date', 'notes', 'reference', 'totals_json']));
    // On its own none of these may change: they belong to the cancellation.
    expect(await changeable('business_documents', smallest('business_documents', issued), { status: 'Cancelled' })).toEqual(['status']);
    expect(await changeable('business_documents', smallest('business_documents', { status: 'Cancelled' }), { status: 'Draft' })).toEqual([]);

    await add('business_documents', smallest('business_documents', issued));
    expect(await outcome(`UPDATE business.business_documents SET status = 'Draft'`)).toEqual(PROTECTED);
    expect(await outcome(`UPDATE business.business_documents SET status = 'Cancelled', totals_json = '[9]'`)).toEqual(PROTECTED);
    await client.query(
      `UPDATE business.business_documents SET status = 'Cancelled', cancelled_at = '2026-01-09T08:00:00Z', cancellation_reason = 'made up', status_history_json = '[1]', updated_at = '2026-01-09T08:00:00Z'`,
    );
  });

  it('the lines of a document follow it', async () => {
    const line = (document_status: string) => smallest('business_document_records', { document_status });
    expect(await changeable('business_document_records', line('Issued'), { document_status: 'Cancelled' })).toEqual(['document_status']);
    expect(await changeable('business_document_records', line('Cancelled'), { document_status: 'Draft' })).toEqual([]);
    for (const [status, code] of [['Draft', null], ['Issued', '42501'], ['Cancelled', '42501']] as const) {
      await client.query('SAVEPOINT line');
      await add('business_document_records', line(status));
      expect(await outcome('DELETE FROM business.business_document_records'), status).toBe(code);
      await client.query('ROLLBACK TO line');
    }
  });

  it.each(['account_payments', 'business_documents', 'opening_balances', 'payment_entries'])('%s are never deleted', async (table) => {
    expect(await outcome(`TRUNCATE business.${table} CASCADE`)).toBe('42501');
    await add(table, smallest(table));
    expect(await outcome(`DELETE FROM business.${table}`)).toBe('42501');
  });
});

describe('the key of the running server', () => {
  it('adds and corrects a load, deletes a layer of a wall, and deletes no load and no payment', async () => {
    const own = await server.connect();
    try {
      await own.query('BEGIN');
      await add('loads', smallest('loads'), own);
      await own.query(`UPDATE business.loads SET notes = 'a correction'`);
      await add('wall_layers', smallest('wall_layers'), own);
      await own.query('DELETE FROM business.wall_layers');
      for (const table of ['loads', 'payment_entries', 'fuel_movements', 'load_versions']) {
        await own.query('SAVEPOINT tried');
        await expect(own.query(`DELETE FROM business.${table}`), table).rejects.toMatchObject({ code: '42501', message: expect.stringContaining('permission denied') });
        await own.query('ROLLBACK TO tried');
      }
    } finally {
      await own.query('ROLLBACK');
      own.release();
    }
  });
});
