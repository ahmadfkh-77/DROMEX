/**
 * Which rows a call of the app touched. SQLite writes that down by itself (a
 * "session"); this reads its form, https://www.sqlite.org/session/changegroup.html
 * and https://www.sqlite.org/sessionintro.html. Only the keys are taken: what
 * the rows hold now is read from the database afterwards.
 */

export type KeyPart = string | number | null;

export interface TouchedRow {
  table: string;
  kind: 'added' | 'changed' | 'removed';
  /** The values of the primary key, in the order of the columns. */
  key: KeyPart[];
}

const TABLE = 0x54;
const KINDS: Readonly<Record<number, TouchedRow['kind']>> = { 18: 'added', 23: 'changed', 9: 'removed' };

export function readChangeset(bytes: Uint8Array): TouchedRow[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder('utf-8', { fatal: true });
  let at = 0;

  /** One to nine bytes, seven bits each; SQLite's own way to write a length. */
  const length = () => {
    let value = 0;
    for (let i = 0; i < 8; i += 1) {
      const byte = view.getUint8(at);
      at += 1;
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return value;
    }
    throw new Error('A changeset holds a length that is too large.');
  };

  const value = (): KeyPart | undefined => {
    const type = view.getUint8(at);
    at += 1;
    if (type === 0) return undefined;
    if (type === 5) return null;
    if (type === 1 || type === 2) {
      const found = type === 1 ? Number(view.getBigInt64(at)) : view.getFloat64(at);
      at += 8;
      return found;
    }
    if (type !== 3 && type !== 4) throw new Error('A changeset holds a value of an unknown kind.');
    const size = length();
    const part = bytes.subarray(at, at + size);
    at += size;
    // A key is never a picture; the bytes of one in another column are not needed.
    return type === 3 ? text.decode(part) : null;
  };

  const rows: TouchedRow[] = [];
  let table = '';
  let isKey: boolean[] = [];
  const record = () => isKey.map(() => value());

  while (at < bytes.length) {
    const byte = view.getUint8(at);
    at += 1;
    if (byte === TABLE) {
      const columns = length();
      isKey = Array.from({ length: columns }, (_none, i) => view.getUint8(at + i) !== 0);
      at += columns;
      const end = bytes.indexOf(0, at);
      table = text.decode(bytes.subarray(at, end));
      at = end + 1;
      continue;
    }
    const kind = KINDS[byte];
    if (kind === undefined || table === '') throw new Error('A changeset is not in the form of SQLite.');
    // Whether a trigger or a link did it makes no difference here.
    at += 1;
    const first = record();
    // An old and a new record; the key stands in the old one.
    if (kind === 'changed') record();
    rows.push({ table, kind, key: first.filter((_value, i) => isKey[i]).map((each) => each ?? null) });
  }
  return rows;
}
