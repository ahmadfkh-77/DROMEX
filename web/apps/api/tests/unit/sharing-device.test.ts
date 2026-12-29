import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { seriesOf } from '../../src/central/numbers.ts';
import * as onServer from '../../src/central/tables.ts';
import { COMPANY, DELIVERY, FILL, FUEL_DELIVERY, LOAD, MadeUpServer, STOCK_BATCH, type Do } from '../helpers/sharing.ts';
import { Device, expectSame, freshDeviceCode, MadeUpHub, openTwoDevices, type DeviceCode } from '../helpers/sharing-device.ts';

/**
 * Phones and laptops with the app's own code for sharing, and a server without
 * PostgreSQL (DEC-734, step 2). Every record is made up.
 */

let code: DeviceCode;
const open: Array<{ close(): void }> = [];
const zone = process.env['TZ'];

beforeAll(async () => {
  code = await freshDeviceCode();
}, 60_000);
beforeEach(() => {
  process.env['TZ'] = 'Asia/Beirut';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-16T12:00:00+03:00') });
});
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
  for (const each of open.splice(0)) each.close();
});

const twoDevices = (fill?: (does: Do) => Promise<unknown>) => openTwoDevices(code, open, fill);

const PICTURE = Buffer.from('made-up picture').toString('base64');
const truck = (plate: string) => (device: Device) => device.does('LoadRepository.createTruck', { plate });
const rename = (name: string) => (device: Device) => device.does('QuarryRepository.updateSupplier', 'quarry', { name });
const COMPANY_SAVED = { companyName: 'Made-up Company', vatRatePercent: 11, logoUri: null as string | null };

describe('the lists of the app and of the server', () => {
  it('speak of the same tables, pictures, photos and rights', () => {
    const tables = Object.keys(onServer.BUSINESS_TABLES);
    expect([...code.SHARED_TABLES].sort()).toEqual([...tables].sort());
    expect(Object.keys(code.DEVICE_TABLES).sort()).toEqual(Object.keys(onServer.STAYS_ON_THE_DEVICE).sort());
    expect(code.PART_OF).toEqual(onServer.PART_OF);
    expect(code.LOGO_COLUMNS).toEqual(onServer.LOGO_COLUMNS);
    expect(code.PHOTO_COLUMNS).toEqual(onServer.PHOTO_COLUMNS);
    for (const table of tables) {
      expect([table, code.isRecordTable(table)]).toEqual([table, onServer.isRecord(table)]);
      expect([table, code.ADDED_ONLY.has(table)]).toEqual([table, !onServer.rightsFor(table).includes('UPDATE')]);
      // A whole record that is missing on the device is shown to the person; only a part of one goes by itself.
      expect([table, code.MAY_BE_REMOVED.has(table)]).toEqual([table, onServer.PART_OF[table] !== undefined && onServer.rightsFor(table).includes('DELETE')]);
    }
  });

  it('hold every table of the app, and only photos point from a device to what is shared', async () => {
    const { phone } = await twoDevices();
    const all = (await phone.rows<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((row) => row.name);
    expect(all.sort()).toEqual([...code.SHARED_TABLES, ...Object.keys(code.DEVICE_TABLES)].sort());
    const links = await phone.rows<{ from: string; to: string }>(`SELECT m.name AS "from", l."table" AS "to" FROM sqlite_schema m JOIN pragma_foreign_key_list(m.name) l WHERE m.type = 'table'`);
    expect(links.filter(({ from, to }) => code.DEVICE_TABLES[from] !== undefined && code.DEVICE_TABLES[to] === undefined)).toEqual([{ from: 'project_media', to: 'projects' }]);
  });
});

describe('the records every app makes by itself', () => {
  it('are all in the list, as they are in a new app', async () => {
    const phone = await Device.open(code, '1', () => async () => ({ kind: 'offline' }));
    open.push(phone);
    const found: Record<string, unknown[]> = {};
    for (const table of code.SHARED_TABLES) {
      const rows = await phone.rows<Record<string, unknown>>(`SELECT * FROM ${table}`);
      if (rows.length > 0) found[table] = rows.map((row) => row['id']).sort();
      for (const row of rows) expect([table, row['id'], code.isAsTheAppMadeIt(table, row)]).toEqual([table, row['id'], true]);
    }
    expect(found).toEqual(code.MADE_BY_THE_APP);
  });
});

describe('joining', () => {
  it('gives a new device everything the server has', async () => {
    const { hub, phone, laptop } = await twoDevices(async (does) => {
      await does('LoadRepository.confirmLoad', LOAD);
      await does('QuarryRepository.confirmPurchase', DELIVERY);
      await does('StockRepository.recordBatch', STOCK_BATCH);
    });
    const all = await hub.everything();
    expect(await phone.everything()).toEqual(all);
    expect(await laptop.everything()).toEqual(all);
    expect(phone.engine.current).toMatchObject({ shares: true, waiting: 0, refused: 0, trouble: null });
  });
});

describe('a new device without records', () => {
  const anotherDay = async () => {
    const made = await twoDevices(async (does) => {
      await does('LoadRepository.confirmLoad', LOAD);
      await does('LoadRepository.setUnitActive', 'unit_bundle', false);
      await does('BusinessDocumentRepository.saveSettings', { ...(await does<object>('BusinessDocumentRepository.getSettings')), legalName: 'Made-up Company', customerInvoicePrefix: 'MU' });
    });
    vi.setSystemTime(new Date('2026-10-20T12:00:00+03:00'));
    const fresh = await Device.open(await freshDeviceCode(), '3', (id) => made.hub.door(id));
    open.push(fresh);
    return { ...made, fresh };
  };

  it('has nothing to send: the units and settings every app makes by itself are no difference', async () => {
    const { hub, fresh } = await anotherDay();
    // They really were made at another moment.
    expect(await fresh.rows("SELECT created_at AS at FROM measurement_units WHERE id = 'unit_kg'")).not.toEqual(await hub.server.copy.phone.getAllAsync("SELECT created_at AS at FROM measurement_units WHERE id = 'unit_kg'"));
    expect(await fresh.engine.compare()).toMatchObject({ here: 0, different: 0 });
    await fresh.engine.begin('send');
    expect(fresh.asked).not.toContain('packets');
    await expectSame(hub, fresh);
  }, 30_000);

  it('and what a person already changed on it is one', async () => {
    const { fresh } = await anotherDay();
    vi.setSystemTime(new Date('2026-10-20T12:05:00+03:00'));
    await fresh.does('LoadRepository.updateUnit', 'unit_m3', { name: 'Cube', symbol: 'm³' });
    await fresh.does('BusinessDocumentRepository.saveSettings', { ...(await fresh.does('BusinessDocumentRepository.getSettings')), legalName: 'Another Company' });
    const { records } = await fresh.engine.compare();
    expect(records.filter((record) => record.where !== 'server')).toEqual([
      { table: 'business_document_settings', id: 'documents', where: 'different' },
      { table: 'measurement_units', id: 'unit_m3', where: 'different' },
    ]);
  }, 30_000);
});

describe('Needs Attention', () => {
  it('counts what really waits for the server, and nothing once it is sent', async () => {
    const { phone } = await twoDevices();
    const pending = async () => (await phone.does('WorkspaceRepository.getAttentionSnapshot'))['syncPending'];
    phone.online = false;
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.share();
    expect(await pending()).toBe(2);
    phone.online = true;
    await phone.share();
    expect(await pending()).toBe(0);
  });

  it('counts the earlier list on a device that does not share, as before', async () => {
    const phone = await Device.open(code, '1', () => async () => ({ kind: 'offline' }));
    open.push(phone);
    await phone.phone.execAsync(COMPANY);
    const before = (await phone.does('WorkspaceRepository.getAttentionSnapshot'))['syncPending'] as number;
    await phone.does('LoadRepository.confirmLoad', LOAD);
    expect((await phone.does('WorkspaceRepository.getAttentionSnapshot'))['syncPending']).toBeGreaterThan(before);
  });
});

describe('a save on one device', () => {
  it('waits for its number, gets it from the server, and is on the other device', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const load = await phone.does('LoadRepository.confirmLoad', LOAD);
    expect(load['loadNumber']).toMatch(/^Waiting for number \([2-9A-HJ-NP-Z]{5}\)$/);
    expect(await phone.rows('SELECT load_number FROM loads')).toEqual([{ load_number: null }]);
    expect(await phone.rows('SELECT purchase_number FROM quarry_purchases')).toEqual([]);
    await phone.does('QuarryRepository.confirmPurchase', DELIVERY);
    expect(await phone.share()).toMatchObject({ waiting: 0, refused: 0, trouble: null });
    expect(await phone.rows('SELECT load_number FROM loads')).toEqual([{ load_number: 'LOAD-00001' }]);
    expect(await phone.rows('SELECT purchase_number FROM quarry_purchases')).toEqual([{ purchase_number: 'SUP-00001' }]);
    await laptop.share();
    const all = await hub.everything();
    expect(await phone.everything()).toEqual(all);
    expect(await laptop.everything()).toEqual(all);
  });

  it('does not stop when there is no internet, and everything arrives later in its order', async () => {
    const { hub, phone, laptop } = await twoDevices(async (does) => {
      vi.setSystemTime(new Date('2026-10-01T10:00:00+03:00'));
      await does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-01' });
      await does('FuelRepository.startDieselBatches', { dipLitres: '', pricePerLitreUsd: '1.10' });
      vi.setSystemTime(new Date('2026-10-16T12:00:00+03:00'));
    });
    phone.online = false;
    laptop.online = false;
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.does('FuelRepository.recordFill', FILL);
    await phone.does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-16', ticketNumber: 'F-2' });
    expect(await phone.share()).toMatchObject({ waiting: 3, trouble: 'offline' });
    await laptop.does('FuelRepository.recordFill', { ...FILL, litres: '100' });
    await laptop.does('QuarryRepository.confirmPurchase', DELIVERY);
    phone.online = true;
    laptop.online = true;
    for (const device of [phone, laptop, phone]) expect(await device.share()).toMatchObject({ waiting: 0, refused: 0, trouble: null });
    const all = await hub.everything();
    expect(await phone.everything()).toEqual(all);
    expect(await laptop.everything()).toEqual(all);
  });
});

describe('a connection that is cut off', () => {
  it('sends the same packet again when the answer was lost, and nothing is saved twice', async () => {
    const { hub, phone, laptop } = await twoDevices();
    for (const at of [0, 1, 2]) {
      await phone.does('QuarryRepository.confirmPurchase', { ...DELIVERY, supplierTicketNumber: `T-${at}` });
      phone.mishaps.push(...Array.from({ length: at }, () => 'answer lost' as const), 'lost', 'answer lost');
      for (let tries = 0; tries < 6; tries += 1) await phone.share();
    }
    await laptop.share();
    expect(await hub.server.copy.phone.getAllAsync('SELECT supplier_ticket_number AS ticket, purchase_number AS number FROM quarry_purchases')).toEqual([
      { ticket: 'T-0', number: 'SUP-00001' }, { ticket: 'T-1', number: 'SUP-00002' }, { ticket: 'T-2', number: 'SUP-00003' },
    ]);
    await expectSame(hub, phone, laptop);
  });

  it('goes on after the app was closed in between', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await phone.does('LoadRepository.confirmLoad', LOAD);
    phone.mishaps.push('lost');
    expect(await phone.share()).toMatchObject({ waiting: 1, trouble: 'offline' });
    // Opened again: it reads the changes, sends, and loses the answer.
    const again = await phone.restart();
    open.push(again);
    open.splice(open.indexOf(phone), 1);
    expect(again.engine.current).toMatchObject({ shares: true, waiting: 1 });
    await again.does('LoadRepository.confirmLoad', { ...LOAD, directQuantity: '7' });
    again.engine.current;
    const reply = again.asked.length;
    expect(reply).toBe(0);
    again.mishaps.push('answer lost');
    await again.share();
    const third = await again.restart();
    open.push(third);
    open.splice(open.indexOf(again), 1);
    await third.share();
    await laptop.share();
    expect(await third.rows('SELECT load_number AS number, direct_quantity AS quantity FROM loads ORDER BY rowid')).toEqual([{ number: 'LOAD-00001', quantity: 10 }, { number: 'LOAD-00002', quantity: 7 }]);
    await expectSame(hub, third, laptop);
  });
});

describe('what the person sees while a save waits', () => {
  it('stays in sight when the save was answered and the news did not come yet', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    await truck('B 1')(phone);
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await truck('B 1')(laptop);
    await laptop.share();
    phone.online = true;
    // The internet goes right after the server took the load.
    phone.justBefore = async () => undefined;
    expect(await phone.share()).toMatchObject({ refused: 1, waiting: 0, trouble: 'offline' });
    phone.online = false;
    const [question] = await phone.engine.questions();
    await phone.engine.answer(question!.id, { choice: 'theirs' });
    expect(await phone.rows('SELECT count(*) AS loads FROM loads')).toEqual([{ loads: 1 }]);
    phone.online = true;
    await phone.share();
    await laptop.share();
    await expectSame(hub, phone, laptop);
  });

  it('is the own save on top of the news from elsewhere', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await rename('Quarry One')(phone);
    await laptop.does('LoadRepository.confirmLoad', { ...LOAD, directQuantity: '7' });
    await laptop.does('QuarryRepository.updateSupplier', 'oil', { name: 'Fuel Two' });
    await laptop.share();
    // The news arrive, and then the internet is gone.
    phone.mishaps.push('none', 'lost');
    expect(await phone.share()).toMatchObject({ waiting: 2, trouble: 'offline' });
    expect(await phone.rows('SELECT name FROM suppliers ORDER BY id')).toEqual([{ name: 'Fuel Two' }, { name: 'Quarry One' }]);
    expect(await phone.rows('SELECT direct_quantity AS quantity FROM loads ORDER BY direct_quantity')).toEqual([{ quantity: 7 }, { quantity: 10 }]);
    const received = phone.engine.current.news;
    await phone.share();
    expect(phone.engine.current.news).toBeGreaterThan(received);
    await laptop.share();
    await expectSame(hub, phone, laptop);
    expect(await phone.rows('SELECT name FROM suppliers ORDER BY id')).toEqual([{ name: 'Fuel Two' }, { name: 'Quarry One' }]);
  });

  it('keeps the number when the record is changed again before the number came', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    await phone.does('QuarryRepository.confirmPurchase', DELIVERY);
    const [purchase] = await phone.rows<{ id: string; number: string }>('SELECT id, purchase_number AS number FROM quarry_purchases');
    expect(purchase!.number).toBe(`DROMEX-WAITING:${purchase!.id}`);
    await phone.does('QuarryRepository.cancelPurchase', purchase!.id, 'Made up');
    await phone.share();
    expect(phone.engine.current.waiting).toBe(2);
    phone.online = true;
    await phone.share();
    await laptop.share();
    expect(await laptop.rows('SELECT purchase_number AS number, status FROM quarry_purchases')).toEqual([{ number: 'SUP-00001', status: 'Cancelled' }]);
    await expectSame(hub, phone, laptop);
  });

  it('has the number as soon as it came, also under a later save that still waits', async () => {
    const { hub, phone, laptop } = await twoDevices((does) => does('StockRepository.recordBatch', STOCK_BATCH));
    phone.online = false;
    await phone.does('QuarryRepository.confirmPurchase', DELIVERY);
    const load = await phone.does('LoadRepository.confirmLoad', LOAD);
    const batch = await phone.does('StockRepository.recordBatch', { ...STOCK_BATCH, quantity: '5' });
    const [purchase] = await phone.rows<{ id: string }>('SELECT id FROM quarry_purchases');
    await phone.does('QuarryRepository.cancelPurchase', purchase!.id, 'Made up');
    await phone.does('LoadRepository.saveLoadSignature', load['id'], ['M 1 1']);
    await phone.does('StockRepository.cancelBatch', batch['id'], 'Made up');
    phone.online = true;
    // The three records arrive, and then the internet is gone. Next time only the news get through.
    phone.mishaps.push('none', 'none', 'none', 'none', 'lost', 'none', 'lost');
    expect(await phone.share()).toMatchObject({ waiting: 3, trouble: 'offline' });
    expect(await phone.share()).toMatchObject({ waiting: 3, trouble: 'offline' });
    const now = async (device: Device) => ({
      purchase: await device.rows('SELECT purchase_number AS number, status FROM quarry_purchases'),
      load: await device.rows('SELECT load_number AS number, signature_status AS signed FROM loads'),
      batch: await device.rows("SELECT substr(batch_number, -3) AS number, sequence, status FROM stock_batches WHERE status = 'Cancelled'"),
    });
    const all = { purchase: [{ number: 'SUP-00001', status: 'Cancelled' }], load: [{ number: 'LOAD-00001', signed: 'Signed' }], batch: [{ number: '002', sequence: 2, status: 'Cancelled' }] };
    expect(await now(phone)).toEqual(all);
    await phone.share();
    await laptop.share();
    expect(await now(laptop)).toEqual(all);
    await expectSame(hub, phone, laptop);
  });

  it('is both saves of the same record, one after the other, and neither is in the way of the other', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    await rename('First')(phone);
    await phone.share();
    await rename('Second')(phone);
    expect(await phone.share()).toMatchObject({ waiting: 2 });
    phone.online = true;
    expect(await phone.share()).toMatchObject({ refused: 0, waiting: 0, trouble: null });
    await laptop.share();
    expect(await laptop.rows("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Second' }]);
    await expectSame(hub, phone, laptop);
  });
});

describe('two people with the same record', () => {
  it('the second keeps what it typed, and only what builds on it waits too', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    await rename('Mine')(phone);
    const customer = await phone.does('ProfileRepository.createCustomer', { type: 'individual', name: 'Made-up' });
    await rename('Mine again')(phone);
    await rename('Theirs')(laptop);
    await laptop.share();
    phone.online = true;
    expect(await phone.share()).toMatchObject({ waiting: 1, refused: 1, trouble: null });
    expect(await phone.rows("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Mine again' }]);
    expect(await phone.rows('SELECT state, reason, about_json FROM sharing_packets ORDER BY place')).toEqual([
      { state: 'refused', reason: 'changed_elsewhere', about_json: '[["suppliers","quarry",2]]' },
      { state: 'waiting', reason: null, about_json: null },
    ]);
    await laptop.share();
    expect(await laptop.rows(`SELECT name FROM customers WHERE id = '${String(customer['id'])}'`)).toEqual([{ name: 'Made-up' }]);
    expect(await hub.server.copy.phone.getAllAsync("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Theirs' }]);
    // Asked again, nothing is sent twice and nothing is lost.
    expect(await phone.share()).toMatchObject({ waiting: 1, refused: 1 });
  });

  it('a second save on top of the first is not sent as if the person had seen what others did', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await rename('Mine')(phone);
    await rename('Theirs')(laptop);
    await laptop.share();
    phone.mishaps.push('none', 'lost');
    expect(await phone.share()).toMatchObject({ waiting: 1, trouble: 'offline' });
    // Another page is opened, but it still shows the own name, and nothing said yet that there is another one.
    phone.engine.looked();
    await rename('Mine again')(phone);
    expect(await phone.share()).toMatchObject({ waiting: 1, refused: 1, trouble: null });
    const [first] = await phone.engine.questions();
    await phone.engine.answer(first!.id, { choice: 'theirs' });
    expect(await phone.share()).toMatchObject({ waiting: 0, refused: 1 });
    expect(await hub.server.copy.phone.getAllAsync("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Theirs' }]);
    const [second] = await phone.engine.questions();
    expect(second!.differences).toEqual([{ label: 'Name', server: 'Theirs', mine: 'Mine again' }]);
  });

  it('a page that was open since before the news does not overwrite them unseen', async () => {
    const { phone, laptop } = await twoDevices();
    await rename('Theirs')(laptop);
    await laptop.share();
    // The person has the form of this supplier open. The news arrive behind it.
    await phone.share();
    await rename('Mine')(phone);
    expect(await phone.share()).toMatchObject({ refused: 1 });
  });

  it('and a page opened after the news may', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await rename('Theirs')(laptop);
    await laptop.share();
    await phone.share();
    code.notesOf(phone.phone)!.looked();
    await rename('Mine')(phone);
    expect(await phone.share()).toMatchObject({ refused: 0, waiting: 0 });
    await laptop.share();
    await expectSame(hub, phone, laptop);
  });

  it('the same plate twice: the own truck and its load stay on this device until the person has looked', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    const mine = await truck('B 777')(phone);
    await phone.does('LoadRepository.confirmLoad', { ...LOAD, truckId: mine['id'], truckPlate: 'B 777' });
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await truck('b 777')(laptop);
    await laptop.share();
    phone.online = true;
    expect(await phone.share()).toMatchObject({ refused: 1, waiting: 1, trouble: null });
    expect(await phone.rows('SELECT state, reason, is_hidden FROM sharing_packets ORDER BY place')).toEqual([
      { state: 'refused', reason: 'taken', is_hidden: 1 },
      { state: 'waiting', reason: null, is_hidden: 1 },
    ]);
    // Only one truck with this plate can be in the tables, and that is the one of the server.
    expect(await phone.rows("SELECT id FROM truck_profiles WHERE plate LIKE 'b 777'")).toEqual(await laptop.rows("SELECT id FROM truck_profiles WHERE plate LIKE 'b 777'"));
    // And no load that speaks of a truck which is not there.
    expect(await phone.rows('SELECT load_number AS number FROM loads')).toEqual([{ number: 'LOAD-00001' }]);
    expect(await phone.rows('PRAGMA foreign_key_check')).toEqual([]);
    await laptop.share();
    expect(await laptop.rows('SELECT load_number AS number FROM loads')).toEqual([{ number: 'LOAD-00001' }]);
    void hub;
  });
});

describe('photos and logos', () => {
  it('a logo goes along by its fingerprint, and is fetched once', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.files.set('file:///mine/logo.png', PICTURE);
    await phone.does('ProfileRepository.saveCompanySettings', { ...COMPANY_SAVED, logoUri: 'file:///mine/logo.png' });
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.share();
    await laptop.share();
    expect(phone.asked.filter((question) => question === 'logos')).toHaveLength(1);
    expect(laptop.asked.filter((question) => question === 'logo')).toHaveLength(1);
    expect(await phone.rows('SELECT logo_uri AS logo FROM company_settings')).toEqual([{ logo: 'file:///mine/logo.png' }]);
    const [settings] = await laptop.rows<{ logo: string }>('SELECT logo_uri AS logo FROM company_settings');
    expect(laptop.files.get(settings!.logo)).toBe(PICTURE);
    await expectSame(hub, phone, laptop);
  });

  it('photos stay on this device, and nothing that arrives takes them away', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await phone.does('QuarryRepository.confirmPurchase', { ...DELIVERY, photos: ['file:///photos/1.jpg'] });
    await phone.does('WorkspaceRepository.addProjectPhoto', 'road', 'file:///photos/2.jpg', 'Made up');
    expect(await phone.share()).toMatchObject({ waiting: 0, refused: 0 });
    await laptop.share();
    const photos = 'SELECT photos_json AS photos FROM quarry_purchases';
    expect(await phone.rows(photos)).toEqual([{ photos: '["file:///photos/1.jpg"]' }]);
    expect(await laptop.rows(photos)).toEqual([{ photos: '[]' }]);
    const [purchase] = await laptop.rows<{ id: string }>('SELECT id FROM quarry_purchases');
    await laptop.does('QuarryRepository.cancelPurchase', purchase!.id, 'Made up');
    expect(await laptop.share()).toMatchObject({ refused: 0, waiting: 0, trouble: null });
    expect(await phone.share()).toMatchObject({ trouble: null });
    expect(await phone.rows(`${photos} WHERE status = 'Cancelled'`)).toEqual([{ photos: '["file:///photos/1.jpg"]' }]);
    expect(await phone.rows('SELECT uri FROM project_media')).toEqual([{ uri: 'file:///photos/2.jpg' }]);
    await expectSame(hub, phone, laptop);
  });

  it('photos of a project that still waits are there with it when news from elsewhere came', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const project = await phone.does('LoadRepository.createProject', { name: 'Harbour', customerId: 'customer', location: 'Tripoli', startDate: '2026-10-01', endDate: '' });
    await phone.does('WorkspaceRepository.addProjectPhoto', project['id'], 'file:///photos/3.jpg', 'Made up');
    await rename('Theirs')(laptop);
    await laptop.share();
    phone.mishaps.push('none', 'lost');
    expect(await phone.share()).toMatchObject({ waiting: 1, trouble: 'offline' });
    expect(await phone.rows("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Theirs' }]);
    const photos = "SELECT p.name, m.uri, m.caption FROM project_media m JOIN projects p ON p.id = m.project_id";
    expect(await phone.rows(photos)).toEqual([{ name: 'Harbour', uri: 'file:///photos/3.jpg', caption: 'Made up' }]);
    await phone.share();
    await laptop.share();
    expect(await phone.rows(photos)).toEqual([{ name: 'Harbour', uri: 'file:///photos/3.jpg', caption: 'Made up' }]);
    await expectSame(hub, phone, laptop);
  });
});

describe('a device that worked before it joined', () => {
  /** A phone with the same company, from the backup that was brought in, and what was done on it since. */
  async function phoneFromBefore(since: (device: Device) => Promise<unknown>) {
    const server = await MadeUpServer.start(code, async (does) => {
      await does('LoadRepository.confirmLoad', LOAD);
      await does('QuarryRepository.confirmPurchase', { ...DELIVERY, photos: [] });
    });
    const hub = new MadeUpHub(server);
    const phone = await Device.open(code, '1', (id) => hub.door(id), await server.copy.phone.serializeAsync());
    const laptop = await Device.open(code, '2', (id) => hub.door(id));
    open.push(server, phone, laptop);
    await since(phone);
    return { hub, phone, laptop };
  }

  it('sees no difference when there is none, and nothing is sent', async () => {
    const { hub, phone } = await phoneFromBefore(async () => undefined);
    const compared = await phone.engine.compare();
    expect(compared).toMatchObject({ here: 0, server: 0, different: 0, records: [] });
    expect(compared.same).toBeGreaterThan(30);
    await phone.engine.begin('send');
    expect(phone.asked).not.toContain('packets');
    await expectSame(hub, phone);
  });

  it('sees none either when both have the same logo in files with other names', async () => {
    const { hub, phone } = await phoneFromBefore(async (device) => {
      device.files.set('file:///mine/logo.png', PICTURE);
      await device.phone.runAsync("UPDATE company_settings SET logo_uri = 'file:///mine/logo.png'");
    });
    const fingerprint = await hub.addPicture(PICTURE);
    await hub.server.copy.phone.runAsync('UPDATE company_settings SET logo_uri = ?', `logo:${fingerprint}`);
    expect(await phone.engine.compare()).toMatchObject({ here: 0, server: 0, different: 0, records: [] });
    await phone.engine.begin('send');
    expect(phone.asked).not.toContain('packets');
    await expectSame(hub, phone);
  });

  it('sends what was added since, with its own numbers, and the server counts on after them', async () => {
    const { hub, phone, laptop } = await phoneFromBefore(async (device) => {
      await device.does('LoadRepository.confirmLoad', { ...LOAD, directQuantity: '3' });
      await device.does('QuarryRepository.confirmPurchase', { ...DELIVERY, photos: ['file:///photos/1.jpg'] });
      await device.does('ProfileRepository.createCustomer', { type: 'individual', name: 'New since' });
      await rename('Renamed since')(device);
    });
    const own = await phone.rows('SELECT id, load_number, transaction_number FROM loads ORDER BY rowid');
    const purchases = await phone.rows('SELECT id, purchase_number, photos_json FROM quarry_purchases ORDER BY rowid');
    const compared = await phone.engine.compare();
    expect(compared).toMatchObject({ server: 0, different: 1 });
    expect(compared.records.map(({ table, where }) => `${table} ${where}`).sort()).toEqual(['customers here', 'load_number_issues here', 'loads here', 'quarry_purchases here', 'suppliers different']);
    // Looking is not joining.
    expect(phone.engine.current.shares).toBe(false);
    expect(await phone.rows('SELECT * FROM sharing_state')).toEqual([]);
    await phone.engine.begin('send');
    expect(await phone.rows('SELECT id, load_number, transaction_number FROM loads ORDER BY rowid')).toEqual(own);
    expect(await phone.rows('SELECT id, purchase_number, photos_json FROM quarry_purchases ORDER BY rowid')).toEqual(purchases);
    await laptop.join();
    await expectSame(hub, phone, laptop);

    await laptop.does('LoadRepository.confirmLoad', LOAD);
    await laptop.share();
    await phone.share();
    expect(await phone.rows('SELECT load_number AS number FROM loads ORDER BY rowid')).toEqual([{ number: 'LOAD-00001' }, { number: 'LOAD-00002' }, { number: 'LOAD-00003' }]);
    await expectSame(hub, phone, laptop);
  });

  it('or takes everything from the server, and its own extra records are gone', async () => {
    const { hub, laptop } = await phoneFromBefore(async () => undefined);
    await laptop.phone.execAsync("INSERT INTO suppliers (id, name, is_active, created_at, updated_at) VALUES ('old', 'Only here', 1, 'x', 'x')");
    expect(await laptop.engine.compare()).toMatchObject({ here: 1 });
    await laptop.engine.begin('take');
    expect(await laptop.rows("SELECT * FROM suppliers WHERE id = 'old'")).toEqual([]);
    await expectSame(hub, laptop);
  });

  it('is not changed at all when the connection breaks while it compares', async () => {
    const { phone } = await phoneFromBefore(rename('Mine'));
    const before = await phone.phone.serializeAsync();
    for (let at = 0; at < 4; at += 1) {
      phone.mishaps.push(...Array.from({ length: at }, () => undefined as never), 'lost');
      await expect(phone.engine.compare()).rejects.toThrow('The server cannot be reached');
      phone.mishaps.length = 0;
    }
    expect(Buffer.from(await phone.phone.serializeAsync()).equals(Buffer.from(before))).toBe(true);
  });
});

describe('a server that is not the one from before', () => {
  it('a backup of the server was put back: a person compares, and nothing goes by itself', async () => {
    const { hub, phone } = await twoDevices();
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.share();
    hub.stamp += 1;
    await phone.does('LoadRepository.confirmLoad', { ...LOAD, directQuantity: '7' });
    expect(await phone.share()).toMatchObject({ trouble: 'compare', waiting: 1 });
    const asked = phone.asked.length;
    expect(await phone.share()).toMatchObject({ trouble: 'compare' });
    expect(phone.asked).toHaveLength(asked);
    expect(await phone.engine.compare()).toMatchObject({ here: 1, server: 0, different: 0 });
    await phone.engine.begin('send');
    expect(await phone.rows('SELECT load_number AS number FROM loads ORDER BY rowid')).toEqual([{ number: 'LOAD-00001' }, { number: 'LOAD-00002' }]);
    await expectSame(hub, phone);
  });

  it('hands out something that does not fit together with what is here: a person compares, and nothing was changed', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await laptop.does('LoadRepository.createProject', { name: 'Harbour', customerId: 'customer', location: 'Tripoli', startDate: '2026-10-01', endDate: '' });
    await laptop.share();
    const before = await phone.everything();
    hub.lost = 'projects';
    await laptop.does('LoadRepository.confirmLoad', { ...LOAD, projectId: (await laptop.rows<{ id: string }>("SELECT id FROM projects WHERE name = 'Harbour'"))[0]!.id });
    await laptop.share();
    expect(await phone.share()).toMatchObject({ trouble: 'compare' });
    expect(await phone.everything()).toEqual(before);
  });

  it('another version of the app is on the server: nothing is mixed', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await rename('Theirs')(laptop);
    await laptop.share();
    hub.databaseVersion += 1;
    // Also when there is nothing to send: what comes is of the other version.
    expect(await phone.share()).toMatchObject({ trouble: 'update_app', waiting: 0 });
    expect(await phone.rows("SELECT name FROM suppliers WHERE id = 'quarry'")).not.toEqual([{ name: 'Theirs' }]);
    await phone.does('LoadRepository.confirmLoad', LOAD);
    expect(await phone.share()).toMatchObject({ trouble: 'update_app', waiting: 1 });
    hub.databaseVersion -= 2;
    expect(await phone.share()).toMatchObject({ trouble: 'update_server', waiting: 1 });
    hub.databaseVersion += 1;
    expect(await phone.share()).toMatchObject({ trouble: null, waiting: 0 });
  });
});

describe('an update of the app', () => {
  it('while the answer to a save was still to come: the save goes in its old form, and is not saved twice', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await phone.does('LoadRepository.confirmLoad', LOAD);
    phone.mishaps.push('none', 'answer lost');
    expect(await phone.share()).toMatchObject({ waiting: 1, trouble: 'offline' });
    const updated = await phone.restart(await freshDeviceCode(hub.databaseVersion + 1));
    open.splice(open.indexOf(phone), 1, updated);
    hub.databaseVersion += 1;
    expect(await updated.share()).toMatchObject({ waiting: 0, refused: 0, trouble: null });
    expect(await updated.rows('SELECT load_number AS number FROM loads')).toEqual([{ number: 'LOAD-00001' }]);
    expect(await laptop.share()).toMatchObject({ trouble: 'update_app' });
    expect(await updated.everything()).toEqual(await hub.everything());
  }, 30_000);
});

describe('signing in again', () => {
  it('gives the device a new code, and nothing has to be compared', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.mishaps.push('none', 'answer lost');
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.share();
    phone.id = null;
    await phone.does('LoadRepository.confirmLoad', { ...LOAD, directQuantity: '7' });
    expect(await phone.share()).toMatchObject({ trouble: 'signed_out', waiting: 2 });
    phone.id = '9';
    expect(await phone.share()).toMatchObject({ trouble: null, waiting: 0 });
    await phone.does('LoadRepository.confirmLoad', { ...LOAD, directQuantity: '8' });
    await phone.share();
    await laptop.share();
    const numbers = (await phone.rows<{ number: string }>('SELECT transaction_number AS number FROM loads ORDER BY rowid')).map((row) => row.number.slice(9));
    expect(numbers).toEqual(['D221-00001', 'D221-00002', 'D223-00001']);
    await expectSame(hub, phone, laptop);
  });
});

describe('a device that shares no longer', () => {
  it('counts on by itself after the highest number of the server, and what waits goes on waiting', async () => {
    const { hub, phone, laptop } = await twoDevices(async (does) => {
      vi.setSystemTime(new Date('2026-10-01T10:00:00+03:00'));
      await does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-01' });
      await does('FuelRepository.startDieselBatches', { dipLitres: '', pricePerLitreUsd: '1.10' });
      vi.setSystemTime(new Date('2026-10-16T12:00:00+03:00'));
    });
    for (let at = 0; at < 3; at += 1) {
      await laptop.does('LoadRepository.confirmLoad', LOAD);
      await laptop.does('QuarryRepository.confirmPurchase', DELIVERY);
      await laptop.does('StockRepository.recordBatch', STOCK_BATCH);
      await laptop.does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-16' });
    }
    await laptop.share();
    await phone.share();
    phone.online = false;
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.does('StockRepository.recordBatch', STOCK_BATCH);
    const [waits] = await phone.rows<{ id: string }>('SELECT id FROM loads WHERE load_number IS NULL');

    const bytes = await phone.phone.serializeAsync();
    const alone = await Device.open(code, '1', (id) => hub.door(id), bytes);
    open.push(alone);
    await code.notesOf(alone.phone)!.close();
    await code.leaveSharing(alone.phone);
    const byName = async (device: MadeUpServer['copy'] | Device) => (await seriesOf(device.phone)).map(({ kind, prefix, year, next }) => [kind, prefix, year, next]).sort();
    // The app's own counters, without looking at the records: the ones the server looks at first.
    const counters = await alone.rows('SELECT next_number AS next FROM load_number_counters UNION ALL SELECT next_number FROM fuel_batch_counters UNION ALL SELECT next_number FROM stock_items UNION ALL SELECT next_quarry_sequence FROM device_state');
    expect(counters.map((row) => row['next'])).toEqual([4, 5, 4, 4]);
    expect((await byName(alone)).filter(([kind]) => kind === 'company_load' || kind === 'supplier_load')).toEqual((await byName(hub.server.copy)).filter(([kind]) => kind === 'company_load' || kind === 'supplier_load'));

    expect(await alone.does('LoadRepository.confirmLoad', LOAD)).toMatchObject({ loadNumber: 'LOAD-00004' });
    expect(await alone.rows(`SELECT load_number FROM loads WHERE id = '${waits!.id}'`)).toEqual([{ load_number: null }]);
    // Shared again, the one that waited gets its number, and the own one keeps the one that is printed.
    await alone.join('send');
    expect(await alone.rows(`SELECT load_number FROM loads WHERE id = '${waits!.id}'`)).toEqual([{ load_number: 'LOAD-00005' }]);
    await laptop.share();
    await expectSame(hub, alone, laptop);
  });
});

describe('a device that does not share', () => {
  it('works as it always did: its own numbers, and nothing is noted', async () => {
    const server = await MadeUpServer.start(code, async () => undefined);
    const hub = new MadeUpHub(server);
    const alone = await Device.open(code, '1', (id) => hub.door(id), await server.copy.phone.serializeAsync());
    open.push(server, alone);
    const { withTransactionAsync } = alone.phone;
    expect(await alone.does('LoadRepository.confirmLoad', LOAD)).toMatchObject({ loadNumber: 'LOAD-00001' });
    await alone.share();
    expect(alone.asked).toEqual([]);
    expect(code.notesOf(alone.phone)).toBeNull();
    expect(alone.phone.withTransactionAsync).toBe(withTransactionAsync);
    expect(await alone.rows("SELECT name FROM sqlite_temp_schema WHERE type = 'trigger'")).toEqual([]);
    // Looking whether it would be different, and then leaving it, changes nothing either.
    await alone.engine.compare();
    expect(await alone.does('LoadRepository.confirmLoad', LOAD)).toMatchObject({ loadNumber: 'LOAD-00002' });
    expect(await alone.rows('SELECT * FROM sharing_packets')).toEqual([]);
  });
});
