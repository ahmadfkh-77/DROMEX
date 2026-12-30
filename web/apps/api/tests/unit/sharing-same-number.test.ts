import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DELIVERY, FUEL_DELIVERY, LOAD, STOCK_BATCH, type Do } from '../helpers/sharing.ts';
import { Device, expectSame, freshDeviceCode, openTwoDevices, type DeviceCode, type MadeUpHub, type Question } from '../helpers/sharing-device.ts';
import { BITUMEN } from '../helpers/sharing-trial.ts';

/**
 * An old copy of the server was put back, and a number it does not know of any
 * more was given a second time (OQ-216). A person says whether it is another
 * record, and then both stay. Every record is made up.
 */

let code: DeviceCode;
const open: Array<{ close(): void }> = [];
const zone = process.env['TZ'];

beforeAll(async () => {
  code = await freshDeviceCode();
}, 60_000);
beforeEach(() => {
  process.env['TZ'] = 'Asia/Beirut';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00+02:00') });
});
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
  for (const each of open.splice(0)) each.close();
});

const load = (quantity: string, more: object = {}) => (does: Do) => does<{ id: string }>('LoadRepository.confirmLoad', { ...LOAD, directQuantity: quantity, ...more });
const REASON = 'On the server, another load already had this number.';

/**
 * Both devices and the server know what was there `before`. Then comes `lost`
 * from the phone, an old copy of the server is put back, and somebody else
 * enters something `meanwhile`, before the phone is back.
 */
async function putBack(does: { before?: (does: Do) => Promise<unknown>; lost: (does: Do) => Promise<unknown>; meanwhile: (does: Do) => Promise<unknown> }) {
  const { hub, phone, laptop } = await openTwoDevices(code, open, does.before);
  const copy = await hub.server.copy.phone.serializeAsync();
  await does.lost(phone.does);
  await phone.share();
  await laptop.share();
  await expectSame(hub, phone, laptop);
  await hub.putBack(copy);
  open.push({ close: () => hub.server.close() });
  const other = await Device.open(code, '7', (id) => hub.door(id));
  open.push(other);
  await other.join();
  await does.meanwhile(other.does);
  expect(await other.share()).toMatchObject({ refused: 0, waiting: 0 });
  // Everybody signs in again.
  phone.id = '8';
  laptop.id = '9';
  await phone.share();
  expect(phone.engine.current.trouble).toBe('compare');
  return { hub, phone, laptop, other };
}
async function onlyQuestion(device: Device): Promise<Question> {
  const questions = await device.engine.questions();
  expect(questions).toHaveLength(1);
  return questions[0]!;
}
const loads = async (hub: MadeUpHub) => {
  const rows = await hub.server.copy.phone.getAllAsync<{ number: string; quantity: number }>('SELECT load_number AS number, billed_quantity AS quantity FROM loads ORDER BY load_number');
  return Object.fromEntries(rows.map(({ number, quantity }) => [number, quantity]));
};

describe('a load whose number was given to another one', () => {
  const story = () => putBack({ before: load('10'), lost: load('12'), meanwhile: load('20') });

  it('is another load: both stay, and it gets the next number', async () => {
    const { hub, phone, laptop } = await story();
    await phone.join('send');
    const question = await onlyQuestion(phone);
    expect(question).toMatchObject({ about: 'number_taken', table: 'loads', title: 'Load: LOAD-00002 · Ready-mix C30 · 12 m³', choices: ['another', 'same', 'mine'], correct: null, held: 0 });
    expect(question.differences).toContainEqual({ label: 'Quantity', server: '20', mine: '12' });

    await phone.engine.answer(question.id, { choice: 'another' });
    await phone.share();
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 20, 'LOAD-00003': 12 });

    // The other device still knows it by the old number. Nothing is asked there, and the old number does not come back.
    expect(await laptop.join('send')).toMatchObject({ here: 0, different: 0 });
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 20, 'LOAD-00003': 12 });
    expect(hub.broken).toEqual([]);
  });

  it('can still be found by its old number, everywhere, and its receipt says so', async () => {
    const { hub, phone, laptop } = await story();
    await phone.join('send');
    await phone.engine.answer((await onlyQuestion(phone)).id, { choice: 'another' });
    await phone.share();
    await laptop.join();
    await phone.share();
    for (const place of [phone.does, laptop.does]) {
      const mine = (await place<Array<Record<string, unknown>>>('LoadRepository.listLoads')).find((each) => each['billedQuantity'] === 12)!;
      expect(mine).toMatchObject({ loadNumber: 'LOAD-00003', confirmedAt: expect.any(String), unitPriceUsd: 80 });
      expect(mine['correctionHistory']).toEqual([
        { correctedAt: '2026-12-30T10:00:00.000Z', correctedBy: 'DROMEX', reason: REASON, changes: [{ field: 'Load number', originalValue: 'LOAD-00002', newValue: 'LOAD-00003' }] },
      ]);
      for (const kind of ['receipt', 'authorization']) expect(code.receiptIdentity(mine, kind)).toMatchObject({ loadNumber: 'LOAD-00003', replaces: expect.stringContaining('LOAD-00002') });
      expect(code.numbersOf(mine)).toContain('LOAD-00002');
      const found = await place<Array<{ title: string }>>('WorkspaceRepository.search', 'load-00002');
      expect(found.map(({ title }) => title).sort()).toEqual(['LOAD-00002', 'LOAD-00003']);
    }
    await expectSame(hub, phone, laptop);
  });

  it('waits for its number without internet, like a new load', async () => {
    const { hub, phone, laptop } = await story();
    await phone.join('send');
    phone.online = false;
    const question = await onlyQuestion(phone);
    await phone.engine.answer(question.id, { choice: 'another' });
    expect(await phone.engine.numberNow(question.recordId!)).toBeNull();
    const mine = (await phone.does<Array<Record<string, unknown>>>('LoadRepository.listLoads')).find((each) => each['billedQuantity'] === 12)!;
    expect(mine['loadNumber']).toBe(`Waiting for number (${code.referenceOf(String(mine['id']))})`);
    // It can be corrected meanwhile, and keeps what it was called before.
    await phone.does('LoadRepository.correctLoad', mine['id'], { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity: '13', unitPriceUsd: '80', destinationAddress: 'Beirut site', notes: '', correctionReason: 'Made up', driverId: 'omar' });
    phone.online = true;
    await phone.share();
    // What the page says once it is known.
    expect(await phone.engine.numberNow(question.recordId!)).toBe('LOAD-00003');
    await laptop.join();
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 20, 'LOAD-00003': 13 });
    const [row] = await laptop.rows<{ history: string }>("SELECT correction_history_json AS history FROM loads WHERE load_number = 'LOAD-00003'");
    expect(JSON.parse(row!.history).map((each: { reason: string }) => each.reason)).toEqual([REASON, 'Made up']);
    expect(row!.history).not.toContain('WAITING');
  });

  it('was changed again before anybody was asked', async () => {
    const { hub, phone, laptop, other } = await putBack({ before: load('10'), lost: load('12'), meanwhile: async () => undefined });
    await phone.engine.compare();
    phone.online = false;
    await phone.engine.begin('send');
    const mine = (await phone.does<Array<Record<string, unknown>>>('LoadRepository.listLoads')).find((each) => each['billedQuantity'] === 12)!;
    await phone.does('LoadRepository.cancelLoad', mine['id'], 'Made up');
    await load('20')(other.does);
    await other.share();
    phone.online = true;
    await phone.share();
    const question = await onlyQuestion(phone);
    expect(question.held).toBe(1);
    await phone.engine.answer(question.id, { choice: 'another' });
    await phone.share();
    await laptop.join();
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await laptop.rows("SELECT load_number, status, correction_history_json LIKE '%LOAD-00002%' AS found FROM loads WHERE billed_quantity = 12")).toEqual([{ load_number: 'LOAD-00003', status: 'Cancelled', found: 1 }]);
  });

  it('or the same load, entered twice: only one stays, as before', async () => {
    for (const [choice, quantity] of [['same', 20], ['mine', 12]] as const) {
      const { hub, phone } = await story();
      await phone.join('send');
      await phone.engine.answer((await onlyQuestion(phone)).id, { choice });
      await phone.share();
      expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': quantity });
    }
  });

  it('is asked about once for each of them, and a number that is free stays', async () => {
    const { hub, phone, laptop } = await putBack({
      lost: async (does) => { for (const quantity of ['11', '12', '13']) await load(quantity)(does); },
      meanwhile: async (does) => { for (const quantity of ['21', '22']) await load(quantity)(does); },
    });
    await phone.join('send');
    for (let left = 2; left > 0; left -= 1) {
      await phone.engine.answer((await onlyQuestion(phone)).id, { choice: 'another' });
      await phone.share();
    }
    expect(await phone.engine.questions()).toEqual([]);
    const now = await loads(hub);
    expect(now).toMatchObject({ 'LOAD-00001': 21, 'LOAD-00002': 22, 'LOAD-00003': 13 });
    expect([now['LOAD-00004'], now['LOAD-00005']].sort()).toEqual([11, 12]);
    await laptop.join('send');
    await phone.share();
    await expectSame(hub, phone, laptop);
  });

  it('is no question when the phone was faster than anybody else', async () => {
    const { hub, phone, laptop } = await putBack({ before: load('10'), lost: load('12'), meanwhile: async () => undefined });
    await phone.join('send');
    expect(await phone.engine.questions()).toEqual([]);
    await laptop.join();
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 12 });
  });

  it('takes its new number to everything that speaks of it, but not to papers that were given away', async () => {
    let id = '';
    const { hub, phone, laptop } = await putBack({
      before: async (does) => {
        await does('ContractQuantitiesRepository.createItem', 'road', { name: 'Slabs', unitId: 'unit_m3', quantity: '100', unitPriceUsd: '', materialIds: ['concrete'] });
      },
      lost: async (does) => {
        const [target] = await targets(does);
        id = (await load('12', { projectId: 'road', contractItemId: target })(does)).id;
        const draft = await does<{ id: string }>('BusinessDocumentRepository.createDraft', { kind: 'customer_invoice', partyId: 'customer', selectionMethod: 'manual', periodFrom: null, periodTo: null, recordKeys: [`company_load:${id}`] });
        await does('BusinessDocumentRepository.issueDocument', draft.id, { issueDate: '2026-12-30' });
      },
      meanwhile: load('20'),
    });
    await phone.join('send');
    await phone.engine.answer((await onlyQuestion(phone)).id, { choice: 'another' });
    await phone.share();
    await laptop.join('send');
    await phone.share();
    await expectSame(hub, phone, laptop);
    const found: string[] = [];
    for (const [table, rows] of Object.entries(await laptop.everything()))
      for (const row of rows as Array<Record<string, unknown>>)
        if (JSON.stringify(row).includes(id)) for (const [column, value] of Object.entries(row)) if (String(value).includes('LOAD-00001')) found.push(`${table}.${column}`);
    // The invoice stays as the customer has it, and the load says what it was called before. The Quantity Target
    // knows a load that waited for its number by the transaction, as always.
    expect(found.sort()).toEqual(['business_document_records.snapshot_json', 'loads.correction_history_json']);
    expect(await laptop.rows("SELECT json_extract(details_json, '$.reference') AS number FROM contract_item_history WHERE kind = 'load_linked'")).toEqual([{ number: expect.stringMatching(/^2026/) }]);
  });

  it('was counted by a device that did not share yet', async () => {
    const { hub, phone, laptop } = await openTwoDevices(code, open, (does) => does('ContractQuantitiesRepository.createItem', 'road', { name: 'Slabs', unitId: 'unit_m3', quantity: '100', unitPriceUsd: '', materialIds: ['concrete'] }));
    await code.leaveSharing(phone.phone);
    const [target] = await targets(phone.does);
    await load('11')(phone.does);
    const { id } = await load('12', { projectId: 'road', contractItemId: target })(phone.does);
    await phone.engine.compare();
    phone.online = false;
    await phone.engine.begin('send');
    await load('21')(laptop.does);
    await load('22')(laptop.does);
    await laptop.does('LoadRepository.updateProjectStartDate', 'road', '2026-07-01');
    await laptop.share();
    phone.online = true;
    await phone.share();
    for (let left = 2; left > 0; left -= 1) {
      const question = await onlyQuestion(phone);
      expect(question).toMatchObject({ about: 'number_taken', table: 'loads', choices: ['another', 'same', 'mine'] });
      await phone.engine.answer(question.id, { choice: 'another' });
      await phone.share();
    }
    await laptop.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 21, 'LOAD-00002': 22, 'LOAD-00003': 11, 'LOAD-00004': 12 });
    expect(await laptop.rows(`SELECT json_extract(details_json, '$.reference') AS number FROM contract_item_history WHERE json_extract(details_json, '$.loadId') = '${id}'`)).toEqual([{ number: 'LOAD-00004' }]);
    expect(hub.broken).toEqual([]);
  });

  it('is asked about on one device only, when both sent it', async () => {
    const { hub, phone, laptop } = await story();
    await phone.join('send');
    await laptop.join('send');
    await onlyQuestion(laptop);
    await phone.engine.answer((await onlyQuestion(phone)).id, { choice: 'another' });
    await phone.share();
    await laptop.share();
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 20, 'LOAD-00003': 12 });
  });
});
const targets = async (does: Do) => (await does<{ rows: Array<{ item: { id: string } }> }>('ContractQuantitiesRepository.listProject', 'road')).rows.map(({ item }) => item.id);

describe('everything else with a number', () => {
  const BITUMEN = { recordDate: '2026-12-29', kg: '1000', gradeId: 'bitumen_grade_60_70', supplierId: 'oil', invoiceNumber: '', ticketNumber: '', priceBasis: 'per_ton', price: '', vat: { mode: 'none', ratePercent: '' }, notes: '' };
  const invoice = (customer: string) => async (does: Do) => {
    const { id } = await does<{ id: string }>('LoadRepository.confirmLoad', { ...LOAD, customerId: customer });
    const draft = await does<{ id: string }>('BusinessDocumentRepository.createDraft', { kind: 'customer_invoice', partyId: customer, selectionMethod: 'manual', periodFrom: null, periodTo: null, recordKeys: [`company_load:${id}`] });
    await does('BusinessDocumentRepository.issueDocument', draft.id, { issueDate: '2026-12-30' });
  };
  const text = (title: string) => (does: Do) => does('QuickTextRepository.save', { title, message: 'Made up', reference: '', customerId: '', projectId: '', alignment: 'left', emphasis: 'normal', preparedBy: '', showSignatureLine: false, paperWidth: '58' });

  it.each<[string, string, string, (which: string) => (does: Do) => Promise<unknown>, string, string]>([
    ['a supplier load', 'quarry_purchases', 'purchase_number', (which) => (does) => does('QuarryRepository.confirmPurchase', { ...DELIVERY, supplierTicketNumber: which }), 'SUP-00001', 'SUP-00002'],
    ['a stock batch', 'stock_batches', 'batch_number', (which) => (does) => does('StockRepository.recordBatch', { ...STOCK_BATCH, invoiceNumber: which }), 'CEM-0001', 'CEM-0002'],
    ['a bitumen batch', 'bitumen_batches', 'batch_number', (which) => (does) => does('BitumenRepository.recordDelivery', { ...BITUMEN, invoiceNumber: which }), 'BIT-2026-00001', 'BIT-2026-00002'],
    ['a diesel batch', 'fuel_batches', 'batch_number', (which) => (does) => does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-12-30', ticketNumber: which }), 'DSL-2026-00002', 'DSL-2026-00003'],
    ['a printed text', 'quick_text_documents', 'document_number', text, 'QT-00001', 'QT-00002'],
  ])('%s is another one: both stay', async (_name, table, column, add, first, second) => {
    const { hub, phone, laptop } = await putBack({
      before: async (does) => {
        if (table !== 'fuel_batches') return;
        await does('FuelRepository.recordDelivery', FUEL_DELIVERY);
        await does('FuelRepository.startDieselBatches', { dipLitres: '', pricePerLitreUsd: '1.10' });
      },
      lost: add('Phone'),
      meanwhile: add('Somebody'),
    });
    await phone.join('send');
    const question = await onlyQuestion(phone);
    expect(question).toMatchObject({ about: 'number_taken', table, choices: ['another', 'same'] });
    expect(question.title).toContain(first);
    expect(question.thing).toBe(_name.split(' ').at(-1) === 'load' ? 'supplier load' : _name.split(' ').at(-1));
    phone.online = false;
    await phone.engine.answer(question.id, { choice: 'another' });
    expect(await phone.engine.questions()).toEqual([]);
    phone.online = true;
    await phone.share();
    expect(await laptop.join('send')).toMatchObject({ here: 0, different: 0 });
    await phone.share();
    await expectSame(hub, phone, laptop);
    const rows = (await laptop.rows<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY ${column}`)).slice(-2);
    expect(rows.map((row) => row[column])).toEqual([first, second]);
    expect(JSON.stringify(rows[0])).toContain('Somebody');
    expect(JSON.stringify(rows[1])).toContain('Phone');
    if (table === 'quarry_purchases') expect(await laptop.does<unknown[]>('WorkspaceRepository.search', first)).toHaveLength(2);
    // A printed text has no history to write it in.
    if (table !== 'quick_text_documents') expect(JSON.stringify(rows[1])).toContain(first);
    expect(hub.broken).toEqual([]);
  });

  it('an invoice is another one, with the loads in it', async () => {
    const { hub, phone, laptop } = await putBack({ before: (does) => does('LoadRepository.confirmLoad', LOAD), lost: invoice('customer'), meanwhile: invoice('customer') });
    await phone.join('send');
    const asked: string[] = [];
    for (let question = await phone.engine.questions(); question.length > 0; question = await phone.engine.questions()) {
      expect(question).toHaveLength(1);
      expect(question[0]).toMatchObject({ about: 'number_taken' });
      asked.push(question[0]!.title.split(':')[0]!);
      expect(asked.length).toBeLessThan(5);
      await phone.engine.answer(question[0]!.id, { choice: 'another' });
      await phone.share();
    }
    expect(asked.sort()).toEqual(['Document', 'Load']);
    await laptop.join('send');
    await phone.share();
    await expectSame(hub, phone, laptop);
    const rows = await laptop.rows<{ number: string; history: string }>('SELECT document_number AS number, status_history_json AS history FROM business_documents ORDER BY document_number');
    expect(rows.map(({ number }) => number)).toEqual(['INV-2026-001', 'INV-2026-002']);
    expect(JSON.parse(rows[1]!.history).map((each: { documentNumber?: string }) => each.documentNumber)).toEqual([undefined, 'INV-2026-001', 'INV-2026-002']);
    expect(await laptop.does<unknown[]>('BusinessDocumentRepository.listDocuments', { search: 'inv-2026-001' })).toHaveLength(2);
    expect(await laptop.does<unknown[]>('BusinessDocumentRepository.listDocuments', { search: 'inv-2026-002' })).toHaveLength(1);
    expect(hub.broken).toEqual([]);
  });
});

/** Everything that only this device still has comes in one save. A question about one record of it is only about that one. */
describe('the other records of a device that sends back what the server lost', () => {
  const first = async (does: Do) => (await does<Array<{ id: string; billedQuantity: number }>>('LoadRepository.listLoads')).find((each) => each.billedQuantity === 10)!.id;
  const pay = async (does: Do) => does('FinancialRepository.recordPayment', { targetType: 'load', targetId: await first(does), amountUsd: '800', paymentDate: '2026-12-30' });
  const rename = (name: string) => (does: Do) => does('LoadRepository.updateProjectInformation', 'road', { name, location: 'Aley' });
  const plate = async (does: Do, value: string) => does('LoadRepository.updateTruck', 'mixer', { plate: value, notes: '' });
  const both = (...all: Array<(does: Do) => Promise<unknown>>) => async (does: Do) => {
    for (const each of all) await each(does);
  };

  it.each([
    ['money that was paid twice', 'paid_twice', pay, pay],
    ['a load that somebody took money for', 'still_paid', async (does: Do) => does('LoadRepository.cancelLoad', await first(does), 'Made up'), pay],
    ['a plate that is taken', 'name_taken', (does: Do) => plate(does, 'B 77'), (does: Do) => does('LoadRepository.createTruck', { plate: 'B 77', notes: '' })],
  ])('stay, when the person leaves out %s', async (_name, about, mine, theirs) => {
    const { hub, phone, laptop } = await putBack({ before: load('10'), lost: both(load('12'), mine, load('13')), meanwhile: theirs });
    await phone.join('send');
    const question = await onlyQuestion(phone);
    expect(question.about).toBe(about);
    await phone.engine.answer(question.id, { choice: 'theirs' });
    await phone.share();
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 12, 'LOAD-00003': 13 });
    await laptop.join('send');
    for (const device of [laptop, phone]) {
      for (const [each] = await device.engine.questions(); each !== undefined; ) {
        await device.engine.answer(each.id, { choice: 'theirs' });
        await device.share();
        break;
      }
      await device.share();
    }
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 12, 'LOAD-00003': 13 });
    expect(hub.broken).toEqual([]);
  });

  it('stay, when somebody changed one of them at the last moment', async () => {
    const { hub, phone, other } = await putBack({ before: load('10'), lost: both(rename('From the phone'), load('12')), meanwhile: async () => undefined });
    await phone.engine.compare();
    phone.online = false;
    await phone.engine.begin('send');
    await rename('From somebody')(other.does);
    await other.share();
    phone.online = true;
    await phone.share();
    const question = await onlyQuestion(phone);
    expect(question).toMatchObject({ about: 'changed_twice', choices: ['theirs', 'mine'] });
    await phone.engine.answer(question.id, { choice: 'theirs' });
    await phone.share();
    await other.share();
    await expectSame(hub, phone, other);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 12 });
    expect(await other.rows("SELECT name FROM projects WHERE id = 'road'")).toEqual([{ name: 'From somebody' }]);
  });

  it('are the only ones left out, also when one of them was new', async () => {
    const { hub, phone } = await putBack({ before: load('10'), lost: both(pay, load('12')), meanwhile: pay });
    await phone.join('send');
    const question = await onlyQuestion(phone);
    // The question names the record it is about, not whatever else is on its way.
    expect(question).toMatchObject({ about: 'paid_twice', title: expect.stringMatching(/^Payment: \$800\.00/), choices: ['theirs', 'in_advance'] });
    await phone.engine.answer(question.id, { choice: 'theirs' });
    await phone.share();
    expect(await hub.server.copy.phone.getAllAsync("SELECT count(*) AS many FROM payment_entries WHERE status = 'Active'")).toEqual([{ many: 1 }]);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 10, 'LOAD-00002': 12 });
    expect(await phone.engine.questions()).toEqual([]);
  });

  it('stay with the originals of a load that was corrected on both sides', async () => {
    const correct = (quantity: string) => async (does: Do) => {
      const [record] = await does<Array<{ id: string }>>('LoadRepository.listLoads');
      await does('LoadRepository.correctLoad', record!.id, { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity: quantity, unitPriceUsd: '80', destinationAddress: 'Beirut site', notes: '', correctionReason: 'Made up' });
    };
    const { hub, phone, laptop } = await putBack({ before: load('10'), lost: both(correct('11'), load('12')), meanwhile: correct('13') });
    await phone.join('send');
    expect(await phone.engine.questions()).toEqual([]);
    await laptop.join('send');
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 11, 'LOAD-00002': 12 });
    // Nothing of what the other one corrected is lost: both originals are there, in their order.
    expect(await hub.server.copy.phone.getAllAsync('SELECT version FROM load_versions ORDER BY version')).toEqual([{ version: 1 }, { version: 2 }]);
    expect(hub.broken).toEqual([]);
  });

  it('stay, also when a fill of bitumen was cancelled there: a cancelled one never changes again', async () => {
    const fill = async (does: Do) => {
      await does('BitumenRepository.recordDelivery', BITUMEN);
      const { batches } = await does<{ batches: Array<{ id: string }> }>('BitumenRepository.getOverview');
      await does('BitumenRepository.recordFill', { recordDate: '2026-12-30', truckId: 'mixer', batchId: batches[0]!.id, destinationType: 'project', projectId: 'road', companySiteId: '', layerNote: '', kg: '100', ticketNumber: '', notes: '' });
    };
    const cancel = async (does: Do) => {
      const { fills } = await does<{ fills: Array<{ id: string }> }>('BitumenRepository.getOverview');
      await does('BitumenRepository.cancelFill', fills[0]!.id, 'Made up');
    };
    for (const lost of [load('12'), both(cancel, load('12'))]) {
      const { hub, phone } = await putBack({ before: fill, lost, meanwhile: cancel });
      await phone.join('send');
      expect(await phone.engine.questions()).toEqual([]);
      expect(await loads(hub)).toEqual({ 'LOAD-00001': 12 });
      expect(await phone.rows('SELECT status FROM bitumen_fills')).toEqual([{ status: 'Cancelled' }]);
      await expectSame(hub, phone);
    }
  });

  it.each(['theirs', 'mine'] as const)('stay, when one of them was taken away on the server before (%s)', async (choice) => {
    const omar = { type: 'person', id: 'omar' };
    const { hub, phone, laptop } = await openTwoDevices(code, open, (does) => does('AttendanceRepository.saveEntry', '2026-12-30', omar, [{ type: 'typed', id: null, name: 'Garage' }]));
    // The laptop does not hear of it, and then has to begin again.
    laptop.online = false;
    await phone.does('AttendanceRepository.removeEntry', '2026-12-30', omar);
    await phone.share();
    await load('12')(laptop.does);
    await code.leaveSharing(laptop.phone);
    laptop.online = true;
    await laptop.join('send');
    const question = await onlyQuestion(laptop);
    expect(question).toMatchObject({ about: 'changed_twice', title: expect.stringMatching(/^Attendance: Omar/), differences: expect.arrayContaining([{ label: 'Attendance', server: 'Taken away', mine: 'Still in use' }]) });
    await laptop.engine.answer(question.id, { choice });
    await laptop.share();
    expect(await laptop.engine.questions()).toEqual([]);
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 12 });
    expect(await phone.rows('SELECT place_name AS name FROM daily_attendance_places')).toEqual(choice === 'mine' ? [{ name: 'Garage' }] : []);
  });

  it('stay, with a logo that the old copy does not know', async () => {
    const { hub, phone, laptop } = await putBack({
      lost: async () => undefined,
      meanwhile: async () => undefined,
    });
    // A server without anything: the logo was sent before, and is not there any more.
    phone.files.set('file:///mine/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]).toString('base64'));
    await phone.join('send');
    const copy = await hub.server.copy.phone.serializeAsync();
    await phone.does('ProfileRepository.saveCompanySettings', { companyName: 'Made-up Company', vatRatePercent: 11, logoUri: 'file:///mine/logo.png' });
    await load('12')(phone.does);
    await phone.share();
    expect(hub.server.logos.size).toBe(1);
    await hub.putBack(copy);
    phone.id = '18';
    laptop.id = '19';
    await phone.join('send');
    await phone.share();
    expect(await phone.engine.questions()).toEqual([]);
    expect(hub.broken).toEqual([]);
    await laptop.join('take');
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 12 });
  });

  it('stay with every answer, when the device counted by itself', async () => {
    for (const [choice, quantity] of [['same', 21], ['mine', 11]] as const) {
      const { hub, phone, laptop } = await openTwoDevices(code, open);
      await code.leaveSharing(phone.phone);
      await load('11')(phone.does);
      await load('12')(phone.does);
      await load('21')(laptop.does);
      await laptop.share();
      await phone.join('send');
      const question = await onlyQuestion(phone);
      expect(question).toMatchObject({ about: 'number_taken', choices: ['another', 'same', 'mine'] });
      await phone.engine.answer(question.id, { choice });
      await phone.share();
      await laptop.share();
      await expectSame(hub, phone, laptop);
      expect(await loads(hub)).toEqual({ 'LOAD-00001': quantity, 'LOAD-00002': 12 });
      expect(hub.broken).toEqual([]);
    }
  });
});

/** The website always writes the same code in the transaction number, and after an old copy it counts on from there. */
describe('loads from the website with a transaction number that was given twice', () => {
  const transactions = async (of: { getAllAsync<T>(sql: string): Promise<T[]> }) =>
    (await of.getAllAsync<{ quantity: number; number: string; code: string }>('SELECT billed_quantity AS quantity, load_number AS number, substr(transaction_number, 10) AS code FROM loads ORDER BY billed_quantity')).map(({ quantity, number, code: own }) => [quantity, number, own]);

  async function websiteTwice(first?: (does: Do) => Promise<unknown>) {
    const { hub, phone, laptop } = await openTwoDevices(code, open);
    const copy = await hub.server.copy.phone.serializeAsync();
    await first?.(phone.does);
    await phone.share();
    await hub.website(load('11'));
    await phone.share();
    await laptop.share();
    await expectSame(hub, phone, laptop);
    await hub.putBack(copy);
    open.push({ close: () => hub.server.close() });
    await hub.website(load('21'));
    phone.id = '8';
    laptop.id = '9';
    return { hub, phone, laptop };
  }

  it('both stay, when only that number is the same: nobody is asked', async () => {
    const { hub, phone, laptop } = await websiteTwice(load('10'));
    await phone.join('send');
    const question = await onlyQuestion(phone);
    expect(question).toMatchObject({ about: 'number_taken', recordId: (await phone.rows<{ id: string }>('SELECT id FROM loads WHERE billed_quantity = 10'))[0]?.id ?? expect.any(String) });
    await phone.engine.answer(question.id, { choice: 'another' });
    await phone.share();
    const both = [[10, 'LOAD-00003', expect.stringMatching(/-00001$/)], [11, 'LOAD-00002', expect.stringMatching(/^(?!WEB1)\w{4}-0000\d$/)], [21, 'LOAD-00001', 'WEB1-00001']];
    expect(await transactions(hub.server.copy.phone)).toEqual(both);
    await laptop.join('send');
    expect(await laptop.engine.questions()).toEqual([]);
    await phone.share();
    await expectSame(hub, phone, laptop);
    expect(await transactions(hub.server.copy.phone)).toEqual(both);
    const [{ history }] = await laptop.rows<{ history: string }>('SELECT correction_history_json AS history FROM loads WHERE billed_quantity = 11') as [{ history: string }];
    expect(JSON.parse(history)).toEqual([{ correctedAt: expect.any(String), correctedBy: 'DROMEX', reason: REASON, changes: [{ field: 'Transaction number', originalValue: expect.stringMatching(/^2026\d{4}-WEB1-00001$/), newValue: expect.stringMatching(/^2026\d{4}-(?!WEB1)/) }] }]);
    // The next load of this device does not get the same one again.
    await load('12')(phone.does);
    await phone.share();
    expect((await transactions(hub.server.copy.phone)).length).toBe(4);
    expect(hub.broken).toEqual([]);
  });

  it('both stay, when the load number is the same too', async () => {
    const { hub, phone, laptop } = await websiteTwice();
    await phone.join('send');
    const question = await onlyQuestion(phone);
    expect(question).toMatchObject({ about: 'number_taken', choices: ['another', 'same', 'mine'] });
    await phone.engine.answer(question.id, { choice: 'another' });
    await phone.share();
    const both = [[11, 'LOAD-00002', expect.stringMatching(/^(?!WEB1)\w{4}-00001$/)], [21, 'LOAD-00001', 'WEB1-00001']];
    expect(await transactions(hub.server.copy.phone)).toEqual(both);
    await laptop.join('send');
    expect(await laptop.engine.questions()).toEqual([]);
    await expectSame(hub, phone, laptop);
    expect(hub.broken).toEqual([]);
  });

  it('do not stand in the way of the next load, also when work went on before the comparison', async () => {
    const { hub, phone, laptop } = await websiteTwice();
    // It has its new code already, and nobody has pressed "Compare" yet.
    await phone.share();
    expect(phone.engine.current.trouble).toBe('compare');
    await load('12')(phone.does);
    await phone.join('send');
    await load('13')(phone.does);
    await phone.share();
    for (const each of await phone.engine.questions()) await phone.engine.answer(each.id, { choice: 'another' });
    await load('14')(phone.does);
    await phone.share();
    await laptop.join('send');
    await phone.share();
    await expectSame(hub, phone, laptop);
    const all = await transactions(hub.server.copy.phone);
    expect(all.map(([quantity]) => quantity)).toEqual([11, 12, 13, 14, 21]);
    expect(new Set(all.map(([, , number]) => number)).size).toBe(5);
    expect(hub.broken).toEqual([]);
  });

  it('both stay, when the website gives it just before the device sends', async () => {
    const { hub, phone, laptop } = await openTwoDevices(code, open);
    const copy = await hub.server.copy.phone.serializeAsync();
    await load('10')(phone.does);
    await phone.share();
    await hub.website(load('11'));
    await phone.share();
    await laptop.share();
    await hub.putBack(copy);
    open.push({ close: () => hub.server.close() });
    phone.id = '8';
    await phone.engine.compare();
    phone.online = false;
    await phone.engine.begin('send').catch(() => undefined);
    await hub.website(load('21'));
    phone.online = true;
    if (phone.engine.current.trouble === 'compare') await phone.join('send');
    await phone.share();
    for (const each of await phone.engine.questions()) await phone.engine.answer(each.id, { choice: 'another' });
    await phone.share();
    expect((await transactions(hub.server.copy.phone)).map(([quantity]) => quantity)).toEqual([10, 11, 21]);
    expect(await phone.engine.questions()).toEqual([]);
    expect(hub.broken).toEqual([]);
  });
});

describe('a measurement of a batch that only this device still has', () => {
  const batch = (does: Do) => does('BitumenRepository.recordDelivery', BITUMEN);
  const measure = (...all: string[]) => async (does: Do) => {
    const { batches } = await does<{ batches: Array<{ id: string }> }>('BitumenRepository.getOverview');
    for (const kg of all) await does('BitumenRepository.adjustBatch', batches[0]!.id, kg, 'Measured');
  };

  it('stays with a batch that nobody else can have used', async () => {
    const { hub, phone, laptop } = await putBack({
      lost: async (does) => {
        await batch(does);
        await measure('900', '800')(does);
        await load('12')(does);
      },
      meanwhile: async () => undefined,
    });
    await phone.join('send');
    expect(await phone.engine.questions()).toEqual([]);
    await phone.share();
    expect(await hub.server.copy.phone.getAllAsync('SELECT real_after AS kg FROM bitumen_adjustments ORDER BY rowid')).toEqual([{ kg: 900 }, { kg: 800 }]);
    await laptop.join('send');
    await expectSame(hub, phone, laptop);
  });

  it('is the only thing left out, because it has to be done again', async () => {
    const { hub, phone, laptop } = await putBack({
      before: batch,
      lost: async (does) => {
        const { batches } = await does<{ batches: Array<{ id: string }> }>('BitumenRepository.getOverview');
        await does('BitumenRepository.editBatch', batches[0]!.id, { ...BITUMEN, invoiceNumber: '77', reason: 'Made up' });
        await measure('900')(does);
        await load('12')(does);
      },
      meanwhile: measure('700'),
    });
    await phone.join('send');
    const question = await onlyQuestion(phone);
    expect(question).toMatchObject({ about: 'changed_twice', choices: ['theirs'], title: expect.stringMatching(/^Bitumen measurement/), differences: [] });
    await phone.engine.answer(question.id, { choice: 'theirs' });
    await phone.share();
    expect(await phone.engine.questions()).toEqual([]);
    expect(await loads(hub)).toEqual({ 'LOAD-00001': 12 });
    expect(await hub.server.copy.phone.getAllAsync('SELECT invoice_number AS invoice FROM bitumen_batches')).toEqual([{ invoice: '77' }]);
    expect(await hub.server.copy.phone.getAllAsync('SELECT real_after AS kg FROM bitumen_adjustments')).toEqual([{ kg: 700 }]);
    await laptop.join('take');
    await expectSame(hub, phone, laptop);
  });
});
