import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DELIVERY, LOAD, type Do } from '../helpers/sharing.ts';
import { expectSame, freshDeviceCode, openTwoDevices, type Device, type DeviceCode } from '../helpers/sharing-device.ts';

/**
 * What a person reads and gives away while the official number is still to come
 * (DEC-715, DEC-569). Every record is made up.
 */

let code: DeviceCode;
const open: Array<{ close(): void }> = [];
const zone = process.env['TZ'];

beforeAll(async () => {
  code = await freshDeviceCode();
}, 60_000);
beforeEach(() => {
  process.env['TZ'] = 'Asia/Beirut';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-16T12:00:00+03:00') });
});
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
  for (const each of open.splice(0)) each.close();
});

const twoDevices = (fill?: (does: Do) => Promise<unknown>) => openTwoDevices(code, open, fill);
interface Load {
  id: string;
  loadNumber: string | null;
  transactionNumber: string;
}
const confirm = async (device: Device, draft: object = {}) => (await device.does('LoadRepository.confirmLoad', { ...LOAD, ...draft })) as Load;
const loadOf = async (device: Device, id: string) => (await device.does('LoadRepository.getLoad', id)) as Load;
const TEXT = { customerId: '', projectId: '', title: 'Note', reference: '', message: '', preparedBy: '', emphasis: 'normal', alignment: 'left', showSignatureLine: false, paperWidth: '58' };
const WORDS = /^Waiting for number \([2-9A-HJ-NP-Z]{5}\)$/;

describe('a company load without its number', () => {
  it('says so with its reference, and the number takes the place by itself', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    const load = await confirm(phone);
    expect(load.loadNumber).toMatch(WORDS);
    expect(load.loadNumber).toContain(code.referenceOf(load.id));
    expect(code.receiptIdentity(load, 'receipt')).toEqual({ mark: 'PROVISIONAL', loadNumber: null, transaction: null, reference: code.referenceOf(load.id), title: null, replaces: null });
    // The database itself still says that there is none, because a number never changes once it is there.
    expect(await phone.rows('SELECT load_number FROM loads')).toEqual([{ load_number: null }]);
    phone.online = true;
    await phone.share();
    await laptop.share();
    for (const device of [phone, laptop]) {
      const now = await loadOf(device, load.id);
      expect(now.loadNumber).toBe('LOAD-00001');
      expect(code.receiptIdentity(now, 'receipt')).toEqual({ mark: null, loadNumber: 'LOAD-00001', transaction: null, reference: null, title: null, replaces: null });
    }
    await expectSame(hub, phone, laptop);
  });

  it('is remembered when a provisional copy was given away, until the final one is made', async () => {
    const { phone, laptop } = await twoDevices();
    phone.online = false;
    const load = await confirm(phone);
    await phone.does('LoadRepository.noteCopy', load.id, { kind: 'receipt', how: 'shared', provisional: true });
    await phone.does('LoadRepository.noteCopy', load.id, { kind: 'authorization', how: 'printed', provisional: true });
    // Nothing can be asked for before there is a number.
    expect(code.finalCopiesToMake(await loadOf(phone, load.id))).toEqual([]);
    phone.online = true;
    await phone.share();
    await laptop.share();
    const now = await loadOf(phone, load.id);
    expect(code.finalCopiesToMake(now).map(({ kind, how }) => [kind, how])).toEqual([['receipt', 'shared'], ['authorization', 'printed']]);
    const reference = code.referenceOf(load.id);
    expect(code.receiptIdentity(now, 'receipt')).toMatchObject({ mark: null, loadNumber: 'LOAD-00001', reference, title: 'FINAL COPY', replaces: `Replaces the provisional copy with reference ${reference}, if one was given.` });
    await phone.does('LoadRepository.noteCopy', load.id, { kind: 'receipt', how: 'printed', provisional: false });
    expect(code.finalCopiesToMake(await loadOf(phone, load.id)).map(({ kind }) => kind)).toEqual(['authorization']);
    await phone.does('LoadRepository.finalCopyNotNeeded', load.id);
    expect(code.finalCopiesToMake(await loadOf(phone, load.id))).toEqual([]);
    // The customer still has the first paper, so every later copy says what it replaces.
    expect(code.receiptIdentity(await loadOf(phone, load.id), 'receipt')['replaces']).toContain(reference);
    // It is nobody else's reminder, and nothing of it is sent.
    expect(code.finalCopiesToMake(await loadOf(laptop, load.id))).toEqual([]);
    expect(await phone.rows('SELECT * FROM sharing_packets')).toEqual([]);
  });

  it('is found by the reference on the paper, before and after', async () => {
    const { phone, laptop } = await twoDevices();
    phone.online = false;
    const load = await confirm(phone);
    const find = async (device: Device, text: string) => ((await device.does('WorkspaceRepository.search', text)) as Array<{ id: string; title: string }>).map(({ id, title }) => [id, title]);
    expect(await find(phone, code.referenceOf(load.id))).toEqual([[load.id, load.loadNumber]]);
    phone.online = true;
    await phone.share();
    await laptop.share();
    expect(await find(laptop, code.referenceOf(load.id).toLowerCase())).toEqual([[load.id, 'LOAD-00001']]);
    expect(await find(laptop, 'load-00001')).toEqual([[load.id, 'LOAD-00001']]);
  });

  it('gets its number on a device that never shared right away, and has nothing of this', async () => {
    const phone = await (await twoDevices()).phone.restart();
    open.push(phone);
    await code.leaveSharing(phone.phone);
    await code.notesOf(phone.phone)?.close();
    const load = await confirm(phone);
    expect(load.loadNumber).toBe('LOAD-00001');
    await phone.does('LoadRepository.noteCopy', load.id, { kind: 'receipt', how: 'printed', provisional: false });
    expect(await phone.rows('SELECT * FROM sharing_waited_loads')).toEqual([]);
  });
});

describe('what the pages read', () => {
  /** Everything of the records that waits here, read as the pages read it. */
  const raw = async (device: Device) => {
    const spoken = code.spoken(device.phone);
    const tables = await device.rows<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sharing%' AND name NOT LIKE 'sqlite%'");
    const texts: string[] = [];
    for (const { name } of tables) texts.push(...(await spoken.getAllAsync(`SELECT * FROM "${name}"`)).map((row) => JSON.stringify(row)));
    return texts.filter((text) => text.includes('DROMEX-WAITING'));
  };

  it('is never the text the database keeps for a number that waits', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    const load = await confirm(phone);
    const delivery = (await phone.does('QuarryRepository.confirmPurchase', DELIVERY)) as { id: string; purchaseNumber: string };
    expect(delivery.purchaseNumber).toMatch(WORDS);
    expect(await phone.rows('SELECT purchase_number AS number FROM quarry_purchases')).toEqual([{ number: `DROMEX-WAITING:${delivery.id}` }]);
    const draft = (await phone.does('BusinessDocumentRepository.createDraft', { kind: 'customer_statement', partyId: 'customer', recordKeys: [`company_load:${load.id}`], selectionMethod: 'manual' })) as { draftNumber: string; records: Array<{ snapshot: { loadNumber: string } }> };
    expect(draft.draftNumber).toMatch(WORDS);
    expect(draft.records[0]!.snapshot.loadNumber).toBe(load.loadNumber);
    expect(await raw(phone)).toEqual([]);

    // The copy of the load inside the draft gets the number too, here and everywhere.
    phone.online = true;
    await phone.share();
    await laptop.share();
    for (const device of [phone, laptop]) {
      expect(await device.rows("SELECT json_extract(snapshot_json, '$.loadNumber') AS number FROM business_document_records")).toEqual([{ number: 'LOAD-00001' }]);
      expect(await raw(device)).toEqual([]);
    }
    await expectSame(hub, phone, laptop);
  });

  it('can be saved again from a page that is still open when the number came', async () => {
    const { hub, phone, laptop } = await twoDevices();
    phone.online = false;
    const load = await confirm(phone);
    const text = `Paid at the gate for ${load.loadNumber!}`;
    phone.online = true;
    await phone.share();
    await phone.does('QuickTextRepository.save', { ...TEXT, message: text });
    expect(await phone.rows('SELECT message FROM quick_text_documents')).toEqual([{ message: 'Paid at the gate for LOAD-00001' }]);
    await phone.share();
    await laptop.share();
    await expectSame(hub, phone, laptop);
  });

  it('and before it came, also after the app was closed in between', async () => {
    const { hub, phone: before, laptop } = await twoDevices();
    let phone = before;
    phone.online = false;
    const load = await confirm(phone);
    phone = await phone.restart();
    open.push(phone);
    phone.online = false;
    await phone.does('QuickTextRepository.save', { ...TEXT, message: `For ${load.loadNumber!}.` });
    expect(await phone.rows('SELECT message FROM quick_text_documents')).toEqual([{ message: `For DROMEX-WAITING:${load.id}.` }]);
    phone.online = true;
    await phone.share();
    await laptop.share();
    expect(await laptop.rows('SELECT message FROM quick_text_documents')).toEqual([{ message: 'For LOAD-00001.' }]);
    await expectSame(hub, phone, laptop);
  });

  it('keeps such words when they stand for nothing', async () => {
    const { phone } = await twoDevices();
    await phone.does('QuickTextRepository.save', { ...TEXT, message: 'Waiting for number (ABCDE) of the crane' });
    expect(await phone.rows('SELECT message FROM quick_text_documents')).toEqual([{ message: 'Waiting for number (ABCDE) of the crane' }]);
  });
});

describe('an invoice', () => {
  it('gets the number of the server when it is issued with internet', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const load = await confirm(phone);
    await phone.share();
    const draft = (await phone.does('BusinessDocumentRepository.createDraft', { kind: 'customer_statement', partyId: 'customer', recordKeys: [`company_load:${load.id}`], selectionMethod: 'manual' })) as { id: string };
    await phone.share();
    const issued = (await phone.does('BusinessDocumentRepository.issueDocument', draft.id, { issueDate: '2027-01-16' })) as { documentNumber: string };
    expect(issued.documentNumber).toMatch(WORDS);
    await phone.share();
    await laptop.share();
    expect(((await laptop.does('BusinessDocumentRepository.getDocument', draft.id)) as { documentNumber: string }).documentNumber).toMatch(/^[A-Z]+-2027-001$/);
    await expectSame(hub, phone, laptop);
  });
});

describe('photos', () => {
  it('stay where they are, and the other device learns how many there are and where', async () => {
    const { hub, phone, laptop } = await twoDevices();
    await phone.does('WorkspaceRepository.addProjectPhoto', 'road', 'file:///one.jpg', 'Culvert');
    await phone.does('WorkspaceRepository.addProjectPhoto', 'road', 'file:///two.jpg', '');
    await phone.does('QuarryRepository.confirmPurchase', { ...DELIVERY, photos: ['file:///ticket.jpg'] });
    await phone.share();
    await laptop.share();
    const [delivery] = await phone.rows<{ id: string }>('SELECT id FROM quarry_purchases');
    const road = [{ table: 'projects', id: 'road' }];
    expect(await laptop.engine.photosElsewhere(road)).toEqual([{ count: 2, place: 'Device 1' }]);
    expect(await laptop.engine.photosElsewhere([...road, { table: 'quarry_purchases', id: delivery!.id }])).toEqual([{ count: 3, place: 'Device 1' }]);
    expect(await phone.engine.photosElsewhere(road)).toEqual([]);
    expect(await laptop.engine.photosElsewhere([])).toEqual([]);
    expect(JSON.stringify([...hub.photos])).not.toContain('file:');
    await expectSame(hub, phone, laptop);

    // Nothing new: no question about it each minute. But it is asked again after a while.
    laptop.asked.length = 0;
    await laptop.share();
    expect(laptop.asked).not.toContain('photos');
    vi.setSystemTime(new Date('2027-01-16T12:20:00+03:00'));
    await phone.does('WorkspaceRepository.addProjectPhoto', 'road', 'file:///three.jpg', '');
    await phone.share();
    await laptop.share();
    expect(await laptop.engine.photosElsewhere(road)).toEqual([{ count: 3, place: 'Device 1' }]);
  });

  it('never hold up the records', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const door = hub.door.bind(hub);
    hub.door = (device) => async (question, body) => (question === 'photos' ? { kind: 'answer', status: 500, body: { error: 'internal_error' } } : door(device)(question, body));
    const later = await phone.restart();
    open.push(later);
    await confirm(later);
    expect(await later.share()).toMatchObject({ waiting: 0, trouble: null });
    await laptop.share();
    await expectSame(hub, later, laptop);
  });
});

describe('Company Load Totals', () => {
  it('has a group of its own for loads that wait, and never calls them loads from before', async () => {
    const { phone } = await twoDevices();
    await confirm(phone);
    await phone.share();
    phone.online = false;
    await confirm(phone, { directQuantity: '4' });
    const filters = { fromDate: '', toDate: '', itemKey: '', projectKey: '', supplierKey: '', unitKey: '', view: 'all', seriesId: '', inclusion: 'all', customerKeys: [] };
    const totals = async (seriesId = '') =>
      ((await phone.does('CompanyTotalsRepository.getCompanyLoadTotals', { ...filters, seriesId })) as unknown as Array<{ seriesKey: string; seriesLabel: string; quantity: number }>).map(({ seriesKey, seriesLabel, quantity }) => [seriesKey, seriesLabel, quantity]);
    expect((await totals()).sort()).toEqual([[expect.any(String), 'LOAD · Company loads', 10], ['waiting', 'Waiting for number', 4]].sort());
    expect(await totals('waiting')).toEqual([['waiting', 'Waiting for number', 4]]);
    expect(await totals('legacy')).toEqual([]);
    phone.online = true;
    await phone.share();
    expect(await totals('waiting')).toEqual([]);
    expect((await totals()).map(([, , quantity]) => quantity)).toEqual([14]);
  });
});
