import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { seriesOf, type Series } from '../../src/central/numbers.ts';
import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { emptyPhoneDatabase, freshAppRules, readPhoneTables, smallestRow, type PhoneTable, type Row } from '../helpers/phone-schema.ts';

/** Where the server starts to count: never below a number that was already given (DEC-718). Made-up records. */

let rules: AppRules;
let tables: Map<string, PhoneTable>;
let phone: PhoneDatabase | undefined;

beforeAll(async () => {
  rules = await freshAppRules();
  const empty = await emptyPhoneDatabase(rules);
  tables = new Map((await readPhoneTables(empty)).map((table) => [table.name, table]));
  empty.close();
}, 60_000);
afterEach(() => phone?.close());

async function given(...records: Array<[table: string, row: Row]>): Promise<Record<string, number>> {
  phone = await emptyPhoneDatabase(rules);
  await phone.execAsync('PRAGMA foreign_keys = OFF');
  for (const [n, [name, row]] of records.entries()) {
    const table = tables.get(name)!;
    const whole = { ...smallestRow(table), ...(table.columns[0]!.name === 'id' ? { id: `made-up-${n}` } : {}), ...row };
    await phone.runAsync(`INSERT INTO "${name}" (${Object.keys(whole).join()}) VALUES (${Object.keys(whole).map(() => '?').join()})`, ...Object.values(whole));
  }
  return shown(await seriesOf(phone));
}

const shown = (series: Series[]) => Object.fromEntries(series.map(({ kind, prefix, year, next }) => [`${kind} ${prefix} ${year}`, next]));

const load = (number: string, prefix = 'ASP', sequence = 1, year = 2026): [string, Row] => ['load_number_issues', { load_number: number, load_id: `load of ${number}`, prefix, sequence, year }];
const document = (number: string | null, draft: string): [string, Row] => ['business_documents', { document_number: number, draft_number: draft }];
const supplierLoad = (number: string): [string, Row] => ['quarry_purchases', { purchase_number: number }];

describe('the start of each number series', () => {
  it('is nothing for a phone without records: a series begins with its first number', async () => {
    expect(await given()).toEqual({});
  });

  it('is the counter of the phone, for every kind, prefix and year', async () => {
    phone = await emptyPhoneDatabase(rules);
    await phone.execAsync(`
      INSERT INTO load_number_counters VALUES ('ASP', 0, 7), ('ASP', 2026, 3), ('CONC', 0, 2);
      INSERT INTO business_document_counters VALUES ('INV', 2026, 5), ('INV', 2027, 2), ('DRAFT', 0, 9);
      INSERT INTO fuel_batch_counters VALUES (2026, 4);
      INSERT INTO bitumen_batch_counters VALUES (2026, 6);
      UPDATE device_state SET next_quarry_sequence = 57, next_quick_text_sequence = 12`);
    expect(shown(await seriesOf(phone))).toEqual({
      'company_load ASP 0': 7,
      'company_load ASP 2026': 3,
      'company_load CONC 0': 2,
      'document INV 2026': 5,
      'document INV 2027': 2,
      'document_draft DRAFT 0': 9,
      'diesel_batch DSL 2026': 4,
      'bitumen_batch BIT 2026': 6,
      'supplier_load SUP 0': 57,
      'quick_text QT 0': 12,
    });
  });

  it('is one past the highest number found, when a counter is behind', async () => {
    expect(
      await given(
        ['load_number_counters', { prefix_key: 'ASP', year: 0, next_number: 2 }],
        load('ASP-00041', 'ASP', 41),
        ['fuel_batches', { batch_number: 'DSL-2026-00008', year: 2026, sequence: 8 }],
        ['bitumen_batches', { batch_number: 'BIT-2025-00003', year: 2025, sequence: 3 }],
        document(null, 'DRAFT-12'),
        ['quick_text_documents', { document_number: 'QT-20260901-AB12-00031' }],
      ),
    ).toEqual({
      'company_load ASP 0': 42,
      'diesel_batch DSL 2026': 9,
      'bitumen_batch BIT 2025': 4,
      'document_draft DRAFT 0': 13,
      'quick_text QT 0': 32,
    });
  });

  it('continues after all loads of a series that only has the older yearly numbers, as the phone does', async () => {
    expect(await given(load('ASP-2025-001', 'ASP', 1, 2025), load('ASP-2025-002', 'ASP', 2, 2025), load('ASP-2026-001'))).toEqual({ 'company_load ASP 0': 4 });
  });

  it('takes the highest supplier load of all phones, in the old form and in the new one', async () => {
    expect(await given(supplierLoad('SUP-20260819-AB12-00056'), supplierLoad('SUP-20260820-ZZ99-00061'), supplierLoad('SUP-00058'))).toEqual({ 'supplier_load SUP 0': 62 });
  });

  it('counts an invoice number typed by hand in the form of the series, and leaves other forms alone', async () => {
    const own = await given(document('inv-2026-019', 'DRAFT-1'), document('PAPER-2026-500', 'DRAFT-2'), document('INV 77', 'DRAFT-3'), document('INV-2026-99999999999999999999', 'DRAFT-4'));
    expect(own).toEqual({ 'document INV 2026': 20, 'document_draft DRAFT 0': 5 });
  });
});
