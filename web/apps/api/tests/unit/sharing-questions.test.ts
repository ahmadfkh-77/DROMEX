import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { FILL, LOAD, type Do } from '../helpers/sharing.ts';
import { expectSame, freshDeviceCode, openTwoDevices, type Device, type DeviceCode, type MadeUpHub } from '../helpers/sharing-device.ts';

/**
 * What a phone or laptop asks when the server cannot decide alone, and what
 * becomes of each answer everywhere (DEC-734, step 4). Every record is made up.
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
/** Both work without internet; the laptop is the first to have it back. */
async function apart(hub: MadeUpHub, phone: Device, laptop: Device, onPhone: (does: Do) => Promise<unknown>, onLaptop: (does: Do) => Promise<unknown>) {
  await onPhone(phone.does);
  await onLaptop(laptop.does);
  expect(await laptop.share()).toMatchObject({ refused: 0, waiting: 0 });
  await phone.share();
  const [question, ...others] = await phone.engine.questions();
  expect(others).toEqual([]);
  return question!;
}
/** After the answer everything goes by itself, and all have the same. */
async function answered(hub: MadeUpHub, phone: Device, laptop: Device, id: string, answer: { choice: string; text?: string }) {
  await phone.engine.answer(id, answer);
  await phone.share();
  await laptop.share();
  await expectSame(hub, phone, laptop);
}

describe('the same record changed twice', () => {
  const from = (startDate: string) => (does: Do) => does('LoadRepository.updateProjectStartDate', 'road', startDate);
  const start = async (device: Device) => (await device.rows<{ day: string }>("SELECT start_date AS day FROM projects WHERE id = 'road'"))[0]!.day;

  it('shows what is different, in words, and can keep the one on the server', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, from('2026-04-15'), from('2026-03-30'));
    expect(question).toMatchObject({ about: 'changed_twice', title: 'Project: Mountain Road', choices: ['theirs', 'mine'], held: 0 });
    expect(question.differences).toEqual([{ label: 'Start date', server: '30 March 2026', mine: '15 April 2026' }]);
    // Until there is an answer, this device keeps what was typed on it.
    expect(await start(phone)).toBe('2026-04-15');
    phone.online = false;
    await phone.engine.answer(question.id, { choice: 'theirs' });
    // At once, also without internet.
    expect(await start(phone)).toBe('2026-03-30');
    expect(await phone.engine.questions()).toEqual([]);
    phone.online = true;
    await phone.share();
    await expectSame(hub, phone, laptop);
  });

  it('or use the own one, everywhere', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, from('2026-04-15'), from('2026-03-30'));
    await answered(hub, phone, laptop, question.id, { choice: 'mine' });
    expect(await start(laptop)).toBe('2026-04-15');
  });

  it('asks again when somebody was faster once more', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, from('2026-04-15'), from('2026-03-30'));
    await phone.engine.answer(question.id, { choice: 'mine' });
    await from('2026-05-01')(laptop.does);
    await laptop.share();
    expect(await phone.share()).toMatchObject({ refused: 1 });
    const [again] = await phone.engine.questions();
    expect(again).toMatchObject({ differences: [{ server: '1 May 2026', mine: '15 April 2026' }] });
    await answered(hub, phone, laptop, again!.id, { choice: 'theirs' });
  });

  it('what was built on it goes on after the answer', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(
      hub, phone, laptop,
      async (does) => {
        await from('2026-04-15')(does);
        await does('LoadRepository.updateProjectInformation', 'road', { name: 'Mountain Road North', location: 'Aley' });
      },
      from('2026-03-30'),
    );
    expect(question.held).toBe(1);
    await answered(hub, phone, laptop, question.id, { choice: 'mine' });
    expect(await start(laptop)).toBe('2026-04-15');
    expect(await laptop.rows("SELECT name FROM projects WHERE id = 'road'")).toEqual([{ name: 'Mountain Road North' }]);
  });

  it('is no question when both cancelled the same thing: they agree', async () => {
    const { hub, phone, laptop } = await twoDevices(async (does) => {
      await does('LoadRepository.confirmLoad', LOAD);
      await does('FuelRepository.recordFill', FILL);
      await does('BitumenRepository.recordDelivery', { recordDate: '2026-10-05', supplierId: 'oil', invoiceNumber: '1', ticketNumber: '', gradeId: 'bitumen_grade_60_70', kg: '1000', priceBasis: 'per_ton', price: '', vat: { mode: 'none', ratePercent: '' }, notes: '' });
    });
    const [batch] = await phone.rows<{ id: string }>('SELECT id FROM bitumen_batches');
    await phone.does('BitumenRepository.recordFill', { recordDate: '2026-10-16', truckId: 'mixer', batchId: batch!.id, destinationType: 'project', projectId: 'road', companySiteId: '', layerNote: '', kg: '100', ticketNumber: '', notes: '' });
    await phone.share();
    await laptop.share();
    for (const [table, call] of [['loads', 'LoadRepository.cancelLoad'], ['fuel_movements', 'FuelRepository.cancelMovement'], ['bitumen_fills', 'BitumenRepository.cancelFill']] as const) {
      const [record] = await phone.rows<{ id: string }>(`SELECT id FROM ${table} ORDER BY rowid DESC LIMIT 1`);
      await phone.does(call, record!.id, 'Typed twice');
      vi.setSystemTime(Date.now() + 60_000);
      await laptop.does(call, record!.id, 'Wrong day');
      expect(await laptop.share(), table).toMatchObject({ refused: 0, waiting: 0 });
      expect(await phone.share(), table).toMatchObject({ refused: 0, waiting: 0, trouble: null });
      expect(await phone.rows(`SELECT status, cancellation_reason AS reason FROM ${table} WHERE id = '${record!.id}'`)).toEqual([{ status: 'Cancelled', reason: 'Wrong day' }]);
      await laptop.share();
      await expectSame(hub, phone, laptop);
    }
  });

  it('but is one when only one of them cancelled it', async () => {
    const { hub, phone, laptop } = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await phone.rows<{ id: string }>('SELECT id FROM loads');
    const change = { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity: '11', unitPriceUsd: '80', destinationAddress: 'Beirut site', notes: '', correctionReason: 'Made up', driverId: 'omar' };
    const question = await apart(hub, phone, laptop, (does) => does('LoadRepository.cancelLoad', load!.id, 'Typed twice'), (does) => does('LoadRepository.correctLoad', load!.id, change));
    expect(question).toMatchObject({ about: 'changed_twice', choices: ['theirs', 'mine'] });
    await answered(hub, phone, laptop, question.id, { choice: 'mine' });
  });

  it('is no question when both typed the same: they agree', async () => {
    const { hub, phone, laptop } = await twoDevices();
    for (const device of [phone, laptop]) await device.does('QuarryRepository.updateSupplier', 'quarry', { name: 'Hill Quarry' });
    await laptop.share();
    expect(await phone.share()).toMatchObject({ refused: 0, waiting: 0, trouble: null });
    await laptop.share();
    await expectSame(hub, phone, laptop);
    // Another name is a question.
    const question = await apart(hub, phone, laptop, (does) => does('QuarryRepository.updateSupplier', 'quarry', { name: 'A' }), (does) => does('QuarryRepository.updateSupplier', 'quarry', { name: 'B' }));
    expect(question).toMatchObject({ about: 'changed_twice' });
  });

  const change = (id: string, directQuantity: string) => (does: Do) =>
    does('LoadRepository.correctLoad', id, { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity, unitPriceUsd: '80', destinationAddress: 'Beirut site', notes: '', correctionReason: `To ${directQuantity}`, driverId: 'omar' });

  it('a load that both corrected keeps every version of both, and nobody is asked about versions', async () => {
    const { hub, phone, laptop } = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await phone.rows<{ id: string }>('SELECT id FROM loads');
    await phone.does('LoadRepository.correctLoad', load!.id, { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity: '11', unitPriceUsd: '80', destinationAddress: 'Beirut site', notes: '', correctionReason: 'To 11', driverId: 'omar' });
    const question = await apart(hub, phone, laptop, change(load!.id, '12'), change(load!.id, '9'));
    await answered(hub, phone, laptop, question.id, { choice: 'mine' });
    expect(await laptop.rows('SELECT version, reason FROM load_versions ORDER BY version')).toEqual([{ version: 1, reason: 'To 9' }, { version: 2, reason: 'To 11' }, { version: 3, reason: 'To 12' }]);
    expect(await laptop.rows('SELECT direct_quantity AS quantity FROM loads')).toEqual([{ quantity: 12 }]);
  });

  it('a wall whose layers both changed gets the layers of the one that counts', async () => {
    const { hub, phone, laptop } = await twoDevices(async (does) => {
      const section = (await does('WallRepository.createConstructionSection', { projectId: 'road', name: 'Section A', location: '', description: '' })) as { id: string };
      const foundation = (await does('WallRepository.createFoundation', { projectId: 'road', constructionSectionId: section.id, reference: 'F1', location: '', lengthM: 30, heightM: 0.4, bottomThicknessM: 0.8, topThicknessM: 0.8, deductionM3: 0,
        materialType: null, concretePurpose: null, customPurposeId: null, quantity: null, quantityUnit: null, manualOverride: false, consumptionDate: null, notes: '' })) as { id: string };
      await does('WallRepository.saveWall', { projectId: 'road', name: 'Wall', system: 'reinforced_concrete', purpose: 'retaining', lengthM: 10, heightM: 2, bottomThicknessM: 0.8, topThicknessM: 0.8, deductionM3: 0, allowancePercent: 0, notes: '', foundationId: foundation.id });
    });
    const [wall] = await phone.rows<{ id: string }>('SELECT id FROM walls');
    const layer = (name: string, phaseOrder: number) => ({ name, phaseOrder, bottomThicknessM: 0.4, topThicknessM: 0.4, note: '', materialKey: null });
    const layers = (...names: string[]) => (does: Do) => does('WallRepository.saveLayers', wall!.id, names.map((name, at) => layer(name, at + 1)));
    const question = await apart(hub, phone, laptop, layers('Phone one', 'Phone two'), layers('Laptop one', 'Laptop two'));
    expect(question).toMatchObject({ about: 'changed_twice', choices: ['theirs', 'mine'] });
    await answered(hub, phone, laptop, question.id, { choice: 'mine' });
    expect(await laptop.rows('SELECT name FROM wall_layers ORDER BY phase_order')).toEqual([{ name: 'Phone one' }, { name: 'Phone two' }]);
  });

  it('a load cannot be cancelled over money that somebody took', async () => {
    const { hub, phone, laptop } = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await phone.rows<{ id: string }>('SELECT id FROM loads');
    const first = await apart(hub, phone, laptop, (does) => does('LoadRepository.cancelLoad', load!.id, 'Typed twice'), (does) => does('FinancialRepository.recordPayment', { targetType: 'load', targetId: load!.id, amountUsd: '100', paymentDate: '2026-10-16' }));
    await phone.engine.answer(first.id, { choice: 'mine' });
    await phone.share();
    const [second] = await phone.engine.questions();
    expect(second).toMatchObject({ about: 'still_paid', choices: ['theirs', 'mine'] });
    await answered(hub, phone, laptop, second!.id, { choice: 'theirs' });
    expect(await laptop.rows('SELECT status FROM loads')).toEqual([{ status: 'Active' }]);
  });

  it('each answer is only taken once', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, from('2026-04-15'), from('2026-03-30'));
    await phone.engine.answer(question.id, { choice: 'theirs' });
    await expect(phone.engine.answer(question.id, { choice: 'mine' })).rejects.toThrow('already answered');
  });
});

describe('the same truck added twice', () => {
  const add = (plate: string, notes = '') => (does: Do) => does('LoadRepository.createTruck', { plate, notes });
  const withLoad = async (does: Do) => {
    const truck = await add('B 777', 'From the phone')(does);
    await does('LoadRepository.confirmLoad', { ...LOAD, truckId: truck['id'], truckPlate: 'B 777' });
  };

  it('is one truck, and the load made here belongs to it', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, withLoad, add('b 777', 'From the laptop'));
    expect(question).toMatchObject({ about: 'added_twice', table: 'truck_profiles', title: 'Truck: plate B 777', choices: ['same', 'corrected'], correct: { label: 'plate', value: 'B 777' }, other: 'B 777', held: 1 });
    expect(question.differences).toEqual([{ label: 'Notes', server: 'From the laptop', mine: 'From the phone' }]);
    await answered(hub, phone, laptop, question.id, { choice: 'same' });
    expect(await laptop.rows('SELECT t.notes, count(l.id) AS loads FROM truck_profiles t LEFT JOIN loads l ON l.truck_profile_id = t.id WHERE t.plate = \'B 777\' GROUP BY t.id')).toEqual([{ notes: 'From the laptop', loads: 1 }]);
  });

  it('or another truck, with the right plate', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(
      hub, phone, laptop,
      async (does) => {
        await withLoad(does);
        const [truck] = await phone.rows<{ id: string }>("SELECT id FROM truck_profiles WHERE plate = 'B 777'");
        await does('LoadRepository.updateTruck', truck!.id, { plate: 'B 777', notes: 'Again' });
      },
      add('b 777'),
    );
    expect(question.held).toBe(2);
    await expect(phone.engine.answer(question.id, { choice: 'corrected', text: ' ' })).rejects.toThrow('Type it first');
    await expect(phone.engine.answer(question.id, { choice: 'corrected', text: 'b 777' })).rejects.toThrow('in the list already');
    await answered(hub, phone, laptop, question.id, { choice: 'corrected', text: ' b  778 ' });
    expect(await laptop.rows("SELECT plate, notes FROM truck_profiles WHERE plate LIKE 'b 77%' ORDER BY plate")).toEqual([{ plate: 'B 777', notes: null }, { plate: 'B 778', notes: 'Again' }]);
  });

  const station = (name: string) => (does: Do) => does('FuelRepository.createFuelStation', { name, location: '', notes: '' });
  it('a name that is also a key is corrected in both places', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, station('Coast'), station('COAST'));
    expect(question).toMatchObject({ about: 'added_twice', correct: { label: 'name', value: 'Coast' } });
    await answered(hub, phone, laptop, question.id, { choice: 'corrected', text: 'Coast  North' });
    expect(await laptop.rows('SELECT name, name_key FROM fuel_stations ORDER BY name_key')).toEqual([{ name: 'COAST', name_key: 'coast' }, { name: 'Coast North', name_key: 'coast north' }]);
  });
});

describe('the same money entered twice', () => {
  const pay = (id: string, amountUsd: string) => (does: Do) => does('FinancialRepository.recordPayment', { targetType: 'load', targetId: id, amountUsd, paymentDate: '2026-10-16' });
  async function loadOf800() {
    const devices = await twoDevices((does) => does('LoadRepository.confirmLoad', LOAD));
    const [load] = await devices.phone.rows<{ id: string }>('SELECT id FROM loads');
    return { ...devices, load: load!.id };
  }

  it('two parts of the price raise no question', async () => {
    const { hub, phone, laptop, load } = await loadOf800();
    await pay(load, '300')(phone.does);
    await pay(load, '500')(laptop.does);
    for (const device of [laptop, phone, laptop]) expect(await device.share()).toMatchObject({ refused: 0, waiting: 0 });
    await expectSame(hub, phone, laptop);
    expect(await laptop.rows('SELECT payment_status AS status FROM loads')).toEqual([{ status: 'Paid' }]);
  });

  it('the second payment can be left out', async () => {
    const { hub, phone, laptop, load } = await loadOf800();
    const question = await apart(hub, phone, laptop, pay(load, '800'), pay(load, '800'));
    expect(question).toMatchObject({ about: 'paid_twice', title: expect.stringMatching(/^Payment: \$800\.00 · for \S*0001$/), other: expect.stringMatching(/0001$/), choices: ['theirs', 'in_advance'] });
    await answered(hub, phone, laptop, question.id, { choice: 'theirs' });
    expect(await laptop.rows('SELECT amount_usd_cents AS cents FROM payment_entries')).toEqual([{ cents: 80000 }]);
  });

  it('or kept as money paid in advance', async () => {
    const { hub, phone, laptop, load } = await loadOf800();
    const question = await apart(hub, phone, laptop, pay(load, '800'), pay(load, '800'));
    await answered(hub, phone, laptop, question.id, { choice: 'in_advance' });
    expect(await laptop.rows('SELECT amount_usd_cents AS cents FROM payment_entries')).toEqual([{ cents: 80000 }]);
    expect(await laptop.rows('SELECT party_name AS name, amount_usd_cents AS cents, status FROM account_payments')).toEqual([{ name: 'Road Co', cents: 80000, status: 'Active' }]);
    const overview = await laptop.does<{ accountPayments: Array<Record<string, unknown>> }>('FinancialRepository.getOverview');
    expect(overview.accountPayments[0]).toMatchObject({ allocatedUsd: 0, unallocatedUsd: 800 });
  });
});

describe('the same day reported twice', () => {
  const REPORT = {
    id: null, projectId: 'road', workDate: '2026-10-16', workers: [], drivers: [], operators: [], customResources: [], truckPlates: [], machines: [], materials: [], notes: '', problemsDelaysIncidents: '',
    weatherSiteConditions: '', workStartTime: '', workEndTime: '', breakMinutes: '', nextWorkPlanned: '', consultantSignoffEnabled: false, consultantName: '', consultantSignaturePaths: [],
    showMinistryHeader: false, showConsultingAgency: false, showCustomHeader: false, consultingAgencyId: null, consultingAgencyNameEn: null, consultingAgencyNameAr: null, supervisorSignoffs: [],
  };
  const report = (workDescription: string, more: object = {}) => (does: Do) => does('ProjectReportRepository.saveReport', { ...REPORT, photos: [`file:///photos/${workDescription}.jpg`], workDescription, ...more });

  it('one of the two stays the report of that day', async () => {
    for (const choice of ['same', 'mine']) {
      const { hub, phone, laptop } = await twoDevices();
      const question = await apart(
        hub, phone, laptop,
        async (does) => {
          await report('First')(does);
          await report('On the phone')(does);
        },
        report('On the laptop'),
      );
      expect(question).toMatchObject({ about: 'added_twice', table: 'daily_project_reports', choices: ['same', 'mine'], correct: null });
      expect(question.differences).toEqual([{ label: 'Work description', server: 'On the laptop', mine: 'First' }]);
      await answered(hub, phone, laptop, question.id, { choice });
      expect(await laptop.rows('SELECT work_description AS work FROM daily_project_reports')).toEqual([{ work: choice === 'same' ? 'On the laptop' : 'On the phone' }]);
      // The photos of this device stay on it, with the report that stays.
      expect(await phone.rows('SELECT photos_json AS photos FROM daily_project_reports')).toEqual([{ photos: '["file:///photos/On the phone.jpg"]' }]);
    }
  });
});

describe('a list that is saved as a whole', () => {
  const omar = { type: 'person', id: 'omar' };
  const present = (...names: string[]) => (does: Do) => does('AttendanceRepository.saveEntry', '2026-10-16', omar, names.map((name) => ({ type: 'typed', id: null, name })));
  const places = (device: Device) => device.rows<{ name: string }>('SELECT place_name AS name FROM daily_attendance_places ORDER BY position, name').then((rows) => rows.map((row) => row.name));

  it('is never a mixture, whatever is answered to the saves one after the other', async () => {
    for (const [answers, all] of [[['mine'], ['Third', 'Fourth']], [['theirs', 'mine'], ['Third', 'Fourth']], [['theirs', 'theirs', 'mine'], ['Third', 'Fourth']], [['theirs', 'theirs', 'theirs'], ['Laptop', 'Quarry']]] as const) {
      const { hub, phone, laptop } = await twoDevices(present('Before'));
      phone.online = false;
      for (const names of [['First', 'One'], ['Second'], ['Third', 'Fourth']]) {
        vi.setSystemTime(Date.now() + 60_000);
        await present(...names)(phone.does);
      }
      await present('Laptop', 'Quarry')(laptop.does);
      await laptop.share();
      phone.online = true;
      await phone.share();
      for (const choice of answers) {
        const [question] = await phone.engine.questions();
        expect(question).toMatchObject({ about: 'changed_twice', choices: ['theirs', 'mine'] });
        await phone.engine.answer(question!.id, { choice });
        await phone.share();
      }
      // "Use mine" counts for the saves on top of it too.
      expect(await phone.engine.questions()).toEqual([]);
      await laptop.share();
      await expectSame(hub, phone, laptop);
      expect(await places(laptop), answers.join()).toEqual(all);
    }
  });
});

describe('a question that answers itself', () => {
  const omar = { type: 'person', id: 'omar' };
  const present = (name: string) => (does: Do) => does('AttendanceRepository.saveEntry', '2026-10-16', omar, [{ type: 'typed', id: null, name }]);

  it('is not asked any more when nothing stands in the way now', async () => {
    const { hub, phone, laptop } = await twoDevices();
    const question = await apart(hub, phone, laptop, present('Garage'), present('Quarry'));
    expect(question).toMatchObject({ about: 'added_twice', table: 'daily_attendance', choices: ['same', 'mine'] });
    await laptop.does('AttendanceRepository.removeEntry', '2026-10-16', omar);
    await laptop.share();
    expect(await phone.share()).toMatchObject({ refused: 0, waiting: 0, trouble: null });
    await laptop.share();
    await expectSame(hub, phone, laptop);
    expect(await laptop.rows('SELECT place_name AS name FROM daily_attendance_places')).toEqual([{ name: 'Garage' }]);
  });

  it('comes up only when this device has what the server speaks of', async () => {
    const { phone, laptop } = await twoDevices();
    await phone.does('LoadRepository.updateProjectStartDate', 'road', '2026-04-15');
    await laptop.does('LoadRepository.updateProjectStartDate', 'road', '2026-03-01');
    laptop.justBefore = () => phone.share();
    expect(await laptop.share()).toMatchObject({ refused: 1, trouble: 'offline' });
    expect(await laptop.engine.questions()).toEqual([]);
    expect(await laptop.share()).toMatchObject({ refused: 1, trouble: null });
    expect(await laptop.engine.questions()).toMatchObject([{ about: 'changed_twice', choices: ['theirs', 'mine'] }]);
  });
});

describe('a save the server could not read', () => {
  it('can be left out or tried again, and the others went on', async () => {
    const { hub, phone, laptop } = await twoDevices();
    hub.unreadable = 2;
    await phone.does('LoadRepository.createTruck', { plate: 'B 1' });
    await phone.does('LoadRepository.createTruck', { plate: 'B 2' });
    await phone.does('LoadRepository.createTruck', { plate: 'B 3' });
    expect(await phone.share()).toMatchObject({ refused: 2, waiting: 0 });
    const [first, second] = await phone.engine.questions();
    expect(first).toMatchObject({ about: 'not_possible', title: 'Truck: plate B 1', choices: ['theirs', 'mine'] });
    await phone.engine.answer(first!.id, { choice: 'theirs' });
    await answered(hub, phone, laptop, second!.id, { choice: 'mine' });
    expect(await laptop.rows("SELECT plate FROM truck_profiles WHERE plate LIKE 'B _' ORDER BY plate")).toEqual([{ plate: 'B 2' }, { plate: 'B 3' }]);
  });
});

describe('what waits', () => {
  it('is named as a person would', async () => {
    const { phone } = await twoDevices();
    phone.online = false;
    await phone.does('LoadRepository.confirmLoad', LOAD);
    await phone.does('LoadRepository.createTruck', { plate: 'B 9' });
    await phone.share();
    expect((await phone.engine.waitingSaves()).map((save) => save.title)).toEqual(['Load · Ready-mix C30 · 10 m³', 'Truck · plate B 9']);
  });
});
