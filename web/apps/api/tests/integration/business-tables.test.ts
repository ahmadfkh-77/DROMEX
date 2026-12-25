import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { BUSINESS_TABLES, LOGO_COLUMNS, PHOTO_COLUMNS, STAYS_ON_THE_DEVICE } from '../../src/central/tables.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import {
  acceptedRows,
  checksOf,
  emptyPhoneDatabase,
  formatOf,
  freshAppRules,
  readPhoneTables,
  sameWords,
  serverType,
  smallestRow,
  wordsFor,
  type PhoneColumn,
  type PhoneTable,
  type Row,
} from '../helpers/phone-schema.ts';

/**
 * "Same as the phone" (DEC-718 (1), step 3). The phone's database is made by the
 * app's own migrations, the server's by the server's, and the two are compared.
 * Every difference that is meant is named in `src/central/tables.ts`; any other
 * one fails here, such as a new phone column that the server does not have.
 */

let database: EphemeralDatabase;
let pool: Pool;
let phone: PhoneDatabase;
let everyPhoneTable: PhoneTable[];
/** The phone's tables the server must have, with the columns it must have. */
let expected: PhoneTable[];

const isLogo = (table: string, column: string) => LOGO_COLUMNS[table]?.includes(column) ?? false;

beforeAll(async () => {
  phone = await emptyPhoneDatabase(await freshAppRules());
  everyPhoneTable = await readPhoneTables(phone);
  // A new phone starts with its settings and a load series of its own. The rows below need the place.
  for (const table of everyPhoneTable) await phone.runAsync(`DELETE FROM "${table.name}"`);
  expected = everyPhoneTable
    .filter((table) => STAYS_ON_THE_DEVICE[table.name] === undefined)
    .map((table) => ({ ...table, columns: table.columns.filter((column) => column.name !== PHOTO_COLUMNS[table.name]) }));

  database = await createEphemeralDatabase();
  pool = new Pool({ connectionString: database.uri });
  await migrateAuthSchema(pool);
});

afterAll(async () => {
  phone?.close();
  await pool?.end();
  await database?.drop();
});

describe('the server has the tables of the phone', () => {
  it('each phone table is either on the server or named as staying on the device, with a reason', async () => {
    const phoneNames = everyPhoneTable.map((table) => table.name);
    expect([...Object.keys(BUSINESS_TABLES), ...Object.keys(STAYS_ON_THE_DEVICE)].sort()).toEqual(phoneNames);
    const { rows } = await pool.query<{ name: string }>(`SELECT relname AS name FROM pg_class WHERE relnamespace = 'business'::regnamespace AND relkind = 'r'`);
    expect(rows.map((row) => row.name).sort()).toEqual(Object.keys(BUSINESS_TABLES).sort());
  });

  it('with the same columns in the same order, the same names, and types that hold every value', async () => {
    const { rows } = await pool.query<{ table: string; column: string; type: string; format: string | null; required: boolean; default: string | null; identity: string }>(
      `SELECT c.relname AS "table", a.attname AS "column",
              format_type(CASE t.typtype WHEN 'd' THEN t.typbasetype ELSE t.oid END, NULL) AS type,
              CASE t.typtype WHEN 'd' THEN t.typname END AS format,
              a.attnotnull AS required, pg_get_expr(d.adbin, d.adrelid) AS default, a.attidentity AS identity
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid AND c.relnamespace = 'business'::regnamespace AND c.relkind = 'r'
         JOIN pg_type t ON t.oid = a.atttypid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum`,
    );
    for (const table of expected) {
      const columns = rows.filter((row) => row.table === table.name);
      // One column of the server's own: the order the records came in, which breaks a tie between equal times.
      expect(columns.pop(), table.name).toMatchObject({ column: 'dromex_position', type: 'bigint', required: true, identity: 'a' });
      expect(columns.map(({ column, type, format, required }) => ({ column, type, format, required })), table.name).toEqual(
        table.columns.map((column) => ({
          column: column.name,
          type: serverType(table.name, column),
          format: formatOf(column) ?? (serverType(table.name, column) === 'double precision' ? 'quantity' : null),
          required: column.required,
        })),
      );
      const written = (value: string | null) => value?.replace(/::[\w. ]+$/, '') ?? null;
      expect(Object.fromEntries(columns.map((column) => [column.column, written(column.default)])), table.name).toEqual(
        Object.fromEntries(table.columns.map((column) => [column.name, column.default])),
      );
    }
  });

  it('with the same keys', async () => {
    const { rows } = await pool.query<{ table: string; columns: string[] }>(
      `SELECT c.conrelid::regclass::text AS "table",
              ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num, place) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num ORDER BY k.place) AS columns
         FROM pg_constraint c WHERE c.connamespace = 'business'::regnamespace AND c.contype = 'p'`,
    );
    expect(Object.fromEntries(rows.map((row) => [row.table, row.columns]))).toEqual(
      Object.fromEntries(
        expected.map((table) => [`business.${table.name}`, table.columns.filter((column) => column.key > 0).sort((a, b) => a.key - b.key).map((column) => column.name)]),
      ),
    );
  });

  it('with the same links, checked when everything has arrived, and an index for each', async () => {
    const { rows } = await pool.query<{ link: string; late: boolean; indexed: boolean }>(
      `SELECT concat_ws(' ', c.conrelid::regclass, a.attname, '->', c.confrelid::regclass, b.attname, CASE c.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'a' THEN 'NO ACTION' ELSE c.confdeltype::text END) AS link,
              c.condeferrable AND c.condeferred AS late,
              EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = a.attnum
                        AND (i.indpred IS NULL OR pg_get_expr(i.indpred, i.indrelid) = '(' || a.attname || ' IS NOT NULL)')) AS indexed
         FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1]
        WHERE c.connamespace = 'business'::regnamespace AND c.contype = 'f'`,
    );
    const links = expected.flatMap((table) => table.links.map((link) => `business.${table.name} ${link.column} -> business.${link.table} ${link.target} ${link.onDelete}`));
    const logos = Object.entries(LOGO_COLUMNS).flatMap(([table, columns]) => columns.map((column) => `business.${table} ${column} -> dromex_media fingerprint NO ACTION`));
    expect(links.length).toBeGreaterThan(120);
    expect(rows.map((row) => row.link).sort()).toEqual([...links, ...logos].sort());
    expect(rows.filter((row) => !row.late).map((row) => row.link)).toEqual([]);
    expect(rows.filter((row) => !row.indexed).map((row) => row.link)).toEqual([]);
  });

  it('with the same "only once" rules', async () => {
    const { rows } = await pool.query<{ table: string; columns: string[]; where: string | null }>(
      `SELECT c.relname AS "table",
              ARRAY(SELECT pg_get_indexdef(i.indexrelid, n, true) FROM generate_series(1, i.indnkeyatts) n) AS columns,
              pg_get_expr(i.indpred, i.indrelid) AS where
         FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid AND c.relnamespace = 'business'::regnamespace
        WHERE i.indisunique AND NOT i.indisprimary`,
    );
    const words = (table: string, columns: string[], where: string | null) => `${table}: ${columns.join(', ')}${where === null ? '' : ` where ${where}`}`;
    const onServer = rows.map((row) =>
      words(row.table, row.columns.map((column) => column.replace(/^lower\((\w+) COLLATE "C"\)$/, '$1 (capitals alike)')), row.where === null ? null : sameWords(row.where)),
    );
    const onPhone = expected.flatMap((table) => table.uniques.map((rule) => words(table.name, rule.columns, rule.where)));
    expect(onPhone.length).toBeGreaterThan(50);
    expect(onServer.sort()).toEqual(onPhone.sort());
  });
});

// ---------------------------------------------------------------------------
// The value rules are compared by what they do: both databases are offered the
// same made-up rows, and must accept and refuse the same ones.
// ---------------------------------------------------------------------------

const TRIED = {
  day: ['2026-01-05', '2026-01-06'],
  moment: ['2026-01-05T08:00:00.000Z', '2026-01-06T08:00:00'],
  clock: ['07:30'],
  json: ['[]', '{"a":1}'],
} as const;

/** Values worth trying in a column. A wrong date is left out: the phone takes it and the server does not, which is tested below. */
function valuesFor(table: PhoneTable, column: PhoneColumn): (string | number | null)[] {
  // The phone numbers these rows itself when no number is given.
  const empty = column.key > 0 && column.type === 'INTEGER' ? [] : [null];
  if (isLogo(table.name, column.name)) return [null];
  const format = formatOf(column);
  if (format) return [...empty, ...TRIED[format]];
  if (column.type === 'TEXT') return [...empty, '', '  ', 'x', ' x', 'ABCDEF', 'abc', 'A1', ...wordsFor(table, column.name), ...wordsFor(table, column.name).map((word) => word.toUpperCase())];
  const whole = [-1, 0, 1, 2, 3, 6, 7, 10000, 10001];
  return serverType(table.name, column) === 'double precision' ? [...empty, ...whole, 0.5, 1.5, -0.5] : [...empty, ...whole];
}

/** Each value of each column on its own, and mixtures of the columns that one rule compares with each other. */
function rowsToTry(table: PhoneTable): Row[] {
  const bases = acceptedRows(table);
  const rows: Row[] = [...bases];
  for (const base of bases) for (const column of table.columns) for (const value of valuesFor(table, column)) rows.push({ ...base, [column.name]: value });

  // Always the same "random" mixtures, so a failure can be repeated.
  let seed = 7;
  const next = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  for (const rule of checksOf(table)) {
    const together = table.columns.filter((column) => new RegExp(`\\b${column.name}\\b`).test(rule));
    if (together.length < 2) continue;
    for (let i = 0; i < 40 * together.length; i += 1) {
      const row: Row = { ...bases[i % bases.length]! };
      for (const column of together) {
        const values = valuesFor(table, column);
        if (next(3) > 0) row[column.name] = values[next(values.length)]!;
      }
      // The rows built for such a rule only make sense with the matching key.
      if (table.name === 'business_document_records' && next(2) === 0) row['record_key'] = next(2) === 0 ? `company_load:${row['load_id']}` : `supplier_load:${row['supplier_load_id']}`;
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Rules the phone states twice: another rule of the same table already refuses
 * every row they refuse. A party that is neither customer nor supplier fits
 * neither half of the rule about both; a gross volume above zero follows from a
 * net volume that is above zero and not larger.
 */
const SAID_TWICE = [
  'account_payments.account_payments_party_type_check',
  'business_document_records.business_document_records_record_type_check',
  'business_documents.business_documents_kind_check',
  'business_documents.business_documents_party_type_check',
  'construction_lifts.construction_lifts_parent_type_check',
  'foundations.foundations_gross_volume_m3_check',
  'fuel_batches.fuel_batches_kind_check',
  'opening_balances.opening_balances_party_type_check',
  'party_billing_contacts.party_billing_contacts_party_type_check',
  'payment_entries.payment_entries_target_type_check',
  'wall_bases.wall_bases_gross_volume_m3_check',
  'wall_consumptions.wall_consumptions_area_gross_m2_check',
  'wall_consumptions.wall_consumptions_volume_gross_m3_check',
];

const HOW_THE_SERVER_ANSWERS = `
  CREATE FUNCTION pg_temp.answers(target text, columns text, tried jsonb) RETURNS TABLE (place int, code text, rule text) LANGUAGE plpgsql AS $$
  DECLARE one jsonb; BEGIN
    place := 0;
    FOR one IN SELECT value FROM jsonb_array_elements(tried) LOOP
      code := NULL; rule := NULL;
      BEGIN
        EXECUTE format('INSERT INTO business.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::business.%I, $1)', target, columns, columns, target) USING one;
        RAISE EXCEPTION USING ERRCODE = 'ZZ001';
      EXCEPTION
        WHEN SQLSTATE 'ZZ001' THEN NULL;
        WHEN OTHERS THEN GET STACKED DIAGNOSTICS code = RETURNED_SQLSTATE, rule = CONSTRAINT_NAME;
      END;
      RETURN NEXT;
      place := place + 1;
    END LOOP;
  END $$`;

const columnList = (table: PhoneTable) => table.columns.map((column) => `"${column.name}"`).join(', ');

async function phoneAnswers(table: PhoneTable, rows: Row[]): Promise<boolean[]> {
  const insert = `INSERT INTO "${table.name}" (${columnList(table)}) VALUES (${table.columns.map(() => '?').join(', ')})`;
  const answers: boolean[] = [];
  await phone.execAsync('BEGIN');
  for (const row of rows) {
    await phone.execAsync('SAVEPOINT tried');
    try {
      await phone.runAsync(insert, ...table.columns.map((column) => row[column.name]));
      answers.push(true);
    } catch (cause) {
      if (!/constraint failed/.test(String(cause))) throw cause;
      answers.push(false);
    }
    await phone.execAsync('ROLLBACK TO tried');
  }
  await phone.execAsync('ROLLBACK');
  return answers;
}

describe('the server has the value rules of the phone', () => {
  it('both accept and refuse the same made-up rows, and each rule of the server is the only one that stops something', async () => {
    const client = await pool.connect();
    const differences: string[] = [];
    const idle: string[] = [];
    let tried = 0;
    let rulesSeen = 0;
    try {
      await client.query('BEGIN');
      await client.query(HOW_THE_SERVER_ANSWERS);
      const ask = async (table: PhoneTable, rows: Row[]) =>
        (await client.query<{ code: string | null; rule: string }>('SELECT code, rule FROM pg_temp.answers($1, $2, $3) ORDER BY place', [table.name, columnList(table), JSON.stringify(rows)])).rows;

      for (const table of expected) {
        const rows = rowsToTry(table);
        const [onPhone, onServer] = [await phoneAnswers(table, rows), await ask(table, rows)];
        for (const place of acceptedRows(table).keys()) expect(onPhone[place], `the phone takes row ${place} of ${table.name}`).toBe(true);
        tried += rows.length;
        for (const [place, answer] of onServer.entries()) {
          // Refused for a missing value or a value rule, and for nothing else.
          if (answer.code !== null && !['23502', '23514'].includes(answer.code)) differences.push(`${table.name}: ${answer.code} for ${JSON.stringify(rows[place])}`);
          if ((answer.code === null) !== onPhone[place]) differences.push(`${table.name}: the phone ${onPhone[place] ? 'takes' : 'refuses'} ${JSON.stringify(rows[place])}, the server does not (${answer.rule})`);
        }

        // Without this rule the server must take a row the phone refuses. Otherwise the rows above prove nothing about it.
        const { rows: rules } = await client.query<{ name: string }>(`SELECT conname AS name FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'c' ORDER BY 1`, [`business.${table.name}`]);
        for (const { name } of rules) {
          rulesSeen += 1;
          await client.query('SAVEPOINT rule');
          await client.query(`ALTER TABLE business."${table.name}" DROP CONSTRAINT "${name}"`);
          const refused = rows.filter((_row, place) => onServer[place]!.rule === name);
          const without = refused.length === 0 ? [] : await ask(table, refused);
          if (!without.some((answer) => answer.code === null)) idle.push(`${table.name}.${name}`);
          await client.query('ROLLBACK TO rule');
        }
      }
    } finally {
      await client.query('ROLLBACK');
      client.release(true);
    }
    expect(differences.slice(0, 20)).toEqual([]);
    expect(idle).toEqual(SAID_TWICE);
    expect(tried).toBeGreaterThan(10_000);
    expect(rulesSeen).toBeGreaterThan(250);
  });

  it('and is stricter in three things only: dates and times, JSON, and numbers that are no number', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(HOW_THE_SERVER_ANSWERS);
      const wrong = {
        day: ['', '5/1/2026', '2026-13-01', '2026-01-32', '2026-1-5', '2026-01-05T08:00:00.000Z', '2026-01-05\n', 'Yesterday'],
        moment: ['', '2026-01-05 08:00', '2026-01-05T25:00:00Z', '2026-01-05T08:60:00Z', '1767600000000', '2026-01-05T08:00:00.000Z ', 'now'],
        clock: ['', '7:30', '24:00', '07:60', '07:30:00', '7 am'],
        json: ['', '{damaged', "{'a':1}", 'undefined'],
        quantity: ['NaN', 'Infinity', '-Infinity'],
      };
      let columns = 0;
      for (const table of expected) {
        const base = smallestRow(table);
        for (const column of table.columns) {
          const kind = formatOf(column) ?? (serverType(table.name, column) === 'double precision' ? 'quantity' : null);
          if (kind === null) continue;
          columns += 1;
          const { rows } = await client.query<{ code: string | null }>('SELECT code FROM pg_temp.answers($1, $2, $3) ORDER BY place', [
            table.name,
            columnList(table),
            JSON.stringify(wrong[kind].map((value) => ({ ...base, [column.name]: value }))),
          ]);
          expect(rows.map((row) => row.code), `${table.name}.${column.name}`).toEqual(wrong[kind].map(() => '23514'));
        }
      }
      expect(columns).toBeGreaterThan(380);
    } finally {
      await client.query('ROLLBACK');
      client.release(true);
    }
  });

  it('takes every way the app writes a time', async () => {
    const times = ['2026-01-05T08:00:00.000Z', '2026-01-05T08:00:00', '2026-01-05T08:00:00Z', '2026-01-05T08:00', '2026-01-05T08:00:00+02:00', '2026-01-05'];
    const { rows } = await pool.query<{ value: string }>('SELECT unnest($1::text[])::business.moment AS value', [times]);
    expect(rows.map((row) => row.value)).toEqual(times);
  });
});
