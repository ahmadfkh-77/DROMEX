import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadAppRules, type AppRules } from '../../src/central/app-rules.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../../src/central/phone-database.ts';
import { HOLDS_FRACTIONS } from '../../src/central/tables.ts';
import { buildAppRules } from '../../tools/build-app-rules.ts';

/**
 * The phone's database as the app's own migrations make it, read back from
 * SQLite itself. Built from the source each time, so the tests never compare the
 * server with an old copy.
 */

/** The app's rules, built now. */
export async function freshAppRules(): Promise<AppRules> {
  const folder = await mkdtemp(join(tmpdir(), 'dromex-phone-schema-'));
  try {
    const file = join(folder, 'app-rules.mjs');
    await buildAppRules(file);
    return await loadAppRules(pathToFileURL(file));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function emptyPhoneDatabase(rules: AppRules): Promise<PhoneDatabase> {
  const db = openPhoneDatabase();
  await rules.migrateDatabase(db);
  await db.execAsync('PRAGMA foreign_keys = OFF');
  return db;
}

export interface PhoneColumn {
  name: string;
  /** TEXT, INTEGER or REAL. */
  type: string;
  required: boolean;
  /** As written in SQL. */
  default: string | null;
  /** The place in the primary key, from 1; 0 for none. */
  key: number;
}

export interface PhoneTable {
  name: string;
  sql: string;
  columns: PhoneColumn[];
  links: { column: string; table: string; target: string; onDelete: string }[];
  uniques: { columns: string[]; where: string | null }[];
}

export async function readPhoneTables(db: PhoneDatabase): Promise<PhoneTable[]> {
  const tables: PhoneTable[] = [];
  const found = await db.getAllAsync<{ name: string; sql: string }>(
    `SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`,
  );
  for (const { name, sql } of found) {
    const columns = await db.getAllAsync<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(`PRAGMA table_info("${name}")`);
    const links = await db.getAllAsync<{ id: number; seq: number; from: string; table: string; to: string; on_delete: string }>(`PRAGMA foreign_key_list("${name}")`);
    if (links.some((link) => link.seq > 0)) throw new Error(`${name} has a link over several columns, which these tests do not know.`);

    const uniques: PhoneTable['uniques'] = [];
    const indexes = await db.getAllAsync<{ name: string; unique: number; origin: string; partial: number }>(`PRAGMA index_list("${name}")`);
    for (const index of indexes.filter((each) => each.unique === 1 && each.origin !== 'pk')) {
      const parts = await db.getAllAsync<{ name: string; coll: string; key: number }>(`PRAGMA index_xinfo("${index.name}")`);
      const written = await db.getFirstAsync<{ sql: string | null }>(`SELECT sql FROM sqlite_schema WHERE name = ?`, index.name);
      uniques.push({
        columns: parts.filter((part) => part.key === 1).map((part) => (part.coll === 'NOCASE' ? `${part.name} (capitals alike)` : part.name)),
        where: index.partial === 1 ? sameWords(/ WHERE ([\s\S]*)$/.exec(written!.sql!)![1]!) : null,
      });
    }
    tables.push({
      name,
      sql,
      columns: columns.map((column) => ({ name: column.name, type: column.type, required: column.notnull === 1 || column.pk > 0, default: column.dflt_value, key: column.pk })),
      links: links.map((link) => ({ column: link.from, table: link.table, target: link.to, onDelete: link.on_delete })),
      uniques,
    });
  }
  return tables;
}

/** The same condition as SQLite and PostgreSQL each write it. */
export function sameWords(condition: string): string {
  return condition.replace(/::\w+|[()]/g, '').replace(/\s+/g, ' ').trim();
}

export type Format = 'day' | 'moment' | 'clock' | 'json' | null;

/** The phone keeps dates, times and lists as text. The name of the column says which. */
export function formatOf(column: PhoneColumn): Format {
  if (column.type !== 'TEXT' || column.name === 'belongs_to') return null;
  if (column.name.endsWith('_json')) return 'json';
  if (column.name.endsWith('_at')) return 'moment';
  if (/_time$/.test(column.name)) return 'clock';
  if (/_(on|date|from|to)$/.test(column.name)) return 'day';
  return null;
}

/** What PostgreSQL must use to hold every value of this column without changing it. */
export function serverType(table: string, column: PhoneColumn): string {
  if (HOLDS_FRACTIONS.has(`${table}.${column.name}`) || column.type === 'REAL') return 'double precision';
  if (column.type === 'TEXT') return 'text';
  return /_(cents|kg)$|^id$/.test(column.name) ? 'bigint' : 'integer';
}

const EXAMPLE = { day: '2026-01-05', moment: '2026-01-05T08:00:00.000Z', clock: '07:30', json: '[]' } as const;

export type Row = Record<string, string | number | null>;

/** The values of columns that depend on each other, where the first allowed value of each is not enough. */
const TOGETHER: Record<string, Row> = {
  account_payments: { customer_id: 'c' },
  business_document_records: { load_id: 'l', record_key: 'company_load:l' },
  business_documents: { customer_id: 'c' },
  catalog_items: { loads_enabled: 1 },
  construction_lifts: { foundation_id: 'f' },
  fuel_batches: { delivery_movement_id: 'm' },
  load_number_series: { prefix: 'ASP' },
  loads: { empty_weight_kg: 1, full_weight_kg: 2, net_weight_kg: 1 },
  opening_balances: { customer_id: 'c' },
  party_billing_contacts: { customer_id: 'c' },
  payment_entries: { load_id: 'l' },
  waste_counter_presets: { project_id: 'p' },
  waste_dumps: { project_id: 'p' },
};

const MATERIAL: Row = { material_type: 'stone', quantity: 1, quantity_unit: 'm3' };
const CURED: Row = { status: 'cured', constructed_on: '2026-01-05', curing_started_on: '2026-01-05', cured_on: '2026-01-05' };

/** Other rows the phone accepts, for rules that only matter when several columns are filled in. */
const ALSO: Record<string, Row[]> = {
  contract_item_site_entries: [{ amount: -1, note: 'x' }],
  contract_whole_targets: [{ total_mode: 'set', set_quantity: 1 }, { status: 'complete', completed_on: '2026-01-05' }],
  construction_lifts: [
    { status: 'stone_placed', stone_actual_quantity_m3: 1 },
    { status: 'completed', stone_actual_quantity_m3: 1, concrete_actual_ready_mix_m3: 1 },
  ],
  foundations: [MATERIAL, CURED],
  fuel_batches: [{ kind: 'opening', opening_basis: 'dip', delivery_movement_id: null }],
  wall_bases: [CURED],
  wall_consumptions: [
    { material_type: 'stone', area_length_m: 3, area_height_m: 1, area_deduction_m2: 1, area_gross_m2: 3, area_net_m2: 2 },
    { material_type: 'stone', volume_length_m: 3, volume_height_m: 1, volume_bottom_thickness_m: 1, volume_top_thickness_m: 1, volume_deduction_m3: 1, volume_gross_m3: 3, volume_net_m3: 2 },
  ],
};

/** The words a value rule compares this column with. */
export function wordsFor(table: PhoneTable, column: string): string[] {
  const rules = checksOf(table).filter((rule) => new RegExp(`\\b${column}\\b`).test(rule));
  const near = new RegExp(`\\b${column}\\b\\s*(?:=|<>|IN \\()\\s*((?:'[^']*'[,\\s]*)+)`, 'g');
  return [...new Set(rules.flatMap((rule) => [...rule.matchAll(near)].flatMap((match) => [...match[1]!.matchAll(/'([^']*)'/g)].map((word) => word[1]!))))];
}

/** The text of every CHECK of the table. */
export function checksOf(table: PhoneTable): string[] {
  const sql = table.sql.replace(/--.*$/gm, '');
  const checks: string[] = [];
  for (const start of sql.matchAll(/\bCHECK\s*\(/g)) {
    let depth = 0;
    const from = start.index + start[0].length - 1;
    for (let at = from; at < sql.length; at += 1) {
      if (sql[at] === '(') depth += 1;
      if (sql[at] === ')') depth -= 1;
      if (depth === 0) {
        checks.push(sql.slice(from + 1, at));
        break;
      }
    }
  }
  return checks;
}

/** One small made-up row the phone accepts: what may be empty is empty. */
export function smallestRow(table: PhoneTable): Row {
  const row: Row = {};
  for (const column of table.columns) {
    const format = formatOf(column);
    if (!column.required) row[column.name] = null;
    else if (format) row[column.name] = EXAMPLE[format];
    else if (column.type === 'TEXT') row[column.name] = wordsFor(table, column.name)[0] ?? 'x';
    else row[column.name] = 1;
  }
  return { ...row, ...TOGETHER[table.name] };
}

/** The smallest row, and other small ones where one is not enough to reach every value rule. */
export function acceptedRows(table: PhoneTable): Row[] {
  const smallest = smallestRow(table);
  return [smallest, ...(ALSO[table.name] ?? []).map((row) => ({ ...smallest, ...row }))];
}
