import type { ClientBase } from 'pg';

import { RecordsRefused } from './backup-file.ts';
import type { PhoneDatabase } from './phone-database.ts';
import { BUSINESS_TABLES, PHOTO_COLUMNS } from './tables.ts';

/**
 * Whole tables of business records, from a phone database and from the server,
 * in the same shape, so they can be moved and compared value by value.
 */

export type Value = string | number | null;
export type Row = Record<string, Value>;

export interface Column {
  name: string;
  /** As PostgreSQL names it: text, bigint, integer, double precision, business.day and so on. */
  type: string;
}

export interface Table {
  name: string;
  /** The column with the ID of a record. */
  key: string;
  columns: Column[];
}

const NOT_READY = 'This database does not have the tables of this version. Run its migrations first. Nothing was changed.';

/**
 * The tables as they are on the server. The phone's must have the same columns,
 * or records could be left out without anybody noticing.
 */
export async function readTables(client: ClientBase, phone: PhoneDatabase): Promise<Table[]> {
  const { rows } = await client.query<{ table: string; name: string; type: string; key: boolean }>(`
    SELECT c.relname AS "table", a.attname AS name, format_type(a.atttypid, NULL) AS type,
           COALESCE(i.indkey[0] = a.attnum, false) AS key
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'business'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
     WHERE c.relkind = 'r' AND a.attname <> 'dromex_position'
     ORDER BY c.relname, a.attnum`);

  const tables: Table[] = [];
  for (const name of Object.keys(BUSINESS_TABLES)) {
    const own = rows.filter((row) => row.table === name);
    const onPhone = await phone.getAllAsync<{ name: string }>('SELECT name FROM pragma_table_info(?)', name);
    const expected = onPhone.map((column) => column.name).filter((column) => PHOTO_COLUMNS[name] !== column);
    if (expected.length === 0 || own.map((column) => column.name).sort().join() !== [...expected].sort().join()) throw new RecordsRefused(NOT_READY);
    tables.push({ name, key: own.find((column) => column.key)!.name, columns: own.map((column) => ({ name: column.name, type: column.type })) });
  }
  return tables;
}

const names = (table: Table) => table.columns.map((column) => `"${column.name}"`).join(', ');

/** Every record, in the order the phone has them. */
export function phoneRows(phone: PhoneDatabase, table: Table): Promise<Row[]> {
  return phone.getAllAsync<Row>(`SELECT ${names(table)} FROM "${table.name}" ORDER BY rowid`);
}

/** Every record, in the order they were brought in or added. */
export async function serverRows(client: ClientBase, table: Table): Promise<Row[]> {
  const { rows } = await client.query<Row>(`SELECT ${names(table)} FROM business."${table.name}" ORDER BY dromex_position`);
  // The driver hands a bigint over as text. Nothing larger than JavaScript can count exactly gets in.
  const large = table.columns.filter((column) => column.type === 'bigint').map((column) => column.name);
  for (const row of rows) for (const column of large) if (row[column] !== null) row[column] = Number(row[column]);
  return rows;
}

/** The plain type under a type of ours, for a list of values. */
export function plainType(type: string): string {
  if (type === 'business.quantity') return 'double precision';
  return type.startsWith('business.') ? 'text' : type;
}

const ROWS_AT_ONCE = 1000;

export async function addServerRows(client: ClientBase, table: Table, rows: readonly Row[]): Promise<void> {
  const lists = table.columns.map((column, i) => `$${i + 1}::${plainType(column.type)}[]`).join(', ');
  for (let from = 0; from < rows.length; from += ROWS_AT_ONCE) {
    const some = rows.slice(from, from + ROWS_AT_ONCE);
    await client.query(
      `INSERT INTO business."${table.name}" (${names(table)})
       SELECT ${names(table)} FROM unnest(${lists}) WITH ORDINALITY AS brought (${names(table)}, dromex_place) ORDER BY dromex_place`,
      table.columns.map((column) => some.map((row) => row[column.name])),
    );
  }
}

export async function addPhoneRows(phone: PhoneDatabase, table: Table, rows: readonly Row[]): Promise<void> {
  const sql = `INSERT INTO "${table.name}" (${names(table)}) VALUES (${table.columns.map(() => '?').join(', ')})`;
  for (const row of rows) await phone.runAsync(sql, ...table.columns.map((column) => row[column.name]));
}

/** Compares every value. Returns how many there were; one difference refuses everything. */
export function compareRows(table: Table, expected: readonly Row[], found: readonly Row[], place: string): number {
  if (found.length !== expected.length) throw new RecordsRefused(`${table.name} has ${found.length} of ${expected.length} records ${place}. Nothing was saved.`);
  for (const [i, row] of expected.entries()) {
    for (const { name } of table.columns) {
      if (!Object.is(found[i]![name], row[name])) throw new RecordsRefused(`A value of ${table.name}.${name} is different ${place}. Nothing was saved.`);
    }
  }
  return expected.length * table.columns.length;
}
