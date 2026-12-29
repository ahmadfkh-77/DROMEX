import { randomBytes, randomInt } from 'node:crypto';

import { DatabaseError, type Pool, type PoolClient } from 'pg';

import type { KeyPart } from '../app-site/changeset.ts';
import type { Desk, Saved } from '../app-site/desk.ts';
import type { Logos } from '../app-site/logos.ts';
import { nameOf, type OneRecord, type RecordVersion, type TableRows } from '../app-site/saving.ts';
import { ensureReceiptKey, readSetting, RECEIPT_KEY } from '../app-site/settings.ts';
import { logoAddress, WEBSITE_CODE, type CopiedTable, type WorkingCopy } from '../app-site/working-copy.ts';
import { sha256 } from '../central/backup-file.ts';
import type { Row } from '../central/records.ts';
import { isRecord, LOGO_COLUMNS } from '../central/tables.ts';
import { applyPacket, Refused, type KnownRecords } from './apply-packet.ts';
import type { Packet, PacketAnswer } from './packet.ts';

/**
 * Sharing between the phone, the laptop and the website (DEC-734). A device
 * joins once, takes all records, and from then on sends what was saved on it
 * and asks for what was saved elsewhere. The website saves at the same desk,
 * so there is one order in which everything happened.
 */

export interface Device {
  userId: string;
  deviceId: string;
}

/** This device has not joined yet. */
export class NotJoined extends Error {}
/** Nobody has brought in the records yet, so there is nothing to share. */
export class NoRecords extends Error {}
/** The app on the device and the server do not have the same version of the records. */
export class UpdateNeeded extends Error {
  readonly databaseVersion: number;
  constructor(databaseVersion: number) {
    super('update needed');
    this.databaseVersion = databaseVersion;
  }
}
/** Another packet came with the same ID. */
export class PacketChanged extends Error {}
/** What it is the answer to is not there. */
export class NoSuchQuestion extends Error {}

export interface Joined {
  /** Stands in the numbers this device makes itself. */
  code: string;
  /** With this key the QR code on a receipt is made and checked. The whole company has one. */
  receiptKey: string;
  databaseVersion: number;
}

/** Up to where a device has everything. Only the server reads it. */
export type Marker = string;

export interface Place {
  marker: Marker;
  table: string;
  /** The last row of that table the device has. Empty: none yet. */
  after: KeyPart[];
}

export interface RecordsPage {
  /** With the place of each row among the others of its table: the app lists what was saved at the same moment in that order. */
  rows: Array<{ table: string; added: Row[]; places: number[] }>;
  records: RecordVersion[];
  /** Where the next page begins. Null: that was all, and the device goes on with the changes since the marker. */
  next: Place | null;
  marker: Marker;
}

export interface SavedElsewhere {
  /** By this device itself. */
  own: boolean;
  madeAt: string;
  rows: TableRows[];
  records: RecordVersion[];
}

export type ChangesPage = { startAgain: true } | { startAgain: false; databaseVersion: number; changes: SavedElsewhere[]; marker: Marker; more: boolean };

/** Table, record, how many photos. */
export type PhotoCount = [table: string, id: string, count: number];
/** And the name of the device they are on. Null: the phone whose backup was brought in, before it joined. */
export type PhotosElsewhere = [table: string, id: string, count: number, place: string | null];
/** Which records of the app can have photos. */
export const WITH_PHOTOS: ReadonlySet<string> = new Set(['daily_project_reports', 'projects', 'quarry_purchases']);
export const MOST_PHOTO_NOTES = 10_000;

export interface Sharing {
  join(device: Device): Promise<Joined>;
  records(device: Device, from: Place | null): Promise<RecordsPage>;
  changes(device: Device, after: Marker): Promise<ChangesPage>;
  packet(device: Device, packet: Packet): Promise<PacketAnswer>;
  addLogo(device: Device, bytes: Uint8Array): Promise<{ fingerprint: string }>;
  logo(device: Device, fingerprint: string): Promise<{ bytes: Uint8Array; extension: string } | null>;
  /** Photos stay on the device where they were added (DEC-719). The others only learn how many there are, and where. */
  photos(device: Device, own: readonly PhotoCount[]): Promise<PhotosElsewhere[]>;
}

export interface SharingOptions {
  pool: Pool;
  desk: Desk;
  logos: Logos;
}

/** One answer is about this large at most, unless a single save is larger. */
const LARGEST_ANSWER = 1_000_000;
const MOST_CHANGES = 200;
const ROWS_AT_ONCE = 200;

/** No 0 and O, no 1 and I: people read these codes from paper. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

const quoted = (columns: readonly string[]) => columns.map((column) => `"${column}"`).join(', ');

/** Asked with $1, the revision: what makes this moment different from the same one in a restored database. */
const STAMP = `COALESCE((SELECT 's' || (extract(epoch FROM saved_at) * 1000000)::bigint FROM dromex_save WHERE revision = $1), (SELECT 'i' || COALESCE(max(id), 0) FROM dromex_import))`;
const MARKER = /^(\d{1,15})\/([si]\d{1,20})$/;

export function createSharing({ pool, desk, logos }: SharingOptions): Sharing {
  async function codeOf(client: Pick<PoolClient, 'query'>, { deviceId }: Device): Promise<string | null> {
    const { rows } = await client.query<{ code: string }>('SELECT code FROM dromex_shared_device WHERE device_id = $1', [deviceId]);
    return rows[0]?.code ?? null;
  }

  async function refuseStranger(device: Device): Promise<void> {
    if ((await codeOf(pool, device)) === null) throw new NotJoined();
  }

  async function markerAt(client: Pick<PoolClient, 'query'>, revision: number): Promise<Marker> {
    const { rows } = await client.query<{ stamp: string }>(`SELECT ${STAMP} AS stamp`, [revision]);
    return `${revision}/${rows[0]!.stamp}`;
  }

  async function versionsOf(records: readonly OneRecord[]): Promise<Map<string, number>> {
    if (records.length === 0) return new Map();
    const { rows } = await pool.query<{ table: string; id: string; version: number }>(
      `SELECT table_name AS "table", record_id AS id, version FROM dromex_record
         JOIN unnest($1::text[], $2::text[]) AS asked (table_name, record_id) USING (table_name, record_id)`,
      [records.map((record) => record.table), records.map((record) => record.id)],
    );
    return new Map(rows.map((row) => [nameOf(row), row.version]));
  }

  const knownTo = ({ userId }: Device): KnownRecords => ({
    versions: versionsOf,
    async between({ table, id }, version) {
      const { rows } = await pool.query<{ was: string | null; is: string | null }>(
        `SELECT (SELECT before_json FROM dromex_change WHERE table_name = $1 AND record_id = $2 AND version = $3 + 1) AS was,
                (SELECT after_json FROM dromex_change WHERE table_name = $1 AND record_id = $2 ORDER BY version DESC LIMIT 1) AS is`,
        [table, id, version],
      );
      return { then: rows[0]!.was, now: rows[0]!.is };
    },
    setting: (name) => readSetting(pool, userId, name),
    async logoAddress(fingerprint) {
      const { rows } = await pool.query<{ extension: string }>('SELECT extension FROM dromex_media WHERE fingerprint = $1', [fingerprint]);
      return rows[0] === undefined ? null : logoAddress(fingerprint, rows[0].extension);
    },
  });

  function keep(client: PoolClient, device: Device, packet: Packet, fingerprint: string, answer: PacketAnswer) {
    return client.query(
      `INSERT INTO dromex_packet (id, device_id, user_id, fingerprint, result, answer_json, revision, content_json, answers, choice, made_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        packet.id,
        device.deviceId,
        device.userId,
        fingerprint,
        answer.result,
        JSON.stringify(answer),
        answer.result === 'saved' ? answer.revision : null,
        answer.result === 'refused' ? JSON.stringify(packet) : null,
        packet.answers?.packet ?? null,
        packet.answers?.choice ?? null,
        packet.madeAt,
      ],
    );
  }

  async function take(copy: WorkingCopy, device: Device, packet: Packet): Promise<PacketAnswer> {
    await refuseStranger(device);
    const fingerprint = sha256(Buffer.from(JSON.stringify(packet)));
    const { rows: before } = await pool.query<{ user_id: string; fingerprint: string; answer_json: string }>('SELECT user_id, fingerprint, answer_json FROM dromex_packet WHERE id = $1', [packet.id]);
    if (before[0] !== undefined) {
      // A device that signs in again is a new one here, but it still asks for its last answer.
      if (before[0].user_id !== device.userId || before[0].fingerprint !== fingerprint) throw new PacketChanged();
      return JSON.parse(before[0].answer_json) as PacketAnswer;
    }
    const rules = await desk.rules();
    if (packet.databaseVersion !== rules.DATABASE_VERSION) throw new UpdateNeeded(rules.DATABASE_VERSION);
    if (packet.answers !== null) {
      const { rowCount } = await pool.query("SELECT 1 FROM dromex_packet WHERE id = $1 AND user_id = $2 AND result = 'refused'", [packet.answers.packet, device.userId]);
      if (rowCount !== 1) throw new NoSuchQuestion();
    }

    let answer: PacketAnswer | undefined;
    try {
      await desk.change(copy, {
        person: device,
        madeAt: new Date(packet.madeAt),
        timeZone: packet.timeZone,
        action: () => applyPacket(copy, rules, packet, knownTo(device), new Date()),
        alongside: async () => async (client: PoolClient, saved: Saved | null) => {
          answer = { result: 'saved', revision: saved?.revision ?? null, records: saved?.records ?? [] };
          await keep(client, device, packet, fingerprint, answer);
        },
      });
    } catch (cause) {
      const refused = asRefused(cause);
      if (refused === null) throw cause;
      const versions = await versionsOf(refused.records);
      answer = { result: 'refused', reason: refused.reason, records: refused.records.map((record) => [record.table, record.id, versions.get(nameOf(record)) ?? 0]) };
      const refusal = answer;
      await desk.inTransaction('BEGIN', (client) => keep(client, device, packet, fingerprint, refusal));
    }
    return answer!;
  }

  return {
    join: (device) =>
      desk.inTurn(async (copy) => {
        if (copy.empty) throw new NoRecords();
        const { DATABASE_VERSION: databaseVersion } = await desk.rules();
        await ensureReceiptKey(pool, () => randomBytes(32).toString('hex'));
        const receiptKey = (await readSetting(pool, device.userId, RECEIPT_KEY))!;
        // Asked a second time, for example because the answer was lost.
        const had = await codeOf(pool, device);
        if (had !== null) return { code: had, receiptKey, databaseVersion };
        for (;;) {
          const code = newCode();
          // A phone from before, or the device this backup came from, may have used it.
          const used = code === WEBSITE_CODE || (await copy.phone.getFirstAsync("SELECT 1 FROM loads WHERE transaction_number LIKE '%-' || ? || '-%' LIMIT 1", code)) !== null;
          if (used) continue;
          const { rowCount } = await pool.query('INSERT INTO dromex_shared_device (device_id, code) VALUES ($1, $2) ON CONFLICT ON CONSTRAINT dromex_shared_device_code DO NOTHING', [device.deviceId, code]);
          if (rowCount === 1) return { code, receiptKey, databaseVersion };
        }
      }),

    records: (device, from) =>
      desk.inTurn(async (copy) => {
        await refuseStranger(device);
        const marker = from?.marker ?? (await markerAt(pool, Number(copy.revision.split('/')[0])));
        const tables = [...copy.tables.values()];
        let index = from === null ? 0 : tables.findIndex((table) => table.name === from.table);
        let after = from?.after ?? [];
        const byTable = new Map<string, { added: Row[]; places: number[] }>();
        const records: OneRecord[] = [];
        let size = 0;
        while (index < tables.length && size <= LARGEST_ANSWER) {
          const table = tables[index]!;
          const found = await rowsAfter(copy, table, after);
          for (const { place, row } of found) {
            size += JSON.stringify(row).length;
            // One that is too large by itself still has to go.
            if (size > LARGEST_ANSWER && byTable.size > 0) break;
            const own = byTable.get(table.name) ?? { added: [], places: [] };
            byTable.set(table.name, own);
            own.added.push(row);
            own.places.push(place);
            if (isRecord(table.name)) records.push({ table: table.name, id: String(row[table.key]) });
            after = table.keys.map((key) => row[key]!);
          }
          if (size > LARGEST_ANSWER || found.length === ROWS_AT_ONCE) continue;
          index += 1;
          after = [];
        }
        const versions = await versionsOf(records);
        return {
          rows: [...byTable].map(([table, own]) => ({ table, ...own })),
          records: records.map((record) => [record.table, record.id, versions.get(nameOf(record)) ?? 0]),
          marker,
          next: index < tables.length ? { marker, table: tables[index]!.name, after } : null,
        };
      }),

    async changes(device, after) {
      await refuseStranger(device);
      const { DATABASE_VERSION: databaseVersion } = await desk.rules();
      return desk.inTransaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', async (client): Promise<ChangesPage> => {
        const from = Number(MARKER.exec(after)?.[1] ?? 0);
        const { rows: state } = await client.query<{ revision: string }>('SELECT revision FROM dromex_app_state');
        const present = Number(state[0]!.revision);
        // Another past than the device knows: a backup of the server was put back, or new records were brought in.
        if (from > present || (await markerAt(client, from)) !== after) return { startAgain: true };
        const { rows } = await client.query<{ revision: string; rows_json: string; records_json: string; device_id: string | null; made_at: Date }>(
          `WITH next AS (
             SELECT revision, sum(octet_length(rows_json) + octet_length(records_json)) OVER (ORDER BY revision) AS size
               FROM (SELECT * FROM dromex_save WHERE revision > $1 ORDER BY revision LIMIT $2) AS first)
           SELECT revision, rows_json, records_json, device_id, made_at FROM dromex_save JOIN next USING (revision)
            WHERE size <= $3 OR revision = $1 + 1 ORDER BY revision`,
          [from, MOST_CHANGES, LARGEST_ANSWER],
        );
        if (rows.some((row, i) => Number(row.revision) !== from + 1 + i) || (rows.length === 0 && present > from)) return { startAgain: true };
        const until = from + rows.length;
        return {
          startAgain: false,
          databaseVersion,
          changes: rows.map((row) => ({
            own: row.device_id === device.deviceId,
            madeAt: row.made_at.toISOString(),
            rows: JSON.parse(row.rows_json) as TableRows[],
            records: JSON.parse(row.records_json) as RecordVersion[],
          })),
          marker: until === from ? after : await markerAt(client, until),
          more: until < present,
        };
      });
    },

    packet: (device, packet) => desk.inTurn((copy) => take(copy, device, packet)),

    async addLogo(device, bytes) {
      await refuseStranger(device);
      const { fingerprint } = await logos.add(bytes);
      return { fingerprint };
    },

    async logo(device, fingerprint) {
      await refuseStranger(device);
      return logos.read(fingerprint);
    },

    async photos(device, own) {
      await refuseStranger(device);
      return desk.inTransaction('BEGIN', async (client) => {
        const mine = [device.deviceId, own.map(([table]) => table), own.map(([, id]) => id), own.map(([, , count]) => count)];
        const MINE = 'unnest($2::text[], $3::text[], $4::int[]) AS mine (table_name, record_id, photo_count)';
        await client.query(`DELETE FROM dromex_photo_note AS note WHERE device_id = $1 AND NOT EXISTS (SELECT 1 FROM ${MINE} WHERE mine.table_name = note.table_name AND mine.record_id = note.record_id AND mine.photo_count = note.photo_count)`, mine);
        // A record that has not come here yet is told of the next time.
        await client.query(`INSERT INTO dromex_photo_note (table_name, record_id, device_id, photo_count) SELECT table_name, record_id, $1::bigint, photo_count FROM ${MINE} JOIN dromex_record USING (table_name, record_id) ON CONFLICT ON CONSTRAINT dromex_photo_note_once DO NOTHING`, mine);
        const { rows } = await client.query<{ table: string; id: string; count: number; place: string | null }>(
          `SELECT note.table_name AS "table", note.record_id AS id, note.photo_count AS count, device.name AS place
             FROM dromex_photo_note AS note LEFT JOIN dromex_device AS device ON device.id = note.device_id
            WHERE note.device_id IS DISTINCT FROM $1 AND note.photo_count > 0
              AND CASE WHEN note.device_id IS NULL
                -- What the backup said is true until the devices speak for themselves.
                THEN note.import_id = (SELECT max(id) FROM dromex_import) AND NOT EXISTS (SELECT 1 FROM dromex_photo_note WHERE device_id IS NOT NULL)
                ELSE device.user_id = $2 AND device.revoked_at IS NULL END
            ORDER BY note.table_name, note.record_id, note.id LIMIT ${MOST_PHOTO_NOTES}`,
          [device.deviceId, device.userId],
        );
        return rows.map((row) => [row.table, row.id, row.count, row.place]);
      });
    },
  };
}

/** The next rows of a table, in the order of their key, as PostgreSQL keeps them. */
async function rowsAfter(copy: WorkingCopy, table: CopiedTable, after: readonly KeyPart[]): Promise<Array<{ place: number; row: Row }>> {
  const keys = quoted(table.keys);
  const where = after.length === 0 ? '' : `WHERE (${keys}) > (${table.keys.map(() => '?').join(', ')})`;
  const rows = await copy.phone.getAllAsync<Row>(`SELECT rowid AS "row place", ${quoted(table.columns.map((column) => column.name))} FROM "${table.name}" ${where} ORDER BY ${keys} LIMIT ${ROWS_AT_ONCE}`, ...after);
  for (const row of rows) for (const column of LOGO_COLUMNS[table.name] ?? []) if (row[column] !== null) row[column] = copy.logoAt(String(row[column]));
  return rows.map(({ 'row place': place, ...row }) => ({ place: Number(place), row }));
}

/**
 * The copy has the rules of the app, and PostgreSQL has them too. If only
 * PostgreSQL says no, the packet will never fit, however often it comes.
 */
function asRefused(cause: unknown): Refused | null {
  if (cause instanceof Refused) return cause;
  return cause instanceof DatabaseError && cause.schema === 'business' && /^2[23]/.test(cause.code ?? '') ? new Refused('not_allowed') : null;
}
