import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { AppAnswer, createAppSite, NoSuchCall, type AppSite } from '../../src/app-site/app-site.ts';
import { createDesk, TooBusy } from '../../src/app-site/desk.ts';
import { createLogos } from '../../src/app-site/logos.ts';
import { NotSaved } from '../../src/app-site/saving.ts';
import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup } from '../../src/central/backup-file.ts';
import { bringIn } from '../../src/central/bring-in.ts';
import { buildServer } from '../../src/server.ts';
import { enrollSyntheticMfa, migrateAuthSchema, provisionSyntheticUser, setPrincipal } from '../helpers/auth-fixtures.ts';
import { syntheticAuthSettings } from '../helpers/auth-settings.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, everyTableFilled, LOGO, MADE_UP_PASSWORD } from '../helpers/made-up-backup.ts';
import { freshAppRules } from '../helpers/phone-schema.ts';

/**
 * The daily work on the website (DEC-730), with the server's own key. Every
 * call of the app is tried in `tests/replay`; here is what lies around it: one
 * call at a time, a database that changed, a failure half way, and whose
 * unfinished work it is. Every record is made up.
 */

let rules: AppRules;
let ready: EphemeralDatabase;
const cleanUp: Array<() => Promise<unknown>> = [];
const OWNER = { userId: 'the_owner' };
const OTHER = { userId: 'somebody_else' };
const LOGO_PICTURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

beforeAll(async () => {
  rules = await freshAppRules();
  ready = await createEphemeralDatabase();
  const master = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(master);
  for (const { userId } of [OWNER, OTHER]) await master.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $1, $1 || '@synthetic.invalid', TRUE, now(), now())`, [userId]);
  await master.end();
});
afterAll(() => ready?.drop());
afterEach(async () => {
  for (const each of cleanUp.splice(0).reverse()) await each();
});

async function newSite() {
  const database = await createEphemeralDatabase(ready);
  const master = new Pool({ connectionString: database.uri });
  const pool = new Pool({ connectionString: database.serverUri });
  for (const each of [master, pool]) each.on('error', () => undefined);
  const logoFolder = await mkdtemp(join(tmpdir(), 'dromex-logos-'));
  cleanUp.push(() => database.drop(), () => master.end(), () => pool.end(), () => rm(logoFolder, { recursive: true, force: true }));
  const another = () => {
    const desk = createDesk({ pool, rules: async () => rules });
    cleanUp.push(async () => desk.close());
    return createAppSite({ pool, desk, logos: createLogos({ pool, folder: logoFolder }) });
  };
  const site = another();
  return { site, master, pool, logoFolder, another, database };
}

const ask = <Result = Record<string, unknown>>(site: AppSite, call: string, args: unknown[] = [], person = OWNER, timeZone = 'Asia/Beirut') => {
  const [recordClass, method] = call.split('.') as [string, string];
  return site.call(person, { id: randomUUID(), recordClass, method, args, timeZone }) as Promise<Result>;
};
const count = async (pool: Pool, table: string) => (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
const revision = async (pool: Pool) => (await pool.query<{ revision: string }>('SELECT revision FROM dromex_app_state')).rows[0]!.revision;

const SUPPLIER = { name: 'Made-up Quarry' };
const DELIVERY = {
  recordDate: '2026-12-01', projectId: '', unitId: 'unit_m3', quantityCubicMetres: '12.5', deliveryMethod: 'supplier', driverId: '', truckId: '', supplierTruckPlate: 'B 100',
  supplierTicketNumber: 'T-1', priceBasis: 'per_unit', unitPriceUsd: '10', vatMode: 'none', customVatRatePercent: '', vatInclusive: false, notes: '', photos: [],
};

/** Ready to receive a load from a supplier. */
async function forDeliveries(site: AppSite) {
  const supplier = await ask<{ id: string }>(site, 'QuarryRepository.createSupplier', [SUPPLIER]);
  const category = await ask<{ id: string }>(site, 'CatalogRepository.createCategory', ['Made-up stones']);
  const item = await ask<{ id: string }>(site, 'CatalogRepository.createItem', [{ categoryId: category.id, name: 'Made-up gravel', defaultUnitId: 'unit_m3', usageAreas: ['quarry'] }]);
  return { ...DELIVERY, supplierId: supplier.id, itemId: item.id };
}

describe('an empty server', () => {
  it('shows the lists of a new phone, and writes nothing until the first record', async () => {
    const { site, master } = await newSite();
    const setup = await ask<{ units: unknown[] }>(site, 'LoadRepository.getSetupOptions');
    expect(setup.units.length).toBeGreaterThan(3);
    expect(await count(master, 'business.measurement_units')).toBe(0);
    expect(await revision(master)).toBe('1');

    const customer = await ask(site, 'ProfileRepository.createCustomer', [{ type: 'individual', name: 'مشروع "x"' }]);
    expect(await count(master, 'business.measurement_units')).toBe(setup.units.length);
    expect((await master.query('SELECT id, name FROM business.customers')).rows).toEqual([{ id: customer['id'], name: 'مشروع "x"' }]);
    expect(await revision(master)).toBe('2');
    expect((await master.query(`SELECT kind, changed_by_user_id AS by, before_json, after_json::json->>'name' AS name FROM dromex_change WHERE table_name = 'customers'`)).rows).toEqual([
      { kind: 'added', by: 'the_owner', before_json: null, name: 'مشروع "x"' },
    ]);
  });
});

describe('a change', () => {
  it('is there after the server starts again, and for everybody', async () => {
    const { site, another } = await newSite();
    await ask(site, 'QuarryRepository.createSupplier', [SUPPLIER]);
    const later = another();
    for (const person of [OWNER, OTHER]) {
      const { suppliers } = await ask<{ suppliers: Array<{ name: string }> }>(later, 'QuarryRepository.getSetup', [], person);
      expect(suppliers.map((each) => each.name)).toEqual(['Made-up Quarry']);
    }
  });

  it('gives a Supplier Load a short number, that goes on after a restart (DEC-718)', async () => {
    const { site, master, another } = await newSite();
    const draft = await forDeliveries(site);
    const first = await ask<{ id: string; purchaseNumber: string }>(site, 'QuarryRepository.confirmPurchase', [draft]);
    expect(first.purchaseNumber).toBe('SUP-00001');
    const later = another();
    expect((await ask(later, 'QuarryRepository.confirmPurchase', [draft]))['purchaseNumber']).toBe('SUP-00002');
    // The first server notices, and does not give the same number again.
    expect((await ask(site, 'QuarryRepository.confirmPurchase', [draft]))['purchaseNumber']).toBe('SUP-00003');
    expect((await master.query('SELECT purchase_number AS number FROM business.quarry_purchases ORDER BY dromex_position')).rows.map((row) => row.number)).toEqual(['SUP-00001', 'SUP-00002', 'SUP-00003']);
    const texts = JSON.stringify((await master.query('SELECT after_json FROM dromex_change')).rows) + JSON.stringify((await master.query('SELECT * FROM business.quarry_purchases')).rows);
    expect(texts).not.toMatch(/SUP-\d{8}/);
  });

  it('that the app refuses changes nothing, and the next one is fine', async () => {
    const { site, master } = await newSite();
    const draft = await forDeliveries(site);
    const before = await revision(master);
    const refused = ask(site, 'QuarryRepository.confirmPurchase', [{ ...draft, quantityCubicMetres: '-1' }]);
    await expect(refused).rejects.toBeInstanceOf(AppAnswer);
    await expect(refused).rejects.toThrow(/quantity/i);
    expect(await revision(master)).toBe(before);
    expect((await ask(site, 'QuarryRepository.confirmPurchase', [draft]))['purchaseNumber']).toBe('SUP-00001');
  });

  it('that PostgreSQL refuses is not kept in the copy either', async () => {
    const { site, master } = await newSite();
    const draft = await forDeliveries(site);
    await master.query(`ALTER TABLE business.quarry_purchases ADD CONSTRAINT made_up CHECK (supplier_ticket_number <> 'REFUSE') NOT VALID`);
    await expect(ask(site, 'QuarryRepository.confirmPurchase', [{ ...draft, supplierTicketNumber: 'REFUSE' }])).rejects.toMatchObject({ constraint: 'made_up' });
    expect(await count(master, 'business.quarry_purchases')).toBe(0);
    const next = await ask(site, 'QuarryRepository.confirmPurchase', [draft]);
    expect(next['purchaseNumber']).toBe('SUP-00001');
    expect(await ask<unknown[]>(site, 'QuarryRepository.listPurchases')).toHaveLength(1);
  });

  it('is done one after the other, however many arrive together', async () => {
    const { site, master } = await newSite();
    const draft = await forDeliveries(site);
    const all = await Promise.all(Array.from({ length: 12 }, () => ask<{ purchaseNumber: string }>(site, 'QuarryRepository.confirmPurchase', [draft])));
    expect(all.map((each) => each.purchaseNumber)).toEqual(Array.from({ length: 12 }, (_each, i) => `SUP-${String(i + 1).padStart(5, '0')}`));
    expect(await count(master, 'business.quarry_purchases')).toBe(12);
  });

  it('is done once, when the browser has to ask again because the answer was lost', async () => {
    const { site, master } = await newSite();
    const call = { id: randomUUID(), recordClass: 'ProfileRepository', method: 'createCustomer', args: [{ type: 'company', name: 'Made-up' }], timeZone: 'UTC' };
    const [first, again] = await Promise.all([site.call(OWNER, call), site.call(OWNER, call)]);
    expect(again).toEqual(first);
    expect(await site.call(OWNER, call)).toEqual(first);
    expect(await count(master, 'business.customers')).toBe(1);
    // The same name from somebody else is another call.
    await site.call(OTHER, call);
    expect(await count(master, 'business.customers')).toBe(2);
  });

  it('is saved once more, when another server was faster', async () => {
    const { site, master, another } = await newSite();
    const draft = await forDeliveries(site);
    const other = another();
    const numbers: unknown[] = [];
    for (let round = 0; round < 6; round += 1) {
      const both = await Promise.all([site, other].map((each) => ask(each, 'QuarryRepository.confirmPurchase', [draft])));
      numbers.push(...both.map((each) => each['purchaseNumber']));
    }
    expect(numbers.sort()).toEqual(Array.from({ length: 12 }, (_each, i) => `SUP-${String(i + 1).padStart(5, '0')}`));
    expect(await count(master, 'business.quarry_purchases')).toBe(12);
  });

  it('is refused when it holds a photo, which stays on the device (DEC-719)', async () => {
    const { site, master } = await newSite();
    const draft = await forDeliveries(site);
    const refused = ask(site, 'QuarryRepository.confirmPurchase', [{ ...draft, photos: ['blob:made-up'] }]);
    await expect(refused).rejects.toBeInstanceOf(NotSaved);
    await expect(refused).rejects.toThrow(/Photos stay/);
    expect(await count(master, 'business.quarry_purchases')).toBe(0);
  });

  it('is refused when far too many are waiting', async () => {
    const { site } = await newSite();
    const answers = await Promise.allSettled(Array.from({ length: 520 }, () => ask(site, 'ProfileRepository.listCustomers')));
    const refused = answers.filter((each) => each.status === 'rejected');
    expect(refused).toHaveLength(20);
    for (const each of refused) expect(each.reason).toBeInstanceOf(TooBusy);
  });

  it('knows which day it is where the person is', async () => {
    const { site } = await newSite();
    const draft = await forDeliveries(site);
    // One of these two is always a day ahead of the other.
    const dayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const [ahead, behind] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'] as const;
    const tomorrow = dayIn(ahead);
    expect(tomorrow).not.toBe(dayIn(behind));
    await expect(ask(site, 'QuarryRepository.confirmPurchase', [{ ...draft, recordDate: tomorrow }], OWNER, behind)).rejects.toThrow(/today or a valid past date/);
    await expect(ask(site, 'QuarryRepository.confirmPurchase', [{ ...draft, recordDate: tomorrow }], OWNER, ahead)).resolves.toBeDefined();
  });

  it('works on a backup that was brought in, whose links and logos stay', async () => {
    const { site, master, logoFolder } = await newSite();
    // The copy of the empty server is made first, so that it has to notice.
    await ask(site, 'ProfileRepository.listCustomers');
    const phone = await everyTableFilled(rules);
    try {
      const opened = await openBackup(await backupOf(rules, phone), MADE_UP_PASSWORD, rules);
      try {
        await bringIn({ master, backup: opened, logoFolder, checkOnly: false });
      } finally {
        opened.phone.close();
      }
      const customers = await ask<Array<{ id: string }>>(site, 'ProfileRepository.listCustomers');
      // The other one was merged into this one.
      expect(customers).toHaveLength(1);
      const company = await ask<{ logoUri: string }>(site, 'ProfileRepository.getCompanySettings');
      const [, fingerprint, extension] = /^\/api\/app\/logos\/([0-9a-f]{64})\.(\w+)$/.exec(company.logoUri)!;
      expect(await site.logo(fingerprint!, extension!)).toEqual(new Uint8Array(LOGO.bytes));
      await ask(site, 'ProfileRepository.setCustomerActive', [customers[0]!.id, false]);
      expect((await master.query('SELECT is_active FROM business.customers WHERE id = $1', [customers[0]!.id])).rows).toEqual([{ is_active: 0 }]);
    } finally {
      phone.close();
    }
  });

  it('can only be one of the app\'s own calls', async () => {
    const { site } = await newSite();
    for (const call of ['LoadRepository.constructor', 'LoadRepository.db', 'BackupRepository.restoreBackup', 'CloudRepository.synchronize', '__proto__.toString']) {
      await expect(ask(site, call), call).rejects.toBeInstanceOf(NoSuchCall);
    }
  });
});

describe('what belongs to one person', () => {
  const draftOf = (site: AppSite, person: typeof OWNER) => ask<{ notes: string } | null>(site, 'LoadRepository.getDraft', [], person);

  it('is the unfinished load', async () => {
    const { site, another } = await newSite();
    const empty = { customerId: '', projectId: '', destinationAddress: '', itemId: '', driverId: '', truckId: '', driverName: '', truckPlate: '', quantityMethod: 'direct', requestedQuantityKg: '', emptyWeightKg: '', fullWeightKg: '', conversionId: '', directQuantity: '', directUnitId: '', unitPriceUsd: '' };
    await ask(site, 'LoadRepository.saveDraft', [{ ...empty, notes: 'mine' }], OWNER);
    expect(await draftOf(site, OTHER)).toBeNull();
    await ask(site, 'LoadRepository.saveDraft', [{ ...empty, notes: 'theirs' }], OTHER);
    const later = another();
    for (const each of [site, later]) expect([(await draftOf(each, OWNER))?.notes, (await draftOf(each, OTHER))?.notes]).toEqual(['mine', 'theirs']);
    await ask(site, 'LoadRepository.clearDraft', [], OWNER);
    expect([await draftOf(later, OWNER), (await draftOf(later, OTHER))?.notes]).toEqual([null, 'theirs']);
  });

  it('are the settings, except those of the whole company', async () => {
    const { site } = await newSite();
    await site.saveSettings(OWNER, [['dromex.selected-project', 'road'], ['dromex.bitumen.autoPlaceToday', '1']]);
    const mine = await site.settings(OWNER);
    const theirs = await site.settings(OTHER);
    expect(mine).toMatchObject({ 'dromex.selected-project': 'road', 'dromex.bitumen.autoPlaceToday': '1' });
    expect(theirs).not.toHaveProperty(['dromex.selected-project']);
    expect(theirs['dromex.bitumen.autoPlaceToday']).toBe('1');
    // One key for the receipts of everybody, made by the server.
    expect(mine['dromex.receipt-qr-key.v1']).toMatch(/^[0-9a-f]{64}$/);
    expect(theirs['dromex.receipt-qr-key.v1']).toBe(mine['dromex.receipt-qr-key.v1']);
    await site.saveSettings(OWNER, [['dromex.selected-project', null]]);
    expect(await site.settings(OWNER)).not.toHaveProperty(['dromex.selected-project']);
  });
});

describe('a logo', () => {
  it('is kept once, and shown on the company', async () => {
    const { site, master, logoFolder } = await newSite();
    const address = await site.addLogo(LOGO_PICTURE);
    expect(await site.addLogo(LOGO_PICTURE)).toBe(address);
    expect(await readdir(logoFolder, { recursive: true })).toHaveLength(1);
    await ask(site, 'ProfileRepository.saveCompanySettings', [{ companyName: 'Made-up Company', logoUri: address, vatRatePercent: 11 }]);
    expect((await ask(site, 'ProfileRepository.getCompanySettings'))['logoUri']).toBe(address);
    expect((await master.query<{ logo_uri: string }>('SELECT logo_uri FROM business.company_settings')).rows[0]!.logo_uri).toMatch(/^[0-9a-f]{64}$/);
    const elsewhere = ask(site, 'ProfileRepository.saveCompanySettings', [{ companyName: 'Made-up Company', logoUri: 'https://evil.example/x.png', vatRatePercent: 11 }]);
    await expect(elsewhere).rejects.toBeInstanceOf(NotSaved);
  });

  it('must be a picture of a sensible size', async () => {
    const { site, logoFolder } = await newSite();
    await expect(site.addLogo(new TextEncoder().encode('<svg onload="x">'))).rejects.toThrow(/PNG or JPEG/);
    const large = new Uint8Array(2_000_001);
    large.set(LOGO_PICTURE);
    await expect(site.addLogo(large)).rejects.toThrow(/too large/);
    expect(await readdir(logoFolder)).toEqual([]);
    expect(await site.logo('ab'.repeat(32), 'png')).toBeNull();
  });
});

describe('the website, from the first page to the last', () => {
  const APP_ORIGIN = 'http://127.0.0.1:5175';

  it('signs in at its own address, works, and signs out', async () => {
    const { master, logoFolder, database } = await newSite();
    const auth = syntheticAuthSettings();
    const user = await provisionSyntheticUser(master, auth, 'website');
    await setPrincipal(master, user.id, 'active', true);
    const owner = await enrollSyntheticMfa(master, auth, user);
    const server = await buildServer({ databaseUrl: database.serverUri, auth, appSite: { origin: APP_ORIGIN, logoFolder } });
    cleanUp.push(() => server.close());

    let cookie = '';
    const post = async (url: string, payload: object, origin = APP_ORIGIN) => {
      const answer = await server.inject({ method: 'POST', url, headers: { origin, 'content-type': 'application/json', cookie }, payload });
      const set = [answer.headers['set-cookie'] ?? []].flat().filter((each) => !/Max-Age=0/i.test(each));
      if (set.length > 0) cookie = set.map((each) => each.split(';')[0]).join('; ');
      return answer;
    };
    const plain = { recordClass: 'ProfileRepository', method: 'listCustomers', args: [], timeZone: 'Asia/Beirut' };
    const call = { ...plain, id: randomUUID() };
    expect((await post('/api/app/call', call)).statusCode).toBe(401);
    expect((await post('/api/auth/sign-in/email', { email: owner.email, password: owner.password })).statusCode).toBe(200);
    // Not before the code of the authenticator.
    expect((await post('/api/app/call', call)).statusCode).toBe(401);
    expect((await post('/api/auth/two-factor/verify-totp', { code: await owner.totp.next() })).statusCode).toBe(200);
    expect((await post('/api/app/call', call)).json()).toEqual({ result: [] });
    expect((await post('/api/app/call', { ...call, id: randomUUID(), method: 'createCustomer', args: [{ type: 'company', name: 'Made-up' }] })).statusCode).toBe(200);
    expect((await post('/api/app/call', { ...call, id: randomUUID(), method: 'createCustomer', args: [{ type: 'company', name: '' }] })).json()).toMatchObject({ error: 'refused', message: expect.stringMatching(/name/i) as string });
    expect((await server.inject({ method: 'GET', url: '/api/app/settings', headers: { cookie } })).json().settings).toHaveProperty(['dromex.receipt-qr-key.v1']);
    // The other website cannot change records with the same sign-in, and this one cannot change accounts.
    expect((await post('/api/app/call', call, auth.trustedOrigins[0])).statusCode).toBe(403);
    expect((await post('/api/owner/people', { name: 'Somebody', signInName: 'somebody' })).statusCode).toBe(403);
    const signedIn = cookie;
    expect((await post('/api/auth/sign-out', {})).statusCode).toBe(200);
    expect((await server.inject({ method: 'GET', url: '/api/app/settings', headers: { cookie: signedIn } })).statusCode).toBe(401);
    expect(await count(master, 'business.customers')).toBe(1);
  });

  it('is not there when it was not set up', async () => {
    const { database } = await newSite();
    const server = await buildServer({ databaseUrl: database.serverUri, auth: syntheticAuthSettings() });
    cleanUp.push(() => server.close());
    expect((await server.inject({ method: 'POST', url: '/api/app/call', payload: {} })).statusCode).toBe(404);
  });
});
