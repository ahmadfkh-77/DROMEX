import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { BadPacket, WAITING } from '../../src/sharing/apply-packet.ts';
import { freshAppRules } from '../helpers/phone-schema.ts';
import { DELIVERY, everything, FILL, FUEL_DELIVERY, LOAD, MadeUpDevice, MadeUpServer, STOCK_BATCH, type Answer, type Do } from '../helpers/sharing.ts';

/**
 * What a phone or laptop did, done again on the server (DEC-734). Two devices
 * without a connection do their work with the app's own code, and send it.
 */

let rules: AppRules;
const open: Array<{ close(): void }> = [];
const zone = process.env['TZ'];

beforeAll(async () => {
  rules = await freshAppRules();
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

/** Diesel at 1.10 a litre, counted in batches since the first of October. */
async function withDiesel(does: Do, litres = '500') {
  vi.setSystemTime(new Date('2026-10-01T10:00:00+03:00'));
  await does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-01', litres });
  await does('FuelRepository.startDieselBatches', { dipLitres: '', pricePerLitreUsd: '1.10' });
  later(0);
}

async function twoDevices(fill: (does: Do) => Promise<unknown> = async () => undefined) {
  const server = await MadeUpServer.start(rules, fill);
  const phone = await MadeUpDevice.like(server, 'K7M2');
  const laptop = await MadeUpDevice.like(server, 'P3QX');
  open.push(server, phone.phone, laptop.phone);
  const rows = <Row = Record<string, unknown>>(sql: string) => server.copy.phone.getAllAsync<Row>(sql);
  return { server, phone, laptop, rows };
}

const saved = (answer: Answer) => {
  expect(answer).toMatchObject({ result: 'saved' });
  return answer as Extract<Answer, { result: 'saved' }>;
};
const later = (minutes: number) => vi.setSystemTime(new Date(Date.parse('2026-10-16T12:00:00+03:00') + minutes * 60_000));

describe('work done without a connection', () => {
  it('is on the server afterwards, and the same on both devices', async () => {
    const { server, phone, laptop } = await twoDevices((does) => withDiesel(does));
    const jobs: Array<[MadeUpDevice, (does: Do) => Promise<unknown>]> = [
      [phone, (does) => does('LoadRepository.confirmLoad', LOAD)],
      [phone, (does) => does('QuarryRepository.confirmPurchase', DELIVERY)],
      [phone, (does) => does('FuelRepository.recordFill', FILL)],
      [phone, (does) => does('StockRepository.recordBatch', STOCK_BATCH)],
      [laptop, (does) => does('ProfileRepository.createCustomer', { type: 'individual', name: 'زبون "x"' })],
      [laptop, (does) => does('LoadRepository.confirmLoad', { ...LOAD, itemId: 'asphalt', directUnitId: 'unit_ton' })],
      [laptop, (does) => does('FuelRepository.recordFill', { ...FILL, litres: '40' })],
      [laptop, (does) => does('StockRepository.recordBatch', { ...STOCK_BATCH, recordDate: '2026-10-14', quantity: '500' })],
    ];
    const works = [];
    for (const [device, action] of jobs) {
      later(works.length);
      works.push([device, await device.work(action, new Date().toISOString())] as const);
    }
    const everySave = [];
    for (const [device, work] of works) {
      const answer = saved(await server.take(device.packet(work)));
      device.knows(answer.records);
      everySave.push(answer);
    }
    for (const device of [phone, laptop]) {
      for (const { rows, records } of everySave) await device.receive(rows, records);
      expect(await everything(device.phone, device.tables)).toEqual(await everything(server.copy.phone, server.copy.tables));
      expect(device.versions).toEqual(server.versions);
      expect(await device.phone.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
    }
  });

  it('holds nothing the device only worked out for itself', async () => {
    const { server, phone, rows } = await twoDevices((does) => withDiesel(does));
    const packet = phone.packet(await phone.work((does) => does('FuelRepository.recordFill', FILL)));
    const portions = packet.rows.find((each) => each.table === 'fuel_batch_allocations')!.added!;
    expect(portions).toHaveLength(1);
    portions[0]!['litres'] = 1;
    const [event] = [{ id: 1, created_at: '2026-10-16T09:00:00.000Z' } as Record<string, string | number | null>];
    for (const { name } of server.copy.tables.get('fuel_allocation_events')!.columns) event![name] ??= null;
    packet.rows.push({ table: 'fuel_allocation_events', added: [event!] });
    saved(await server.take(packet));
    expect(await rows('SELECT * FROM fuel_allocation_events')).toEqual([]);
    expect(await rows('SELECT litres FROM fuel_batch_allocations')).toEqual([{ litres: 60 }]);
    expect(await rows("SELECT price_per_litre_usd_cents AS price, consumption_cost_usd_cents AS cost FROM fuel_movements WHERE movement_type = 'fill'")).toEqual([{ price: 110, cost: 6600 }]);
  });
});

describe('numbers', () => {
  it('come from the server alone, in the order in which it heard of the records', async () => {
    const { server, phone, laptop, rows } = await twoDevices(async (does) => {
      await does('QuarryRepository.confirmPurchase', DELIVERY);
      await does('LoadRepository.confirmLoad', LOAD);
    });
    const first = phone.packet(await phone.work((does) => does('QuarryRepository.confirmPurchase', DELIVERY)));
    const second = laptop.packet(await laptop.work((does) => does('QuarryRepository.confirmPurchase', DELIVERY)));
    expect(first.rows.find((each) => each.table === 'quarry_purchases')!.added![0]!['purchase_number']).toMatch(WAITING);
    saved(await server.take(second));
    saved(await server.take(first));
    const ids = [second, first].map((packet) => packet.rows.find((each) => each.table === 'quarry_purchases')!.added![0]!['id']);
    expect((await rows('SELECT id, purchase_number AS number FROM quarry_purchases ORDER BY rowid')).slice(1)).toEqual([
      { id: ids[0], number: 'SUP-00002' },
      { id: ids[1], number: 'SUP-00003' },
    ]);

    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', LOAD)))));
    expect(await rows('SELECT load_number AS number, load_number_series_name AS name, transaction_number LIKE \'%-K7M2-00001\' AS phone FROM loads ORDER BY rowid')).toEqual([
      expect.objectContaining({ phone: 0 }),
      expect.objectContaining({ phone: 1, name: expect.any(String) }),
    ]);
    const numbers = (await rows<{ number: string }>('SELECT load_number AS number FROM loads ORDER BY rowid')).map((row) => row.number);
    expect(numbers[1]).toBe(numbers[0]!.replace('00001', '00002'));
    expect(await rows('SELECT load_number FROM load_number_issues')).toHaveLength(2);
    expect(JSON.stringify(await everything(server.copy.phone, server.copy.tables))).not.toContain(WAITING);
  });

  it('count on for the next record, for batches and stock too', async () => {
    const { server, phone, laptop, rows } = await twoDevices(async (does) => {
      await withDiesel(does);
      await does('StockRepository.recordBatch', STOCK_BATCH);
    });
    for (const device of [phone, laptop]) {
      saved(await server.take(device.packet(await device.work((does) => does('StockRepository.recordBatch', { ...STOCK_BATCH, quantity: '5' })))));
      saved(await server.take(device.packet(await device.work((does) => does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-16' })))));
    }
    expect((await rows('SELECT sequence, batch_number AS number FROM stock_batches ORDER BY rowid')).map((row) => [row['sequence'], String(row['number']).slice(-3)])).toEqual([[1, '001'], [2, '002'], [3, '003']]);
    expect((await rows('SELECT sequence, batch_number AS number FROM fuel_batches ORDER BY rowid')).map((row) => [row['sequence'], row['number']])).toEqual([[1, 'DSL-2026-00001'], [2, 'DSL-2026-00002'], [3, 'DSL-2026-00003']]);
    expect(await rows("SELECT next_number AS next FROM stock_items WHERE item_id = 'cement'")).toEqual([{ next: 4 }]);
  });

  it('stay with a record that the device changes before it heard of the number', async () => {
    const { server, phone, rows } = await twoDevices();
    const made = await phone.work((does) => does('QuarryRepository.confirmPurchase', DELIVERY));
    const id = String(made.rows.find((each) => each.table === 'quarry_purchases')!.added![0]!['id']);
    const cancelled = await phone.work((does) => does('QuarryRepository.cancelPurchase', id, 'Made up'));
    // The device still has its own text where the number will be.
    cancelled.rows.find((each) => each.table === 'quarry_purchases')!.changed![0]!['purchase_number'] = `${WAITING}${id}`;
    phone.knows(saved(await server.take(phone.packet(made))).records);
    saved(await server.take(phone.packet(cancelled)));
    expect(await rows('SELECT purchase_number AS number, status FROM quarry_purchases')).toEqual([{ number: 'SUP-00001', status: 'Cancelled' }]);
  });

  it('count on after those a device gave by itself before it shared', async () => {
    const { server, phone, laptop, rows } = await twoDevices(async (does) => {
      await withDiesel(does);
      await does('LoadRepository.confirmLoad', LOAD);
    });
    // Everything this phone did on its own goes in one packet, with the numbers that stand on the paper.
    const alone = await phone.work(async (does) => {
      await does('LoadRepository.confirmLoad', LOAD);
      await does('LoadRepository.confirmLoad', LOAD);
      await does('QuarryRepository.confirmPurchase', DELIVERY);
      await does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-16' });
      await does('StockRepository.recordBatch', STOCK_BATCH);
      await does('StockRepository.recordBatch', STOCK_BATCH);
    }).then(async (work) => ({ ...work, rows: await phone.withOwnNumbers(work.rows) }));
    saved(await server.take(phone.packet(alone)));
    expect(await rows('SELECT load_number AS number FROM loads ORDER BY rowid')).toEqual([{ number: 'LOAD-00001' }, { number: 'LOAD-00002' }, { number: 'LOAD-00003' }]);

    for (const action of [
      (does: Do) => does('LoadRepository.confirmLoad', LOAD),
      (does: Do) => does('QuarryRepository.confirmPurchase', DELIVERY),
      (does: Do) => does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-16' }),
      (does: Do) => does('StockRepository.recordBatch', STOCK_BATCH),
    ]) saved(await server.take(laptop.packet(await laptop.work(action))));
    const last = async (column: string, table: string) => String((await rows(`SELECT "${column}" AS number FROM "${table}" ORDER BY rowid DESC LIMIT 1`))[0]!['number']);
    expect(await last('load_number', 'loads')).toBe('LOAD-00004');
    expect(await last('purchase_number', 'quarry_purchases')).toBe('SUP-00002');
    expect(await last('batch_number', 'fuel_batches')).toBe('DSL-2026-00003');
    expect(await last('batch_number', 'stock_batches')).toMatch(/-0*3$/);
    // Somebody on the website counts on from there too.
    await server.website((does) => does('LoadRepository.confirmLoad', LOAD));
    expect(await last('load_number', 'loads')).toBe('LOAD-00005');
  });

  it('fit in between when some records of one packet have a number and some wait', async () => {
    const { server, phone, rows } = await twoDevices();
    const work = await phone.work(async (does) => {
      for (const quantity of ['1', '2', '3']) await does('StockRepository.recordBatch', { ...STOCK_BATCH, quantity });
      for (const cubicMetres of ['1', '2', '3']) await does('QuarryRepository.confirmPurchase', { ...DELIVERY, quantityCubicMetres: cubicMetres });
    });
    const own = await phone.withOwnNumbers(work.rows);
    for (const table of ['stock_batches', 'quarry_purchases']) {
      const [withNumbers, without] = [own, work.rows].map((all) => all.find((each) => each.table === table)!.added!);
      for (const at of [0, 2]) withNumbers![at] = without!.find((row) => row['id'] === withNumbers![at]!['id'])!;
    }
    saved(await server.take(phone.packet({ ...work, rows: own })));
    expect((await rows('SELECT batch_number AS number, sequence FROM stock_batches ORDER BY rowid')).map((row) => [String(row['number']).slice(-3), row['sequence']])).toEqual([['003', 3], ['002', 2], ['004', 4]]);
    expect((await rows('SELECT purchase_number AS number FROM quarry_purchases ORDER BY rowid')).map((row) => String(row['number']).slice(-5))).toEqual(['00003', '00002', '00004']);
    expect(await rows('SELECT next_number AS next FROM stock_items')).toEqual([{ next: 5 }]);
  });

  it('are in everything the same save says of a new load', async () => {
    const { server, phone, rows } = await twoDevices((does) =>
      does('ContractQuantitiesRepository.createItem', 'road', { name: 'Slabs', unitId: 'unit_m3', quantity: '100', unitPriceUsd: '', materialIds: [LOAD.itemId] }),
    );
    const [target] = await rows<{ id: string }>('SELECT id FROM contract_items');
    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', { ...LOAD, projectId: 'road', contractItemId: target!.id })))));
    const [load] = await rows<{ number: string }>('SELECT load_number AS number FROM loads');
    expect(load!.number).toMatch(/^[A-Z]+-\d+$/);
    expect(await rows("SELECT json_extract(details_json, '$.reference') AS reference FROM contract_item_history WHERE kind = 'load_linked'")).toEqual([{ reference: load!.number }]);
  });

  it('wait for the record they belong to', async () => {
    const { server, phone } = await twoDevices();
    const work = await phone.work((does) => does('ProfileRepository.createCustomer', { type: 'individual', name: 'Made-up' }));
    work.rows[0]!.added![0]!['notes'] = `See ${WAITING}not-there`;
    expect(await server.take(phone.packet(work))).toMatchObject({ result: 'refused', reason: 'needs_another' });
  });
});

describe('two people with the same record', () => {
  const rename = (name: string) => (does: Do) => does('QuarryRepository.updateSupplier', 'quarry', { name });

  it('the second is told who was faster, and nothing of it is saved', async () => {
    const { server, phone, laptop, rows } = await twoDevices();
    const first = phone.packet(await phone.work(rename('Road Company')));
    const second = laptop.packet(await laptop.work(rename('Roads & Co')));
    saved(await server.take(first));
    const before = await everything(server.copy.phone, server.copy.tables);
    expect(await server.take(second)).toEqual({ result: 'refused', reason: 'changed_elsewhere', records: [{ table: 'suppliers', id: 'quarry' }] });
    expect(await everything(server.copy.phone, server.copy.tables)).toEqual(before);
    expect(await rows("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Road Company' }]);

    // After looking at it, the person can still say: mine.
    expect(await server.take({ ...second, records: [['suppliers', 'quarry', 2]] })).toMatchObject({ result: 'saved' });
    expect(await rows("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Roads & Co' }]);
  });

  it('different records do not get in each other\'s way', async () => {
    const { server, phone, laptop } = await twoDevices();
    const first = phone.packet(await phone.work(rename('Road Company')));
    const second = laptop.packet(await laptop.work((does) => does('QuarryRepository.updateSupplier', 'oil', { name: 'Fuel Two' })));
    saved(await server.take(first));
    saved(await server.take(second));
  });

  it('a price the server worked out is no change by a person', async () => {
    const { server, phone, laptop, rows } = await twoDevices(async (does) => {
      await withDiesel(does, '100');
      await does('FuelRepository.recordFill', { ...FILL, litres: '60' });
      later(2);
      await does('FuelRepository.recordFill', { ...FILL, litres: '50' });
    });
    const [early, late] = (await rows<{ id: string }>("SELECT id FROM fuel_movements WHERE movement_type = 'fill' ORDER BY confirmed_at")).map((row) => row.id);
    // Ten litres of the second fill have no batch yet. The delivery gives them one, and the fill another price.
    const cancelLate = phone.packet(await phone.work((does) => does('FuelRepository.cancelMovement', late, 'Made up')));
    const more = laptop.packet(await laptop.work((does) => does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-10', litres: '500', pricePerLitreUsd: '2.00' })));
    saved(await server.take(more));
    expect(server.versions.get(`fuel_movements ${late}`)).toBe(2);
    expect(cancelLate.records).toContainEqual(['fuel_movements', late, 1]);
    // The phone knew the old price. The new one stays with the fill, also when it is cancelled.
    const price = (await rows(`SELECT price_per_litre_usd_cents AS cents FROM fuel_movements WHERE id = '${late}'`))[0]!['cents'];
    expect(cancelLate.rows.find((each) => each.table === 'fuel_movements')!.changed!.find((row) => row['id'] === late)!['price_per_litre_usd_cents']).not.toBe(price);
    saved(await server.take(cancelLate));
    expect(await rows(`SELECT price_per_litre_usd_cents AS cents FROM fuel_movements WHERE id = '${late}'`)).toEqual([{ cents: price }]);
    expect(await rows(`SELECT id, status FROM fuel_movements WHERE movement_type = 'fill' ORDER BY confirmed_at`)).toEqual([{ id: early, status: 'Active' }, { id: late, status: 'Cancelled' }]);
  });

  it('may not both give the same name, plate or day', async () => {
    const { server, phone, laptop } = await twoDevices();
    const truck = { plate: 'B 777' };
    const first = phone.packet(await phone.work((does) => does('LoadRepository.createTruck', truck)));
    const second = laptop.packet(await laptop.work((does) => does('LoadRepository.createTruck', { plate: 'b 777' })));
    saved(await server.take(first));
    const id = String(first.rows.find((each) => each.table === 'truck_profiles')!.added![0]!['id']);
    expect(await server.take(second)).toEqual({ result: 'refused', reason: 'taken', records: [{ table: 'truck_profiles', id }] });
  });

  it('may take money for the same load only until it is paid', async () => {
    const { server, phone, laptop, rows } = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await rows<{ id: string }>('SELECT id FROM loads');
    const pay = (amountUsd: string) => (does: Do) => does('FinancialRepository.recordPayment', { targetType: 'load', targetId: load!.id, amountUsd, paymentDate: '2026-10-16' });
    const first = phone.packet(await phone.work(pay('500')));
    const second = laptop.packet(await laptop.work(pay('300')));
    const third = laptop.packet(await laptop.work(pay('100')));
    saved(await server.take(first));
    // The load itself is only different because it is partly paid now, and that follows from the payments.
    saved(await server.take(second));
    // The laptop thought it was partly paid. It is paid: 800 of 800.
    expect(await rows('SELECT payment_status AS status FROM loads')).toEqual([{ status: 'Paid' }]);
    expect(await server.take(third)).toEqual({ result: 'refused', reason: 'paid_more', records: [{ table: 'loads', id: load!.id }] });
    expect(await rows('SELECT sum(amount_usd_cents) AS paid FROM payment_entries')).toEqual([{ paid: 80_000 }]);
  });
});

describe('the history of the diesel batches', () => {
  it('says which entry made a fill take from other batches', async () => {
    const { server, phone, rows } = await twoDevices(async (does) => {
      await withDiesel(does, '100');
      await does('FuelRepository.recordFill', { ...FILL, recordDate: '2026-10-12', litres: '150' });
      await does('FuelRepository.recordFill', { ...FILL, recordDate: '2026-10-13', litres: '20' });
    });
    const [first, second] = await rows<{ id: string }>("SELECT id FROM fuel_movements WHERE movement_type = 'fill' ORDER BY rowid");
    const history = () => rows<{ fill: string; cause: string | null }>('SELECT movement_id AS fill, caused_by_movement_id AS cause FROM fuel_allocation_events ORDER BY id');
    // A delivery that was forgotten.
    const late = await phone.work((does) => does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-10', pricePerLitreUsd: '2.00' }));
    const answer = saved(await server.take(phone.packet(late)));
    const [delivery] = await rows<{ id: string }>("SELECT id FROM fuel_movements WHERE movement_type = 'delivery' ORDER BY rowid DESC LIMIT 1");
    expect(await history()).toEqual([{ fill: first!.id, cause: delivery!.id }, { fill: second!.id, cause: delivery!.id }]);
    // A fill that is taken back: the other one moved because of it.
    await phone.receive(answer.rows, answer.records);
    const taken = saved(await server.take(phone.packet(await phone.work((does) => does('FuelRepository.cancelMovement', first!.id, 'Typed twice')))));
    expect((await history()).slice(2)).toEqual([{ fill: second!.id, cause: first!.id }]);
    // A batch is closed by hand. The fill moves to the next one and gets its price, but nobody did anything to a fill.
    await phone.receive(taken.rows, taken.records);
    const [opening] = await rows<{ id: string }>("SELECT id FROM fuel_batches WHERE kind = 'opening'");
    const close = phone.packet(await phone.work((does) => does('FuelRepository.closeDieselBatch', opening!.id, '2026-10-11', 'Made up')));
    expect(close.rows.find((each) => each.table === 'fuel_movements')!.changed!.map((row) => row['id'])).toEqual([second!.id]);
    saved(await server.take(close));
    expect((await history()).slice(3)).toEqual([{ fill: second!.id, cause: null }]);
  });
});

describe('something that is already paid', () => {
  const CHANGE = { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity: '10', unitPriceUsd: '80', destinationAddress: 'Beirut site', notes: '', correctionReason: 'Made up', driverId: 'omar' };
  /** 300 of 800 are paid, and then 200 more, which changes nothing of the load itself. */
  async function partlyPaid() {
    const devices = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await devices.rows<{ id: string }>('SELECT id FROM loads');
    const pay = (amountUsd: string) => (does: Do) => does('FinancialRepository.recordPayment', { targetType: 'load', targetId: load!.id, amountUsd, paymentDate: '2026-10-16' });
    saved(await devices.server.take(devices.laptop.packet(await devices.laptop.work(pay('300')))));
    const refused = { result: 'refused', reason: 'paid_more', records: [{ table: 'loads', id: load!.id }] };
    /** As a person who knows that somebody else changed the load. */
    const anyway = async (action: (does: Do) => Promise<unknown>) => {
      const work = await devices.phone.work(action);
      return devices.server.take(devices.phone.packet(work, { records: [['loads', load!.id, 2]] }));
    };
    return { ...devices, id: load!.id, pay, refused, anyway };
  }

  it('can still be corrected, also to less than was paid, as on one phone', async () => {
    const { rows, id, anyway } = await partlyPaid();
    saved(await anyway((does) => does('LoadRepository.correctLoad', id, { ...CHANGE, directQuantity: '2' })));
    expect(await rows('SELECT final_total_usd_cents AS cents, payment_status AS status FROM loads')).toEqual([{ cents: 16_000, status: 'Overpaid' }]);
  });

  it('is not cancelled, and does not lose its price', async () => {
    for (const action of [(id: string) => (does: Do) => does('LoadRepository.cancelLoad', id, 'Made up'), (id: string) => (does: Do) => does('LoadRepository.correctLoad', id, { ...CHANGE, unitPriceUsd: '' })]) {
      const { id, refused, anyway } = await partlyPaid();
      expect(await anyway(action(id))).toEqual(refused);
    }
  });
});

describe('a first batch of the same thing on two devices', () => {
  it('is no conflict: the app added the stock item by itself', async () => {
    const { server, phone, laptop, rows } = await twoDevices();
    const first = phone.packet(await phone.work((does) => does('StockRepository.recordBatch', STOCK_BATCH)));
    later(5);
    const second = laptop.packet(await laptop.work((does) => does('StockRepository.recordBatch', { ...STOCK_BATCH, quantity: '7' })));
    saved(await server.take(first));
    saved(await server.take(second));
    expect(await rows('SELECT sequence, quantity FROM stock_batches ORDER BY sequence')).toEqual([{ sequence: 1, quantity: 1000 }, { sequence: 2, quantity: 7 }]);
    expect(await rows('SELECT item_id AS item, next_number AS next FROM stock_items')).toEqual([{ item: 'cement', next: 3 }]);
  });

  it('is one when they count it in another unit', async () => {
    const { server, phone, laptop } = await twoDevices();
    const first = phone.packet(await phone.work((does) => does('StockRepository.recordBatch', STOCK_BATCH)));
    const second = laptop.packet(await laptop.work((does) => does('StockRepository.recordBatch', STOCK_BATCH)));
    second.rows.find((each) => each.table === 'stock_items')!.added![0]!['unit_symbol'] = 't';
    saved(await server.take(first));
    expect(await server.take(second)).toMatchObject({ result: 'refused', reason: 'changed_elsewhere', records: [{ table: 'stock_items', id: 'cement' }] });
  });
});

describe('asphalt and concrete', () => {
  const BITUMEN = { recordDate: '2026-10-05', supplierId: 'oil', invoiceNumber: '1', ticketNumber: '', gradeId: 'bitumen_grade_60_70', kg: '1000', priceBasis: 'per_ton', price: '', vat: { mode: 'none', ratePercent: '' }, notes: '' };
  const ASPHALT = { ...LOAD, itemId: 'asphalt', directUnitId: 'unit_ton', directQuantity: '16' };
  /** Two batches of bitumen, 50 kg of it for 1.6 t of asphalt, and one batch of cement, 350 kg in a cubic metre. */
  const plant = () =>
    twoDevices(async (does) => {
      await does('BitumenRepository.recordDelivery', BITUMEN);
      await does('BitumenRepository.recordDelivery', { ...BITUMEN, recordDate: '2026-10-06', invoiceNumber: '2' });
      await does('BitumenRepository.saveRule', { itemId: 'asphalt', enabled: true, aggregateTons: '1.6', bitumenKg: '50', countFrom: '2026-10-01' });
      await does('StockRepository.recordBatch', { ...STOCK_BATCH, quantity: '10000' });
      await does('StockRepository.saveRule', { loadItemId: 'concrete', unitId: 'unit_m3', perQuantity: '1', effectiveFrom: '2026-10-01', lines: [{ stockItemId: 'cement', amount: '350' }] });
    });
  const usedBitumen = 'SELECT batch_id AS batch, round(sum(kg)) AS kg FROM bitumen_use GROUP BY batch_id HAVING round(sum(kg)) <> 0';

  it('the server counts what a load used, whatever the device says', async () => {
    const { server, phone, rows } = await plant();
    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', ASPHALT)))));
    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', LOAD)))));
    expect(await rows(usedBitumen)).toEqual([expect.objectContaining({ kg: 500 })]);
    expect(await rows("SELECT sum(quantity) AS kg, source FROM stock_use GROUP BY source")).toEqual([{ kg: 3500, source: 'load' }]);
    // The device looked at its stock too, and worked out the same. That is not counted twice.
    const looked = await phone.work(async (does) => {
      await does('BitumenRepository.syncUse');
      await does('StockRepository.syncUse');
    });
    expect(looked.rows.map((each) => each.table).sort()).toEqual(['bitumen_use', 'stock_use']);
    saved(await server.take(phone.packet(looked)));
    expect(await rows(usedBitumen)).toEqual([expect.objectContaining({ kg: 500 })]);
    expect(await rows('SELECT sum(quantity) AS kg FROM stock_use')).toEqual([{ kg: 3500 }]);
  });

  it('a load is moved to another batch by one of two people, not by both', async () => {
    const { server, phone, laptop, rows } = await plant();
    const { rows: made, records } = await server.website(async (does) => {
      await does('LoadRepository.confirmLoad', ASPHALT);
      await does('BitumenRepository.syncUse');
    });
    for (const device of [phone, laptop]) await device.receive(made, records);
    const [load] = await rows<{ id: string }>('SELECT id FROM loads');
    const other = (await rows<{ id: string }>('SELECT id FROM bitumen_batches ORDER BY sequence'))[1]!.id;
    const move = (does: Do) => does('BitumenRepository.moveLoad', load!.id, other);
    const first = phone.packet(await phone.work(move));
    const second = laptop.packet(await laptop.work(move));
    saved(await server.take(first));
    expect(await rows(usedBitumen)).toEqual([{ batch: other, kg: 500 }]);
    expect(await server.take(second)).toEqual({ result: 'refused', reason: 'changed_elsewhere', records: [{ table: 'loads', id: load!.id }] });
    expect(await rows(usedBitumen)).toEqual([{ batch: other, kg: 500 }]);
  });

  const truck = (batchId: string, kg: string) => (does: Do) =>
    does('BitumenRepository.recordFill', { recordDate: '2026-10-16', truckId: 'mixer', batchId, destinationType: 'project', projectId: 'road', companySiteId: '', layerNote: '', kg, ticketNumber: '', notes: '' });

  it('stock that two people used is saved twice, also when it is more than there was (DEC-733)', async () => {
    const { server, phone, laptop, rows } = await plant();
    const use = (does: Do) => does('StockRepository.recordUse', { itemId: 'cement', quantity: '6000', usedOn: '2026-10-16', note: '' });
    const first = phone.packet(await phone.work(use));
    const second = laptop.packet(await laptop.work(use));
    saved(await server.take(first));
    saved(await server.take(second));
    expect(await rows('SELECT sum(quantity) AS kg FROM stock_use')).toEqual([{ kg: 12_000 }]);
    // The app shows how much is missing, and goes on working.
    const seen = await new rules.SqliteStockRepository(server.copy.phone).getOverview();
    expect(seen.items.flatMap((item) => item.batches.map((batch) => batch.remainingQuantity))).toEqual([-2000]);
    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', LOAD)))));
  });

  it('and so are two trucks with bitumen, and two fills of diesel (DEC-733)', async () => {
    const { server, phone, laptop, rows } = await plant();
    const [batch] = await rows<{ id: string }>('SELECT id FROM bitumen_batches ORDER BY sequence');
    const first = phone.packet(await phone.work(truck(batch!.id, '700')));
    const second = laptop.packet(await laptop.work(truck(batch!.id, '700')));
    saved(await server.take(first));
    saved(await server.take(second));
    expect(await rows('SELECT batch_id AS batch, sum(kg) AS kg FROM bitumen_fill_portions GROUP BY 1')).toEqual([{ batch: batch!.id, kg: 1400 }]);
    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', ASPHALT)))));

    const tank = await twoDevices((does) => withDiesel(does, '100'));
    for (const device of [tank.phone, tank.laptop]) saved(await tank.server.take(device.packet(await device.work((does) => does('FuelRepository.recordFill', FILL)))));
    let diesel: unknown;
    await tank.server.website(async (does) => {
      diesel = await does('FuelRepository.getBatchOverview');
    });
    expect(diesel).toMatchObject({ overfillAlert: true, outstandingShortfallLitres: 20 });
  });

  it('a load is not moved to a batch in which somebody else left too little', async () => {
    const { server, phone, laptop, rows } = await plant();
    const { rows: made, records } = await server.website(async (does) => {
      await does('LoadRepository.confirmLoad', ASPHALT);
      await does('BitumenRepository.syncUse');
    });
    for (const device of [phone, laptop]) await device.receive(made, records);
    const [load] = await rows<{ id: string }>('SELECT id FROM loads');
    const other = (await rows<{ id: string }>('SELECT id FROM bitumen_batches ORDER BY sequence'))[1]!.id;
    const fill = phone.packet(await phone.work(truck(other, '700')));
    const move = laptop.packet(await laptop.work((does) => does('BitumenRepository.moveLoad', load!.id, other)));
    saved(await server.take(fill));
    expect(await server.take(move)).toEqual({ result: 'refused', reason: 'changed_elsewhere', records: [{ table: 'bitumen_batches', id: other }] });
  });

  it('what somebody measured counts only against what the server expects', async () => {
    const { server, phone, laptop, rows } = await plant();
    const [batch] = await rows<{ id: string }>('SELECT id FROM bitumen_batches ORDER BY sequence');
    const measured = laptop.packet(await laptop.work((does) => does('BitumenRepository.adjustBatch', batch!.id, '900', 'Measured')));
    const again = laptop.packet(await laptop.work((does) => does('ProfileRepository.createCustomer', { type: 'individual', name: 'Made-up' })));
    saved(await server.take(phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', ASPHALT)))));
    expect(await server.take(measured)).toEqual({ result: 'refused', reason: 'changed_elsewhere', records: [{ table: 'bitumen_batches', id: batch!.id }] });
    saved(await server.take(again));
    // A batch that comes in the same save: nobody else can have used it.
    const both = await laptop.work(async (does) => {
      const { id } = await does<{ id: string }>('BitumenRepository.recordDelivery', { ...BITUMEN, invoiceNumber: '3' });
      await does('BitumenRepository.adjustBatch', id, '900', 'Measured');
      await does('BitumenRepository.adjustBatch', id, '800', 'Measured');
    });
    saved(await server.take(laptop.packet(both)));
    const calm = await plant();
    const [same] = await calm.rows<{ id: string }>('SELECT id FROM bitumen_batches ORDER BY sequence');
    saved(await calm.server.take(calm.laptop.packet(await calm.laptop.work((does) => does('BitumenRepository.adjustBatch', same!.id, '900', 'Measured')))));
  });
});

describe('what a device may not do', () => {
  it('point to something the server does not have', async () => {
    const { server, phone } = await twoDevices();
    const customer = await phone.work((does) => does('ProfileRepository.createCustomer', { type: 'individual', name: 'Not sent yet' }));
    const id = String(customer.rows.find((each) => each.table === 'customers')!.added![0]!['id']);
    const load = phone.packet(await phone.work((does) => does('LoadRepository.confirmLoad', { ...LOAD, customerId: id })));
    expect(await server.take(load)).toEqual({ result: 'refused', reason: 'needs_another', records: [{ table: 'customers', id }] });
    saved(await server.take(phone.packet(customer)));
    saved(await server.take(load));
  });

  it('break a rule of the app', async () => {
    const { server, phone, rows } = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await rows('SELECT * FROM loads');
    const { photos_json: _none, ...row } = load as Record<string, never>;
    const packet = (changed: Record<string, unknown>) => ({ ...phone.packet({ id: '0f0e0d0c-0b0a-4908-8706-050403020100', madeAt: '2026-10-16T09:00:00.000Z', rows: [{ table: 'loads', changed: [{ ...row, ...changed } as never] }], records: [{ table: 'loads', id: String(load!['id']) }] }) });
    expect(await server.take(packet({ load_number: 'MY-1' }))).toMatchObject({ result: 'refused', reason: 'not_allowed' });
    expect(await server.take(packet({ status: 'Whatever' }))).toMatchObject({ result: 'refused', reason: 'not_allowed' });
    await expect(server.take(packet({ something: 'else' }))).rejects.toThrow(BadPacket);
  });

  it('take away or rewrite what the app never takes away or rewrites', async () => {
    const { server, phone } = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const send = (rows: never[]) => server.take({ ...phone.packet({ id: '0f0e0d0c-0b0a-4908-8706-050403020100', madeAt: '2026-10-16T09:00:00.000Z', rows, records: [] }) });
    await expect(send([{ table: 'customers', removed: [['customer']] }] as never[])).rejects.toThrow(BadPacket);
    const [issue] = await server.copy.phone.getAllAsync('SELECT * FROM load_number_issues');
    await expect(send([{ table: 'load_number_issues', changed: [issue] }] as never[])).rejects.toThrow(BadPacket);
  });
});
