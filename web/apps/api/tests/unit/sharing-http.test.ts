import { Writable } from 'node:stream';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooBusy } from '../../src/app-site/desk.ts';
import { NotSaved } from '../../src/app-site/saving.ts';
import type { DeviceHolder } from '../../src/devices/device-registry.ts';
import { registerRouteAccessGuard } from '../../src/routeAccess.ts';
import { BadPacket } from '../../src/sharing/apply-packet.ts';
import { registerSharingRoutes } from '../../src/sharing/sharing-http.ts';
import { NoRecords, NoSuchQuestion, NotJoined, PacketChanged, UpdateNeeded, type Sharing } from '../../src/sharing/sharing.ts';

// DEC-734: what a phone or laptop may ask, and which device may ask it.

const CREDENTIAL = 'dxc1.made-up.credential';
const HEADERS = { authorization: `Device ${CREDENTIAL}` };
const OWNER: DeviceHolder = { deviceId: '7', account: { id: 'the_owner', name: 'Synthetic Owner', isOwner: true } };
const DEVICE = { userId: 'the_owner', deviceId: '7' };
const PACKET = { id: '0f0e0d0c-0b0a-4908-8706-050403020100', databaseVersion: 74, madeAt: '2026-12-28T17:00:00.000Z', timeZone: 'Asia/Beirut', rows: [{ table: 'suppliers', added: [{ id: 'one', name: 'Secret Quarry' }] }], records: [], answers: null };
const FINGERPRINT = 'ab'.repeat(32);

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()!.close();
});

function build(holder: DeviceHolder | null = OWNER) {
  const logs: string[] = [];
  const app = Fastify({ logger: { level: 'info', stream: new Writable({ write: (line, _encoding, done) => (logs.push(String(line)), done()) }) } });
  apps.push(app);
  registerRouteAccessGuard(app);
  const sharing = {
    join: vi.fn<Sharing['join']>(async () => ({ code: 'K7M2', receiptKey: 'cd'.repeat(32), databaseVersion: 74 })),
    records: vi.fn<Sharing['records']>(async () => ({ rows: [], records: [], next: null, marker: '4/s1' })),
    changes: vi.fn<Sharing['changes']>(async () => ({ startAgain: false, databaseVersion: 74, changes: [], marker: '4/s1', more: false })),
    packet: vi.fn<Sharing['packet']>(async () => ({ result: 'saved', revision: 5, records: [['suppliers', 'one', 1]] })),
    addLogo: vi.fn<Sharing['addLogo']>(async () => ({ fingerprint: FINGERPRINT })),
    logo: vi.fn<Sharing['logo']>(async () => ({ extension: 'png', bytes: new Uint8Array([1, 2, 3]) })),
    photos: vi.fn<Sharing['photos']>(async () => [['projects', 'road', 3, 'Owner phone']]),
  } satisfies Sharing;
  const devices = { holder: vi.fn(async (_credential: string) => holder) };
  registerSharingRoutes(app, { sharing, devices });
  const ask = (name: string, payload: unknown = {}, headers: Record<string, string> = HEADERS) => app.inject({ method: 'POST', url: `/api/device/sharing/${name}`, headers, payload: payload as object });
  return { app, sharing, devices, ask, logs };
}

const ASKED = {
  join: {},
  records: { from: null },
  changes: { after: '4/s1' },
  packets: PACKET,
  logos: { picture: Buffer.from([1, 2, 3]).toString('base64') },
  logo: { fingerprint: FINGERPRINT },
  photos: { photos: [['quarry_purchases', 'one', 2]] },
};

describe('who may ask', () => {
  it.each(Object.entries(ASKED))('%s: only a device of the Owner that is signed in', async (name, body) => {
    const good = build();
    const answer = await good.ask(name, body);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(good.devices.holder).toHaveBeenCalledExactlyOnceWith(CREDENTIAL);
    for (const headers of [{}, { authorization: CREDENTIAL }, { authorization: `Bearer ${CREDENTIAL}` }, { cookie: `credential=${CREDENTIAL}` }]) {
      expect((await good.ask(name, body, headers as Record<string, string>)).statusCode).toBe(401);
    }

    const stopped = build(null);
    expect((await stopped.ask(name, body)).json()).toEqual({ error: 'unauthorized' });
    const staff = build({ ...OWNER, account: { ...OWNER.account, isOwner: false } });
    expect((await staff.ask(name, body)).statusCode).toBe(403);
    for (const { sharing } of [stopped, staff]) for (const use of Object.values(sharing)) expect(use).not.toHaveBeenCalled();
  });

  it('is asked before a word of the body is read', async () => {
    const { app } = build(null);
    // Not JSON at all. A device that is signed in is told so; a stranger is only told that it is a stranger.
    const answer = await app.inject({ method: 'POST', url: '/api/device/sharing/packets', headers: { ...HEADERS, 'content-type': 'application/json' }, payload: '{"id":' });
    expect(answer.statusCode).toBe(401);
  });

  it('a fault in the check is not a yes', async () => {
    const { ask, devices, sharing } = build();
    devices.holder.mockRejectedValueOnce(new Error('the database is away'));
    expect((await ask('changes', ASKED.changes)).statusCode).toBe(500);
    expect(sharing.changes).not.toHaveBeenCalled();
  });
});

describe('what is asked', () => {
  it('goes on as it came, for the device that asks', async () => {
    const { ask, sharing } = build();
    expect((await ask('join')).json()).toEqual({ code: 'K7M2', receiptKey: 'cd'.repeat(32), databaseVersion: 74 });
    expect(sharing.join).toHaveBeenCalledExactlyOnceWith(DEVICE);
    await ask('records', { from: null });
    const from = { marker: '4/s1', table: 'bitumen_fill_portions', after: ['مشروع', 2] };
    await ask('records', { from });
    expect(sharing.records.mock.calls).toEqual([[DEVICE, null], [DEVICE, from]]);
    await ask('changes', { after: '4/s1' });
    expect(sharing.changes).toHaveBeenCalledExactlyOnceWith(DEVICE, '4/s1');
    expect((await ask('packets', PACKET)).json()).toEqual({ result: 'saved', revision: 5, records: [['suppliers', 'one', 1]] });
    expect(sharing.packet).toHaveBeenCalledExactlyOnceWith(DEVICE, PACKET);
    expect((await ask('logos', ASKED.logos)).json()).toEqual({ fingerprint: FINGERPRINT });
    expect(sharing.addLogo).toHaveBeenCalledExactlyOnceWith(DEVICE, new Uint8Array([1, 2, 3]));
    expect((await ask('logo', ASKED.logo)).json()).toEqual({ logo: { extension: 'png', picture: 'AQID' } });
    sharing.logo.mockResolvedValueOnce(null);
    expect((await ask('logo', ASKED.logo)).json()).toEqual({ logo: null });
    expect((await ask('photos', ASKED.photos)).json()).toEqual({ photos: [['projects', 'road', 3, 'Owner phone']] });
    expect(sharing.photos).toHaveBeenCalledExactlyOnceWith(DEVICE, [['quarry_purchases', 'one', 2]]);
    expect((await ask('photos', { photos: [] })).statusCode).toBe(200);
  });

  it.each([
    ['join', { code: 'MINE' }],
    ['records', {}],
    ['records', { from: { marker: '4/s1', table: 'user', after: [] } }],
    ['records', { from: { marker: '4/s1', table: 'loads', after: [null] } }],
    ['records', { from: { marker: '4/s1', table: 'loads', after: 'x' } }],
    ['changes', { after: 4 }],
    ['changes', { after: '4'.repeat(61) }],
    ['packets', { ...PACKET, rows: [] }],
    ['logos', { picture: 'not base64!' }],
    ['logo', { fingerprint: '../../etc/passwd' }],
    ['photos', {}],
    ['photos', { photos: [['loads', 'one', 2]] }],
    ['photos', { photos: [['projects', '', 2]] }],
    ['photos', { photos: [['projects', 'road', 0]] }],
    ['photos', { photos: [['projects', 'road', 1.5]] }],
    ['photos', { photos: [['projects', 'road', 2, 'file:///photo.jpg']] }],
    ['photos', { photos: [['projects', 'road', 2], ['projects', 'road', 3]] }],
  ])('%s refuses another form', async (name, body) => {
    const { ask, sharing } = build();
    const answer = await ask(name, body);
    expect(answer.statusCode).toBe(400);
    expect(answer.json()).toEqual({ error: 'invalid_request' });
    for (const use of Object.values(sharing)) expect(use).not.toHaveBeenCalled();
  });

  it('a packet may be large, a question may not', async () => {
    const { ask } = build();
    const large = { ...PACKET, rows: [{ table: 'suppliers', added: [{ id: 'one', name: 'x'.repeat(3_900_000) }] }] };
    expect((await ask('packets', large)).statusCode).toBe(200);
    expect((await ask('changes', { after: 'x'.repeat(5000) })).statusCode).toBe(413);
  });
});

describe('what comes back when it cannot be done', () => {
  it.each([
    [new NotJoined(), 409, { error: 'not_joined' }],
    [new NoRecords(), 409, { error: 'no_records' }],
    [new PacketChanged(), 409, { error: 'packet_changed' }],
    [new UpdateNeeded(75), 409, { error: 'update_needed', databaseVersion: 75 }],
    [new NoSuchQuestion(), 400, { error: 'invalid_request' }],
    [new BadPacket('columns of suppliers'), 400, { error: 'invalid_request' }],
    [new TooBusy(), 503, { error: 'busy' }],
    [new NotSaved('Choose a PNG or JPEG picture.'), 422, { error: 'refused', message: 'Choose a PNG or JPEG picture.' }],
    [new Error('column "Secret Quarry"'), 500, { error: 'internal_error' }],
  ])('%s', async (cause, status, body) => {
    const { ask, sharing, logs } = build();
    sharing.packet.mockRejectedValueOnce(cause);
    const answer = await ask('packets', PACKET);
    expect([answer.statusCode, answer.json()]).toEqual([status, body]);
    expect(answer.headers['retry-after']).toBe(status === 503 ? '5' : undefined);
    // Nothing of a record and nothing secret is ever in the logs.
    expect(logs.join('')).not.toMatch(/Secret Quarry|made-up\.credential/);
  });
});
