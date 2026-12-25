import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { giveNumber, passDocumentNumber, startSeries, type NumberFor } from '../../src/central/numbers.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { freshAppRules } from '../helpers/phone-schema.ts';

/**
 * Numbers are given by the server in the same transaction as the record
 * (DEC-567, DEC-718 step 6): never twice, and no hole when a save fails. All of
 * it with the limited key of the running server.
 */

let rules: AppRules;
let ready: EphemeralDatabase;
let database: EphemeralDatabase;
let master: Pool;
let server: Pool;

beforeAll(async () => {
  rules = await freshAppRules();
  ready = await createEphemeralDatabase();
  const pool = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(pool);
  await pool.end();
});
afterAll(() => ready?.drop());

beforeEach(async () => {
  database = await createEphemeralDatabase(ready);
  master = new Pool({ connectionString: database.uri });
  server = new Pool({ connectionString: database.serverUri, max: 20 });
});
afterEach(async () => {
  await server.end();
  await master.end();
  await database.drop();
});

/** One save: everything in it, or nothing. */
async function save<Result>(work: (client: PoolClient) => Promise<Result>): Promise<Result> {
  const client = await server.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (cause) {
    await client.query('ROLLBACK');
    throw cause;
  } finally {
    client.release();
  }
}

const INVOICE = { kind: 'document', prefix: 'INV', year: 2026 } as const;
const numberFor = (series: Omit<NumberFor, 'recordId'>, recordId: string) => save((client) => giveNumber(client, rules, { ...series, recordId }));
const given = async (kind: string) => (await master.query<{ full_number: string }>('SELECT full_number FROM dromex_number_issue WHERE kind = $1 ORDER BY year, number', [kind])).rows.map((row) => row.full_number);
const upTo = (count: number, printed: (n: number) => string) => Array.from({ length: count }, (_each, i) => printed(i + 1));

describe('a number from the server', () => {
  it('is different for 50 at the same moment, without a hole', async () => {
    const numbers = await Promise.all(Array.from({ length: 50 }, (_each, i) => numberFor(INVOICE, `invoice-${i}`)));
    const expected = upTo(50, (n) => `INV-2026-${String(n).padStart(3, '0')}`);
    expect([...numbers].sort()).toEqual(expected);
    expect(await given('document')).toEqual(expected);
  });

  it('leaves no hole when saves fail between the others', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_each, i) =>
        save(async (client) => {
          const number = await giveNumber(client, rules, { ...INVOICE, recordId: `invoice-${i}` });
          if (i % 3 === 0) throw new Error('This save fails.');
          // A mistake the database notices, after the number was taken.
          if (i % 7 === 0) await client.query(`INSERT INTO business.customers (id) VALUES ('incomplete')`);
          return number;
        }),
      ),
    );
    const numbers = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
    expect(numbers.length).toBe(28);
    expect([...numbers].sort()).toEqual(upTo(28, (n) => `INV-2026-${String(n).padStart(3, '0')}`));
    expect(await numberFor(INVOICE, 'the next one')).toBe('INV-2026-029');
  });

  it('goes on where the phone was, in the form of each kind', async () => {
    const at = '2026-12-01T08:00:00.000Z';
    await master.query(`
      INSERT INTO business.categories (id, name, created_at, updated_at) VALUES ('category', 'Made-up', '${at}', '${at}');
      INSERT INTO business.catalog_items (id, category_id, name, quarry_enabled, created_at, updated_at) VALUES ('cement', 'category', 'Cement', 1, '${at}', '${at}');
      INSERT INTO business.stock_items (item_id, item_name, unit_symbol, unit_name, prefix, next_number, is_active, created_at, updated_at) VALUES ('cement', 'Cement', 't', 'ton', 'CEM', 14, 1, '${at}', '${at}')`);
    const client = await master.connect();
    await startSeries(client, [
      { kind: 'company_load', prefix: 'ASP', year: 0, next: 7 },
      { ...INVOICE, next: 5 },
      { kind: 'document_draft', prefix: 'DRAFT', year: 0, next: 9 },
      { kind: 'diesel_batch', prefix: 'DSL', year: 2026, next: 4 },
      { kind: 'bitumen_batch', prefix: 'BIT', year: 2026, next: 6 },
      { kind: 'stock_batch', prefix: 'CEM', year: 0, next: 14 },
      { kind: 'supplier_load', prefix: 'SUP', year: 0, next: 57 },
      { kind: 'quick_text', prefix: 'QT', year: 0, next: 99_999 },
    ]);
    client.release();

    const next = async (kind: NumberFor['kind'], prefix: string, year = 0) => [await numberFor({ kind, prefix, year }, 'one'), await numberFor({ kind, prefix, year }, 'two')];
    expect(await next('company_load', 'ASP')).toEqual(['ASP-00007', 'ASP-00008']);
    expect(await next('document', 'INV', 2026)).toEqual(['INV-2026-005', 'INV-2026-006']);
    expect(await next('document_draft', 'DRAFT')).toEqual(['DRAFT-9', 'DRAFT-10']);
    expect(await next('diesel_batch', 'DSL', 2026)).toEqual(['DSL-2026-00004', 'DSL-2026-00005']);
    expect(await next('bitumen_batch', 'BIT', 2026)).toEqual(['BIT-2026-00006', 'BIT-2026-00007']);
    expect(await next('stock_batch', 'CEM')).toEqual(['CEM-0014', 'CEM-0015']);
    expect(await next('supplier_load', 'SUP')).toEqual(['SUP-00057', 'SUP-00058']);
    expect(await next('quick_text', 'QT')).toEqual(['QT-99999', 'QT-100000']);

    // The counter of a stock item is a value of the item too.
    expect((await master.query(`SELECT next_number::int FROM business.stock_items`)).rows).toEqual([{ next_number: 16 }]);
  });

  it('starts again in a new year, and the old year goes on', async () => {
    expect(await numberFor(INVOICE, 'a')).toBe('INV-2026-001');
    expect(await numberFor(INVOICE, 'b')).toBe('INV-2026-002');
    expect(await numberFor({ ...INVOICE, year: 2027 }, 'c')).toBe('INV-2027-001');
    expect(await numberFor(INVOICE, 'dated in the old year')).toBe('INV-2026-003');
    expect(await given('document')).toEqual(['INV-2026-001', 'INV-2026-002', 'INV-2026-003', 'INV-2027-001']);
  });

  it('is given to a record once, and never to another', async () => {
    await numberFor(INVOICE, 'a');
    await expect(numberFor(INVOICE, 'a')).rejects.toMatchObject({ constraint: 'dromex_number_issue_one_per_record' });
    expect(await numberFor(INVOICE, 'b')).toBe('INV-2026-002');
    await expect(server.query(`DELETE FROM dromex_number_issue`)).rejects.toThrow('permission denied');
    await expect(server.query(`UPDATE dromex_number_series SET next_number = 1`)).rejects.toThrow('the next number only goes up');
  });

  it('is refused outside a transaction, where a failed save would leave a hole', async () => {
    const client = await server.connect();
    try {
      await expect(giveNumber(client, rules, { ...INVOICE, recordId: 'a' })).rejects.toMatchObject({ code: '25P01' });
    } finally {
      client.release();
    }
    expect(await given('document')).toEqual([]);
    expect(await numberFor(INVOICE, 'b')).toBe('INV-2026-001');
  });
});

describe('an invoice number typed by hand', () => {
  const issued = (id: string, number: string) =>
    master.query(
      `INSERT INTO business.business_documents (id, kind, party_type, supplier_id, customer_id, party_name, status, draft_number, document_number, selection_method, status_history_json, created_at, updated_at)
       VALUES ($1, 'customer_invoice', 'customer', NULL, 'customer', 'Made-up', 'Issued', $1, $2, 'manual', '[]', '2026-12-01T08:00:00.000Z', '2026-12-01T08:00:00.000Z')`,
      [id, number],
    );

  it('in the form of the series moves it on, never back', async () => {
    await save((client) => passDocumentNumber(client, 'INV', 'inv-2026-019'));
    expect(await numberFor(INVOICE, 'a')).toBe('INV-2026-020');
    await save((client) => passDocumentNumber(client, 'INV', 'INV-2026-003'));
    await save((client) => passDocumentNumber(client, 'INV', 'PAPER 77'));
    expect(await numberFor(INVOICE, 'b')).toBe('INV-2026-021');
  });

  it('that is already on a document is left out', async () => {
    await master.query(`INSERT INTO business.customers (id, customer_type, name, is_active, created_at, updated_at) VALUES ('customer', 'company', 'Made-up', 1, '2026-12-01T08:00:00.000Z', '2026-12-01T08:00:00.000Z')`);
    await issued('by hand', 'inv-2026-002');
    expect(await numberFor(INVOICE, 'a')).toBe('INV-2026-001');
    expect(await numberFor(INVOICE, 'b')).toBe('INV-2026-003');
  });
});
