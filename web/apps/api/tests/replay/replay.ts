import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type Session } from 'node:sqlite';

import { Client } from 'pg';
import { inject } from 'vitest';

import { APP_CALLS, type RecordClass } from '../../src/app-site/calls.ts';
import { packed, unpacked } from '../../src/app-site/values.ts';
import { readChangeset } from '../../src/app-site/changeset.ts';
import { concernsRecords, NotSaved, saveChanges } from '../../src/app-site/saving.ts';
import { seriesIn, seriesName, type CopiedTable, type WorkingCopy } from '../../src/app-site/working-copy.ts';
import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { readTables, serverRows, type Row } from '../../src/central/records.ts';
import { isRecord, LOGO_COLUMNS } from '../../src/central/tables.ts';

/**
 * Watches the record classes in the app's own tests. What a test puts into the
 * database by hand is copied as it is. What the app's code changes is saved the
 * way the website saves it, with the server's own key and every rule of the
 * central database, and then both databases are compared.
 */

const PERSON = { userId: 'replay-person' };

interface Watched {
  raw: DatabaseSync;
  session: Session;
  /** The database before the call, until there is a central one. */
  before: Uint8Array | null;
  central: Central | null;
  /** Why this database is not replayed any more. */
  over: string | null;
  /** The call that is being done. Like the website, one after the other. */
  last: Promise<unknown>;
}

interface Central {
  name: string;
  admin: Client;
  server: Client;
  tables: Map<string, CopiedTable>;
  series: Map<string, number>;
}

const databases = new Map<object, Watched>();
const note = (kind: 'saved' | 'left', what: string) => appendFileSync(join(inject('replayNotes'), `${process.pid}.txt`), `${kind}\t${what}\n`);

/** The SQLite database behind the small helper of a test. */
function rawOf(db: unknown): DatabaseSync | null {
  if (db instanceof DatabaseSync) return db;
  if (typeof db !== 'object' || db === null) return null;
  return (Object.values(db).find((value) => value instanceof DatabaseSync) as DatabaseSync | undefined) ?? null;
}

const asText = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** A call that a call makes stays inside the server. */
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
          // As between the browser and the server: everything goes as text.
          value: (...args: unknown[]) =>
            inside.getStore()
              ? original.apply(this, args)
              : inside.run(true, async () => asText(await watch(raw, `${name}.${method}`, () => original.apply(this, unpacked(asText(packed(args)) as unknown[]))))),
        });
      }
    }
  } as unknown as Class;
}

async function watch(raw: DatabaseSync, call: string, action: () => Promise<unknown>): Promise<unknown> {
  let db = databases.get(raw);
  if (db === undefined) databases.set(raw, (db = { raw, session: raw.createSession(), before: null, central: null, over: null, last: Promise.resolve() }));
  const turn = db.last.then(() => watchAlone(db, call, action));
  db.last = turn.catch(() => undefined);
  return turn;
}

async function watchAlone(db: Watched, call: string, action: () => Promise<unknown>): Promise<unknown> {
  if (db.over !== null) return action();
  if (db.central === null) {
    db.session.close();
    db.before = db.raw.serialize();
  } else await copyAsItIs(db);
  if (db.over !== null) return action();
  if (db.central === null) db.session = db.raw.createSession();
  const result = await action();
  if (!db.raw.isTransaction) await save(db, call);
  return result;
}

const phoneOf = (raw: DatabaseSync): PhoneDatabase =>
  ({
    getAllAsync: async (sql: string, ...values: never[]) => raw.prepare(sql).all(...values).map((row) => ({ ...row })),
    getFirstAsync: async (sql: string, ...values: never[]) => {
      const row = raw.prepare(sql).get(...values);
      return row === undefined ? null : { ...row };
    },
  }) as unknown as PhoneDatabase;

const logoAt = (address: string) => createHash('sha256').update(address).digest('hex');

const copyOf = (raw: DatabaseSync, central: Pick<Central, 'tables' | 'series'>, empty: boolean): WorkingCopy => ({
  phone: phoneOf(raw),
  tables: central.tables,
  revision: '',
  empty,
  series: central.series,
  draftOf: null,
  logoAt,
});

function takeChanges(db: Watched) {
  const touched = readChangeset(db.session.changeset());
  db.session.close();
  db.session = db.raw.createSession();
  return touched;
}

function giveUp(db: Watched, why: string): void {
  db.over = why;
  note('left', why);
}

/** Copies what a test put there by hand. It may be something the app itself would never make. */
async function copyAsItIs(db: Watched): Promise<void> {
  let touched;
  try {
    touched = takeChanges(db);
  } catch {
    return giveUp(db, 'tables changed by the test');
  }
  if (touched.length === 0) return;
  await byHand(db, db.raw, db.central!, false, touched);
}

async function byHand(db: Watched, raw: DatabaseSync, central: Central, empty: boolean, touched: ReturnType<typeof readChangeset>): Promise<void> {
  await central.admin.query("BEGIN; SET LOCAL session_replication_role = 'replica'");
  try {
    await addLogos(central, raw);
    ({ series: central.series } = await saveChanges(central.admin, copyOf(raw, central, empty), touched, PERSON, new Date()));
    await central.admin.query('COMMIT');
  } catch (cause) {
    await central.admin.query('ROLLBACK');
    const { constraint, code } = cause as { constraint?: string; code?: string };
    giveUp(db, cause instanceof NotSaved ? 'photos put there by the test' : `made by the test, refused by the server: ${constraint ?? code ?? (cause as Error).message}`);
  }
}

/** Every logo the test uses, under a made-up fingerprint. */
async function addLogos(central: Central, raw: DatabaseSync): Promise<void> {
  const logos = new Set<string>();
  for (const [table, columns] of Object.entries(LOGO_COLUMNS)) {
    for (const column of columns) for (const row of raw.prepare(`SELECT DISTINCT "${column}" AS logo FROM "${table}" WHERE "${column}" IS NOT NULL`).all()) logos.add(logoAt(String(row['logo'])));
  }
  if (logos.size > 0) await central.admin.query("INSERT INTO dromex_media (fingerprint, extension, byte_count) SELECT *, 'png', 1 FROM unnest($1::text[]) ON CONFLICT DO NOTHING", [[...logos]]);
}

async function startCentral(db: Watched): Promise<void> {
  const { admin: address, server: password } = inject('replay')!;
  const name = `replay_${randomUUID().replaceAll('-', '')}`;
  const maker = new Client({ connectionString: address });
  await maker.connect();
  await maker.query(`CREATE DATABASE ${name} OWNER dromex_master TEMPLATE dromex_replay_ready`);
  await maker.end();
  const at = new URL(address);
  at.pathname = `/${name}`;
  const admin = new Client({ connectionString: at.toString() });
  Object.assign(at, { username: 'dromex_server', password });
  const server = new Client({ connectionString: at.toString() });
  for (const client of [admin, server]) {
    client.on('error', () => undefined);
    await client.connect();
  }

  const phone = phoneOf(db.raw);
  const central: Central = { name, admin, server, tables: new Map(), series: new Map() };
  db.central = central;
  let found;
  try {
    found = await readTables(admin, phone);
  } catch {
    // A test about an old version of the app.
    return giveUp(db, 'an older version of the database');
  }
  for (const table of found) {
    const keys = await phone.getAllAsync<{ name: string }>('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY cid', table.name);
    central.tables.set(table.name, { ...table, keys: keys.map((key) => key.name) });
  }
  const start = new DatabaseSync(':memory:');
  try {
    start.deserialize(db.before!);
    await byHand(db, start, central, true, []);
  } finally {
    start.close();
    db.before = null;
  }
}

async function save(db: Watched, call: string): Promise<void> {
  const touched = readChangeset(db.session.changeset());
  if (!concernsRecords({ empty: false }, touched)) return;
  if (inject('replay') === null) {
    note('saved', call);
    db.session.close();
    db.session = db.raw.createSession();
    return;
  }
  if (db.central === null) await startCentral(db);
  if (db.over !== null) return;
  db.session.close();
  db.session = db.raw.createSession();

  const central = db.central!;
  await addLogos(central, db.raw);
  await central.server.query('BEGIN');
  try {
    ({ series: central.series } = await saveChanges(central.server, copyOf(db.raw, central, false), touched, PERSON, new Date()));
    await central.server.query('COMMIT');
  } catch (cause) {
    await central.server.query('ROLLBACK');
    if (cause instanceof NotSaved && /photos/i.test(cause.message)) return giveUp(db, 'photos');
    const { constraint, code, message } = cause as { constraint?: string; code?: string; message: string };
    throw new Error(`REPLAY: ${call} cannot be saved on the server: ${code ?? ''} ${constraint ?? ''} ${message}`, { cause });
  }
  await compare(db, call, new Set(touched.map((row) => row.table)));
  note('saved', call);
}

async function compare(db: Watched, call: string, names: ReadonlySet<string>): Promise<void> {
  const { server, tables, series } = db.central!;
  for (const name of names) {
    const table = tables.get(name);
    if (table === undefined) continue;
    const list = (rows: readonly Row[]) => rows.map((row) => JSON.stringify(table.columns.map((column) => row[column.name]))).sort();
    const own = db.raw.prepare(`SELECT ${table.columns.map((column) => `"${column.name}"`).join(', ')} FROM "${name}"`).all() as Row[];
    for (const column of LOGO_COLUMNS[name] ?? []) for (const row of own) if (row[column] !== null) row[column] = logoAt(String(row[column]));
    const [phone, central] = [list(own), list(await serverRows(server, table))];
    const wrong = phone.findIndex((row, i) => row !== central[i]);
    if (wrong !== -1 || phone.length !== central.length) throw new Error(`REPLAY: after ${call}, ${name} is different on the server:\n${phone[wrong]}\n${central[wrong]}`);
    if (isRecord(name)) {
      const { rows } = await server.query<{ n: number }>('SELECT count(*)::int AS n FROM dromex_record WHERE table_name = $1 AND NOT removed', [name]);
      if (rows[0]!.n !== own.length) throw new Error(`REPLAY: after ${call}, ${name} has ${own.length} records and ${rows[0]!.n} versions.`);
    }
  }
  const { rows } = await server.query<{ kind: string; prefix: string; year: number; next: string }>('SELECT kind, prefix, year, next_number AS next FROM dromex_number_series');
  const known = new Map(rows.map((row) => [seriesName(row), Number(row.next)]));
  for (const each of await seriesIn(phoneOf(db.raw))) {
    if ((known.get(seriesName(each)) ?? 0) < each.next || series.get(seriesName(each)) !== each.next) throw new Error(`REPLAY: after ${call}, the numbers ${seriesName(each)} go on at the wrong place.`);
  }
}

export async function finishReplay(): Promise<void> {
  for (const { central } of databases.values()) {
    if (central === null) continue;
    await central.server.end().catch(() => undefined);
    await central.admin.query('SELECT 1').catch(() => undefined);
    await central.admin.end().catch(() => undefined);
    const maker = new Client({ connectionString: inject('replay')!.admin });
    await maker.connect();
    await maker.query(`DROP DATABASE IF EXISTS ${central.name} WITH (FORCE)`);
    await maker.end();
  }
  databases.clear();
}
