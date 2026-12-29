import type { ClientBase } from 'pg';

import type { OpenedBackup } from './backup-file.ts';
import type { PhoneDatabase } from './phone-database.ts';
import { phoneRows, plainType, type Column, type Row, type Table } from './records.ts';
import { LOGO_COLUMNS } from './tables.ts';

/** Something that is wrong with the records of a backup: what, in which column, and how often. Never the value. */
export interface Problem {
  what: 'link to a record that is not there' | 'value the server cannot read' | 'logo that is not in the backup' | 'save that this device has not sent to the server yet';
  /** table.column */
  where: string;
  count: number;
}

/**
 * Looks at every record before anything is saved, so all problems are known at
 * once. Whether a value can be read is asked of PostgreSQL, with the types of
 * the server's own tables, so there is one rule and not two.
 */
export async function findProblems(client: ClientBase, backup: OpenedBackup, tables: readonly Table[]): Promise<Problem[]> {
  const problems: Problem[] = [];
  // Its numbers would be missing for good: the device goes on waiting for them, from a server that no longer knows it.
  const { count } = (await backup.phone.getFirstAsync<{ count: number }>("SELECT count(*) AS count FROM sharing_packets WHERE state <> 'saved'"))!;
  if (count > 0) problems.push({ what: 'save that this device has not sent to the server yet', where: 'sharing_packets', count });
  for (const table of tables) {
    problems.push(...(await unreadable(client, backup.phone, table)));
    problems.push(...(await brokenLinks(backup.phone, table)));
    for (const column of LOGO_COLUMNS[table.name] ?? []) {
      const used = await backup.phone.getAllAsync<{ logo: string }>(`SELECT "${column}" AS logo FROM "${table.name}" WHERE "${column}" IS NOT NULL`);
      const missing = used.filter((row) => !backup.logos.has(row.logo)).length;
      if (missing > 0) problems.push({ what: 'logo that is not in the backup', where: `${table.name}.${column}`, count: missing });
    }
  }
  return problems;
}

/** The form of a date is a rule of the tables. That the day exists is looked at here: 30 February does not. */
const ALSO: Record<string, string> = { 'business.day': 'date', 'business.moment': 'timestamptz' };

const readable = ({ type }: Column, value: string) =>
  [type, ALSO[type]].filter((each) => each !== undefined).map((each) => `pg_input_is_valid(${value}, '${each}')`).join(' AND ');

async function brokenLinks(phone: PhoneDatabase, table: Table): Promise<Problem[]> {
  const broken = await phone.getAllAsync<{ column: string; count: number }>(
    `SELECT link."from" AS "column", count(*) AS count
       FROM pragma_foreign_key_check(?) AS broken JOIN pragma_foreign_key_list(?) AS link ON link.id = broken.fkid
      GROUP BY 1`,
    table.name,
    table.name,
  );
  return broken.map(({ column, count }) => ({ what: 'link to a record that is not there', where: `${table.name}.${column}`, count }));
}

async function unreadable(client: ClientBase, phone: PhoneDatabase, table: Table): Promise<Problem[]> {
  const wrong = new Map<string, number>();

  // What JavaScript or the network could not even hand over: a number it cannot count exactly, a
  // number where text belongs, and a character PostgreSQL has no place for.
  for (const { name, type } of table.columns) {
    const kinds = plainType(type) === 'text' ? `'text'` : `'integer', 'real'`;
    const { count } = (await phone.getFirstAsync<{ count: number }>(
      `SELECT count(*) AS count FROM "${table.name}"
        WHERE "${name}" IS NOT NULL
          AND (typeof("${name}") NOT IN (${kinds})
               OR (typeof("${name}") = 'text' AND instr("${name}", char(0)) > 0)
               OR (typeof("${name}") = 'integer' AND "${name}" NOT BETWEEN -9007199254740991 AND 9007199254740991))`,
    ))!;
    if (count > 0) wrong.set(name, count);
  }

  const columns = table.columns.filter((column) => !wrong.has(column.name));
  const rows: Row[] = columns.length === 0 ? [] : await phoneRows(phone, { ...table, columns });
  if (rows.length > 0) {
    const checks = columns.map((column, i) => `count(*) FILTER (WHERE NOT (${readable(column, `c${i}`)}))::int AS c${i}`);
    const { rows: found } = await client.query<Record<string, number>>(
      `SELECT ${checks.join(', ')} FROM unnest(${columns.map((_column, i) => `$${i + 1}::text[]`).join(', ')}) AS v (${columns.map((_column, i) => `c${i}`).join(', ')})`,
      columns.map((column) => rows.map((row) => row[column.name])),
    );
    for (const [i, column] of columns.entries()) if (found[0]![`c${i}`]! > 0) wrong.set(column.name, found[0]![`c${i}`]!);
  }
  return [...wrong].map(([column, count]) => ({ what: 'value the server cannot read', where: `${table.name}.${column}`, count }));
}
