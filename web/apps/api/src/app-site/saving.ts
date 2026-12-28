import type { ClientBase } from 'pg';

import { addServerRows, plainType, type Row, type Value } from '../central/records.ts';
import { BUSINESS_TABLES, isRecord, LOGO_COLUMNS, PART_OF, PHOTO_COLUMNS } from '../central/tables.ts';
import type { KeyPart, TouchedRow } from './changeset.ts';
import { seriesIn, seriesName, WEBSITE_CODE, type CopiedTable, type WorkingCopy } from './working-copy.ts';

/**
 * Brings what the app's code changed in the working copy into PostgreSQL, and
 * writes down who changed which record, with what it was before (DEC-718).
 * The caller has the transaction, so all of it is saved or nothing.
 */

/** Something a person may read. Nothing was saved. */
export class NotSaved extends Error {}

interface ChangedTable {
  table: CopiedTable;
  removed: KeyPart[][];
  changed: Row[];
  added: Row[];
}

export interface OneRecord {
  table: string;
  id: string;
}

/** What one save changed in one table, as PostgreSQL keeps it. A removed row is its key. */
export interface TableRows {
  table: string;
  removed?: KeyPart[][];
  changed?: Row[];
  added?: Row[];
}

export type RecordVersion = [table: string, id: string, version: number];

export interface SavedChanges {
  rows: TableRows[];
  records: RecordVersion[];
  /** Where each series of numbers goes on now. */
  series: Map<string, number>;
}

export const nameOf = ({ table, id }: OneRecord) => `${table} ${id}`;

/**
 * Columns with an order nobody else may have. The app moves the rows out of the
 * way first when it changes the order; only the end of that is seen here.
 */
export const ORDER_COLUMNS: Readonly<Record<string, string>> = { construction_lifts: 'sequence', wall_layers: 'phase_order' };
export const OUT_OF_THE_WAY = 1_000_000;

/** The tables that have a part of this one, with the column that says of which record. */
export const partsOf = (table: string) => Object.entries(PART_OF).filter(([, place]) => place.table === table).map(([part, place]) => ({ part, column: place.column }));

/**
 * New Supplier Loads and Quick Texts carry no day and no code (DEC-718 (4)):
 * the app writes SUP-20261227-WEB1-00057, and it becomes SUP-00057.
 */
const WITH_CODE = new RegExp(`\\b(SUP|QT)-\\d{8}-${WEBSITE_CODE}-(\\d{5,12})\\b`, 'g');
export const withoutCode = (text: string) => text.replace(WITH_CODE, '$1-$2');

export async function shortenNumbers(copy: WorkingCopy, touched: readonly TouchedRow[]): Promise<void> {
  for (const { table: name, kind, key } of touched) {
    const table = copy.tables.get(name);
    if (table === undefined || kind === 'removed') continue;
    const row = await copy.phone.getFirstAsync<Row>(...find(table, key));
    if (row === null) continue;
    const columns = table.columns.filter(({ name: column }) => typeof row[column] === 'string' && (row[column] as string).search(WITH_CODE) !== -1);
    for (const { name: column } of columns) {
      await copy.phone.runAsync(`UPDATE "${name}" SET "${column}" = ? WHERE ${table.keys.map((each) => `"${each}" = ?`).join(' AND ')}`, withoutCode(row[column] as string), ...key);
    }
  }
}

const find = (table: CopiedTable, key: readonly KeyPart[]): [string, ...KeyPart[]] => [
  `SELECT rowid AS "row place", ${table.columns.map((column) => `"${column.name}"`).join(', ')} FROM "${table.name}" WHERE ${table.keys.map((each) => `"${each}" = ?`).join(' AND ')}`,
  ...key,
];

/** A row of the copy as PostgreSQL keeps it: a logo by its fingerprint. */
function asOnServer(copy: WorkingCopy, table: string, row: Row): Row {
  const logos = LOGO_COLUMNS[table];
  if (logos === undefined) return row;
  const changed = { ...row };
  for (const column of logos) {
    if (row[column] === null) continue;
    changed[column] = copy.logoAt(String(row[column]));
    if (changed[column] === null) throw new NotSaved('This picture cannot be used as a logo. Choose it again.');
  }
  return changed;
}

async function changedTables(copy: WorkingCopy, touched: readonly TouchedRow[]): Promise<ChangedTable[]> {
  // The first change of an empty database takes along the lists every phone starts with.
  if (copy.empty) {
    const all: ChangedTable[] = [];
    for (const table of copy.tables.values()) {
      const rows = await copy.phone.getAllAsync<Row>(`SELECT ${table.columns.map((column) => `"${column.name}"`).join(', ')} FROM "${table.name}" ORDER BY rowid`);
      if (rows.length > 0) all.push({ table, removed: [], changed: [], added: rows.map((row) => asOnServer(copy, table.name, row)) });
    }
    return all;
  }

  const found = new Map<string, ChangedTable>();
  const places = new Map<Row, number>();
  for (const { table: name, kind, key } of touched) {
    const table = copy.tables.get(name);
    if (table === undefined) continue;
    const entry = found.get(name) ?? { table, removed: [], changed: [], added: [] };
    found.set(name, entry);
    if (kind === 'removed') {
      entry.removed.push(key);
      continue;
    }
    const { 'row place': place, ...row } = (await copy.phone.getFirstAsync<Row>(...find(table, key)))!;
    const own = asOnServer(copy, name, row);
    places.set(own, place as number);
    entry[kind].push(own);
  }
  // The order on the phone is the order in which records were added.
  for (const entry of found.values()) entry.added.sort((a, b) => places.get(a)! - places.get(b)!);
  return [...found.values()];
}

async function refusePhotos(copy: WorkingCopy, touched: readonly TouchedRow[]): Promise<void> {
  const media = await copy.phone.getFirstAsync('SELECT 1 FROM project_media');
  for (const { table: name, kind, key } of touched) {
    const column = PHOTO_COLUMNS[name];
    if (column === undefined || kind === 'removed') continue;
    const table = copy.tables.get(name)!;
    const row = await copy.phone.getFirstAsync<{ photos: string | null }>(`SELECT "${column}" AS photos FROM "${name}" WHERE ${table.keys.map((each) => `"${each}" = ?`).join(' AND ')}`, ...key);
    if (row !== null && row.photos !== null && row.photos !== '[]') throw new NotSaved(PHOTOS);
  }
  if (media !== null) throw new NotSaved(PHOTOS);
}
const PHOTOS = 'Photos stay on the phone or the laptop. The website does not keep them.';

const quoted = (columns: readonly string[]) => columns.map((column) => `"${column}"`).join(', ');
const typeOf = (table: CopiedTable, name: string) => plainType(table.columns.find((column) => column.name === name)!.type);

async function writeRows(client: ClientBase, { table, removed, changed, added }: ChangedTable): Promise<void> {
  const place = `business."${table.name}"`;
  if (removed.length > 0) {
    await client.query(
      `DELETE FROM ${place} WHERE (${quoted(table.keys)}) IN (SELECT * FROM unnest(${table.keys.map((key, i) => `$${i + 1}::${typeOf(table, key)}[]`).join(', ')}))`,
      table.keys.map((_key, i) => removed.map((each) => each[i])),
    );
  }
  if (changed.length > 0) {
    const order = ORDER_COLUMNS[table.name];
    if (order !== undefined) await client.query(`UPDATE ${place} SET "${order}" = "${order}" + ${OUT_OF_THE_WAY} WHERE "${table.key}" = ANY($1)`, [changed.map((row) => row[table.key])]);
    await changeRows(client, table, changed);
  }
  if (added.length > 0) await addServerRows(client, table, added);
}

const isTwice = (cause: unknown) => (cause as { code?: string }).code === '23505';

async function changeRows(client: ClientBase, table: CopiedTable, rows: readonly Row[]): Promise<void> {
  const others = table.columns.filter((column) => !table.keys.includes(column.name));
  if (others.length === 0) return;
  const change = async (some: readonly Row[]) => {
    const { rowCount } = await client.query(
      `UPDATE business."${table.name}" AS old SET ${others.map(({ name }) => `"${name}" = new."${name}"`).join(', ')}
         FROM unnest(${table.columns.map((column, i) => `$${i + 1}::${plainType(column.type)}[]`).join(', ')}) AS new (${quoted(table.columns.map((column) => column.name))})
        WHERE ${table.keys.map((key) => `old."${key}" = new."${key}"`).join(' AND ')}`,
      table.columns.map(({ name }) => some.map((row) => row[name])),
    );
    if (rowCount !== some.length) throw new Error(`${table.name} is not what the working copy came from.`);
  };
  /** Whether it was possible. If not, nothing of it was done. */
  const attempt = async (some: readonly Row[]) => {
    await client.query('SAVEPOINT change');
    try {
      await change(some);
      await client.query('RELEASE SAVEPOINT change');
      return true;
    } catch (cause) {
      if (!isTwice(cause)) throw cause;
      await client.query('ROLLBACK TO SAVEPOINT change');
      return false;
    }
  };

  if (await attempt(rows)) return;
  // Something only one row may have moves from one row to another: the old one has to let go first.
  let left = [...rows];
  while (left.length > 0) {
    const still: Row[] = [];
    for (const row of left) if (!(await attempt([row]))) still.push(row);
    if (still.length === left.length) throw new Error(`${table.name} has the same thing twice.`);
    left = still;
  }
}

/** Which records these rows belong to. */
async function recordsOf(client: ClientBase, changes: readonly ChangedTable[]): Promise<OneRecord[]> {
  const found = new Map<string, OneRecord>();
  const add = (table: string, id: Value | undefined) => {
    const record = { table, id: String(id) };
    found.set(nameOf(record), record);
  };
  for (const { table, removed, changed, added } of changes) {
    const part = PART_OF[table.name];
    if (isRecord(table.name)) {
      const place = table.keys.indexOf(table.key);
      for (const key of removed) add(table.name, key[place]);
      for (const row of [...changed, ...added]) add(table.name, row[table.key]);
    } else if (part !== undefined) {
      for (const row of [...changed, ...added]) add(part.table, row[part.column]);
      if (removed.length > 0) {
        const { rows } = await client.query<{ id: string }>(
          `SELECT DISTINCT "${part.column}"::text AS id FROM business."${table.name}" WHERE (${quoted(table.keys)}) IN (SELECT * FROM unnest(${table.keys.map((key, i) => `$${i + 1}::${typeOf(table, key)}[]`).join(', ')}))`,
          table.keys.map((_key, i) => removed.map((each) => each[i])),
        );
        for (const { id } of rows) add(part.table, id);
      }
    }
  }
  return [...found.values()];
}

type RowsOf = (table: CopiedTable, column: string, ids: readonly string[]) => Promise<Row[]>;

/** Every record with its parts, as one text. A record that is not there is not in the list. */
async function describe(copy: WorkingCopy, records: readonly OneRecord[], rowsOf: RowsOf): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const name of new Set(records.map((record) => record.table))) {
    const table = copy.tables.get(name)!;
    const ids = records.filter((record) => record.table === name).map((record) => record.id);
    const found = new Map((await rowsOf(table, table.key, ids)).map((row) => [String(row[table.key]), { ...row } as Record<string, unknown>]));
    for (const { part, column } of partsOf(name)) {
      for (const record of found.values()) record[part] = [];
      for (const row of await rowsOf(copy.tables.get(part)!, column, ids)) (found.get(String(row[column]))?.[part] as Row[] | undefined)?.push(row);
    }
    for (const [id, record] of found) texts.set(nameOf({ table: name, id }), JSON.stringify(record));
  }
  return texts;
}

const fromServer = (client: ClientBase): RowsOf => async (table, column, ids) => {
  const { rows } = await client.query<Row>(
    `SELECT ${quoted(table.columns.map((each) => each.name))} FROM business."${table.name}" WHERE "${column}" = ANY($1::${typeOf(table, column)}[]) ORDER BY dromex_position`,
    [ids],
  );
  const large = table.columns.filter((each) => each.type === 'bigint').map((each) => each.name);
  for (const row of rows) for (const each of large) if (row[each] !== null) row[each] = Number(row[each]);
  return rows;
};

export interface Person {
  userId: string;
  /** The phone or laptop it was done on. Nothing: the website. */
  deviceId?: string | null;
}

/** Writes down the new version of every record that is different now, and returns those. */
async function writeHistory(client: ClientBase, records: readonly OneRecord[], before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, person: Person, now: Date): Promise<RecordVersion[]> {
  const different = records.filter((record) => before.get(nameOf(record)) !== after.get(nameOf(record)));
  if (different.length === 0) return [];
  const device = person.deviceId ?? null;
  const names = [different.map((record) => record.table), different.map((record) => record.id)];
  const { rows } = await client.query<{ table: string; id: string; version: number }>(
    `INSERT INTO dromex_record (table_name, record_id, changed_by_user_id, removed, changed_on_device_id)
     SELECT table_name, record_id, $3, removed, $5::bigint FROM unnest($1::text[], $2::text[], $4::boolean[]) AS changed (table_name, record_id, removed)
     ON CONFLICT DO NOTHING RETURNING table_name AS "table", record_id AS id, version`,
    [...names, person.userId, different.map((record) => !after.has(nameOf(record))), device],
  );
  const versions = new Map(rows.map((row) => [nameOf(row), row.version]));
  const known = different.filter((record) => !versions.has(nameOf(record)));
  if (known.length > 0) {
    const { rows: raised } = await client.query<{ table: string; id: string; version: number }>(
      `UPDATE dromex_record AS known
          SET version = known.version + 1, received_at = now(), changed_by_user_id = $3, changed_on_device_id = $5, removed = changed.removed
         FROM unnest($1::text[], $2::text[], $4::boolean[]) AS changed (table_name, record_id, removed)
        WHERE known.table_name = changed.table_name AND known.record_id = changed.record_id
        RETURNING known.table_name AS "table", known.record_id AS id, known.version`,
      [known.map((record) => record.table), known.map((record) => record.id), person.userId, known.map((record) => !after.has(nameOf(record))), device],
    );
    for (const row of raised) versions.set(nameOf(row), row.version);
  }
  await client.query(
    `INSERT INTO dromex_change (table_name, record_id, version, kind, before_json, after_json, changed_by_user_id, made_at, device_id)
     SELECT table_name, record_id, version, kind, before_json, after_json, $7, $8, $9::bigint
       FROM unnest($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::text[]) AS changed (table_name, record_id, version, kind, before_json, after_json)`,
    [
      ...names,
      different.map((record) => versions.get(nameOf(record))),
      different.map((record) => (!after.has(nameOf(record)) ? 'removed' : before.has(nameOf(record)) ? 'changed' : 'added')),
      different.map((record) => before.get(nameOf(record)) ?? null),
      different.map((record) => after.get(nameOf(record)) ?? null),
      person.userId,
      now,
      device,
    ],
  );
  return different.map((record) => [record.table, record.id, versions.get(nameOf(record))!]);
}

const asRows = ({ table, removed, changed, added }: ChangedTable): TableRows => ({
  table: table.name,
  ...(removed.length > 0 && { removed }),
  ...(changed.length > 0 && { changed }),
  ...(added.length > 0 && { added }),
});

/** Whether these rows hold anything PostgreSQL has a place for. */
export function concernsRecords(copy: Pick<WorkingCopy, 'empty'>, touched: readonly TouchedRow[]): boolean {
  return touched.some(({ table }) => {
    const group = BUSINESS_TABLES[table];
    // What is worked out from no records at all is not worth a first change.
    return group !== undefined && !(copy.empty && group === 'calculated');
  });
}

export async function saveChanges(client: ClientBase, copy: WorkingCopy, touched: readonly TouchedRow[], person: Person, now: Date): Promise<SavedChanges> {
  await refusePhotos(copy, touched);
  const changes = await changedTables(copy, touched);
  const records = await recordsOf(client, changes);
  const before = await describe(copy, records, fromServer(client));
  for (const change of changes) await writeRows(client, change);
  const after = await describe(copy, records, fromServer(client));
  const versions = await writeHistory(client, records, before, after, person, now);

  const series = await seriesIn(copy.phone);
  const moved = series.filter((each) => each.next > (copy.series.get(seriesName(each)) ?? 0));
  if (moved.length > 0) {
    await client.query(
      `INSERT INTO dromex_number_series AS series (kind, prefix, year, next_number) SELECT * FROM unnest($1::text[], $2::text[], $3::int[], $4::bigint[])
       ON CONFLICT (kind, prefix, year) DO UPDATE SET next_number = EXCLUDED.next_number WHERE series.next_number < EXCLUDED.next_number`,
      [moved.map((each) => each.kind), moved.map((each) => each.prefix), moved.map((each) => each.year), moved.map((each) => each.next)],
    );
  }
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  return { rows: changes.map(asRows), records: versions, series: new Map(series.map((each) => [seriesName(each), each.next])) };
}
