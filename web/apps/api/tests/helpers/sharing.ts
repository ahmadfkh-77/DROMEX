import { randomUUID } from 'node:crypto';

import { readChangeset, type KeyPart, type TouchedRow } from '../../src/app-site/changeset.ts';
import { nameOf, type OneRecord, type RecordVersion, type TableRows } from '../../src/app-site/saving.ts';
import type { CopiedTable, WorkingCopy } from '../../src/app-site/working-copy.ts';
import type { AppRules } from '../../src/central/app-rules.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../../src/central/phone-database.ts';
import type { Row } from '../../src/central/records.ts';
import { BUSINESS_TABLES, isRecord, PART_OF, PHOTO_COLUMNS } from '../../src/central/tables.ts';
import { applyPacket, Refused, WAITING } from '../../src/sharing/apply-packet.ts';
import type { Packet, RefusalReason } from '../../src/sharing/packet.ts';

/**
 * Made-up phones and laptops, and a server without PostgreSQL (DEC-734). They
 * run the app's own code. What the apps will do from step 2 on, a number that
 * waits and a packet for every press of Save, is imitated here.
 */

export const ZONE = 'Asia/Beirut';
const SEED = '2026-08-01T08:00:00.000Z';

type AnyRecords = Record<string, (...args: unknown[]) => Promise<never>>;
export type Do = <Result = Record<string, unknown>>(call: string, ...args: unknown[]) => Promise<Result>;

const settings = { getItem: async () => null, setItem: async () => undefined };
/** Calls the app's records: `do('FuelRepository.recordFill', draft)`. */
export const calls = (rules: AppRules, phone: PhoneDatabase): Do => (call, ...args) => {
  const [recordClass, method] = call.split('.') as [string, string];
  const Records = (rules as unknown as Record<string, new (db: PhoneDatabase, preferences: unknown) => AnyRecords>)[`Sqlite${recordClass}`]!;
  return new Records(phone, settings)[method]!(...args);
};

export async function copiedTables(phone: PhoneDatabase): Promise<Map<string, CopiedTable>> {
  const tables = new Map<string, CopiedTable>();
  for (const name of Object.keys(BUSINESS_TABLES)) {
    const columns = await phone.getAllAsync<{ name: string; type: string; pk: number }>('SELECT name, type, pk FROM pragma_table_info(?) ORDER BY cid', name);
    const keys = columns.filter((column) => column.pk > 0);
    tables.set(name, {
      name,
      key: keys.find((column) => column.pk === 1)!.name,
      keys: keys.map((column) => column.name),
      columns: columns.filter((column) => column.name !== PHOTO_COLUMNS[name]).map((column) => ({ name: column.name, type: column.type })),
    } as unknown as CopiedTable);
  }
  return tables;
}

/** The rows a change left behind, as a packet and an answer carry them. */
export async function rowsNow(phone: PhoneDatabase, tables: ReadonlyMap<string, CopiedTable>, touched: readonly TouchedRow[]): Promise<TableRows[]> {
  const found = new Map<string, { table: string; removed: KeyPart[][]; changed: Row[]; added: Row[] }>();
  const places = new Map<Row, number>();
  for (const { table: name, kind, key } of touched) {
    const table = tables.get(name);
    if (table === undefined) continue;
    const entry = found.get(name) ?? { table: name, removed: [], changed: [], added: [] };
    found.set(name, entry);
    if (kind === 'removed') entry.removed.push(key);
    else {
      const { 'row place': place, ...row } = (await phone.getFirstAsync<Row>(`SELECT rowid AS "row place", ${table.columns.map((column) => `"${column.name}"`).join(', ')} FROM "${name}" WHERE ${table.keys.map((each) => `"${each}" = ?`).join(' AND ')}`, ...key))!;
      entry[kind].push(row as Row);
      places.set(row as Row, Number(place));
    }
  }
  // As the real server does: in the order in which they were saved.
  for (const { added } of found.values()) added.sort((one, other) => places.get(one)! - places.get(other)!);
  return [...found.values()];
}

const recordOf = (table: CopiedTable, row: Row): OneRecord | null => {
  const part = PART_OF[table.name];
  if (part !== undefined) return { table: part.table, id: String(row[part.column]) };
  return isRecord(table.name) ? { table: table.name, id: String(row[table.key]) } : null;
};

/** The columns a number waits in, and the tables only the server fills. */
/** The columns with a number that only the server gives. */
export const NUMBERS: Readonly<Record<string, readonly string[]>> = {
  quarry_purchases: ['purchase_number'], quick_text_documents: ['document_number'], fuel_batches: ['batch_number'], bitumen_batches: ['batch_number'],
  stock_batches: ['batch_number'], business_documents: ['draft_number', 'document_number'],
};

export interface Work {
  id: string;
  madeAt: string;
  rows: TableRows[];
  records: OneRecord[];
}

export class MadeUpDevice {
  readonly versions = new Map<string, number>();
  readonly rules: AppRules;
  readonly phone: PhoneDatabase;
  readonly tables: ReadonlyMap<string, CopiedTable>;
  private local: PhoneDatabase | null = null;
  private constructor(rules: AppRules, phone: PhoneDatabase, tables: ReadonlyMap<string, CopiedTable>) {
    this.rules = rules;
    this.phone = phone;
    this.tables = tables;
  }

  static async empty(rules: AppRules): Promise<MadeUpDevice> {
    const phone = openPhoneDatabase();
    await rules.migrateDatabase(phone);
    await phone.execAsync('PRAGMA foreign_keys = OFF');
    const tables = await copiedTables(phone);
    for (const name of tables.keys()) await throughTriggers(phone, name, () => phone.execAsync(`DELETE FROM "${name}"`));
    return new MadeUpDevice(rules, phone, tables);
  }

  static async like(server: MadeUpServer, code: string): Promise<MadeUpDevice> {
    const phone = openPhoneDatabase(await server.copy.phone.serializeAsync());
    await phone.runAsync('UPDATE device_state SET device_code = ?, next_load_sequence = 1', code);
    const device = new MadeUpDevice(server.rules, phone, server.copy.tables);
    for (const [name, version] of server.versions) device.versions.set(name, version);
    return device;
  }

  /** One press of Save, without a connection. The next one goes on from there. */
  async work(action: (does: Do, phone: PhoneDatabase) => Promise<unknown>, madeAt = '2026-10-16T09:00:00.000Z'): Promise<Work> {
    const base = this.local ?? this.phone;
    this.local ??= openPhoneDatabase(await this.phone.serializeAsync());
    const { local } = this;
    const removedFrom = openPhoneDatabase(await base.serializeAsync());
    let work: Work | undefined;
    await local.attempt(
      () => action(calls(this.rules, local), local),
      async (changeset) => {
        const touched = readChangeset(changeset);
        const rows = await rowsNow(local, this.tables, touched);
        const records = new Map<string, OneRecord>();
        for (const { table, removed = [], changed = [], added = [] } of rows) {
          const about = this.tables.get(table)!;
          const gone = await Promise.all(removed.map((key) => removedFrom.getFirstAsync<Row>(`SELECT * FROM "${table}" WHERE ${about.keys.map((each) => `"${each}" = ?`).join(' AND ')}`, ...key)));
          for (const row of [...gone, ...changed, ...added]) {
            const record = row === null ? null : recordOf(about, row);
            if (record !== null) records.set(nameOf(record), record);
          }
        }
        work = { id: randomUUID(), madeAt, rows: waiting(rows), records: [...records.values()] };
      },
    );
    removedFrom.close();
    return work!;
  }

  /** As the app wrote them and in that order, with the numbers it gave by itself. */
  async withOwnNumbers(rows: readonly TableRows[]): Promise<TableRows[]> {
    return Promise.all(
      rows.map(async (each) => {
        const about = this.tables.get(each.table)!;
        const added = await Promise.all((each.added ?? []).map(async (row) => ({ ...(await this.local!.getFirstAsync<Row>(`SELECT rowid AS "row place", ${about.columns.map((column) => `"${column.name}"`).join(', ')} FROM "${each.table}" WHERE ${about.keys.map((key) => `"${key}" = ?`).join(' AND ')}`, ...about.keys.map((key) => row[key])))! })));
        added.sort((one, other) => Number(one['row place']) - Number(other['row place']));
        return { ...each, ...(added.length > 0 && { added: added.map(({ 'row place': _, ...row }) => row as Row) }) };
      }),
    );
  }

  packet(work: Work, others: Partial<Packet> = {}): Packet {
    const records = work.records.flatMap((record): RecordVersion[] => (this.versions.has(nameOf(record)) ? [[record.table, record.id, this.versions.get(nameOf(record))!]] : []));
    return { id: work.id, databaseVersion: this.rules.DATABASE_VERSION, madeAt: work.madeAt, timeZone: ZONE, rows: structuredClone(work.rows), records, answers: null, ...others };
  }

  /** What the server hands out takes the place of everything the device had. */
  async receive(rows: readonly TableRows[], records: readonly RecordVersion[]): Promise<void> {
    this.local?.close();
    this.local = null;
    await this.phone.withTransactionAsync(async () => {
      for (const { table, removed = [], changed = [], added = [] } of rows) {
        const about = this.tables.get(table)!;
        await throughTriggers(this.phone, table, async () => {
          const key = about.keys.map((each) => `"${each}" = ?`).join(' AND ');
          for (const each of removed) await this.phone.runAsync(`DELETE FROM "${table}" WHERE ${key}`, ...each);
          for (const row of changed) await this.phone.runAsync(`DELETE FROM "${table}" WHERE ${key}`, ...about.keys.map((each) => row[each]));
          for (const row of [...changed, ...added]) {
            const columns = Object.keys(row);
            await this.phone.runAsync(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...Object.values(row));
          }
        });
      }
    });
    for (const [table, id, version] of records) this.versions.set(nameOf({ table, id }), version);
  }

  knows(records: readonly RecordVersion[]): void {
    for (const [table, id, version] of records) this.versions.set(nameOf({ table, id }), version);
  }
}

/** Some rows may never change once they are there. The server has already checked that. */
async function throughTriggers(phone: PhoneDatabase, table: string, action: () => Promise<unknown>): Promise<void> {
  const triggers = await phone.getAllAsync<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = ?", table);
  for (const { name } of triggers) await phone.execAsync(`DROP TRIGGER "${name}"`);
  await action();
  for (const { sql } of triggers) await phone.execAsync(sql);
}

/** Before a device sends a number that nobody gave it, it says which record waits for one. */
export function waiting(rows: readonly TableRows[]): TableRows[] {
  const numbers = new Map<string, string>();
  for (const { table, added = [] } of rows) {
    // A load has nothing in the column of its number while it waits, but what speaks of it says for which one.
    for (const row of added) for (const column of table === 'loads' ? ['load_number'] : (NUMBERS[table] ?? [])) if (row[column] !== null) numbers.set(String(row[column]), `${WAITING}${String(row['id'])}`);
  }
  const replaced = (row: Row): Row => {
    const found = { ...row };
    for (const [column, value] of Object.entries(row)) {
      if (typeof value !== 'string') continue;
      for (const [number, token] of numbers) found[column] = String(found[column]).replaceAll(number, token);
    }
    return found;
  };
  return rows
    .filter(({ table }) => table !== 'load_number_issues')
    .map(({ table, removed = [], changed = [], added = [] }) => ({
      table,
      removed,
      changed: changed.map(replaced),
      added: added.map(replaced).map((row) => (table === 'loads' ? { ...row, load_number: null, load_number_series_id: null, load_number_series_name: null } : row)),
    }));
}

export type Answer = { result: 'saved'; rows: TableRows[]; records: RecordVersion[] } | { result: 'refused'; reason: RefusalReason; records: OneRecord[] };

/** The server's copy, and its versions, without PostgreSQL. */
export class MadeUpServer {
  readonly versions = new Map<string, number>();
  /** What was in the settings of the company. */
  readonly settings = new Map<string, string>();
  readonly logos = new Map<string, string>();
  readonly rules: AppRules;
  readonly copy: WorkingCopy;
  private readonly texts = new Map<string, string[]>();
  private constructor(rules: AppRules, copy: WorkingCopy) {
    this.rules = rules;
    this.copy = copy;
  }

  static async start(rules: AppRules, fill: (does: Do, phone: PhoneDatabase) => Promise<unknown>): Promise<MadeUpServer> {
    const phone = openPhoneDatabase();
    await rules.migrateDatabase(phone);
    await phone.execAsync(COMPANY);
    await phone.execAsync('PRAGMA foreign_keys = ON');
    await phone.runAsync("UPDATE device_state SET device_code = 'WEB1'");
    await fill(calls(rules, phone), phone);
    return MadeUpServer.with(rules, phone);
  }

  /** One that has the records of this database. */
  static async with(rules: AppRules, phone: PhoneDatabase): Promise<MadeUpServer> {
    const tables = await copiedTables(phone);
    const server = new MadeUpServer(rules, { phone, tables, revision: '1/0', empty: false, series: new Map(), draftOf: null, logoAt: () => null });
    for (const table of tables.values()) {
      if (!isRecord(table.name)) continue;
      for (const row of await phone.getAllAsync<Row>(`SELECT * FROM "${table.name}"`)) server.raise({ table: table.name, id: String(row[table.key]) }, row);
    }
    return server;
  }

  private raise(record: OneRecord, row: Row | null): RecordVersion {
    const name = nameOf(record);
    const version = (this.versions.get(name) ?? 0) + 1;
    this.versions.set(name, version);
    const texts = this.texts.get(name) ?? [];
    texts[version] = JSON.stringify(row);
    this.texts.set(name, texts);
    return [record.table, record.id, version];
  }

  /** Somebody on the website. */
  website(action: (does: Do) => Promise<unknown>): Promise<{ rows: TableRows[]; records: RecordVersion[] }> {
    return this.save(() => action(calls(this.rules, this.copy.phone)));
  }

  async take(packet: Packet, now = new Date()): Promise<Answer> {
    const before = process.env['TZ'];
    process.env['TZ'] = packet.timeZone;
    try {
      const saved = await this.save(() =>
        applyPacket(this.copy, this.rules, packet, {
          versions: async (records) => new Map(records.flatMap((record) => (this.versions.has(nameOf(record)) ? [[nameOf(record), this.versions.get(nameOf(record))!]] : []))),
          between: async (record, version) => ({ then: this.texts.get(nameOf(record))?.[version] ?? null, now: this.texts.get(nameOf(record))?.at(-1) ?? null }),
          setting: async (name) => this.settings.get(name) ?? null,
          logoAddress: async (fingerprint) => this.logos.get(fingerprint) ?? null,
        }, now),
      );
      return { result: 'saved', ...saved };
    } catch (cause) {
      if (!(cause instanceof Refused)) throw cause;
      return { result: 'refused', reason: cause.reason, records: [...cause.records] };
    } finally {
      if (before === undefined) delete process.env['TZ'];
      else process.env['TZ'] = before;
    }
  }

  private async save(action: () => Promise<unknown>): Promise<{ rows: TableRows[]; records: RecordVersion[] }> {
    const { phone, tables } = this.copy;
    let rows: TableRows[] = [];
    const different = new Map<string, OneRecord>();
    await phone.attempt(action, async (changeset) => {
      await phone.execAsync('DELETE FROM sync_outbox');
      rows = await rowsNow(phone, tables, readChangeset(changeset));
      for (const { table, removed = [], changed = [], added = [] } of rows) {
        const about = tables.get(table)!;
        const found = [...changed, ...added].map((row) => recordOf(about, row));
        if (isRecord(table)) found.push(...removed.map((key) => ({ table, id: String(key[about.keys.indexOf(about.key)]) })));
        for (const record of found) if (record !== null) different.set(nameOf(record), record);
      }
    });
    const records: RecordVersion[] = [];
    for (const record of different.values()) {
      const about = tables.get(record.table)!;
      records.push(this.raise(record, await phone.getFirstAsync<Row>(`SELECT * FROM "${record.table}" WHERE "${about.key}" = ?`, record.id)));
    }
    return { rows, records };
  }

  close(): void {
    this.copy.phone.close();
  }
}

/** Every row of every table, to compare two databases. */
export async function everything(phone: PhoneDatabase, tables: ReadonlyMap<string, CopiedTable>, except: readonly string[] = []): Promise<Record<string, unknown[]>> {
  const found: Record<string, unknown[]> = {};
  for (const table of tables.values()) {
    if (except.includes(table.name)) continue;
    const rows = await phone.getAllAsync(`SELECT ${table.columns.map((column) => `"${column.name}"`).join(', ')} FROM "${table.name}" ORDER BY ${table.keys.map((key) => `"${key}"`).join(', ')}`);
    if (rows.length > 0) found[table.name] = rows;
  }
  return found;
}

/** A small made-up company: a customer with a project, people, trucks, and things to sell and buy. */
export const COMPANY = `
  INSERT INTO company_settings (id, company_name, updated_at) VALUES ('company', 'Made-up Company', '${SEED}');
  INSERT OR REPLACE INTO tax_settings (id, vat_rate_basis_points, updated_at) VALUES ('tax', 0, '${SEED}');
  INSERT INTO customers (id, customer_type, name, is_own_company, is_active, created_at, updated_at) VALUES ('customer', 'company', 'Road Co', 0, 1, '${SEED}', '${SEED}');
  INSERT INTO projects (id, customer_id, name, location, status, start_date, created_at, updated_at, is_archived) VALUES ('road', 'customer', 'Mountain Road', 'Aley', 'active', '2026-08-01', '${SEED}', '${SEED}', 0);
  INSERT INTO suppliers (id, name, is_active, created_at, updated_at) VALUES ('quarry', 'Made-up Quarry', 1, '${SEED}', '${SEED}'), ('oil', 'Made-up Fuel', 1, '${SEED}', '${SEED}');
  INSERT INTO driver_profiles (id, name, is_active, created_at, updated_at) VALUES ('omar', 'Omar', 1, '${SEED}', '${SEED}');
  INSERT INTO truck_profiles (id, plate, is_active, created_at, updated_at) VALUES ('mixer', 'L 204118', 1, '${SEED}', '${SEED}');
  INSERT INTO machine_profiles (id, name, is_active, created_at, updated_at) VALUES ('excavator', 'Excavator', 1, '${SEED}', '${SEED}');
  INSERT INTO categories (id, name, created_at, updated_at) VALUES ('produced', 'Produced', '${SEED}', '${SEED}');
  INSERT INTO load_number_series (id, prefix, prefix_key, display_name, is_default, is_active, created_at, updated_at) VALUES ('series_asp', 'ASP', 'ASP', 'Asphalt', 0, 1, '${SEED}', '${SEED}');
  INSERT INTO catalog_items (id, category_id, name, default_unit_id, loads_enabled, is_active, load_number_series_id, created_at, updated_at) VALUES
    ('asphalt', 'produced', 'Asphalt Mix', 'unit_ton', 1, 1, 'series_asp', '${SEED}', '${SEED}'),
    ('concrete', 'produced', 'Ready-mix C30', 'unit_m3', 1, 1, NULL, '${SEED}', '${SEED}');
  INSERT INTO catalog_items (id, category_id, name, default_unit_id, quarry_enabled, is_active, created_at, updated_at) VALUES
    ('gravel', 'produced', 'Gravel', 'unit_m3', 1, 1, '${SEED}', '${SEED}'),
    ('cement', 'produced', 'Cement', 'unit_kg', 1, 1, '${SEED}', '${SEED}');
`;

export const LOAD = {
  vat: { mode: 'none', ratePercent: '' }, recordDate: '2026-10-16', customerId: 'customer', projectId: '', destinationAddress: 'Beirut site', itemId: 'concrete', driverId: 'omar', truckId: 'mixer',
  driverName: 'Omar', truckPlate: 'L 204118', quantityMethod: 'direct', requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', conversionId: '', directQuantity: '10', directUnitId: 'unit_m3',
  unitPriceUsd: '80', notes: '', driverSignaturePaths: [],
};
export const DELIVERY = {
  recordDate: '2026-10-16', supplierId: 'quarry', itemId: 'gravel', projectId: '', unitId: 'unit_m3', quantityCubicMetres: '12.5', deliveryMethod: 'supplier', driverId: '', truckId: '',
  supplierTruckPlate: 'B 100', supplierTicketNumber: 'T-1', priceBasis: 'per_unit', unitPriceUsd: '10', vatMode: 'none', customVatRatePercent: '', vatInclusive: false, notes: '', photos: [],
};
export const FUEL_DELIVERY = { recordDate: '2026-10-02', supplierId: 'oil', litres: '500', ticketNumber: 'F-1', pricePerLitreUsd: '1.10', updateCurrentPrice: false, notes: '' };
export const FILL = {
  recordDate: '2026-10-16', fuelType: 'diesel', litres: '60', equipmentType: 'machine', equipmentId: 'excavator', destinationType: 'project', projectId: 'road', companySiteId: '', odometerReading: '',
  pricePerLitreUsd: '', priceOverrideReason: '', notes: '',
};
export const STOCK_BATCH = { itemId: 'cement', unitId: '', recordDate: '2026-10-03', supplierId: 'quarry', invoiceNumber: '', quantity: '1000', priceBasis: 'per_unit', price: '', vat: { mode: 'none', ratePercent: '' }, notes: '' };
