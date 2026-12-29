import type { ClientBase } from 'pg';

import type { AppRules } from './app-rules.ts';
import type { PhoneDatabase } from './phone-database.ts';

/**
 * The numbers of loads, invoices, batches and so on (DEC-567, DEC-718). The
 * phone counts in four counter tables, in two columns of `device_state` and in
 * its stock items; the server counts in `dromex_number_series`.
 */

export type SeriesKind = 'company_load' | 'document' | 'document_draft' | 'diesel_batch' | 'bitumen_batch' | 'stock_batch' | 'supplier_load' | 'quick_text';

export interface Series {
  kind: SeriesKind;
  prefix: string;
  /** 0 for a series that never starts again. */
  year: number;
  /** The number the next record gets. */
  next: number;
}

/** INV-2026-007, also as typed by hand. */
const DOCUMENT = /^([A-Z]+)-([2-9]\d{3})-(\d{1,12})$/i;

/** The phone keeps the numbers of drafts next to those of the documents, under this prefix. */
const DRAFT = 'DRAFT';

/**
 * Where each series goes on: the counter of the phone, or one past the highest
 * number that was given if that is more.
 */
export async function seriesOf(phone: PhoneDatabase): Promise<Series[]> {
  const found = new Map<string, Series>();
  const atLeast = (kind: SeriesKind, prefix: string, year: number, next: number) => {
    const key = `${kind} ${prefix} ${year}`;
    if (next > (found.get(key)?.next ?? 0)) found.set(key, { kind, prefix, year, next });
  };
  /** Every number of a column, taken apart. One in another form, typed by hand, belongs to no series. */
  const numbers = async (sql: string, form: RegExp, use: (...parts: string[]) => void) => {
    for (const { number } of await phone.getAllAsync<{ number: string }>(sql)) {
      const parts = form.exec(number);
      if (parts !== null) use(...parts.slice(1));
    }
  };

  // Company loads: ASP-00007. Series of builds 23 to 25 counted by year (ASP-2026-007); one that
  // has no lifetime counter yet goes on after all of its loads, as on the phone (DEC-504).
  for (const row of await phone.getAllAsync<{ prefix_key: string; year: number; next_number: number }>('SELECT * FROM load_number_counters')) {
    atLeast('company_load', row.prefix_key, row.year, row.next_number);
  }
  for (const row of await phone.getAllAsync<{ prefix: string; loads: number }>('SELECT prefix, count(*) AS loads FROM load_number_issues GROUP BY prefix')) {
    if (!found.has(`company_load ${row.prefix} 0`)) atLeast('company_load', row.prefix, 0, row.loads + 1);
  }
  await numbers('SELECT load_number AS number FROM load_number_issues UNION SELECT load_number FROM loads WHERE load_number IS NOT NULL', /^([A-Z]+)-(\d{5,12})$/, (prefix, n) =>
    atLeast('company_load', prefix!, 0, Number(n) + 1),
  );

  // Invoices, bills and statements: INV-2026-007. A number typed by hand in that form counts too.
  const prefixes = new Set<string>();
  for (const row of await phone.getAllAsync<Record<string, string>>(
    'SELECT customer_invoice_prefix, customer_statement_prefix, supplier_bill_prefix, supplier_statement_prefix FROM business_document_settings',
  )) {
    for (const prefix of Object.values(row)) prefixes.add(prefix);
  }
  for (const row of await phone.getAllAsync<{ prefix_key: string; year: number; next_number: number }>('SELECT * FROM business_document_counters')) {
    prefixes.add(row.prefix_key);
    atLeast(row.prefix_key === DRAFT ? 'document_draft' : 'document', row.prefix_key, row.year, row.next_number);
  }
  await numbers('SELECT document_number AS number FROM business_documents WHERE document_number IS NOT NULL', DOCUMENT, (prefix, year, n) => {
    if (prefixes.has(prefix!.toUpperCase())) atLeast('document', prefix!.toUpperCase(), Number(year), Number(n) + 1);
  });
  await numbers('SELECT draft_number AS number FROM business_documents', /^DRAFT-(\d{1,12})$/, (n) => atLeast('document_draft', DRAFT, 0, Number(n) + 1));

  // Batches keep their number apart from its printed form.
  for (const [kind, prefix, counters, batches] of [
    ['diesel_batch', 'DSL', 'fuel_batch_counters', 'fuel_batches'],
    ['bitumen_batch', 'BIT', 'bitumen_batch_counters', 'bitumen_batches'],
  ] as const) {
    for (const row of await phone.getAllAsync<{ year: number; next: number }>(`SELECT year, next_number AS next FROM ${counters} UNION ALL SELECT year, max(sequence) + 1 FROM ${batches} GROUP BY year`)) {
      atLeast(kind, prefix, row.year, row.next);
    }
  }
  for (const row of await phone.getAllAsync<{ prefix: string; next: number }>(
    'SELECT prefix, max(next_number, COALESCE((SELECT max(sequence) + 1 FROM stock_batches b WHERE b.item_id = i.item_id), 1)) AS next FROM stock_items i',
  )) {
    atLeast('stock_batch', row.prefix, 0, row.next);
  }

  // SUP-20260819-AB12-00056 on the phone, with the code of the phone in it; SUP-00057 from the server.
  const device = (await phone.getFirstAsync<{ loads: number; texts: number }>('SELECT next_quarry_sequence AS loads, next_quick_text_sequence AS texts FROM device_state'))!;
  if (device.loads > 1) atLeast('supplier_load', 'SUP', 0, device.loads);
  if (device.texts > 1) atLeast('quick_text', 'QT', 0, device.texts);
  await numbers('SELECT purchase_number AS number FROM quarry_purchases', /^SUP-(?:\d{8}-\w+-)?(\d{5,12})$/, (n) => atLeast('supplier_load', 'SUP', 0, Number(n) + 1));
  await numbers('SELECT document_number AS number FROM quick_text_documents', /^QT-(?:\d{8}-\w+-)?(\d{5,12})$/, (n) => atLeast('quick_text', 'QT', 0, Number(n) + 1));

  return [...found.values()];
}

/** The series of an empty server, as the phone left them. */
export async function startSeries(client: ClientBase, series: readonly Series[]): Promise<void> {
  await client.query('INSERT INTO dromex_number_series (kind, prefix, year, next_number) SELECT * FROM unnest($1::text[], $2::text[], $3::int[], $4::bigint[])', [
    series.map((each) => each.kind),
    series.map((each) => each.prefix),
    series.map((each) => each.year),
    series.map((each) => each.next),
  ]);
}

/** As the app prints it. The two that carried the code of a phone no longer do (DEC-718). */
const PRINTED: Record<SeriesKind, (rules: AppRules, prefix: string, year: number, number: number) => string> = {
  company_load: (rules, prefix, _year, number) => rules.formatSeriesNumber(prefix, number),
  document: (rules, prefix, year, number) => rules.formatDocumentNumber(prefix, year, number),
  document_draft: (_rules, prefix, _year, number) => `${prefix}-${number}`,
  diesel_batch: (rules, _prefix, year, number) => rules.formatBatchNumber(year, number),
  bitumen_batch: (rules, _prefix, year, number) => rules.formatBitumenBatchNumber(year, number),
  stock_batch: (rules, prefix, _year, number) => rules.formatStockBatchNumber(prefix, number),
  supplier_load: (rules, prefix, _year, number) => rules.formatSeriesNumber(prefix, number),
  quick_text: (rules, prefix, _year, number) => rules.formatSeriesNumber(prefix, number),
};

export interface NumberFor {
  kind: SeriesKind;
  prefix: string;
  /** 0 for a series that never starts again. */
  year: number;
  recordId: string;
}

/**
 * Gives a record its number, in the transaction that saves the record: both are
 * kept, or neither. Everybody else who wants a number of this series waits
 * until that transaction is over, so there is no hole and no number twice.
 */
export async function giveNumber(client: ClientBase, rules: AppRules, { kind, prefix, year, recordId }: NumberFor): Promise<string> {
  // PostgreSQL refuses this outside a transaction, where a failed save would leave a hole.
  await client.query('SAVEPOINT dromex_number');
  await client.query('RELEASE SAVEPOINT dromex_number');
  for (;;) {
    const { rows } = await client.query<{ number: string }>(
      `INSERT INTO dromex_number_series AS series (kind, prefix, year, next_number) VALUES ($1, $2, $3, 2)
       ON CONFLICT (kind, prefix, year) DO UPDATE SET next_number = series.next_number + 1
       RETURNING next_number - 1 AS number`,
      [kind, prefix, year],
    );
    const number = Number(rows[0]!.number);
    const printed = PRINTED[kind](rules, prefix, year, number);
    if (kind === 'document') {
      // Somebody may have typed this one by hand. As on the phone it is left out: the document that has it fills the place.
      const typed = await client.query('SELECT 1 FROM business.business_documents WHERE lower(document_number) = lower($1)', [printed]);
      if (typed.rows.length > 0) continue;
    }
    await client.query('INSERT INTO dromex_number_issue (kind, prefix, year, number, full_number, record_id) VALUES ($1, $2, $3, $4, $5, $6)', [kind, prefix, year, number, printed, recordId]);
    // On the phone the counter of a stock item is part of the item.
    if (kind === 'stock_batch') await client.query('UPDATE business.stock_items SET next_number = $1 WHERE prefix = $2', [number + 1, prefix]);
    return printed;
  }
}

/** A number typed by hand in the form of the series moves the series past it, as on the phone. */
export async function passDocumentNumber(client: ClientBase, prefix: string, typed: string): Promise<void> {
  const parts = DOCUMENT.exec(typed);
  if (parts === null || parts[1]!.toUpperCase() !== prefix) return;
  await client.query(
    `INSERT INTO dromex_number_series AS series (kind, prefix, year, next_number) VALUES ('document', $1, $2, $3)
     ON CONFLICT (kind, prefix, year) DO UPDATE SET next_number = EXCLUDED.next_number WHERE series.next_number < EXCLUDED.next_number`,
    [prefix, Number(parts[2]), Number(parts[3]) + 1],
  );
}

/** Lets a phone database go on counting where the server is. Its stock items have their counter with them. */
export async function countOnPhone(client: ClientBase, phone: PhoneDatabase): Promise<void> {
  const { rows } = await client.query<Record<keyof Series, string>>('SELECT kind, prefix, year, next_number AS next FROM dromex_number_series');
  // The driver hands a bigint over as text.
  for (const { kind, prefix, year, next } of rows) if (kind !== 'stock_batch') await setCounter(phone, { kind, prefix, year: Number(year), next: Number(next) } as Series);
}

/** Sets the counter the app itself looks at. */
async function setCounter(phone: PhoneDatabase, { kind, prefix, year, next }: Series): Promise<void> {
  const own = 'ON CONFLICT DO UPDATE SET next_number = excluded.next_number';
  if (kind === 'company_load') await phone.runAsync(`INSERT INTO load_number_counters (prefix_key, year, next_number) VALUES (?, ?, ?) ${own}`, prefix, year, next);
  else if (kind === 'document' || kind === 'document_draft') await phone.runAsync(`INSERT INTO business_document_counters (prefix_key, year, next_number) VALUES (?, ?, ?) ${own}`, prefix, year, next);
  else if (kind === 'diesel_batch') await phone.runAsync(`INSERT INTO fuel_batch_counters (year, next_number) VALUES (?, ?) ${own}`, year, next);
  else if (kind === 'bitumen_batch') await phone.runAsync(`INSERT INTO bitumen_batch_counters (year, next_number) VALUES (?, ?) ${own}`, year, next);
  else if (kind === 'stock_batch') await phone.runAsync('UPDATE stock_items SET next_number = ? WHERE prefix = ?', next, prefix);
  else if (kind === 'supplier_load') await phone.runAsync('UPDATE device_state SET next_quarry_sequence = ?', next);
  else await phone.runAsync('UPDATE device_state SET next_quick_text_sequence = ?', next);
}

/**
 * Counts on a phone database: the server's copy, for the records of one packet
 * of a device. Some may come with a number, because the device counted by
 * itself before it shared. The copy is saved afterwards, and the series in
 * PostgreSQL with it.
 */
export class Counting {
  private readonly phone: PhoneDatabase;
  private readonly rules: AppRules;
  private readonly next = new Map<string, Series>();
  constructor(phone: PhoneDatabase, rules: AppRules) {
    this.phone = phone;
    this.rules = rules;
  }

  /** This number was given already, elsewhere. One in another form, typed by hand, belongs to no series. */
  pass(series: Omit<Series, 'next'>, printed: string): void {
    const { kind, prefix, year } = series;
    const number = Number(/(\d{1,12})$/.exec(printed)?.[1] ?? 0);
    // The two that carried the code of a phone still do on that phone.
    const known = kind === 'supplier_load' || kind === 'quick_text' ? printed.startsWith(`${prefix}-`) : printed.toUpperCase() === PRINTED[kind](this.rules, prefix, year, number).toUpperCase();
    if (number > 0 && known) this.atLeast(series, number + 1);
  }

  async take(series: Omit<Series, 'next'>): Promise<{ number: number; printed: string }> {
    const { kind, prefix, year } = series;
    const own = (await seriesOf(this.phone)).find((each) => each.kind === kind && each.prefix === prefix && each.year === year);
    const number = Math.max(own?.next ?? 1, this.next.get(`${kind} ${prefix} ${year}`)?.next ?? 1);
    this.atLeast(series, number + 1);
    return { number, printed: PRINTED[kind](this.rules, prefix, year, number) };
  }

  /** After the records are written: a stock item has its counter with it, and may have come with them. */
  async keep(): Promise<void> {
    if (this.next.size === 0) return;
    const there = await seriesOf(this.phone);
    for (const series of this.next.values()) {
      const own = there.find((each) => each.kind === series.kind && each.prefix === series.prefix && each.year === series.year);
      await setCounter(this.phone, own !== undefined && own.next > series.next ? own : series);
    }
  }

  private atLeast(series: Omit<Series, 'next'>, next: number): void {
    const key = `${series.kind} ${series.prefix} ${series.year}`;
    if (next > (this.next.get(key)?.next ?? 0)) this.next.set(key, { ...series, next });
  }
}
