import { describe, expect, it } from 'vitest';

import { readPacket } from '../../src/sharing/packet.ts';

// DEC-734: the form of what a phone or laptop sends. Anything else is refused before it touches a record.

const PACKET = {
  id: '0f0e0d0c-0b0a-4908-8706-050403020100',
  databaseVersion: 74,
  madeAt: '2026-12-28T17:00:00.000Z',
  timeZone: 'Asia/Beirut',
  rows: [{ table: 'suppliers', added: [{ id: 'one', name: 'مقلع "x"', is_active: 1, notes: null }] }],
  records: [['projects', 'road', 3]],
  answers: null as unknown,
};

describe('a packet', () => {
  it('is taken as it is', () => {
    expect(readPacket(PACKET)).toEqual(PACKET);
    expect(readPacket({ ...PACKET, rows: [{ table: 'bitumen_fills', removed: [['a', 1]], changed: [], added: [] }] })).not.toBeNull();
  });

  it('with nothing in it only comes from somebody who chose the other version', () => {
    expect(readPacket({ ...PACKET, rows: [] })).toBeNull();
    expect(readPacket({ ...PACKET, rows: [{ table: 'suppliers' }] })).toBeNull();
    expect(readPacket({ ...PACKET, rows: [], answers: { packet: PACKET.id, choice: 'theirs' } })).not.toBeNull();
  });

  it.each([
    ['no packet', null],
    ['a list', [PACKET]],
    ['something missing', { ...PACKET, records: undefined }],
    ['something more', { ...PACKET, userId: 'somebody' }],
    ['another kind of ID', { ...PACKET, id: 'one' }],
    ['no version', { ...PACKET, databaseVersion: 0 }],
    ['a day that is not there', { ...PACKET, madeAt: '2026-13-41T17:00:00.000Z' }],
    ['a time without a zone', { ...PACKET, madeAt: '2026-12-28T17:00:00' }],
    ['a zone that is not there', { ...PACKET, timeZone: 'Moon/Base' }],
    ['a table of the server', { ...PACKET, rows: [{ table: 'dromex_principal', added: [{ id: 'one' }] }] }],
    ['a table of the device', { ...PACKET, rows: [{ table: 'device_state', added: [{ id: 'one' }] }] }],
    ['a word every object has', { ...PACKET, rows: [{ table: 'constructor', added: [{ id: 'one' }] }] }],
    ['a table twice', { ...PACKET, rows: [PACKET.rows[0], PACKET.rows[0]] }],
    ['a value inside a value', { ...PACKET, rows: [{ table: 'suppliers', added: [{ id: { sql: '1' } }] }] }],
    ['a key without a value', { ...PACKET, rows: [{ table: 'suppliers', removed: [[]] }] }],
    ['a version below nothing', { ...PACKET, records: [['projects', 'road', -1]] }],
    ['a version of nothing we know', { ...PACKET, records: [['user', 'road', 1]] }],
    ['a choice we do not know', { ...PACKET, answers: { packet: PACKET.id, choice: 'maybe' } }],
    ['too many rows', { ...PACKET, rows: [{ table: 'suppliers', removed: Array.from({ length: 20_001 }, (_none, i) => [i]) }] }],
  ])('is refused with %s', (_what, value) => {
    expect(readPacket(value)).toBeNull();
  });
});
