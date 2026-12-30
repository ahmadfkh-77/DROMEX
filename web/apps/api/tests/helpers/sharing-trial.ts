import { expect, vi } from 'vitest';

import { DELIVERY, FILL, FUEL_DELIVERY, LOAD, STOCK_BATCH, type Do } from './sharing.ts';
import { Device, type DeviceCode, type Door, type Question } from './sharing-device.ts';

/**
 * Weeks of work in a minute (DEC-734, step 5). A phone, a laptop and the
 * website do whatever comes, in an order made from one number, so that a fault
 * can be played again. The internet comes and goes, answers get lost, the apps
 * are closed in the middle, the clocks of the devices are wrong, and people
 * change the same things. In the end all three must have the same records.
 */

export interface World {
  door(device: string): Door;
  /** Somebody on the website presses Save. */
  website(action: (does: Do) => Promise<unknown>): Promise<unknown>;
  /** Every record of the server. */
  everything(): Promise<Record<string, unknown[]>>;
  rows<Row>(sql: string): Promise<Row[]>;
  /** The server is stopped, and started again. */
  restart(): Promise<void>;
}

type Rows = <Row = Record<string, string>>(sql: string) => Promise<Row[]>;
interface Place {
  does: Do;
  rows: Rows;
  device: Device | null;
}

const DAY = 86_400_000;
export const FIRST_DAY = Date.parse('2026-10-16T09:00:00+03:00');
const LOGO = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const REPORT = {
  id: null, workers: [], drivers: [], operators: [], customResources: [], truckPlates: [], machines: [], materials: [], notes: '', problemsDelaysIncidents: '', weatherSiteConditions: '',
  workStartTime: '', workEndTime: '', breakMinutes: '', nextWorkPlanned: '', consultantSignoffEnabled: false, consultantName: '', consultantSignaturePaths: [], showMinistryHeader: false,
  showConsultingAgency: false, showCustomHeader: false, consultingAgencyId: null, consultingAgencyNameEn: null, consultingAgencyNameAr: null, supervisorSignoffs: [],
};
export const BITUMEN = { recordDate: '2026-10-05', supplierId: 'oil', invoiceNumber: '1', ticketNumber: '', gradeId: 'bitumen_grade_60_70', kg: '2000', priceBasis: 'per_ton', price: '', vat: { mode: 'none', ratePercent: '' }, notes: '' };

/** What is there before the first device joins: bitumen, cement and diesel are counted. */
export async function plant(does: Do): Promise<void> {
  vi.setSystemTime(new Date('2026-10-01T10:00:00+03:00'));
  await does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate: '2026-10-01', litres: '2000' });
  await does('FuelRepository.startDieselBatches', { dipLitres: '', pricePerLitreUsd: '1.10' });
  vi.setSystemTime(new Date(FIRST_DAY));
  await does('BitumenRepository.recordDelivery', BITUMEN);
  await does('BitumenRepository.recordDelivery', { ...BITUMEN, recordDate: '2026-10-06', invoiceNumber: '2' });
  await does('BitumenRepository.saveRule', { itemId: 'asphalt', enabled: true, aggregateTons: '1.6', bitumenKg: '50', countFrom: '2026-10-01' });
  await does('StockRepository.recordBatch', { ...STOCK_BATCH, quantity: '20000' });
  const section = await does<{ id: string }>('WallRepository.createConstructionSection', { projectId: 'road', name: 'Section A', location: '', description: '' });
  const foundation = await does<{ id: string }>('WallRepository.createFoundation', { projectId: 'road', constructionSectionId: section.id, reference: 'F1', location: '', lengthM: 30, heightM: 0.4, bottomThicknessM: 0.8, topThicknessM: 0.8, deductionM3: 0,
    materialType: null, concretePurpose: null, customPurposeId: null, quantity: null, quantityUnit: null, manualOverride: false, consumptionDate: null, notes: '' });
  await does('WallRepository.saveWall', { projectId: 'road', name: 'Wall', system: 'reinforced_concrete', purpose: 'retaining', lengthM: 10, heightM: 2, bottomThicknessM: 0.8, topThicknessM: 0.8, deductionM3: 0, allowancePercent: 0, notes: '', foundationId: foundation.id });
  await does('StockRepository.saveRule', { loadItemId: 'concrete', unitId: 'unit_m3', perQuantity: '1', effectiveFrom: '2026-10-01', lines: [{ stockItemId: 'cement', amount: '350' }] });
}

export function dice(seed: number) {
  let state = seed >>> 0;
  const roll = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { roll, upTo: (count: number) => Math.floor(roll() * count), one: <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)]! };
}
type Dice = ReturnType<typeof dice>;

/** Nothing there for this work: not a mistake. */
class NothingToDo extends Error {}
type Job = (place: Place, chance: Dice, day: string) => Promise<unknown>;

const anyOf = async (place: Place, chance: Dice, sql: string): Promise<Record<string, string>> => {
  const found = await place.rows(sql);
  if (found.length === 0) throw new NothingToDo();
  return chance.one(found);
};
const LOADS = "SELECT id FROM loads WHERE status = 'Active'";
const amount = (chance: Dice, most: number) => String(1 + chance.upTo(most));

export const JOBS: Readonly<Record<string, Job>> = {
  'a load of concrete': ({ does }, chance, recordDate) => does('LoadRepository.confirmLoad', { ...LOAD, recordDate, directQuantity: amount(chance, 9), ...(chance.roll() < 0.4 && { projectId: 'road', destinationAddress: '' }) }),
  'a quantity target': ({ does }, chance) => does('ContractQuantitiesRepository.createItem', 'road', { name: `Target ${chance.upTo(99)}`, unitId: 'unit_m3', quantity: amount(chance, 500), unitPriceUsd: chance.one(['', '80']), materialIds: ['concrete'] }),
  'a load that counts toward a target': async (place, chance, recordDate) => {
    const target = await anyOf(place, chance, "SELECT id FROM contract_items WHERE status = 'in_progress'");
    return place.does('LoadRepository.confirmLoad', { ...LOAD, recordDate, projectId: 'road', destinationAddress: '', directQuantity: amount(chance, 9), contractItemId: target['id'] });
  },
  'a target that gets a load later': async (place, chance) => {
    const load = await anyOf(place, chance, "SELECT id FROM loads WHERE status = 'Active' AND project_id = 'road' AND item_id = 'concrete' AND contract_item_id IS NULL");
    const target = await anyOf(place, chance, "SELECT id FROM contract_items WHERE status = 'in_progress'");
    return place.does('ContractQuantitiesRepository.linkLoads', target['id'], [{ source: 'company', loadId: load['id'] }], 'Made up');
  },
  'a target that loses a load': async (place, chance) => {
    const load = await anyOf(place, chance, "SELECT id FROM loads WHERE status = 'Active' AND contract_item_id IS NOT NULL");
    return place.does('ContractQuantitiesRepository.unlinkLoad', { source: 'company', loadId: load['id'] }, 'Made up');
  },
  'a load of asphalt': ({ does }, chance, recordDate) => does('LoadRepository.confirmLoad', { ...LOAD, recordDate, itemId: 'asphalt', directUnitId: 'unit_ton', directQuantity: amount(chance, 20), unitPriceUsd: chance.roll() < 0.3 ? '' : '95' }),
  'a load with a truck of the list': async (place, chance, recordDate) => {
    const truck = await anyOf(place, chance, "SELECT id, plate FROM truck_profiles WHERE is_active = 1 AND id <> 'mixer'");
    return place.does('LoadRepository.confirmLoad', { ...LOAD, recordDate, truckId: truck['id'], truckPlate: truck['plate'], directQuantity: '2' });
  },
  'a changed load': async (place, chance, recordDate) => {
    const load = await anyOf(place, chance, LOADS);
    return place.does('LoadRepository.correctLoad', load['id'], { requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', directQuantity: amount(chance, 12), unitPriceUsd: chance.one(['80', '85', '']), destinationAddress: 'Beirut site', notes: `Changed ${chance.upTo(99)}`, correctionReason: 'Made up', driverId: 'omar', ...(chance.roll() < 0.2 && { recordDate }) });
  },
  'a cancelled load': async (place, chance) => place.does('LoadRepository.cancelLoad', (await anyOf(place, chance, LOADS))['id'], 'Made up'),
  'a receipt given away': async (place, chance) => {
    if (place.device === null) throw new NothingToDo();
    return place.does('LoadRepository.noteCopy', (await anyOf(place, chance, LOADS))['id'], { kind: chance.one(['receipt', 'authorization']), how: chance.one(['printed', 'shared']), provisional: chance.roll() < 0.5 });
  },
  'a supplier load': ({ does, device }, chance, recordDate) => does('QuarryRepository.confirmPurchase', { ...DELIVERY, recordDate, quantityCubicMetres: amount(chance, 20), supplierTicketNumber: `T-${chance.upTo(9999)}`, photos: device === null ? [] : [`file:///photos/${chance.upTo(9999)}.jpg`] }),
  'a changed supplier load': async (place, chance, recordDate) => {
    const { photos: _none, ...draft } = DELIVERY;
    return place.does('QuarryRepository.correctPurchase', (await anyOf(place, chance, "SELECT id FROM quarry_purchases WHERE status = 'Active' AND item_id = 'gravel'"))['id'], { ...draft, recordDate, quantityCubicMetres: amount(chance, 20), notes: `Changed ${chance.upTo(99)}`, correctionReason: 'Made up' });
  },
  'a cancelled supplier load': async (place, chance) => place.does('QuarryRepository.cancelPurchase', (await anyOf(place, chance, "SELECT id FROM quarry_purchases WHERE status = 'Active'"))['id'], 'Made up'),
  'a supplier load that is back': async (place, chance, recordDate) => {
    const { photos: _none, ...draft } = DELIVERY;
    return place.does('QuarryRepository.reactivatePurchase', (await anyOf(place, chance, "SELECT id FROM quarry_purchases WHERE status = 'Cancelled' AND item_id = 'gravel'"))['id'], { ...draft, recordDate, correctionReason: 'Made up' });
  },
  'a fill of diesel': ({ does }, chance, recordDate) => does('FuelRepository.recordFill', { ...FILL, recordDate, litres: amount(chance, 90) }),
  'a delivery of diesel': ({ does }, chance, recordDate) => does('FuelRepository.recordDelivery', { ...FUEL_DELIVERY, recordDate, litres: amount(chance, 800), ticketNumber: `F-${chance.upTo(9999)}` }),
  'a cancelled fill': async (place, chance) => place.does('FuelRepository.cancelMovement', (await anyOf(place, chance, "SELECT id FROM fuel_movements WHERE status = 'Active' AND movement_type = 'fill'"))['id'], 'Made up'),
  'a changed fill': async (place, chance, recordDate) =>
    place.does('FuelRepository.correctFill', (await anyOf(place, chance, "SELECT id FROM fuel_movements WHERE status = 'Active' AND movement_type = 'fill'"))['id'], { ...FILL, recordDate, litres: amount(chance, 90), correctionReason: 'Made up' }),
  'a payment for a load': async (place, chance, paymentDate) => {
    const load = await anyOf(place, chance, "SELECT id, final_total_usd_cents AS cents FROM loads WHERE status = 'Active' AND unit_price_usd_cents IS NOT NULL");
    return place.does('FinancialRepository.recordPayment', { targetType: 'load', targetId: load['id'], amountUsd: chance.roll() < 0.5 ? String(Number(load['cents']) / 100) : amount(chance, 90), paymentDate });
  },
  'a payment for a supplier load': async (place, chance, paymentDate) =>
    place.does('FinancialRepository.recordPayment', { targetType: 'quarryPurchase', targetId: (await anyOf(place, chance, "SELECT id FROM quarry_purchases WHERE status = 'Active'"))['id'], amountUsd: amount(chance, 60), paymentDate }),
  'a payment on account': ({ does }, chance, paymentDate) => does('FinancialRepository.recordAccountPayment', { partyType: 'customer', partyId: 'customer', amountUsd: amount(chance, 900), paymentDate, method: 'cash', reference: '', note: '', mode: chance.one(['overall', 'oldest']), selections: [] }),
  'a cancelled payment': async (place, chance) => place.does('FinancialRepository.cancelPayment', (await anyOf(place, chance, "SELECT id FROM payment_entries WHERE status = 'Active'"))['id'], 'Made up'),
  'an opening balance': ({ does }, chance, asOfDate) => does('FinancialRepository.createOpeningBalance', { ...chance.one([{ partyType: 'customer', partyId: 'customer' }, { partyType: 'supplier', partyId: 'quarry' }]), amountUsd: amount(chance, 400), asOfDate, reference: '', notes: '' }),
  'the start of the project': ({ does }, chance) => does('LoadRepository.updateProjectStartDate', 'road', `2026-08-${String(1 + chance.upTo(28)).padStart(2, '0')}`),
  'the name of the project': ({ does }, chance) => does('LoadRepository.updateProjectInformation', 'road', { name: `Mountain Road ${chance.upTo(5)}`, location: chance.one(['Aley', 'Bhamdoun']) }),
  'a truck': ({ does }, chance) => does('LoadRepository.createTruck', { plate: `B ${100 + chance.upTo(8)}`, notes: `Truck ${chance.upTo(9)}` }),
  'a changed truck': async (place, chance) => {
    const truck = await anyOf(place, chance, 'SELECT id, plate FROM truck_profiles');
    return place.does('LoadRepository.updateTruck', truck['id'], { plate: chance.roll() < 0.3 ? `B ${100 + chance.upTo(8)}` : truck['plate'], notes: `Truck ${chance.upTo(9)}` });
  },
  'a fuel station': ({ does }, chance) => does('FuelRepository.createFuelStation', { name: `Station ${chance.upTo(5)}`, location: '', notes: '' }),
  'a customer': ({ does }, chance) => does('ProfileRepository.createCustomer', { type: 'individual', name: `زبون ${chance.upTo(999)}` }),
  'the supplier': ({ does }, chance) => does('QuarryRepository.updateSupplier', 'quarry', { name: `Made-up Quarry ${chance.upTo(4)}` }),
  'an item': ({ does }, chance) => does('CatalogRepository.createItem', { categoryId: 'produced', name: `Item ${chance.upTo(12)}`, defaultUnitId: 'unit_ton', usageAreas: ['loads'] }),
  'a daily report': async ({ does, device, rows }, chance, day) => {
    const workDate = chance.roll() < 0.5 ? day : '2026-10-15';
    const [had] = await rows<{ id: string }>(`SELECT id FROM daily_project_reports WHERE project_id = 'road' AND work_date = '${workDate}'`);
    return does('ProjectReportRepository.saveReport', { ...REPORT, id: had?.id ?? null, projectId: 'road', workDate, photos: device === null ? [] : [`file:///photos/${chance.upTo(9999)}.jpg`], workDescription: `Work ${chance.upTo(999)}` });
  },
  'an issue': ({ does }, chance, dueDate) => does('WorkspaceRepository.createIssue', 'road', { title: `Issue ${chance.upTo(999)}`, description: '', priority: 'High', dueDate }),
  'a solved issue': async (place, chance) => place.does('WorkspaceRepository.setIssueResolved', (await anyOf(place, chance, 'SELECT id FROM project_issues'))['id'], chance.roll() < 0.7),
  'who was there': ({ does }, chance, day) => {
    const places = [{ type: 'project', id: 'road', name: '' }, { type: 'typed', id: null, name: `Garage ${chance.upTo(9)}` }];
    return does('AttendanceRepository.saveEntry', day, chance.one([{ type: 'person', id: 'omar' }, { type: 'truck', id: 'mixer' }]), chance.roll() < 0.5 ? places : [chance.one(places)]);
  },
  'who was not there after all': async (place, chance) => {
    const entry = await anyOf(place, chance, 'SELECT work_date, subject_type, subject_id FROM daily_attendance');
    return place.does('AttendanceRepository.removeEntry', entry['work_date'], { type: entry['subject_type'], id: entry['subject_id'] });
  },
  'the layers of a wall': async (place, chance) => {
    const thickness = chance.one([0.8, 0.4, 0.2]);
    const layers = Array.from({ length: Math.round(0.8 / thickness) }, (_, at) => ({ name: `Layer ${chance.upTo(99)}`, phaseOrder: at + 1, bottomThicknessM: thickness, topThicknessM: thickness, note: '', materialKey: null }));
    return place.does('WallRepository.saveLayers', (await anyOf(place, chance, 'SELECT id FROM walls'))['id'], layers);
  },
  'a waste dump': ({ does }, _chance, day) => does('WasteRepository.addWasteDump', { type: 'project', id: 'road' }, day),
  'a task': ({ does }, chance, startDate) => does('ScheduleRepository.createTask', { projectId: 'road', title: `Task ${chance.upTo(99)}`, startDate, endDate: startDate, priority: 'Normal', responsiblePerson: '', location: '', notes: '' }),
  'cement that came': ({ does }, chance, recordDate) => does('StockRepository.recordBatch', { ...STOCK_BATCH, recordDate, quantity: amount(chance, 4000) }),
  'cement that was used': ({ does }, chance, usedOn) => does('StockRepository.recordUse', { itemId: 'cement', quantity: amount(chance, 900), usedOn, note: '' }),
  'bitumen that came': ({ does }, chance, recordDate) => does('BitumenRepository.recordDelivery', { ...BITUMEN, recordDate, invoiceNumber: String(chance.upTo(999)), kg: amount(chance, 3000) }),
  'a load in another batch': async (place, chance) => {
    const load = await anyOf(place, chance, 'SELECT DISTINCT load_id AS id FROM bitumen_use WHERE load_id IS NOT NULL');
    return place.does('BitumenRepository.moveLoad', load['id'], (await anyOf(place, chance, 'SELECT id FROM bitumen_batches'))['id']);
  },
  'a measured batch': async (place, chance) => place.does('BitumenRepository.adjustBatch', (await anyOf(place, chance, 'SELECT id FROM bitumen_batches'))['id'], amount(chance, 900), 'Measured'),
  'a truck with bitumen': async (place, chance, recordDate) =>
    place.does('BitumenRepository.recordFill', { recordDate, truckId: 'mixer', batchId: (await anyOf(place, chance, 'SELECT id FROM bitumen_batches'))['id'], destinationType: 'project', projectId: 'road', companySiteId: '', layerNote: '', kg: amount(chance, 300), ticketNumber: '', notes: '' }),
  'a cancelled truck with bitumen': async (place, chance) => place.does('BitumenRepository.cancelFill', (await anyOf(place, chance, "SELECT id FROM bitumen_fills WHERE status = 'Active'"))['id'], 'Made up'),
  'a look at the stock': async ({ does }) => {
    await does('BitumenRepository.getOverview');
    await does('BitumenRepository.syncUse');
    await does('StockRepository.syncUse');
  },
  'a text to print': ({ does }, chance) => does('QuickTextRepository.save', { customerId: '', projectId: '', title: `Note ${chance.upTo(99)}`, reference: '', message: 'Made up', preparedBy: '', emphasis: 'normal', alignment: 'left', showSignatureLine: false, paperWidth: '58' }),
  'an invoice being made': async (place, chance) => {
    const load = await anyOf(place, chance, LOADS);
    return place.does('BusinessDocumentRepository.createDraft', { kind: chance.one(['customer_statement', 'customer_invoice']), partyId: 'customer', recordKeys: [`company_load:${load['id']}`], selectionMethod: 'manual' });
  },
  // On a device the page lets a person do this only when the server answers and nothing waits.
  'an invoice that is issued': async (place, chance, issueDate) => {
    const { device } = place;
    if (device !== null) {
      await device.engine.share();
      const { waiting, refused, trouble } = device.engine.current;
      if (!device.online || waiting > 0 || refused > 0 || trouble !== null) throw new NothingToDo();
    }
    await place.does('BusinessDocumentRepository.issueDocument', (await anyOf(place, chance, "SELECT id FROM business_documents WHERE status = 'Draft'"))['id'], { issueDate });
    await device?.engine.share();
  },
  'the company and its logo': async ({ does, device }, chance) => {
    let logoUri: string | null = null;
    if (device !== null) {
      const picture = chance.upTo(4);
      logoUri = `file:///mine/${picture}.png`;
      device.files.set(logoUri, Buffer.from([...LOGO, picture]).toString('base64'));
    } else logoUri = (await does<{ logoUri: string | null }>('ProfileRepository.getCompanySettings')).logoUri;
    return does('ProfileRepository.saveCompanySettings', { companyName: `Made-up Company ${chance.upTo(4)}`, logoUri, vatRatePercent: 0 });
  },
};

export interface Report {
  /** How often each work was done. */
  done: Map<string, number>;
  /** What the app said when it did not want to. */
  said: Map<string, number>;
  questions: Map<string, number>;
  packets: number;
}
const count = (list: Map<string, number>, what: string) => list.set(what, (list.get(what) ?? 0) + 1);

/** What a person reads on the pages, which is worked out from the records. */
const READ: ReadonlyArray<[call: string, ...args: unknown[]]> = [
  ['FinancialRepository.getOverview'], ['StockRepository.getOverview'], ['BitumenRepository.getOverview'], ['FuelRepository.getBatchOverview'], ['LoadRepository.listLoads'],
  ['QuarryRepository.listPurchases'], ['WorkspaceRepository.getProjectWorkspace', 'road', 'family'], ['BusinessDocumentRepository.listDocuments'],
];

export async function trial(code: DeviceCode, world: World, seed: number, steps: number): Promise<Report> {
  const chance = dice(seed);
  // The IDs of the app's records too.
  const ids = vi.spyOn(Math, 'random').mockImplementation(dice(seed + 1_000_000).roll);
  const report: Report = { done: new Map(), said: new Map(), questions: new Map(), packets: 0 };
  let now = FIRST_DAY;
  /** The clocks of the devices are not right. Set while a device does something; the server has its own. */
  const wrong: Record<string, number> = { '1': 2 * 3_600_000, '2': -40 * 60_000 };
  const on = async <T>(device: string | null, action: () => Promise<T>): Promise<T> => {
    vi.setSystemTime(new Date(now + (device === null ? 0 : wrong[device]!)));
    try {
      return await action();
    } finally {
      vi.setSystemTime(new Date(now));
    }
  };
  let together = false;
  /** Every save the server took. */
  const atServer = new Set<string>();
  /** The new ID of a save that goes again. */
  const sentAgain = new Map<string, string>();
  const doorOf = (id: string): Door => async (question, body) => {
    const ask = async () => {
      const said = await world.door(id)(question, body);
      if (question === 'packets') {
        report.packets += 1;
        const { id: packet, answers } = body as { id: string; answers: { packet: string; choice: string } | null };
        if (said.kind === 'answer' && (said.body as { result?: string }).result === 'saved') atServer.add(packet);
        if (answers !== null && answers.choice !== 'theirs') sentAgain.set(answers.packet, packet);
      }
      return said;
    };
    if (together) return ask();
    vi.setSystemTime(new Date(now));
    try {
      return await ask();
    } finally {
      vi.setSystemTime(new Date(now + wrong[id]!));
    }
  };

  const devices = new Map<string, Device>();
  for (const id of ['1', '2']) devices.set(id, await Device.open(code, id, doorOf));
  const saves = (id: string) => devices.get(id)!.rows<{ id: string; rows_json: string }>('SELECT id, rows_json FROM sharing_packets');
  const share = async (id: string) => {
    const before = await saves(id);
    await (together ? devices.get(id)!.share() : on(id, () => devices.get(id)!.share()));
    const after = new Set((await saves(id)).map((save) => save.id));
    // No save goes away by itself, except when two people cancelled the same thing, or typed exactly the same.
    const typedTwice = async (table: string, row: Record<string, unknown>) => {
      const [there] = await world.rows<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = '${String(row['id'])}'`);
      return there !== undefined && Object.entries(row).every(([column, value]) => column === 'updated_at' || String(there[column]) === String(value));
    };
    for (const save of before) {
      let { id: now } = save;
      while (sentAgain.has(now)) now = sentAgain.get(now)!;
      if (after.has(now) || atServer.has(now)) continue;
      const rows = (JSON.parse(save.rows_json) as Array<{ table: string; added?: unknown[]; removed?: unknown[]; changed?: Array<Record<string, unknown>> }>);
      const others: boolean[] = [];
      for (const { table, changed = [] } of rows) for (const row of changed) if (row['status'] !== undefined && row['status'] !== 'Cancelled') others.push(await typedTwice(table, row));
      if (rows.some((each) => (each.added ?? []).length + (each.removed ?? []).length > 0 || others.includes(false))) throw new Error(`A save is gone, and nobody was asked: ${save.rows_json}`);
    }
  };
  const loads = new Set<string>();
  /** The most each load ever cost. */
  const cost = new Map<string, number>();
  const seeCosts = async () => {
    const seen = await world.rows<{ id: string; cents: number | null }>("SELECT id, final_total_usd_cents AS cents FROM loads UNION ALL SELECT load_id, json_extract(snapshot_json, '$.final_total_usd_cents') FROM load_versions");
    for (const { id, cents } of seen) cost.set(id, Math.max(cost.get(id) ?? 0, cents ?? 0));
  };
  /** Loads that a person answered away. */
  const leftOut = new Set<string>();

  async function work(where: string | null): Promise<void> {
    const name = chance.one(Object.keys(JOBS));
    const day = new Date(now - chance.upTo(3) * DAY).toISOString().slice(0, 10);
    const device = where === null ? null : devices.get(where)!;
    const press = async (does: Do, rows: Rows) => {
      const made = await JOBS[name]!({ does, rows, device }, chance, day);
      if (name.startsWith('a load') && !name.includes('batch')) loads.add((made as { id: string }).id);
      count(report.done, name);
    };
    try {
      if (device === null) await on(null, () => world.website((does) => press(does, world.rows)));
      else await on(where, () => press(device.does, device.rows));
    } catch (cause) {
      if (cause instanceof NothingToDo) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      // A mistake in this test, or one of the app's that nobody would understand.
      // The app says it in SQLite's words when a truck is added twice on one device.
      const twice = name === 'a truck' && message === 'UNIQUE constraint failed: truck_profiles.plate';
      if (!twice && (cause instanceof TypeError || cause instanceof ReferenceError || /SQLITE|constraint|no such|undefined|\[object/i.test(message))) throw new Error(`${name} on ${where ?? 'the website'}: ${message}`, { cause });
      count(report.said, `${name}: ${message.replace(/[0-9][0-9.,:-]*/g, '#').slice(0, 130)}`);
    }
  }

  async function answer(id: string): Promise<void> {
    const device = devices.get(id)!;
    const questions: Question[] = await device.engine.questions();
    if (questions.length === 0) return;
    const question = chance.one(questions);
    const choice = chance.one(question.choices);
    count(report.questions, `${question.about}: ${choice}`);
    // The app sent something the server never takes. That is a fault, whatever a person answers.
    if (question.about === 'not_possible') {
      throw new Error(`The server could not take "${question.title}": ${JSON.stringify(await device.rows(`SELECT reason, rows_json, about_json, answers_json FROM sharing_packets WHERE id = '${question.id}'`))}`);
    }
    // Whatever is left out with this answer, and what was built on it.
    const waiting = async () => new Set((await device.rows<{ id: string }>("SELECT json_extract(row.value, '$.id') AS id FROM sharing_packets, json_each(rows_json) AS each, json_each(each.value, '$.added') AS row WHERE json_extract(each.value, '$.table') = 'loads'")).map((row) => row.id));
    const before = await waiting();
    try {
      await on(id, () => device.engine.answer(question.id, { choice, ...(choice === 'corrected' && { text: `${question.correct!.value} ${chance.upTo(999)}`.slice(0, 40) }) }));
    } catch (cause) {
      if (cause instanceof TypeError) throw cause;
      count(report.said, `answer ${choice}: ${(cause as Error).message.slice(0, 130)}`);
      return;
    }
    const after = await waiting();
    for (const load of before) if (!after.has(load)) leftOut.add(load);
  }

  for (const id of ['1', '2']) await on(id, () => devices.get(id)!.join());

  for (let step = 0; step < steps; step += 1) {
    now += chance.upTo(40) * 60_000;
    vi.setSystemTime(new Date(now));
    const where = chance.one(['1', '2', null, '1', '2']);
    const what = chance.roll();
    if (what < 0.72) await work(where);
    else if (where !== null && what < 0.8) devices.get(where)!.online = !devices.get(where)!.online;
    else if (where !== null && what < 0.84) devices.get(where)!.mishaps.push(chance.one(['lost', 'answer lost']));
    else if (where !== null && what < 0.88) devices.set(where, await on(where, () => devices.get(where)!.restart()));
    else if (what < 0.89) await world.restart();
    else if (where !== null && what < 0.95) await answer(where);
    else {
      // Both at the same moment, while somebody on the website is working too.
      together = true;
      await Promise.all([share('1'), share('2'), work(null)]);
      together = false;
    }
    if (where !== null && chance.roll() < 0.45) await share(where);
    await seeCosts();
  }

  // The internet is back everywhere, and people answer what is still open.
  for (const device of devices.values()) {
    device.online = true;
    device.mishaps.length = 0;
  }
  const open = async () => {
    for (const id of ['1', '2', '1', '2']) await share(id);
    return [...devices.values()].some((device) => device.engine.current.waiting + device.engine.current.refused > 0 || device.engine.current.trouble !== null);
  };
  for (let round = 0; await open(); round += 1) {
    if (round > 300) throw new Error(`It never ends: ${JSON.stringify([...devices.values()].map((device) => device.engine.current))} ${JSON.stringify(await devices.get('1')!.engine.questions())}`);
    for (const id of ['1', '2']) await answer(id);
    await seeCosts();
  }
  await seeCosts();
  // A load may cost less after a correction, as in the app. More than it ever cost is never paid.
  const paid = await world.rows<{ id: string; cents: number }>("SELECT load_id AS id, sum(amount_usd_cents) AS cents FROM payment_entries WHERE status = 'Active' AND load_id IS NOT NULL GROUP BY load_id");
  expect(paid.filter(({ id, cents }) => Number(cents) > cost.get(id)!)).toEqual([]);
  await expectEqual(world, [...devices.values()], loads, leftOut);
  for (const device of devices.values()) device.close();
  ids.mockRestore();
  return report;
}

async function expectEqual(world: World, devices: readonly Device[], loads: ReadonlySet<string>, leftOut: ReadonlySet<string>): Promise<void> {
  const all = await world.everything();
  for (const device of devices) {
    const own = await device.everything();
    for (const table of new Set([...Object.keys(all), ...Object.keys(own)])) expect(own[table], `${table} on device ${device.id}`).toEqual(all[table]);
    expect(await device.rows('PRAGMA foreign_key_check')).toEqual([]);
    for (const table of ['sharing_packets', 'sharing_notes', 'sharing_base']) expect(await device.rows(`SELECT * FROM ${table}`), table).toEqual([]);
  }

  // Nobody's load is gone, except when a person said so.
  const there = new Set((await world.rows<{ id: string }>('SELECT id FROM loads')).map((row) => row.id));
  expect([...loads].filter((id) => !there.has(id) && !leftOut.has(id))).toEqual([]);

  // One number for one record, and none is still to come.
  for (const [table, column] of [['loads', 'load_number'], ['quarry_purchases', 'purchase_number'], ['fuel_batches', 'batch_number'], ['bitumen_batches', 'batch_number'], ['stock_batches', 'batch_number'], ['quick_text_documents', 'document_number'], ['business_documents', 'draft_number'], ['business_documents', 'document_number']] as const) {
    expect(await world.rows(`SELECT ${column} AS number FROM ${table} WHERE ${column} IS NOT NULL GROUP BY 1 HAVING count(*) > 1`), `${table}.${column}`).toEqual([]);
  }
  expect(await world.rows('SELECT id FROM loads WHERE load_number IS NULL')).toEqual([]);
  expect(JSON.stringify(all)).not.toMatch(/DROMEX-WAITING|Waiting for number/);

  // Each of these lists is saved as a whole, so it is never a mixture of two.
  expect(await world.rows('SELECT attendance_id FROM daily_attendance_places GROUP BY attendance_id, position HAVING count(*) > 1')).toEqual([]);
  expect(await world.rows('SELECT wall_id FROM wall_layers GROUP BY wall_id HAVING abs(sum(bottom_thickness_m) - 0.8) > 0.001')).toEqual([]);

  // Something that is cancelled was not paid.
  expect(await world.rows("SELECT load_id FROM payment_entries JOIN loads ON loads.id = load_id WHERE payment_entries.status = 'Active' AND loads.status = 'Cancelled'")).toEqual([]);

  // And every page says the same, everywhere.
  for (const [call, ...args] of READ) {
    let first: unknown;
    await world.website(async (does) => void (first = JSON.parse(JSON.stringify(await does(call, ...args)))));
    for (const device of devices) expect(withoutFiles(await device.does(call, ...args)), `${call} on device ${device.id}`).toEqual(withoutFiles(first));
  }
  expect(await world.everything(), 'nothing was worked out anew by reading').toEqual(all);
}

/** Photos and the copies that were given away are only known where they were made, and a logo has another address in each place. */
const withoutFiles = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (name, each: unknown) => (/photo|logo|uri$|firstCopies/i.test(name) ? undefined : each)));

