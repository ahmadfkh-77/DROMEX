import type { KeyPart } from '../app-site/changeset.ts';
import { isZone } from '../app-site/app-site-http.ts';
import type { RecordVersion, TableRows } from '../app-site/saving.ts';
import type { Row } from '../central/records.ts';
import { BUSINESS_TABLES } from '../central/tables.ts';

/**
 * What a phone or laptop sends: everything one press of Save changed there
 * (DEC-734). It is taken as a whole or not at all, and once: the device makes
 * the ID, and sends the same packet again until it has an answer.
 */
export interface Packet {
  id: string;
  /** The version of the app's database on the device. */
  databaseVersion: number;
  /** When the person pressed Save, by the clock of the device. */
  madeAt: string;
  timeZone: string;
  rows: TableRows[];
  /** Which version of each record the device had. One that is not here is new. */
  records: RecordVersion[];
  /** The refused packet that this one is the answer to, and what the person chose. */
  answers: { packet: string; choice: Choice } | null;
}

export const CHOICES = ['mine', 'theirs', 'same', 'corrected'] as const;
export type Choice = (typeof CHOICES)[number];

/** Why a whole packet was refused. The device shows it to the person. */
export type RefusalReason =
  /** Somebody else changed one of these records first. */
  | 'changed_elsewhere'
  /** One of these records has the same name, plate, number or day, which only one may have. */
  | 'taken'
  /** It points to one of these records, and the server does not have it. */
  | 'needs_another'
  /** One of these would be paid more than it costs. */
  | 'paid_more'
  /** A rule of the app does not allow it. */
  | 'not_allowed';

export type PacketAnswer =
  | { result: 'saved'; /** Null: nothing in it was new. */ revision: number | null; records: RecordVersion[] }
  | { result: 'refused'; reason: RefusalReason; /** With the version the server has; 0 for none. */ records: RecordVersion[] };

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MOMENT = /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
const MOST_ROWS = 20_000;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** An object with these keys, and at most the others besides. */
function fieldsOf(value: unknown, keys: readonly string[], others: readonly string[] = []): Fields | null {
  if (!isFields(value)) return null;
  const own = Object.keys(value);
  return keys.every((key) => own.includes(key)) && own.every((key) => keys.includes(key) || others.includes(key)) ? value : null;
}

const isValue = (value: unknown): value is KeyPart => value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
const isRow = (value: unknown): value is Row => isFields(value) && Object.values(value).every(isValue);
const isKey = (value: unknown): value is KeyPart[] => Array.isArray(value) && value.length > 0 && value.length < 10 && value.every(isValue);
const isWhole = (value: unknown, least: number): value is number => Number.isSafeInteger(value) && (value as number) >= least;

function isTableRows(value: unknown): value is TableRows {
  const given = fieldsOf(value, ['table'], ['removed', 'changed', 'added']);
  if (given === null || typeof given['table'] !== 'string' || !Object.hasOwn(BUSINESS_TABLES, given['table'])) return false;
  const list = (name: string, fits: (each: unknown) => boolean) => given[name] === undefined || (Array.isArray(given[name]) && given[name].every(fits));
  return list('removed', isKey) && list('changed', isRow) && list('added', isRow);
}

const isRecordVersion = (value: unknown): value is RecordVersion =>
  Array.isArray(value) && value.length === 3 && typeof value[0] === 'string' && Object.hasOwn(BUSINESS_TABLES, value[0]) && typeof value[1] === 'string' && isWhole(value[2], 0);

function isAnswers(value: unknown): value is Packet['answers'] {
  if (value === null) return true;
  const given = fieldsOf(value, ['packet', 'choice']);
  return given !== null && typeof given['packet'] === 'string' && ID.test(given['packet']) && (CHOICES as readonly unknown[]).includes(given['choice']);
}

/** The packet, or null when it is not in the agreed form. Whether it can be saved is found out later. */
export function readPacket(value: unknown): Packet | null {
  const given = fieldsOf(value, ['id', 'databaseVersion', 'madeAt', 'timeZone', 'rows', 'records', 'answers']);
  if (given === null) return null;
  const { id, databaseVersion, madeAt, timeZone, rows, records, answers } = given;
  if (typeof id !== 'string' || !ID.test(id) || !isWhole(databaseVersion, 1) || !isZone(timeZone)) return null;
  if (typeof madeAt !== 'string' || !MOMENT.test(madeAt) || Number.isNaN(Date.parse(madeAt))) return null;
  if (!Array.isArray(rows) || !rows.every(isTableRows) || !Array.isArray(records) || !records.every(isRecordVersion) || !isAnswers(answers)) return null;
  if (new Set(rows.map((each) => each.table)).size !== rows.length) return null;
  const count = rows.reduce((sum, { removed = [], changed = [], added = [] }) => sum + removed.length + changed.length + added.length, 0);
  // Only a person who chose the other version sends a packet with nothing in it.
  if (count > MOST_ROWS || (count === 0 && answers === null)) return null;
  return { id, databaseVersion, madeAt, timeZone, rows, records, answers };
}
