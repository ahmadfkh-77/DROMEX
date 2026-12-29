import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type Session } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import { inject, vi } from 'vitest';

import { APP_CALLS, type RecordClass } from '../../src/app-site/calls.ts';
import { readChangeset } from '../../src/app-site/changeset.ts';
import { concernsRecords, type TableRows } from '../../src/app-site/saving.ts';
import type { CopiedTable } from '../../src/app-site/working-copy.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../../src/central/phone-database.ts';
import type { Row } from '../../src/central/records.ts';
import { LOGO_COLUMNS } from '../../src/central/tables.ts';
import { copiedTables, everything, MadeUpServer, NUMBERS, rowsNow, waiting } from '../helpers/sharing.ts';
import { Device, MadeUpHub, type DeviceCode } from '../helpers/sharing-device.ts';

/**
 * Watches the record classes in the app's own tests (DEC-734). Whatever the
 * app's code saves in a test is saved once more on a made-up phone that shares.
 * It goes to a made-up server and from there to a laptop, and then all four
 * must have the same records. So every kind of save the app knows is tried,
 * also those nobody thought of when sharing was made.
 */

interface Call {
  name: string;
  rows: TableRows[];
  at: number;
}
/** Work of the app, one after the other, between two changes the test made by hand. */
interface Stretch {
  start: Uint8Array;
  calls: Call[];
  end: Uint8Array;
}
interface Watched {
  raw: DatabaseSync;
  session: Session;
  tables: ReadonlyMap<string, CopiedTable> | null;
  stretches: Stretch[];
  current: Stretch | null;
  over: boolean;
  last: Promise<unknown>;
}

const databases = new Map<object, Watched>();
const note = (kind: 'saved' | 'left', what: string) => appendFileSync(join(inject('replayNotes'), `${process.pid}.txt`), `${kind}\t${what}\n`);

/** The SQLite database behind the small helper of a test. */
function rawOf(db: unknown): DatabaseSync | null {
  if (db instanceof DatabaseSync) return db;
  if (typeof db !== 'object' || db === null) return null;
  return (Object.values(db).find((value) => value instanceof DatabaseSync) as DatabaseSync | undefined) ?? null;
}

/** A call that a call makes is a part of it. */
const inside = new AsyncLocalStorage<true>();
type RecordsClass = new (db: object, ...rest: unknown[]) => object;

export function watched<Class extends RecordsClass>(name: string, Original: Class): Class {
  if (!Object.hasOwn(APP_CALLS, name)) return Original;
  return class extends (Original as RecordsClass) {
    constructor(db: object, ...rest: unknown[]) {
      super(db, ...rest);
      const raw = rawOf(db);
      if (raw === null) return;
      for (const method of APP_CALLS[name as RecordClass] as readonly string[]) {
        const original = (this as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[method]!;
        Object.defineProperty(this, method, {
          configurable: true,
          writable: true,
          value: (...args: unknown[]) => (inside.getStore() ? original.apply(this, args) : inside.run(true, () => watch(raw, `${name}.${method}`, () => original.apply(this, args)))),
        });
      }
    }
  } as unknown as Class;
}

const phoneOf = (raw: DatabaseSync): PhoneDatabase =>
  ({
    getAllAsync: async (sql: string, ...values: never[]) => raw.prepare(sql).all(...values).map((row) => ({ ...row })),
    getFirstAsync: async (sql: string, ...values: never[]) => {
      const row = raw.prepare(sql).get(...values);
      return row === undefined ? null : { ...row };
    },
  }) as unknown as PhoneDatabase;

async function watch(raw: DatabaseSync, call: string, action: () => Promise<unknown>): Promise<unknown> {
  let db = databases.get(raw);
  if (db === undefined) databases.set(raw, (db = { raw, session: raw.createSession(), tables: null, stretches: [], current: null, over: false, last: Promise.resolve() }));
  const turn = db.last.then(() => watchAlone(db, call, action));
  db.last = turn.catch(() => undefined);
  return turn;
}

async function watchAlone(db: Watched, name: string, action: () => Promise<unknown>): Promise<unknown> {
  if (db.over || db.raw.isTransaction) return action();
  let start: Uint8Array;
  try {
    // What the test put there by hand since the last call. The phone, the server and the laptop then start with it.
    if (concernsRecords({ empty: false }, readChangeset(db.session.changeset()))) db.current = null;
    start = db.current === null ? db.raw.serialize() : new Uint8Array();
    db.session.close();
    db.session = db.raw.createSession();
  } catch {
    db.over = true;
    note('left', 'tables changed by the test');
    return action();
  }
  const at = Date.now();
  const result = await action();
  if (db.raw.isTransaction) return result;
  const touched = readChangeset(db.session.changeset());
  db.session.close();
  db.session = db.raw.createSession();
  if (!concernsRecords({ empty: false }, touched)) return result;
  try {
    db.tables ??= await copiedTables(phoneOf(db.raw));
    const rows = await rowsNow(phoneOf(db.raw), db.tables, touched);
    if (db.current === null) db.stretches.push((db.current = { start, calls: [], end: start }));
    db.current.calls.push({ name, rows, at });
    db.current.end = db.raw.serialize();
  } catch {
    db.over = true;
    note('left', 'an older version of the database');
  }
  return result;
}

let deviceCode: Promise<DeviceCode> | null = null;
const pictureOf = (address: string) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...createHash('sha256').update(address).digest()]).toString('base64');
const printOf = (picture: string) => createHash('sha256').update(Buffer.from(picture, 'base64')).digest('hex');

/** A copy of a database that kept a second file next to it, which a database in memory cannot have. */
const inMemory = (bytes: Uint8Array) => Uint8Array.from(bytes, (byte, at) => (at === 18 || at === 19 ? 1 : byte));

async function again(stretch: Stretch): Promise<string | null> {
  const code = await (deviceCode ??= import(pathToFileURL(inject('deviceCode')).href) as Promise<DeviceCode>);
  const records = openPhoneDatabase(inMemory(stretch.start));
  const after = openPhoneDatabase(inMemory(stretch.end));
  const open: Array<{ close(): void }> = [records, after];
  try {
    const [version] = await records.getAllAsync<{ user_version: number }>('PRAGMA user_version');
    if (version!.user_version !== code.DATABASE_VERSION) return note('left', 'an older version of the database'), null;
    if ((await records.getAllAsync('PRAGMA foreign_key_check')).length > 0) return note('left', 'made by the test: links that lead nowhere'), null;

    // The server knows a logo by its fingerprint, and the phone by its file.
    const files = new Map<string, string>();
    const logosOf = async (db: PhoneDatabase, tables: Iterable<string>) => {
      for (const table of tables) for (const column of LOGO_COLUMNS[table] ?? []) for (const { logo } of await db.getAllAsync<{ logo: string }>(`SELECT DISTINCT "${column}" AS logo FROM "${table}" WHERE "${column}" IS NOT NULL`)) files.set(logo, pictureOf(logo));
    };
    for (const db of [records, after]) await logosOf(db, Object.keys(LOGO_COLUMNS));
    const triggers = await records.getAllAsync<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger'");
    for (const { name } of triggers) await records.execAsync(`DROP TRIGGER "${name}"`);
    for (const [table, columns] of Object.entries(LOGO_COLUMNS)) for (const column of columns) for (const [address, picture] of files) await records.runAsync(`UPDATE "${table}" SET "${column}" = ? WHERE "${column}" = ?`, `logo:${printOf(picture)}`, address);
    for (const { sql } of triggers) await records.execAsync(sql);
    await records.runAsync("UPDATE device_state SET device_code = 'WEB1'");
    await records.execAsync('PRAGMA foreign_keys = ON');

    const server = await MadeUpServer.with(code, records);
    const hub = new MadeUpHub(server);
    for (const picture of files.values()) {
      hub.pictures.set(printOf(picture), picture);
      server.logos.set(printOf(picture), `logo:${printOf(picture)}`);
    }
    const [phone, laptop] = [await Device.open(code, '1', (id) => hub.door(id)), await Device.open(code, '2', (id) => hub.door(id))];
    open.push(phone, laptop);
    for (const [address, picture] of files) phone.files.set(address, picture);
    await phone.join();
    await laptop.join();

    const names: string[] = [];
    const numbers = new Map<string, string>();
    const withNumbers = (row: Row): Row => (numbers.size === 0 ? row : Object.fromEntries(Object.entries(row).map(([column, value]) => [column, typeof value === 'string' ? [...numbers].reduce((text, [mine, given]) => text.replaceAll(mine, given), value) : value])));
    for (const { name, rows, at } of stretch.calls) {
      vi.setSystemTime(at);
      names.push(name);
      // What the app only works out is put there by the server, and the app then has nothing to add.
      const own = waiting(code.toSend(rows)).map((each) => ({ ...each, changed: (each.changed ?? []).map(withNumbers), added: (each.added ?? []).map(withNumbers) }));
      await phone.phone.withTransactionAsync(() => write(phone.phone, server.copy.tables, own));
      const { waiting: left, refused, trouble } = await phone.share();
      if (left + refused > 0 || trouble !== null) {
        const packets = await phone.rows<{ reason: string; about_json: string }>('SELECT reason, about_json FROM sharing_packets');
        return `${name}: ${trouble ?? ''} ${packets.map(({ reason, about_json: about }) => `${reason} ${about}`).join()} ${hub.broken.map((text) => text.slice(0, 300)).join()} (after ${names.slice(-6).join(', ')})`;
      }
      // From here on the phone knows its new records by the numbers of the server.
      for (const { table, added = [] } of rows) for (const row of added) for (const column of [...(NUMBERS[table] ?? []), ...(table === 'loads' ? ['load_number'] : [])]) {
        const [now] = await phone.rows<{ number: string | null }>(`SELECT "${column}" AS number FROM "${table}" WHERE id = '${String(row['id'])}'`);
        if (typeof row[column] === 'string' && now?.number && now.number !== row[column]) numbers.set(row[column], now.number);
      }
    }
    await laptop.share();

    // The server counts at once what the app counts when a person opens the page.
    const settings = { getItem: async () => null, setItem: async () => undefined };
    await new code.SqliteBitumenRepository(after, settings).syncUse();
    await new code.SqliteStockRepository(after).syncUse();
    const mine = await everything(after, server.copy.tables);
    const outside = Object.fromEntries(
      Object.entries(mine).map(([table, rows]) => [
        table,
        (rows as Row[]).map((row) => ({ ...row, ...Object.fromEntries((LOGO_COLUMNS[table] ?? []).filter((column) => row[column] !== null).map((column) => [column, printOf(pictureOf(String(row[column])))])) })),
      ]),
    );
    const found: Array<[string, Record<string, unknown[]>]> = [['server', await hub.everything()], ['phone', await phone.everything()], ['laptop', await laptop.everything()]];
    for (const [who, own] of found) {
      const difference = differenceOf(comparable(outside, own, server.copy.tables, code.WORKED_OUT), comparable(own, own, server.copy.tables, code.WORKED_OUT));
      if (difference !== null) return `${difference} on the ${who}, after ${[...new Set(names)].join(', ')}`;
    }
    for (const name of names) note('saved', name);
    return null;
  } finally {
    for (const each of open.reverse()) each.close();
  }
}

async function write(phone: PhoneDatabase, tables: ReadonlyMap<string, CopiedTable>, rows: readonly TableRows[]): Promise<void> {
  await phone.execAsync('PRAGMA defer_foreign_keys = ON');
  const byKey = (table: CopiedTable) => table.keys.map((key) => `"${key}" = ?`).join(' AND ');
  const insert = (name: string, row: Row) => {
    const columns = Object.keys(row);
    return phone.runAsync(`INSERT INTO "${name}" (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...columns.map((column) => row[column]!));
  };
  for (const { table: name, removed = [] } of rows) for (const key of removed) await phone.runAsync(`DELETE FROM "${name}" WHERE ${byKey(tables.get(name)!)}`, ...key);
  for (const { table: name, changed = [] } of rows) {
    const table = tables.get(name)!;
    const exchanged: Row[] = [];
    for (const row of changed) {
      const columns = Object.keys(row).filter((column) => !table.keys.includes(column));
      const update = phone.runAsync(`UPDATE "${name}" SET ${columns.map((column) => `"${column}" = ?`).join(', ')} WHERE ${byKey(table)}`, ...columns.map((column) => row[column]!), ...table.keys.map((key) => row[key]!));
      // Two of them exchange their places in a list.
      await update.catch((cause: Error) => (/UNIQUE/.test(cause.message) ? exchanged.push(row) : Promise.reject(cause)));
    }
    for (const row of exchanged) await phone.runAsync(`DELETE FROM "${name}" WHERE ${byKey(table)}`, ...table.keys.map((key) => row[key]!));
    for (const row of exchanged) await insert(name, row);
  }
  for (const { table: name, added = [] } of rows) for (const row of added) await insert(name, row);
}

/**
 * Only the server gives numbers, so they are others than in the test. What is worked out from the records gets new IDs
 * and its own moment.
 */
function comparable(all: Record<string, unknown[]>, given: Record<string, unknown[]>, tables: ReadonlyMap<string, CopiedTable>, workedOut: ReadonlySet<string>): Record<string, unknown[]> {
  const numbers: Array<[string, string]> = [];
  for (const [table, columns] of Object.entries({ ...NUMBERS, loads: ['load_number'] })) {
    const { key } = tables.get(table)!;
    const there = new Map((given[table] ?? []).map((row) => [(row as Row)[key], row as Row]));
    for (const row of (all[table] ?? []) as Row[]) for (const column of columns) {
      const [own, other] = [row[column], there.get(row[key]!)?.[column]];
      if (typeof own === 'string' && typeof other === 'string' && own !== other) numbers.push([own, other]);
    }
  }
  numbers.sort(([a], [b]) => b.length - a.length);
  const inWords = (value: Row[string]) => (typeof value === 'string' ? numbers.reduce((text, [own, other]) => text.replaceAll(own, other), value) : value);
  return Object.fromEntries(
    Object.entries(all).map(([table, rows]) => {
      const same = (rows as Row[]).map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !(workedOut.has(table) ? /^(id|group_id|created_at|updated_at)$/ : table === 'load_number_issues' ? /^issued_at$/ : /^$/).test(column)).map(([column, value]) => [column, inWords(value)])));
      return [table, workedOut.has(table) ? same.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) : same];
    }),
  );
}

function differenceOf(all: Record<string, unknown[]>, own: Record<string, unknown[]>): string | null {
  for (const table of new Set([...Object.keys(all), ...Object.keys(own)])) {
    const [mine, theirs] = [all, own].map((each) => (each[table] ?? []).map((row) => row as Row));
    if (mine!.length !== theirs!.length) return `${table} has ${theirs!.length} rows instead of ${mine!.length}`;
    for (const [at, row] of mine!.entries()) {
      const wrong = Object.keys(row).filter((column) => row[column] !== theirs![at]![column]);
      if (wrong.length > 0) return `${table} is different: ${wrong.slice(0, 4).map((column) => `${column} ${String(row[column]).slice(0, 120)} / ${String(theirs![at]![column]).slice(0, 120)}`).join('; ')}`;
    }
  }
  return null;
}

export async function finishReplay(): Promise<void> {
  const stretches = [...databases.values()].flatMap((db) => db.stretches);
  databases.clear();
  if (stretches.length === 0) return;
  const zone = process.env['TZ'];
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date'], now: stretches[0]!.calls[0]!.at });
  try {
    const problems: string[] = [];
    for (const stretch of stretches) {
      vi.setSystemTime(stretch.calls[0]!.at);
      const problem = await again(stretch).catch((cause: unknown) => `${cause instanceof Error ? (cause.stack ?? cause.message).split('\n').slice(0, 4).join(' ') : String(cause)} (${stretch.calls.map((call) => call.name).join(', ')})`);
      if (problem !== null) problems.push(problem);
    }
    if (problems.length > 0) throw new Error(problems.map((problem) => `REPLAY: ${problem}`).join('\n'));
  } finally {
    vi.useRealTimers();
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  }
}
