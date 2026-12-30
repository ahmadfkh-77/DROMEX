import type { KeyPart } from '../app-site/changeset.ts';
import { nameOf, ORDER_COLUMNS, OUT_OF_THE_WAY, type OneRecord } from '../app-site/saving.ts';
import type { CopiedTable, WorkingCopy } from '../app-site/working-copy.ts';
import type { AppRules, MoneyTarget } from '../central/app-rules.ts';
import { Counting, type Series } from '../central/numbers.ts';
import type { Row } from '../central/records.ts';
import { isRecord, LOGO_COLUMNS, PART_OF, rightsFor } from '../central/tables.ts';
import type { Packet, RefusalReason } from './packet.ts';

/**
 * Does on the server's copy what a person did on a phone or laptop (DEC-734).
 * The copy is an ordinary database of the app, with every rule of the app in
 * it. What is worked out from other records is not taken from the device but
 * worked out here again, by the app's own code. The caller saves the result,
 * or puts the copy back as it was.
 */

/** Nothing of the packet is taken, and a person has to look at it. */
export class Refused extends Error {
  readonly reason: RefusalReason;
  readonly records: readonly OneRecord[];
  constructor(reason: RefusalReason, records: readonly OneRecord[] = []) {
    super(reason);
    this.reason = reason;
    this.records = records;
  }
}

/** Not in the agreed form. A mistake in a program, which nobody can answer. */
export class BadPacket extends Error {}

/** What the server knows besides the copy. */
export interface KnownRecords {
  /** By {@link nameOf}. A record it never had is not in the list. */
  versions(records: readonly OneRecord[]): Promise<ReadonlyMap<string, number>>;
  /** The record as it was in this version, and as it is now, as texts. */
  between(record: OneRecord, version: number): Promise<{ then: string | null; now: string | null }>;
  setting(name: string): Promise<string | null>;
  /** Where the copy keeps the logo with this fingerprint. */
  logoAddress(fingerprint: string): Promise<string | null>;
}

interface Touch {
  table: CopiedTable;
  kind: 'removed' | 'changed' | 'added';
  key: KeyPart[];
  /** Empty for a removed one. */
  row: Row;
}

/** Rows the person made in a table that is otherwise worked out: a load moved to another batch, a use of stock. */
interface ByHand {
  touches: Touch[];
  record: OneRecord;
  /** Finds a batch that would have given back more than was taken from it. */
  tooLittle: string;
  /** The app did this by itself on the device. If it does not fit, the server's own work stands. */
  automatic: boolean;
}

/** These get their ID from the server: the device only counts its own. */
const RUNNING_ID: ReadonlySet<string> = new Set(['document_signer_events']);

/** Worked out again here, whatever the device says. */
const NEVER_TAKEN: ReadonlySet<string> = new Set(['fuel_batch_allocations', 'fuel_allocation_events']);

/**
 * Columns the server fills in by itself, in records a person also changes. If
 * nothing else is different, nobody else changed the record.
 */
const FILLED_IN: Readonly<Record<string, readonly string[]>> = {
  // Counts the batches of the item.
  stock_items: ['next_number'],
};
/** Whether something is paid follows from the payments, and is worked out at the end: {@link settleMoney}. */
const PAID = 'payment_status';
/** The price of a fill that takes from batches is the price of the batches. */
const PRICE_OF_BATCHES: readonly string[] = ['price_per_litre_usd_cents', 'consumption_cost_usd_cents', 'fuel_price_history_id', 'price_override_reason'];

/**
 * The app adds a stock item by itself with the first batch of it, so two
 * devices can both have added the same one. Only what a person chose has to
 * be the same: the unit it is counted in.
 */
const ADDED_BY_ITSELF: Readonly<Record<string, readonly string[]>> = { stock_items: ['unit_symbol'] };

/** What the app itself allows as a difference, in kilograms or any other unit. */
const SAME = 0.0005;

const quoted = (columns: readonly string[]) => columns.map((column) => `"${column}"`).join(', ');
const byKey = (table: CopiedTable) => table.keys.map((key) => `"${key}" = ?`).join(' AND ');
const onCopy = (copy: WorkingCopy, { table, key }: Pick<Touch, 'table' | 'key'>) => copy.phone.getFirstAsync<Row>(`SELECT * FROM "${table.name}" WHERE ${byKey(table)}`, ...key);

export async function applyPacket(copy: WorkingCopy, rules: AppRules, packet: Packet, known: KnownRecords, now: Date): Promise<void> {
  const { touches, byHand } = sortOut(copy, rules, packet);
  await leaveOutKnown(copy, touches);
  await refuseOld(copy, touches, packet, known);
  await findLogos(touches, known);
  const counting = new Counting(copy.phone, rules);
  const mentions = await giveNumbers(copy, counting, touches);
  await keepFilledIn(copy, touches);
  const money = await moneyIn(copy, touches);
  const cause = await dieselCause(copy, touches);
  await refuseOldMeasure(copy, rules, touches, known);

  // A link may point to a row that comes later in the packet.
  await copy.phone.execAsync('PRAGMA defer_foreign_keys = ON');
  // What speaks of a new load is written once the load has its number. A history can never be changed afterwards.
  const speaking = new Set(mentions.filter(({ touch }) => touch.kind === 'added' && touch.table.name !== 'loads').map(({ touch }) => touch.table.name));
  const isLate = ({ table, kind }: Touch) => kind === 'added' && speaking.has(table.name);
  await write(copy, touches.filter((touch) => !isLate(touch)));
  await counting.keep();
  await numberLoads(copy, rules, touches, now);
  await speakOfLoads(copy, mentions, isLate);
  await write(copy, touches.filter(isLate));
  for (const each of byHand.filter((one) => !one.automatic)) await placeByHand(copy, each);
  await refuseBrokenLinks(copy, touches);
  await refuseFullBatch(copy, rules, byHand, known);
  await workOutAgain(copy, rules, touches, known, cause);
  for (const each of byHand.filter((one) => one.automatic)) {
    await placeByHand(copy, each).catch((cause: unknown) => {
      if (!(cause instanceof Refused)) throw cause;
    });
  }
  await settleMoney(copy, rules, money);
}

// ---------------------------------------------------------------------------
// What is in the packet
// ---------------------------------------------------------------------------

function sortOut(copy: WorkingCopy, rules: AppRules, packet: Packet): { touches: Touch[]; byHand: ByHand[] } {
  const touches: Touch[] = [];
  const byHand: ByHand[] = [];
  for (const { table: name, removed = [], changed = [], added = [] } of packet.rows) {
    if (NEVER_TAKEN.has(name)) continue;
    const table = copy.tables.get(name);
    if (table === undefined) throw new BadPacket(`no table ${name}`);
    const whole = (row: Row) => {
      const own = Object.keys(row);
      if (own.length !== table.columns.length || !table.columns.every((column) => Object.hasOwn(row, column.name))) throw new BadPacket(`columns of ${name}`);
      return { ...row };
    };
    const keyOf = (row: Row) => table.keys.map((key) => row[key]!);
    const ofPacket: Touch[] = [
      ...removed.map((key): Touch => ({ table, kind: 'removed', key, row: {} })),
      ...changed.map(whole).map((row): Touch => ({ table, kind: 'changed', key: keyOf(row), row })),
      ...added.map(whole).map((row): Touch => ({ table, kind: 'added', key: keyOf(row), row })),
    ];
    if (ofPacket.some(({ key }) => key.length !== table.keys.length || key.includes(null))) throw new BadPacket(`key of ${name}`);
    if (name === 'bitumen_use' || name === 'stock_use') {
      byHand.push(...madeByHand(rules, name, ofPacket));
      continue;
    }
    const rights = rightsFor(name);
    if ((removed.length > 0 && !rights.includes('DELETE')) || (changed.length > 0 && !rights.includes('UPDATE'))) throw new BadPacket(`${name} never changes like this`);
    touches.push(...ofPacket);
  }
  return { touches, byHand };
}

/**
 * Both tables are only added to. Most of it is the app's own counting, which
 * the server does itself. A load is moved to another batch with a row that says
 * so, and a use of stock without a load was typed by a person.
 */
function madeByHand(rules: AppRules, name: 'bitumen_use' | 'stock_use', touches: readonly Touch[]): ByHand[] {
  const [column, amount, mine] =
    name === 'bitumen_use' ? (['load_id', 'kg', (row: Row) => row['kind'] === 'moved'] as const) : (['group_id', 'quantity', (row: Row) => row['source'] !== 'load'] as const);
  const groups = new Map<string, Touch[]>();
  for (const touch of touches.filter((each) => each.kind === 'added')) {
    const id = String(touch.row[column]);
    groups.set(id, [...(groups.get(id) ?? []), touch]);
  }
  return [...groups].flatMap(([id, group]) =>
    group.some((touch) => mine(touch.row))
      ? [
          {
            touches: group,
            record: { table: name === 'bitumen_use' ? 'loads' : name, id },
            tooLittle: `SELECT 1 FROM "${name}" WHERE "${column}" = ? GROUP BY batch_id HAVING SUM("${amount}") < -${SAME}`,
            automatic: group.some((touch) => touch.row['note'] === rules.AUTO_PLACED_NOTE),
          },
        ]
      : [],
  );
}

// ---------------------------------------------------------------------------
// Whether somebody else was faster
// ---------------------------------------------------------------------------

async function recordsOf(copy: WorkingCopy, touches: readonly Touch[]): Promise<OneRecord[]> {
  const found = new Map<string, OneRecord>();
  for (const touch of touches) {
    const { table, kind, key, row } = touch;
    const part = PART_OF[table.name];
    let record: OneRecord | null = null;
    if (part !== undefined) {
      const whole = kind === 'removed' ? await onCopy(copy, touch) : row;
      if (whole !== null) record = { table: part.table, id: String(whole[part.column]) };
    } else if (isRecord(table.name) && !(kind === 'added' && RUNNING_ID.has(table.name))) record = { table: table.name, id: String(key[table.keys.indexOf(table.key)]) };
    if (record !== null) found.set(nameOf(record), record);
  }
  return [...found.values()];
}

/** What the server already has in the same way is not sent a second time. */
async function leaveOutKnown(copy: WorkingCopy, touches: Touch[]): Promise<void> {
  for (const touch of touches.filter((each) => each.kind === 'added')) {
    const own = await onCopy(copy, touch);
    if (own === null) continue;
    if (ADDED_BY_ITSELF[touch.table.name]?.every((column) => own[column] === touch.row[column]) === true) touches.splice(touches.indexOf(touch), 1);
    // The person looked at the other one and said: mine. The version tells whether that is allowed.
    else if (rightsFor(touch.table.name).includes('UPDATE')) touch.kind = 'changed';
  }
}

async function refuseOld(copy: WorkingCopy, touches: readonly Touch[], packet: Packet, known: KnownRecords): Promise<void> {
  const records = await recordsOf(copy, touches);
  const onDevice = new Map(packet.records.map(([table, id, version]) => [nameOf({ table, id }), version]));
  const onServer = await known.versions(records);
  const changed: OneRecord[] = [];
  for (const record of records) {
    const had = onDevice.get(nameOf(record)) ?? 0;
    const has = onServer.get(nameOf(record)) ?? 0;
    if (had !== has && !(had > 0 && had < has && (await onlyFilledIn(copy, record, had, known)))) changed.push(record);
  }
  if (changed.length > 0) throw new Refused('changed_elsewhere', changed);
}

async function filledIn(copy: WorkingCopy, { table, id }: OneRecord): Promise<readonly string[]> {
  const takesFromBatches = table === 'fuel_movements' && (await copy.phone.getFirstAsync('SELECT 1 FROM fuel_batch_allocations WHERE movement_id = ?', id)) !== null;
  return [...(FILLED_IN[table] ?? []), ...(takesFromBatches ? PRICE_OF_BATCHES : [])];
}

/** Whether nothing but the columns the server fills in is different since the version the device had. */
async function onlyFilledIn(copy: WorkingCopy, record: OneRecord, version: number, known: KnownRecords): Promise<boolean> {
  const columns = await filledIn(copy, record);
  if (columns.length === 0 && !copy.tables.get(record.table)!.columns.some(({ name }) => name === PAID)) return false;
  const { then, now } = await known.between(record, version);
  if (then === null || now === null) return false;
  const rest = (text: string) => JSON.stringify(Object.entries(JSON.parse(text) as Row).filter(([column]) => column !== 'updated_at' && column !== PAID && !columns.includes(column)));
  return rest(then) === rest(now);
}

async function keepFilledIn(copy: WorkingCopy, touches: readonly Touch[]): Promise<void> {
  for (const touch of touches) {
    if (touch.kind !== 'changed') continue;
    const own = await onCopy(copy, touch);
    if (own !== null) for (const column of await filledIn(copy, recordOf(touch))) touch.row[column] = own[column]!;
  }
}

async function findLogos(touches: readonly Touch[], known: KnownRecords): Promise<void> {
  for (const { table, row } of touches) {
    for (const column of LOGO_COLUMNS[table.name] ?? []) {
      const fingerprint = row[column] ?? null;
      if (fingerprint === null) continue;
      row[column] = await known.logoAddress(String(fingerprint));
      if (row[column] === null) throw new BadPacket('a logo the server does not have');
    }
  }
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/**
 * Stands on the device where a number will be, with the ID of the record that
 * waits for it (DEC-715). Only the server gives numbers.
 */
export const WAITING = 'DROMEX-WAITING:';
const WAITING_FOR = /DROMEX-WAITING:([A-Za-z0-9_-]+)/g;

interface Numbered {
  column: string;
  series(row: Row, copy: WorkingCopy, touches: readonly Touch[]): Promise<Omit<Series, 'next'>>;
}

const PREFIX_OF: Readonly<Record<string, string>> = {
  customer_invoice: 'customer_invoice_prefix',
  customer_statement: 'customer_statement_prefix',
  supplier_bill: 'supplier_bill_prefix',
  supplier_statement: 'supplier_statement_prefix',
};

/** Company loads are not here: see {@link numberLoads}. */
const NUMBERED: Readonly<Record<string, readonly Numbered[]>> = {
  quarry_purchases: [{ column: 'purchase_number', series: async () => ({ kind: 'supplier_load', prefix: 'SUP', year: 0 }) }],
  quick_text_documents: [{ column: 'document_number', series: async () => ({ kind: 'quick_text', prefix: 'QT', year: 0 }) }],
  fuel_batches: [{ column: 'batch_number', series: async (row) => ({ kind: 'diesel_batch', prefix: 'DSL', year: Number(row['year']) }) }],
  bitumen_batches: [{ column: 'batch_number', series: async (row) => ({ kind: 'bitumen_batch', prefix: 'BIT', year: Number(row['year']) }) }],
  stock_batches: [
    {
      column: 'batch_number',
      series: async (row, copy, touches) => {
        const added = touches.find((touch) => touch.table.name === 'stock_items' && touch.key[0] === row['item_id'])?.row as { prefix: string } | undefined;
        const item = (await copy.phone.getFirstAsync<{ prefix: string }>('SELECT prefix FROM stock_items WHERE item_id = ?', row['item_id'])) ?? added;
        if (item === undefined) throw new Refused('needs_another', [{ table: 'stock_items', id: String(row['item_id']) }]);
        return { kind: 'stock_batch', prefix: item.prefix, year: 0 };
      },
    },
  ],
  business_documents: [
    { column: 'draft_number', series: async () => ({ kind: 'document_draft', prefix: 'DRAFT', year: 0 }) },
    {
      column: 'document_number',
      series: async (row, copy) => {
        const settings = await copy.phone.getFirstAsync<Row>("SELECT * FROM business_document_settings WHERE id = 'documents'");
        return { kind: 'document', prefix: String(settings![PREFIX_OF[String(row['kind'])]!]), year: Number(String(row['issue_date']).slice(0, 4)) };
      },
    },
  ],
};

/** A place that speaks of a company load of the same packet, which gets its number only when it is there. */
interface Mention {
  touch: Touch;
  column: string;
}

/** A number, and every other place in the packet that speaks of the record by it. */
async function giveNumbers(copy: WorkingCopy, counting: Counting, touches: readonly Touch[]): Promise<readonly Mention[]> {
  // First the ones the device gave by itself before it shared, so that no other record gets the same.
  for (const { table, kind, row } of touches) {
    if (kind === 'removed') continue;
    for (const { column, series } of NUMBERED[table.name] ?? []) {
      const own = row[column];
      if (typeof own === 'string' && !own.startsWith(WAITING)) counting.pass(await series(row, copy, touches), own);
    }
    const load = table.name === 'loads' ? /^([A-Z]+)-\d{5,12}$/.exec(String(row['load_number'])) : null;
    if (load !== null) counting.pass({ kind: 'company_load', prefix: load[1]!, year: 0 }, load[0]);
  }

  const numbers = new Map<string, string>();
  for (const touch of touches) {
    const { table, row } = touch;
    for (const { column, series } of NUMBERED[table.name] ?? []) {
      const id = String(touch.key[0]);
      if (row[column] !== `${WAITING}${id}`) continue;
      const own = await onCopy(copy, touch);
      if (own !== null && own[column] !== null) {
        // The device changed the record again before it heard of the number.
        row[column] = own[column]!;
        if (row['sequence'] !== undefined) row['sequence'] = own['sequence']!;
      } else {
        const { number, printed } = await counting.take(await series(row, copy, touches));
        row[column] = printed;
        if (row['sequence'] !== undefined) row['sequence'] = number;
      }
      numbers.set(id, String(row[column]));
    }
  }

  const numberOf = async (id: string) => {
    for (const [name, [first]] of Object.entries(NUMBERED)) {
      const found = await copy.phone.getFirstAsync<{ number: string }>(`SELECT "${first!.column}" AS number FROM "${name}" WHERE id = ?`, id);
      if (found !== null) return found.number;
    }
    return loadNumber(copy, id);
  };
  const newLoads = new Set(touches.filter(({ table, kind, row }) => table.name === 'loads' && kind === 'added' && row['load_number'] === null).map((touch) => String(touch.key[0])));
  const later: Mention[] = [];
  for (const touch of touches) {
    const { row } = touch;
    for (const [column, value] of Object.entries(row)) {
      if (typeof value !== 'string' || !value.includes(WAITING)) continue;
      const ids = [...value.matchAll(WAITING_FOR)].map(([, id]) => id!);
      for (const id of ids) {
        if (newLoads.has(id)) continue;
        const number = numbers.get(id) ?? (await numberOf(id));
        if (number === null) throw new Refused('needs_another');
        numbers.set(id, number);
      }
      row[column] = value.replace(WAITING_FOR, (all, id: string) => numbers.get(id) ?? all);
      if (ids.some((id) => newLoads.has(id))) later.push({ touch, column });
    }
  }
  return later;
}

const loadNumber = async (copy: WorkingCopy, id: string): Promise<string | null> =>
  (await copy.phone.getFirstAsync<{ load_number: string | null }>('SELECT load_number FROM loads WHERE id = ?', id))?.load_number ?? null;

/** After {@link numberLoads}. */
async function speakOfLoads(copy: WorkingCopy, mentions: readonly Mention[], isLate: (touch: Touch) => boolean): Promise<void> {
  for (const { touch, column } of mentions) {
    const { table, key, row } = touch;
    let text = String(row[column]);
    for (const [all, id] of text.matchAll(WAITING_FOR)) text = text.replace(all, (await loadNumber(copy, id!))!);
    row[column] = text;
    if (!isLate(touch)) await copy.phone.runAsync(`UPDATE "${table.name}" SET "${column}" = ? WHERE ${byKey(table)}`, text, ...key);
  }
}

/** The day this was, where the person is. */
function dayOf(moment: string): string {
  const at = new Date(moment);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** Company loads wait without anything in the column of the number, because the app never lets it change once it is there. */
async function numberLoads(copy: WorkingCopy, rules: AppRules, touches: readonly Touch[], now: Date): Promise<void> {
  for (const { table, kind, row } of touches) {
    if (table.name !== 'loads' || kind !== 'added' || row['load_number'] !== null) continue;
    await rules.issueLoadNumber(copy.phone, { loadId: String(row['id']), itemId: String(row['item_id']), recordDate: dayOf(String(row['confirmed_at'])), issuedAt: now.toISOString() });
  }
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** SQLite's numbers: https://www.sqlite.org/rescode.html */
const CONSTRAINT = 19;
const TWICE: ReadonlySet<number> = new Set([2067, 1555]);
const constraintOf = (cause: unknown): number | null => {
  const code = cause instanceof Error && 'errcode' in cause ? Number(cause.errcode) : 0;
  return code % 256 === CONSTRAINT ? code : null;
};

async function write(copy: WorkingCopy, touches: readonly Touch[]): Promise<void> {
  const { phone } = copy;
  for (const { table, kind, key } of touches) if (kind === 'removed') await phone.runAsync(`DELETE FROM "${table.name}" WHERE ${byKey(table)}`, ...key);
  // An order that nobody else may have: the old places are made free first.
  for (const { table, kind, key } of touches) {
    const order = ORDER_COLUMNS[table.name];
    if (order !== undefined && kind === 'changed') await phone.runAsync(`UPDATE "${table.name}" SET "${order}" = "${order}" + ${OUT_OF_THE_WAY} WHERE ${byKey(table)}`, ...key);
  }

  // Something only one record may have can move from one to another, so what does not fit waits for the others.
  let left = touches.filter((touch) => touch.kind !== 'removed');
  while (left.length > 0) {
    const waiting: Touch[] = [];
    let first: unknown;
    for (const touch of left) {
      try {
        await writeOne(copy, touch);
      } catch (cause) {
        if (constraintOf(cause) === null) throw cause;
        waiting.push(touch);
        first ??= cause;
      }
    }
    if (waiting.length === left.length) throw await refusalFor(copy, waiting[0]!, first as Error);
    left = waiting;
  }
}

async function writeOne(copy: WorkingCopy, touch: Touch): Promise<void> {
  const { table, kind, key, row } = touch;
  if (kind === 'added') {
    const columns = table.columns.map((column) => column.name).filter((column) => !(RUNNING_ID.has(table.name) && table.keys.includes(column)));
    await copy.phone.runAsync(`INSERT INTO "${table.name}" (${quoted(columns)}) VALUES (${columns.map(() => '?').join(', ')})`, ...columns.map((column) => row[column]));
    return;
  }
  const own = await onCopy(copy, touch);
  if (own === null) throw new Refused('changed_elsewhere', [recordOf(touch)]);
  const waits = table.name === 'loads' && row['load_number'] === null;
  const different = table.columns
    .map((column) => column.name)
    .filter((column) => own[column] !== row[column])
    // The device changed the load again before it heard of the number.
    .filter((column) => !(waits && column.startsWith('load_number')));
  if (different.length === 0) return;
  await copy.phone.runAsync(`UPDATE "${table.name}" SET ${different.map((column) => `"${column}" = ?`).join(', ')} WHERE ${byKey(table)}`, ...different.map((column) => row[column]), ...key);
}

const recordOf = ({ table, key }: Pick<Touch, 'table' | 'key'>): OneRecord => ({ table: table.name, id: String(key[table.keys.indexOf(table.key)]) });

async function refusalFor(copy: WorkingCopy, touch: Touch, cause: Error): Promise<Refused> {
  if (!TWICE.has(constraintOf(cause)!)) return new Refused('not_allowed', [recordOf(touch)]);
  return new Refused('taken', await whoHasIt(copy, touch, cause.message));
}

/** The record that already has this name, plate or day. */
async function whoHasIt(copy: WorkingCopy, { table, key, row }: Touch, message: string): Promise<OneRecord[]> {
  const columns = [...message.matchAll(/\b(\w+)\.(\w+)/g)].filter(([, name]) => name === table.name).map(([, , column]) => column!);
  if (columns.length === 0) return [];
  // The rule may only count for some records: "one active site with this name".
  const rules = await copy.phone.getAllAsync<{ sql: string | null; columns: string }>(
    'SELECT s.sql, (SELECT group_concat(name) FROM pragma_index_info(i.name)) AS columns FROM pragma_index_list(?) i LEFT JOIN sqlite_schema s ON s.name = i.name WHERE i."unique" = 1',
    table.name,
  );
  const only = rules.filter((rule) => rule.columns === columns.join(',')).map((rule) => / WHERE ([\s\S]+)$/i.exec(rule.sql ?? '')?.[1]);
  const where = only.length > 0 && only.every((condition) => condition !== undefined) ? ` AND (${only.join(' OR ')})` : '';
  const found = await copy.phone.getAllAsync<Row>(
    `SELECT ${quoted(table.keys)} FROM "${table.name}" WHERE ${columns.map((column) => `"${column}" = ?`).join(' AND ')} AND NOT (${byKey(table)})${where} LIMIT 5`,
    ...columns.map((column) => row[column]),
    ...key,
  );
  return found.map((each) => recordOf({ table, key: table.keys.map((name) => each[name]!) }));
}

async function placeByHand(copy: WorkingCopy, { touches, record, tooLittle }: ByHand): Promise<void> {
  await copy.phone.withTransactionAsync(async () => {
    await write(copy, touches);
    // Somebody else moved or cancelled the same thing first.
    if ((await copy.phone.getFirstAsync(tooLittle, record.id)) !== null) throw new Refused('changed_elsewhere', [record]);
  });
}

/** How many kilograms of bitumen are left in each batch, as the app works it out. */
async function bitumenLeft(copy: WorkingCopy, rules: AppRules, known: KnownRecords): Promise<Map<string, number>> {
  const { batches } = await new rules.SqliteBitumenRepository(copy.phone, { getItem: (name) => known.setting(name) }).getOverview();
  return new Map(batches.map((batch) => [batch.id, batch.remainingKg]));
}

/**
 * Somebody measured what is really left, and the app wrote down the difference
 * to what it expected. If the server expects something else, that difference is wrong.
 */
async function refuseOldMeasure(copy: WorkingCopy, rules: AppRules, touches: readonly Touch[], known: KnownRecords): Promise<void> {
  // Nobody else can have used a batch that comes in the same save.
  const isNew = new Set(touches.filter(({ table, kind }) => table.name === 'bitumen_batches' && kind === 'added').map(({ key }) => key[0]));
  const measured = touches.filter(({ table, kind, row }) => table.name === 'bitumen_adjustments' && kind === 'added' && !isNew.has(row['batch_id']!));
  if (measured.length === 0) return;
  const left = await bitumenLeft(copy, rules, known);
  const old = measured.filter(({ row }) => Math.abs((left.get(String(row['batch_id'])) ?? 0) - Number(row['estimated_before'])) > SAME);
  if (old.length > 0) throw new Refused('changed_elsewhere', old.map(({ row }) => ({ table: 'bitumen_batches', id: String(row['batch_id']) })));
}

/**
 * A load is not moved to a batch in which somebody else left too little: that
 * is only a choice in the books. What was really used is always saved, also
 * when it is more than there was (DEC-733).
 */
async function refuseFullBatch(copy: WorkingCopy, rules: AppRules, byHand: readonly ByHand[], known: KnownRecords): Promise<void> {
  const to = byHand
    .filter((each) => !each.automatic)
    .flatMap((each) => each.touches)
    .filter(({ table, row }) => table.name === 'bitumen_use' && Number(row['kg']) > 0)
    .map(({ row }) => String(row['batch_id']));
  if (to.length === 0) return;
  const left = await bitumenLeft(copy, rules, known);
  const full = [...new Set(to)].filter((id) => (left.get(id) ?? 0) < -SAME);
  if (full.length > 0) throw new Refused('changed_elsewhere', full.map((id) => ({ table: 'bitumen_batches', id })));
}

/** Everything a record points to must be there. */
async function refuseBrokenLinks(copy: WorkingCopy, touches: readonly Touch[]): Promise<void> {
  // Something else may point to a row that was removed.
  const tables = touches.some((touch) => touch.kind === 'removed') ? [...copy.tables.keys()] : [...new Set(touches.map((touch) => touch.table.name))];
  const missing = new Map<string, OneRecord>();
  for (const name of tables) {
    for (const broken of await copy.phone.getAllAsync<{ rowid: number; parent: string; fkid: number }>(`PRAGMA foreign_key_check("${name}")`)) {
      const link = await copy.phone.getFirstAsync<{ from: string }>('SELECT "from" FROM pragma_foreign_key_list(?) WHERE id = ?', name, broken.fkid);
      const row = await copy.phone.getFirstAsync<{ id: string }>(`SELECT "${link!.from}" AS id FROM "${name}" WHERE rowid = ?`, broken.rowid);
      const record = { table: broken.parent, id: String(row!.id) };
      missing.set(nameOf(record), record);
    }
  }
  if (missing.size > 0) throw new Refused('needs_another', [...missing.values()]);
}

// ---------------------------------------------------------------------------
// What follows from it
// ---------------------------------------------------------------------------

/**
 * What a person did with the diesel, for the history of the batches. A packet also holds the fills whose price followed
 * from that. Those are not the cause: {@link keepFilledIn} left nothing different in them. Asked before the packet is written.
 */
async function dieselCause(copy: WorkingCopy, touches: readonly Touch[]): Promise<string | null> {
  const movements = touches.filter((touch) => touch.table.name === 'fuel_movements');
  for (const touch of [...movements.filter(({ kind }) => kind === 'added'), ...movements.filter(({ kind }) => kind !== 'added')]) {
    const own = await onCopy(copy, touch);
    if (own === null || Object.entries(touch.row).some(([column, value]) => own[column] !== value)) return String(touch.key[0]);
  }
  return null;
}

async function workOutAgain(copy: WorkingCopy, rules: AppRules, touches: readonly Touch[], known: KnownRecords, dieselCause: string | null): Promise<void> {
  const { phone } = copy;
  const concerns = (tables: RegExp) => touches.some((touch) => tables.test(touch.table.name));
  if (concerns(/^(fuel_movements|fuel_batches|fuel_batch_settings|batch_closures)$/)) await rules.recalculateDieselBatches(phone, dieselCause);
  if (concerns(/^(loads|bitumen_\w+|batch_closures)$/)) await new rules.SqliteBitumenRepository(phone, { getItem: (name) => known.setting(name) }).syncUse();
  if (concerns(/^(loads|stock_\w+|batch_closures)$/)) await new rules.SqliteStockRepository(phone).syncUse();
}

interface Owed {
  type: MoneyTarget['type'];
  record: OneRecord;
  /** Money that comes in now. Together nobody pays more than it costs. */
  paid: boolean;
  /** Something the app does only when nothing is paid. A corrected quantity is not: that may cost less than was paid. */
  notWhenPaid: boolean;
}

const OWED: Readonly<Record<MoneyTarget['type'], { table: string; column: string; total: string }>> = {
  load: { table: 'loads', column: 'load_id', total: 'final_total_usd_cents' },
  quarryPurchase: { table: 'quarry_purchases', column: 'quarry_purchase_id', total: 'final_total_usd_cents' },
  openingBalance: { table: 'opening_balances', column: 'opening_balance_id', total: 'original_amount_usd_cents' },
  fuelDelivery: { table: 'fuel_movements', column: 'fuel_movement_id', total: 'final_total_usd_cents' },
};

/** Everything that is paid, or that costs something else than before. Asked before the packet is written. */
async function moneyIn(copy: WorkingCopy, touches: readonly Touch[]): Promise<Owed[]> {
  const found: Owed[] = [];
  for (const touch of touches) {
    const { table, kind, row } = touch;
    if (table.name === 'payment_entries') {
      const type = row['target_type'] as MoneyTarget['type'];
      if (!Object.hasOwn(OWED, type)) throw new Refused('not_allowed', [recordOf(touch)]);
      found.push({ type, record: { table: OWED[type].table, id: String(row[OWED[type].column]) }, paid: kind === 'added' && row['status'] === 'Active', notWhenPaid: false });
    }
    for (const [type, owed] of Object.entries(OWED) as Array<[MoneyTarget['type'], (typeof OWED)['load']]>) {
      if (owed.table !== table.name || kind !== 'changed') continue;
      const own = await onCopy(copy, touch);
      const other = (column: string) => own !== null && own[column] !== row[column];
      found.push({ type, record: recordOf(touch), paid: false, notWhenPaid: other('status') || other('supplier_id') || (other(owed.total) && row[owed.total] === null) });
    }
  }
  return found;
}

/**
 * Two people can take money for the same thing on the same day. How much of it
 * is paid is worked out here again, and nothing is paid more than it costs.
 */
async function settleMoney(copy: WorkingCopy, rules: AppRules, money: readonly Owed[]): Promise<void> {
  if (money.length === 0) return;
  const financial = new rules.SqliteFinancialRepository(copy.phone);
  const paid: Owed[] = [];
  const tooLate: OneRecord[] = [];
  for (const owed of money) {
    if ((await copy.phone.getFirstAsync(`SELECT 1 FROM payment_entries WHERE "${OWED[owed.type].column}" = ? LIMIT 1`, owed.record.id)) === null) continue;
    await financial.updateTargetStatus(owed.type, owed.record.id);
    if (owed.paid) paid.push(owed);
    if (owed.notWhenPaid && (await copy.phone.getFirstAsync(`SELECT 1 FROM payment_entries WHERE "${OWED[owed.type].column}" = ? AND status = 'Active'`, owed.record.id)) !== null) tooLate.push(owed.record);
  }
  if (tooLate.length > 0) throw new Refused('paid_more', tooLate);
  if (paid.length === 0) return;
  // One that is cancelled is not in this list, and costs nothing.
  const { targets } = await financial.getOverview();
  const fits = new Set(targets.filter((target) => target.paidUsd <= target.totalUsd + 0.005).map((target) => `${target.type} ${target.id}`));
  const tooMuch = new Map(paid.filter(({ type, record }) => !fits.has(`${type} ${record.id}`)).map(({ record }) => [nameOf(record), record]));
  if (tooMuch.size > 0) throw new Refused('paid_more', [...tooMuch.values()]);
}
