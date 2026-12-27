import type { ClientBase } from 'pg';

import type { AppRules } from '../central/app-rules.ts';
import { countOnPhone, seriesOf, type Series } from '../central/numbers.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../central/phone-database.ts';
import { addPhoneRows, readTables, serverRows, type Row, type Table } from '../central/records.ts';
import { LOGO_COLUMNS } from '../central/tables.ts';

/**
 * The records as a phone has them, in the server's memory (DEC-730). The app's
 * own code works on this copy, unchanged. PostgreSQL stays the truth: the copy
 * is filled from there, and a change is only kept here when it is saved there.
 */

/**
 * Stands where a phone has the code of the device: in the transaction number
 * of a company load, 20261227-WEB1-00012.
 */
export const WEBSITE_CODE = 'WEB1';

/** The count of those transaction numbers, next to the app's own series. */
export const TRANSACTIONS = { kind: 'load_transaction', prefix: WEBSITE_CODE, year: 0 } as const;

export interface CopiedTable extends Table {
  /** Every column of the primary key, in the order of the columns. */
  keys: string[];
}

export interface WorkingCopy {
  readonly phone: PhoneDatabase;
  readonly tables: ReadonlyMap<string, CopiedTable>;
  /** The state of PostgreSQL this copy belongs to. */
  revision: string;
  /** Nothing is in PostgreSQL yet: only the lists a new phone starts with are here. */
  empty: boolean;
  /** Where each series of numbers goes on, by its name. */
  series: Map<string, number>;
  /** Whose unfinished load is in the copy. */
  draftOf: string | null;
  /** The fingerprint of the logo at this address, or null when it is none of ours. */
  logoAt(address: string): string | null;
}

export type AnySeries = Omit<Series, 'kind'> & { kind: string };
export const seriesName = ({ kind, prefix, year }: Omit<AnySeries, 'next'>) => `${kind} ${prefix} ${year}`;

export async function seriesIn(phone: PhoneDatabase): Promise<AnySeries[]> {
  const own = (await phone.getFirstAsync<{ next: number }>('SELECT next_load_sequence AS next FROM device_state'))!;
  return [...(await seriesOf(phone)), ...(own.next > 1 ? [{ ...TRANSACTIONS, next: own.next }] : [])];
}

/** The number that goes up with every change, and the last backup that was brought in. */
export async function readRevision(client: Pick<ClientBase, 'query'>): Promise<string> {
  const { rows } = await client.query<{ revision: string }>(
    `SELECT revision || '/' || COALESCE((SELECT max(id) FROM dromex_import), 0) AS revision FROM dromex_app_state`,
  );
  return rows[0]!.revision;
}

/** Where a browser finds a logo. In PostgreSQL the same column holds the fingerprint alone. */
const LOGO_ADDRESS = /^\/api\/app\/logos\/([0-9a-f]{64})\.([a-z0-9]{1,8})$/;
export const logoAddress = (fingerprint: string, extension: string) => `/api/app/logos/${fingerprint}.${extension}`;
const logoAt = (address: string) => LOGO_ADDRESS.exec(address)?.[1] ?? null;

/** Fills a new copy. The client must be in a transaction that sees one moment. */
export async function fillWorkingCopy(client: ClientBase, rules: AppRules): Promise<WorkingCopy> {
  const phone = openPhoneDatabase();
  try {
    const revision = await readRevision(client);
    await rules.migrateDatabase(phone);
    const tables = new Map<string, CopiedTable>();
    for (const table of await readTables(client, phone)) {
      const keys = await phone.getAllAsync<{ name: string }>('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY cid', table.name);
      tables.set(table.name, { ...table, keys: keys.map((column) => column.name) });
    }

    const { rows } = await client.query<{ fingerprint: string; extension: string }>('SELECT fingerprint, extension FROM dromex_media');
    const logos = new Map(rows.map((logo) => [logo.fingerprint, logoAddress(logo.fingerprint, logo.extension)]));
    const records = new Map<string, Row[]>();
    for (const table of tables.values()) records.set(table.name, await serverRows(client, table));
    const empty = [...records.values()].every((found) => found.length === 0);
    if (!empty) {
      // A new phone begins with some lists and settings of its own. The links are checked at the end.
      await phone.execAsync('PRAGMA foreign_keys = OFF');
      await phone.withTransactionAsync(async () => {
        for (const table of tables.values()) {
          await phone.execAsync(`DELETE FROM "${table.name}"`);
          const columns = LOGO_COLUMNS[table.name] ?? [];
          await addPhoneRows(phone, table, records.get(table.name)!.map((row) => ({ ...row, ...Object.fromEntries(columns.map((column) => [column, logos.get(row[column] as string) ?? null])) })));
        }
      });
      await phone.execAsync('PRAGMA foreign_keys = ON');
      if ((await phone.getAllAsync('PRAGMA foreign_key_check')).length > 0) throw new Error('A link between two records is broken in the database.');
    }

    await phone.runAsync('UPDATE device_state SET device_code = ?', WEBSITE_CODE);
    await countOnPhone(client, phone);
    const { rows: own } = await client.query<{ next: string }>('SELECT next_number AS next FROM dromex_number_series WHERE kind = $1 AND prefix = $2 AND year = $3', [TRANSACTIONS.kind, TRANSACTIONS.prefix, TRANSACTIONS.year]);
    if (own[0] !== undefined) await phone.runAsync('UPDATE device_state SET next_load_sequence = ?', Number(own[0].next));

    const series = new Map(empty ? [] : (await seriesIn(phone)).map((each) => [seriesName(each), each.next]));
    return { phone, tables, revision, empty, series, draftOf: null, logoAt };
  } catch (cause) {
    phone.close();
    throw cause;
  }
}
