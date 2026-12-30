import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../../src/central/phone-database.ts';
import type { Row } from '../../src/central/records.ts';
import { BadPacket } from '../../src/sharing/apply-packet.ts';
import { readPacket } from '../../src/sharing/packet.ts';
import type { RecordVersion, TableRows } from '../../src/app-site/saving.ts';
import { bundleAppCode } from '../../tools/build-app-rules.ts';
import { calls, copiedTables, everything, MadeUpServer, type Do } from './sharing.ts';

/**
 * A phone or laptop with the app's own code for sharing (DEC-734, step 2), and
 * a server that answers it as the real one does, without PostgreSQL. What the
 * real server does with the same questions is in `tests/integration`.
 */

export interface DeviceCode extends AppRules {
  readonly SHARED_TABLES: readonly string[];
  readonly WORKED_OUT: ReadonlySet<string>;
  readonly PART_OF: Readonly<Record<string, { table: string; column: string }>>;
  readonly DEVICE_TABLES: Readonly<Record<string, string>>;
  readonly LOGO_COLUMNS: Readonly<Record<string, readonly string[]>>;
  readonly PHOTO_COLUMNS: Readonly<Record<string, string>>;
  readonly NEVER_SENT: ReadonlySet<string>;
  readonly ADDED_ONLY: ReadonlySet<string>;
  readonly MAY_BE_REMOVED: ReadonlySet<string>;
  readonly MADE_BY_THE_APP: Readonly<Record<string, readonly string[]>>;
  isAsTheAppMadeIt(table: string, row: Readonly<Record<string, unknown>>): boolean;
  toSend(rows: readonly TableRows[]): TableRows[];
  isRecordTable(table: string): boolean;
  notesOf(db: PhoneDatabase): { close(): Promise<void>; looked(): void } | null;
  leaveSharing(db: PhoneDatabase): Promise<void>;
  /** The database as the pages of the app read it. */
  spoken(db: PhoneDatabase): PhoneDatabase;
  referenceOf(recordId: string): string;
  finalCopiesToMake(load: unknown): Array<{ kind: string; how: string; answer: string | null }>;
  receiptIdentity(load: unknown, kind: string): Record<string, string | null>;
  /** What a search for a load looks through. */
  numbersOf(load: unknown): string;
  readonly SharingEngine: new (options: unknown) => Engine;
  readonly AccountSession: new (options: AccountOptions) => Account;
}

interface AccountOptions {
  store: { read(): Promise<string | null>; write(text: string): Promise<void> };
  post: (path: string, body: Record<string, unknown>, credential?: string) => Promise<Reply>;
  platform: 'android' | 'windows';
  holdsRecords(): Promise<boolean>;
}
/** The sign-in of the app on one device. */
interface Account {
  readonly sharingDevice: string | null;
  load(): Promise<void>;
  begin(name: string, password: string): Promise<{ ok: boolean; error?: string }>;
  finish(code: string, deviceName: string): Promise<{ ok: boolean; error?: string }>;
  askAsDevice(path: string, body: Record<string, unknown>): Promise<Reply | null>;
}

export interface View {
  shares: boolean;
  working: boolean;
  waiting: number;
  refused: number;
  trouble: string | null;
  lastSharedAt: string | null;
  news: number;
}
export interface Compared {
  same: number;
  here: number;
  server: number;
  different: number;
  records: Array<{ table: string; id: string; where: string }>;
}
export interface Question {
  id: string;
  about: string;
  table: string;
  title: string;
  differences: Array<{ label: string; server: string; mine: string }>;
  choices: string[];
  correct: { label: string; value: string } | null;
  other: string | null;
  held: number;
  thing?: string;
  recordId?: string;
}
export interface Engine {
  questions(): Promise<Question[]>;
  numberNow(recordId: string): Promise<string | null>;
  waitingSaves(): Promise<Array<{ id: string; title: string }>>;
  answer(id: string, answer: { choice: string; text?: string }): Promise<void>;
  photosElsewhere(records: Array<{ table: string; id: string }>): Promise<Array<{ count: number; place: string | null }>>;
  readonly current: View;
  looked(): void;
  start(): Promise<void>;
  share(): Promise<void>;
  compare(): Promise<Compared>;
  begin(how: 'send' | 'take'): Promise<void>;
}

export type Reply = { kind: 'answer'; status: number; body: unknown } | { kind: 'offline' | 'unreachable' | 'silent' };
/** The questions of one device, as they come out of the internet. */
export type Door = (question: string, body: unknown) => Promise<Reply>;
/** `null`: nobody who may share is signed in on this device. */
type OwnDoor = (id: string) => (question: string, body: unknown) => Promise<Reply | null>;

export async function freshDeviceCode(databaseVersion?: number): Promise<DeviceCode> {
  const folder = await mkdtemp(join(tmpdir(), 'dromex-device-'));
  try {
    const file = join(folder, 'device-code.mjs');
    await bundleAppCode(fileURLToPath(new URL('./device-code.entry.mjs', import.meta.url)), file, ['src/services/account', 'src/services/sharing', 'web/apps/api/tools']);
    // The app after an update.
    if (databaseVersion !== undefined) {
      const text = await readFile(file, 'utf8');
      const updated = text.replace(/\bDATABASE_VERSION = \d+;/, `DATABASE_VERSION = ${databaseVersion};`);
      if (updated === text) throw new Error('The version of the database was not found in the code of the app.');
      await writeFile(file, updated);
    }
    return (await import(pathToFileURL(file).href)) as DeviceCode;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const answer = (body: unknown, status = 200): Reply => ({ kind: 'answer', status, body: JSON.parse(JSON.stringify(body)) as unknown });

/** The six addresses, on a {@link MadeUpServer}. */
export class MadeUpHub {
  private readonly changes: Array<{ device: string | null; rows: TableRows[]; records: RecordVersion[] }> = [];
  private readonly packets = new Map<string, { sent: string; reply: Reply }>();
  private readonly codes = new Map<string, string>();
  readonly pictures = new Map<string, string>();
  server: MadeUpServer;
  /** Another one after a backup of the server was put back. */
  stamp = 1;
  /** The rows of this table are missing in what is handed out. */
  lost: string | null = null;
  /** So many packets come out of the internet broken. */
  unreadable = 0;
  databaseVersion: number;

  constructor(server: MadeUpServer) {
    this.server = server;
    this.databaseVersion = server.rules.DATABASE_VERSION;
  }

  /** What no app should ever send. */
  readonly broken: string[] = [];
  /** What each device said of its photos. */
  readonly photos = new Map<string, Array<[string, string, number]>>();

  /** As on the real server, one after the other. */
  private last: Promise<unknown> = Promise.resolve();
  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.last.then(work);
    this.last = turn.catch(() => undefined);
    return turn;
  }

  /** As if somebody had chosen this logo on the website. */
  async addPicture(picture: string): Promise<string> {
    const fingerprint = sha256(Buffer.from(picture, 'base64'));
    this.pictures.set(fingerprint, picture);
    this.server.logos.set(fingerprint, `logo:${fingerprint}`);
    return fingerprint;
  }

  /**
   * An old copy of the server is put back. It knows nothing of what came after
   * it, also not which numbers it gave, and nobody is signed in any more.
   */
  async putBack(copy: Uint8Array): Promise<void> {
    const phone = openPhoneDatabase(copy);
    await phone.execAsync('PRAGMA foreign_keys = ON');
    const { logos } = this.server;
    this.server = await MadeUpServer.with(this.server.rules, phone);
    // The backup also holds the logos of that day.
    const known = JSON.stringify(await everything(phone, this.server.copy.tables));
    for (const [fingerprint, address] of logos) if (known.includes(address)) this.server.logos.set(fingerprint, address);
    this.changes.length = 0;
    this.packets.clear();
    this.codes.clear();
    this.stamp += 1;
  }

  /** Somebody on the website. */
  website(action: (does: Do) => Promise<unknown>): Promise<void> {
    return this.inLine(async () => {
      const { rows, records } = await this.server.website(action);
      if (rows.length > 0) this.changes.push({ device: null, rows, records });
    });
  }

  private marker = (revision: number) => `${revision}/s${this.stamp * 1000 + revision}`;

  /** A picture is known by its fingerprint outside, and by a path in the copy. */
  private outside<T extends Row>(table: string, row: T): T {
    const found: Row = { ...row };
    for (const column of ['logo_uri', 'ministry_logo_uri', 'company_logo_uri']) if (typeof found[column] === 'string') found[column] = found[column].replace('logo:', '');
    return found as T;
  }
  private handedOut = (rows: readonly TableRows[]): TableRows[] =>
    rows.map((each) => ({ ...each, ...(each.changed && { changed: each.changed.map((row) => this.outside(each.table, row)) }), ...(each.added && { added: each.added.map((row) => this.outside(each.table, row)) }) }));

  door = (device: string): Door => (question, body) => this.inLine(() => this.answers(device)(question, body));

  private answers(device: string): Door {
    return async (question, body) => {
      const { server } = this;
      const asked = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
      if (question !== 'join' && !this.codes.has(device)) return answer({ error: 'not_joined' }, 409);
      if (question === 'join') {
        const code = this.codes.get(device) ?? `D${String((this.stamp - 1) * 100 + this.codes.size + 1).padStart(3, '2')}`;
        this.codes.set(device, code);
        return answer({ code, receiptKey: 'cd'.repeat(32), databaseVersion: this.databaseVersion });
      }
      if (question === 'records') {
        const tables = [...server.copy.tables.values()];
        const { marker, table } = (asked['from'] ?? { marker: this.marker(this.changes.length), table: tables[0]!.name }) as { marker: string; table: string };
        const at = tables.findIndex((each) => each.name === table);
        const some = tables.slice(at, at + 20);
        const rows: Array<TableRows & { places: number[] }> = [];
        const records: RecordVersion[] = [];
        for (const each of some) {
          const added = await server.copy.phone.getAllAsync<Row>(`SELECT ${each.columns.map(({ name }) => `"${name}"`).join(', ')} FROM "${each.name}" ORDER BY ${each.keys.map((key) => `"${key}"`).join(', ')}`);
          const places = await server.copy.phone.getAllAsync<{ place: number }>(`SELECT rowid AS place FROM "${each.name}" ORDER BY ${each.keys.map((key) => `"${key}"`).join(', ')}`);
          if (added.length > 0) rows.push({ table: each.name, added, places: places.map(({ place }) => place) });
          for (const row of added) {
            const version = server.versions.get(`${each.name} ${String(row[each.key])}`);
            if (version !== undefined) records.push([each.name, String(row[each.key]), version]);
          }
        }
        const next = tables[at + 20];
        return answer({ rows: this.handedOut(rows), records, marker, next: next === undefined ? null : { marker, table: next.name, after: [] } });
      }
      if (question === 'changes') {
        const from = Number(String(asked['after']).split('/')[0]);
        if (asked['after'] !== this.marker(from) || from > this.changes.length) return answer({ startAgain: true });
        const some = this.changes.slice(from, from + 3);
        return answer({
          startAgain: false,
          databaseVersion: this.databaseVersion,
          changes: some.map(({ device: by, rows, records }) => ({ own: by === device, madeAt: '2026-10-16T09:00:00.000Z', rows: this.handedOut(rows).filter(({ table }) => table !== this.lost), records })),
          marker: this.marker(from + some.length),
          more: from + some.length < this.changes.length,
        });
      }
      if (question === 'packets') {
        const packet = this.unreadable > 0 ? null : readPacket(asked);
        this.unreadable = Math.max(0, this.unreadable - 1);
        if (packet === null) return answer({ error: 'invalid_request' }, 400);
        const sent = JSON.stringify(packet);
        const before = this.packets.get(packet.id);
        if (before !== undefined) return before.sent === sent ? before.reply : answer({ error: 'packet_changed' }, 409);
        if (packet.databaseVersion !== this.databaseVersion) return answer({ error: 'update_needed', databaseVersion: this.databaseVersion }, 409);
        // The real server also only knows what it refused itself.
        if (packet.answers !== null && (this.packets.get(packet.answers.packet)?.reply as { body?: { result?: string } } | undefined)?.body?.result !== 'refused') {
          this.broken.push(`An answer to a question nobody asked: ${sent}`);
          return answer({ error: 'invalid_request' }, 400);
        }
        const taken = await server.take(packet).catch((cause: unknown) => {
          if (cause instanceof BadPacket) return cause;
          throw cause;
        });
        if (taken instanceof BadPacket) {
          this.broken.push(`${taken.message}: ${sent}`);
          return answer({ error: 'invalid_request' }, 400);
        }
        if (taken.result === 'saved' && taken.rows.length > 0) this.changes.push({ device, rows: taken.rows, records: taken.records });
        const reply = answer(
          taken.result === 'saved'
            ? { result: 'saved', revision: taken.rows.length > 0 ? this.changes.length : null, records: taken.records }
            : { result: 'refused', reason: taken.reason, records: taken.records.map(({ table, id }) => [table, id, server.versions.get(`${table} ${id}`) ?? 0]) },
        );
        this.packets.set(packet.id, { sent, reply });
        return reply;
      }
      if (question === 'logos') {
        const picture = String(asked['picture']);
        const fingerprint = sha256(Buffer.from(picture, 'base64'));
        this.pictures.set(fingerprint, picture);
        server.logos.set(fingerprint, `logo:${fingerprint}`);
        return answer({ fingerprint });
      }
      if (question === 'photos') {
        this.photos.set(device, asked['photos'] as Array<[string, string, number]>);
        return answer({ photos: [...this.photos].filter(([other]) => other !== device).flatMap(([other, own]) => own.map((each) => [...each, `Device ${other}`])) });
      }
      const picture = this.pictures.get(String(asked['fingerprint']));
      return answer({ logo: picture === undefined ? null : { extension: 'png', picture } });
    };
  }

  /** The IDs of every table, in the order the app lists what was saved at the same moment. */
  order = () => orderOf(this.server.copy.phone);

  /** Everything the server has. */
  everything = async () => {
    const found = await everything(this.server.copy.phone, this.server.copy.tables);
    return Object.fromEntries(Object.entries(found).map(([table, rows]) => [table, rows.map((row) => this.outside(table, row as Row))]));
  };
}

async function orderOf(phone: PhoneDatabase): Promise<Record<string, unknown[]>> {
  const found: Record<string, unknown[]> = {};
  for (const table of (await copiedTables(phone)).values()) {
    const rows = await phone.getAllAsync<Row>(`SELECT ${table.keys.map((key) => `"${key}"`).join(', ')} FROM "${table.name}" ORDER BY rowid`);
    if (rows.length > 0) found[table.name] = rows.map((row) => Object.values(row).join(' '));
  }
  return found;
}

const empty = new WeakMap<DeviceCode, Promise<Uint8Array>>();
/** The app opened for the first time. Made once, because it takes the app a while. */
function emptyDatabase(code: DeviceCode): Promise<Uint8Array> {
  const made =
    empty.get(code) ??
    (async () => {
      const phone = openPhoneDatabase();
      await code.migrateDatabase(phone);
      const bytes = await phone.serializeAsync();
      phone.close();
      return bytes;
    })();
  empty.set(code, made);
  return made;
}

/** One phone or laptop. */
export class Device {
  /** Its files: the pictures of the companies. */
  readonly files = new Map<string, string>();
  readonly preferences = new Map<string, string>();
  readonly asked: string[] = [];
  /** What happens to the next questions, one after the other. */
  readonly mishaps: Array<'none' | 'lost' | 'answer lost'> = [];
  /** Somebody else is just a moment earlier, and the internet goes before this device could get what that was. */
  justBefore: (() => Promise<unknown>) | null = null;
  online = true;
  id: string | null;
  readonly code: DeviceCode;
  readonly phone: PhoneDatabase;
  engine!: Engine;
  private readonly door: OwnDoor;

  private constructor(code: DeviceCode, phone: PhoneDatabase, id: string | null, door: OwnDoor) {
    this.code = code;
    this.phone = phone;
    this.id = id;
    this.door = door;
  }

  static async open(code: DeviceCode, id: string | null, door: OwnDoor, bytes?: Uint8Array): Promise<Device> {
    const phone = openPhoneDatabase(bytes ?? (await emptyDatabase(code)));
    await code.migrateDatabase(phone);
    await phone.execAsync('PRAGMA foreign_keys = ON');
    const device = new Device(code, phone, id, door);
    await device.start();
    return device;
  }

  /** The app is closed, and opened again with the same database. */
  async restart(code = this.code): Promise<Device> {
    const next = await Device.open(code, this.id!, this.door, await this.phone.serializeAsync());
    for (const [name, file] of this.files) next.files.set(name, file);
    this.close();
    return next;
  }

  private async start() {
    const { files, phone } = this;
    this.engine = new this.code.SharingEngine({
      db: phone,
      quiet: 0,
      newId: () => randomUUID(),
      deviceId: () => this.id,
      timeZone: () => 'Asia/Beirut',
      keepReceiptKey: async (key: string) => void this.preferences.set('receipt key', key),
      preferences: { getItem: async (name: string) => this.preferences.get(name) ?? null, setItem: async (name: string, value: string) => void this.preferences.set(name, value) },
      files: {
        fingerprint: async (uri: string) => (files.has(uri) ? sha256(Buffer.from(files.get(uri)!, 'base64')) : null),
        read: async (uri: string) => files.get(uri) ?? null,
        write: async (fingerprint: string, extension: string, picture: string) => {
          const uri = `file:///logos/${fingerprint}.${extension}`;
          files.set(uri, picture);
          return uri;
        },
      },
      ask: async (question: string, body: unknown): Promise<Reply | null> => {
        this.asked.push(question);
        if (this.id === null) return null;
        if (!this.online) return { kind: 'offline' };
        if (this.justBefore !== null && question === 'packets') await this.justBefore();
        if (this.justBefore !== null && question === 'changes' && this.asked.at(-2) === 'packets') {
          this.justBefore = null;
          return { kind: 'unreachable' };
        }
        const mishap = this.mishaps.shift();
        if (mishap === 'lost') return { kind: 'unreachable' };
        const reply = await this.door(this.id)(question, body);
        return mishap === 'answer lost' ? { kind: 'silent' } : reply;
      },
    });
    await this.engine.start();
  }

  /** The person works in the app. */
  does: Do = (call, ...args) => calls(this.code, this.code.spoken(this.phone))(call, ...args);
  share = async () => {
    await this.engine.share();
    return this.engine.current;
  };

  async join(how: 'send' | 'take' = 'take'): Promise<Compared> {
    const compared = await this.engine.compare();
    await this.engine.begin(how);
    return compared;
  }

  rows = <Found = Record<string, unknown>>(sql: string) => this.phone.getAllAsync<Found>(sql);

  order = () => orderOf(this.phone);

  /** Every record, with the fingerprints of the pictures, as the server speaks of them. */
  async everything(): Promise<Record<string, unknown[]>> {
    const found = await everything(this.phone, await copiedTables(this.phone));
    const prints = new Map([...this.files].map(([uri, file]) => [uri, sha256(Buffer.from(file, 'base64'))]));
    return Object.fromEntries(
      Object.entries(found).map(([table, rows]) => [
        table,
        rows.map((row) => {
          const outside = { ...(row as Row) };
          for (const column of this.code.LOGO_COLUMNS[table] ?? []) if (typeof outside[column] === 'string') outside[column] = prints.get(outside[column]) ?? 'no such file';
          return outside;
        }),
      ]),
    );
  }

  private closed = false;
  close() {
    if (!this.closed) this.phone.close();
    this.closed = true;
  }
}

/** A made-up server with these records, and a phone and a laptop that share. */
export async function openTwoDevices(code: DeviceCode, open: Array<{ close(): void }>, fill: (does: Do) => Promise<unknown> = async () => undefined) {
  const server = await MadeUpServer.start(code, fill);
  const hub = new MadeUpHub(server);
  const phone = await Device.open(code, '1', (id) => hub.door(id));
  const laptop = await Device.open(code, '2', (id) => hub.door(id));
  open.push(server, phone, laptop);
  await phone.join();
  await laptop.join();
  return { hub, server, phone, laptop };
}

/** Everything is the same everywhere, also the order, and nothing waits. */
export async function expectSame(hub: MadeUpHub, ...devices: Device[]) {
  const [all, order] = [await hub.everything(), await hub.order()];
  for (const device of devices) {
    expect(await device.everything()).toEqual(all);
    expect(await device.order()).toEqual(order);
    expect(await device.rows('PRAGMA foreign_key_check')).toEqual([]);
    expect(await device.rows('SELECT * FROM sharing_packets')).toEqual([]);
    expect(await device.rows('SELECT * FROM sharing_notes')).toEqual([]);
    expect(await device.rows('SELECT * FROM sharing_base')).toEqual([]);
    expect(device.engine.current).toMatchObject({ waiting: 0, refused: 0, trouble: null });
  }
}
