import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createAppSite } from '../../src/app-site/app-site.ts';
import { createDesk } from '../../src/app-site/desk.ts';
import { createLogos } from '../../src/app-site/logos.ts';
import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup } from '../../src/central/backup-file.ts';
import { bringIn } from '../../src/central/bring-in.ts';
import { createSharing, NoRecords, NoSuchQuestion, NotJoined, PacketChanged, UpdateNeeded, type Device, type Place, type Sharing } from '../../src/sharing/sharing.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, everyTableFilled, MADE_UP_PASSWORD } from '../helpers/made-up-backup.ts';
import { emptyPhoneDatabase, freshAppRules } from '../helpers/phone-schema.ts';
import { COMPANY, DELIVERY, everything, FILL, LOAD, MadeUpDevice, ZONE, type Do } from '../helpers/sharing.ts';

/**
 * The phone, the laptop and the website with the same records (DEC-734), in a
 * real PostgreSQL with the server's own key. What happens to each kind of
 * record is in `tests/unit/sharing-apply.test.ts`. Every record is made up.
 */

let rules: AppRules;
let ready: EphemeralDatabase;
const cleanUp: Array<() => Promise<unknown>> = [];
const OWNER = 'the_owner';
const LOGO = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

// The devices of this test are in Beirut, wherever the test itself runs.
const zone = process.env['TZ'];

beforeAll(async () => {
  process.env['TZ'] = ZONE;
  rules = await freshAppRules();
  ready = await createEphemeralDatabase();
  const master = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(master);
  await master.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $1, $1 || '@synthetic.invalid', TRUE, now(), now())`, [OWNER]);
  await master.end();
});
afterAll(async () => {
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
  await ready?.drop();
});
afterEach(async () => {
  for (const each of cleanUp.splice(0).reverse()) await each();
});

/** A server with the records of a made-up backup, and devices that are signed in but have not joined. */
async function newServer({ records = COMPANY as string | 'every table' | null, preferences = [] as Array<[string, string]> } = {}) {
  const database = await createEphemeralDatabase(ready);
  const master = new Pool({ connectionString: database.uri });
  const pool = new Pool({ connectionString: database.serverUri });
  for (const each of [master, pool]) each.on('error', () => undefined);
  const folder = await mkdtemp(join(tmpdir(), 'dromex-logos-'));
  cleanUp.push(() => database.drop(), () => master.end(), () => pool.end(), () => rm(folder, { recursive: true, force: true }));
  if (records !== null) {
    let phone;
    if (records === 'every table') phone = await everyTableFilled(rules);
    else {
      phone = await emptyPhoneDatabase(rules);
      await phone.execAsync(records);
    }
    const backup = await openBackup(await backupOf(rules, phone, preferences), MADE_UP_PASSWORD, rules);
    const { saved, problems } = await bringIn({ master, backup, logoFolder: folder, checkOnly: false });
    expect([saved, problems]).toEqual([true, []]);
    backup.phone.close();
    phone.close();
  }
  const start = () => {
    const desk = createDesk({ pool, rules: async () => rules });
    const logos = createLogos({ pool, folder });
    cleanUp.push(async () => desk.close());
    return { sharing: createSharing({ pool, desk, logos }), site: createAppSite({ pool, desk, logos }) };
  };
  const device = async (name: string): Promise<Device> => {
    const { rows } = await master.query<{ id: string }>(
      `INSERT INTO dromex_device (user_id, name, platform, credential_generation, current_credential_hash) VALUES ($1, $2, 'android', 1, $3) RETURNING id`,
      [OWNER, name, randomBytes(32)],
    );
    return { userId: OWNER, deviceId: rows[0]!.id };
  };
  return { ...start(), start, master, pool, device };
}

/** A phone or laptop that joins, takes everything, and then sends and asks. */
class Together {
  marker = '';
  readonly who: Device;
  readonly own: MadeUpDevice;
  private readonly sharing: Sharing;
  private constructor(sharing: Sharing, who: Device, own: MadeUpDevice) {
    this.sharing = sharing;
    this.who = who;
    this.own = own;
  }

  static async join(sharing: Sharing, who: Device): Promise<Together> {
    const { code } = await sharing.join(who);
    const own = await MadeUpDevice.empty(rules);
    await own.phone.runAsync('UPDATE device_state SET device_code = ?', code);
    cleanUp.push(async () => own.phone.close());
    const together = new Together(sharing, who, own);
    let from: Place | null = null;
    do {
      const page = await sharing.records(who, from);
      await own.receive(page.rows, page.records);
      together.marker = page.marker;
      from = page.next;
    } while (from !== null);
    await together.ask();
    return together;
  }

  async ask(): Promise<boolean[]> {
    const own: boolean[] = [];
    for (;;) {
      const page = await this.sharing.changes(this.who, this.marker);
      if (page.startAgain) throw new Error('start again');
      for (const change of page.changes) {
        await this.own.receive(change.rows, change.records);
        own.push(change.own);
      }
      this.marker = page.marker;
      if (!page.more) return own;
    }
  }

  async send(action: (does: Do) => Promise<unknown>) {
    const packet = this.own.packet(await this.own.work(action, new Date().toISOString()));
    return { packet, answer: await this.sharing.packet(this.who, packet) };
  }

  has(): Promise<Record<string, unknown[]>> {
    return everything(this.own.phone, this.own.tables);
  }
}

const ofWebsite = (site: ReturnType<typeof createAppSite>, call: string, ...args: unknown[]) => {
  const [recordClass, method] = call.split('.') as [string, string];
  return site.call({ userId: OWNER }, { id: randomUUID(), recordClass, method, args, timeZone: ZONE });
};
/** What the database never allows, done by whoever owns it. */
async function byForce(master: Pool, sql: string): Promise<void> {
  for (const each of ['ALTER TABLE dromex_save DISABLE TRIGGER USER', sql, 'ALTER TABLE dromex_save ENABLE TRIGGER USER']) await master.query(each);
}
const today = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date());

describe('the phone, the laptop and the website', () => {
  it('have the same records after work in all three places', async () => {
    const { sharing, site, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    const laptop = await Together.join(sharing, await device('Laptop'));
    expect(await phone.has()).toEqual(await laptop.has());

    const load = await phone.send((does) => does('LoadRepository.confirmLoad', { ...LOAD, recordDate: today }));
    expect(load.answer).toMatchObject({ result: 'saved', revision: 2 });
    await ofWebsite(site, 'QuarryRepository.confirmPurchase', { ...DELIVERY, recordDate: today });
    expect((await laptop.send((does) => does('QuarryRepository.confirmPurchase', { ...DELIVERY, recordDate: today }))).answer).toMatchObject({ result: 'saved', revision: 4 });
    expect((await laptop.send((does) => does('ProfileRepository.createCustomer', { type: 'individual', name: 'زبون "x"' }))).answer).toMatchObject({ result: 'saved' });

    expect(await phone.ask()).toEqual([true, false, false, false]);
    expect(await laptop.ask()).toEqual([false, false, true, true]);
    const third = await Together.join(sharing, await device('A new phone'));
    const all = await third.has();
    expect(await phone.has()).toEqual(all);
    expect(await laptop.has()).toEqual(all);
    expect(phone.own.versions).toEqual(third.own.versions);
    expect((all['quarry_purchases'] as Array<{ purchase_number: string }>).map((row) => row.purchase_number).sort()).toEqual(['SUP-00001', 'SUP-00002']);
    expect(await ofWebsite(site, 'QuarryRepository.getSetup')).toBeDefined();

    // Who did it, on which device, and when.
    expect((await master.query(`SELECT table_name AS "table", kind, changed_by_user_id AS by, device_id AS device FROM dromex_change WHERE table_name IN ('loads', 'quarry_purchases') ORDER BY id`)).rows).toEqual([
      { table: 'loads', kind: 'added', by: OWNER, device: phone.who.deviceId },
      { table: 'quarry_purchases', kind: 'added', by: OWNER, device: null },
      { table: 'quarry_purchases', kind: 'added', by: OWNER, device: laptop.who.deviceId },
    ]);
  });

  it('get every kind of record, also the ones the first page does not hold', async () => {
    const { sharing, device, master } = await newServer({ records: 'every table' });
    const phone = await Together.join(sharing, await device('Phone'));
    const all = await phone.has();
    const { rows } = await master.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'business' ORDER BY 1`);
    expect(Object.keys(all).sort()).toEqual(rows.map((row) => row.name).sort());
    expect(await phone.own.phone.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
    const { rows: known } = await master.query<{ n: number }>('SELECT count(*)::int AS n FROM dromex_record');
    expect(phone.own.versions.size).toBe(known[0]!.n);
    // A logo is only its fingerprint. The picture is asked for once.
    const [company] = all['company_settings'] as Array<{ logo_uri: string }>;
    expect(company!.logo_uri).toMatch(/^[0-9a-f]{64}$/);
    expect((await sharing.logo(phone.who, company!.logo_uri))!.extension).toBe('png');
  });

  it('take a large company in several pages, while somebody works', async () => {
    const many = `${COMPANY} INSERT INTO customers (id, customer_type, name, is_own_company, is_active, created_at, updated_at)
      WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1500) SELECT 'c' || i, 'company', 'Customer ' || i || ' ' || hex(randomblob(500)), 0, 1, '2026-08-01T08:00:00.000Z', '2026-08-01T08:00:00.000Z' FROM n;`;
    const { sharing, site, device } = await newServer({ records: many });
    const who = await device('Phone');
    await sharing.join(who);
    const own = await MadeUpDevice.empty(rules);
    cleanUp.push(async () => own.phone.close());
    let from: Place | null = null;
    let pages = 0;
    let marker = '';
    do {
      const page = await sharing.records(who, from);
      expect(JSON.stringify(page).length).toBeLessThan(1_300_000);
      await own.receive(page.rows, page.records);
      from = page.next;
      marker = page.marker;
      pages += 1;
      if (pages === 1) await ofWebsite(site, 'QuarryRepository.updateSupplier', 'quarry', { name: 'Another name' });
    } while (from !== null);
    expect(pages).toBeGreaterThan(1);
    const later = await sharing.changes(who, marker);
    expect(later).toMatchObject({ startAgain: false, more: false, changes: [{ own: false, records: [['suppliers', 'quarry', 2]] }] });
    if (!later.startAgain) for (const change of later.changes) await own.receive(change.rows, change.records);
    expect(await own.phone.getAllAsync('SELECT count(*) AS n FROM customers')).toEqual([{ n: 1501 }]);
    expect(await own.phone.getAllAsync("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Another name' }]);
  });
});

describe('joining', () => {
  it('gives each device a code of its own, and the same one when it asks again', async () => {
    const { sharing, device, start } = await newServer();
    const [phone, laptop] = [await device('Phone'), await device('Laptop')];
    const first = await sharing.join(phone);
    const second = await sharing.join(laptop);
    expect(first.code).toMatch(/^[A-Z2-9]{4}$/);
    expect(second.code).not.toBe(first.code);
    expect(first.receiptKey).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toEqual({ ...first, code: second.code });
    expect(first.databaseVersion).toBe(rules.DATABASE_VERSION);
    expect(await start().sharing.join(phone)).toEqual(first);
  });

  it('hands out the key of the phone the records came from, so its receipts can be checked everywhere', async () => {
    const key = '0123456789abcdef'.repeat(4);
    const { sharing, device } = await newServer({ preferences: [['dromex.receipt-qr-key.v1', key]] });
    expect((await sharing.join(await device('Phone'))).receiptKey).toBe(key);
    const { sharing: another, device: its } = await newServer({ preferences: [['dromex.receipt-qr-key.v1', 'not a key']] });
    expect((await another.join(await its('Phone'))).receiptKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('waits until the records were brought in', async () => {
    const { sharing, device } = await newServer({ records: null });
    await expect(sharing.join(await device('Phone'))).rejects.toThrow(NoRecords);
  });

  it('comes before everything else', async () => {
    const { sharing, device } = await newServer();
    const who = await device('Phone');
    const own = await MadeUpDevice.empty(rules);
    cleanUp.push(async () => own.phone.close());
    const packet = own.packet({ id: randomUUID(), madeAt: '2026-10-16T09:00:00.000Z', rows: [{ table: 'suppliers', removed: [['quarry']] }], records: [] });
    for (const ask of [() => sharing.records(who, null), () => sharing.changes(who, '1/i1'), () => sharing.packet(who, packet), () => sharing.addLogo(who, LOGO), () => sharing.logo(who, 'ab'.repeat(32))]) {
      await expect(ask()).rejects.toThrow(NotJoined);
    }
  });
});

describe('a packet', () => {
  it('that comes twice is saved once, and gets the same answer, also from a server that started again', async () => {
    const { sharing, device, master, start } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    const { packet, answer } = await phone.send((does) => does('LoadRepository.confirmLoad', { ...LOAD, recordDate: today }));
    expect(await sharing.packet(phone.who, packet)).toEqual(answer);
    expect(await start().sharing.packet(phone.who, packet)).toEqual(answer);
    expect((await master.query('SELECT count(*)::int AS n FROM business.loads')).rows).toEqual([{ n: 1 }]);
    expect((await master.query('SELECT revision FROM dromex_app_state')).rows).toEqual([{ revision: '2' }]);

    // Something else under the same ID, or from another person, is not the same packet.
    await expect(sharing.packet(phone.who, { ...packet, madeAt: '2026-10-16T09:00:00.000Z' })).rejects.toThrow(PacketChanged);
    await expect(sharing.packet({ ...phone.who, userId: 'somebody-else' }, packet)).rejects.toThrow(PacketChanged);
    // The same phone after signing in again is a new device here, and still asks for its answer.
    const again = await Together.join(sharing, await device('Phone'));
    expect(await sharing.packet(again.who, packet)).toEqual(answer);
    expect((await master.query('SELECT count(*)::int AS n FROM business.loads')).rows).toEqual([{ n: 1 }]);
  });

  it('that is refused is kept, and so is what the person chose', async () => {
    const { sharing, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    const laptop = await Together.join(sharing, await device('Laptop'));
    const rename = (name: string) => (does: Do) => does('QuarryRepository.updateSupplier', 'quarry', { name });
    await phone.send(rename('First'));
    const { packet, answer } = await laptop.send(rename('Second'));
    expect(answer).toEqual({ result: 'refused', reason: 'changed_elsewhere', records: [['suppliers', 'quarry', 2]] });
    expect(await sharing.packet(laptop.who, packet)).toEqual(answer);
    expect((await master.query('SELECT name FROM business.suppliers WHERE id = $1', ['quarry'])).rows).toEqual([{ name: 'First' }]);

    const mine = { ...packet, id: randomUUID(), records: [['suppliers', 'quarry', 2]] as Array<[string, string, number]>, answers: { packet: packet.id, choice: 'mine' as const } };
    expect(await sharing.packet(laptop.who, mine)).toEqual({ result: 'saved', revision: 3, records: [['suppliers', 'quarry', 3]] });
    const { packet: another } = await phone.send(rename('Third'));
    expect(await sharing.packet(phone.who, { ...another, id: randomUUID(), rows: [], records: [], answers: { packet: another.id, choice: 'theirs' } })).toEqual({ result: 'saved', revision: null, records: [] });

    const kept = (await master.query('SELECT id, device_id AS device, result, revision, content_json AS content, answers, choice FROM dromex_packet ORDER BY received_at')).rows;
    expect(kept.map(({ result, revision, choice, content }) => [result, revision, choice, content !== null])).toEqual([
      ['saved', '2', null, false],
      ['refused', null, null, true],
      ['saved', '3', 'mine', false],
      ['refused', null, null, true],
      ['saved', null, 'theirs', false],
    ]);
    expect(JSON.parse(kept[1].content)).toEqual(packet);
    // A question of nobody, or of another person.
    await expect(sharing.packet(laptop.who, { ...mine, id: randomUUID(), answers: { packet: randomUUID(), choice: 'mine' } })).rejects.toThrow(NoSuchQuestion);
    await expect(sharing.packet({ ...laptop.who, userId: 'somebody-else' }, { ...mine, id: randomUUID() })).rejects.toThrow(NoSuchQuestion);
  });

  it('from an app of another version waits for the update', async () => {
    const { sharing, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    const packet = phone.own.packet(await phone.own.work((does) => does('QuarryRepository.updateSupplier', 'quarry', { name: 'New' })));
    for (const databaseVersion of [rules.DATABASE_VERSION - 1, rules.DATABASE_VERSION + 1]) await expect(sharing.packet(phone.who, { ...packet, databaseVersion })).rejects.toThrow(UpdateNeeded);
    expect((await master.query('SELECT 1 FROM dromex_packet')).rowCount).toBe(0);
    expect(await sharing.packet(phone.who, packet)).toMatchObject({ result: 'saved' });
  });

  it('is saved as a whole or not at all, and can come again after a fault', async () => {
    const { sharing, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    const packet = phone.own.packet(await phone.own.work((does) => does('LoadRepository.confirmLoad', { ...LOAD, recordDate: today })));
    // The very last step fails.
    await master.query('ALTER TABLE dromex_packet ADD CONSTRAINT made_up_fault CHECK (false) NOT VALID');
    await expect(sharing.packet(phone.who, packet)).rejects.toThrow(/made_up_fault/);
    for (const table of ['business.loads', 'business.load_number_issues', 'dromex_save', 'dromex_packet']) expect((await master.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    await master.query('ALTER TABLE dromex_packet DROP CONSTRAINT made_up_fault');
    expect(await sharing.packet(phone.who, packet)).toMatchObject({ result: 'saved', revision: 2 });
    expect((await master.query(`SELECT load_number AS number FROM business.loads`)).rows).toEqual([{ number: expect.stringMatching(/-00001$/) }]);
  });

  it('that only PostgreSQL refuses is refused for good, not asked for again and again', async () => {
    const { sharing, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    await master.query(`ALTER TABLE business.suppliers ADD CONSTRAINT made_up_rule CHECK (name <> 'Not here')`);
    const { answer } = await phone.send((does) => does('QuarryRepository.updateSupplier', 'quarry', { name: 'Not here' }));
    expect(answer).toEqual({ result: 'refused', reason: 'not_allowed', records: [] });
  });

  it('from two devices at the same moment is done one after the other', async () => {
    const { sharing, device, master } = await newServer();
    const devices = await Promise.all(['A', 'B', 'C'].map(async (name) => Together.join(sharing, await device(name))));
    const packets = await Promise.all(devices.map(async (each) => each.own.packet(await each.own.work((does) => does('QuarryRepository.confirmPurchase', { ...DELIVERY, recordDate: today })))));
    const answers = await Promise.all(devices.map((each, i) => sharing.packet(each.who, packets[i]!)));
    expect(answers.map((answer) => (answer.result === 'saved' ? answer.revision : null)).sort()).toEqual([2, 3, 4]);
    expect((await master.query('SELECT purchase_number AS number FROM business.quarry_purchases ORDER BY 1')).rows.map((row) => row.number)).toEqual(['SUP-00001', 'SUP-00002', 'SUP-00003']);
  });

  it('with a fill of diesel shows up in the day report of the website', async () => {
    const { sharing, site, device } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    expect((await phone.send((does) => does('FuelRepository.recordFill', { ...FILL, recordDate: today }))).answer).toMatchObject({ result: 'saved' });
    expect(JSON.stringify(await ofWebsite(site, 'FuelRepository.getOverview'))).toContain('Excavator');
  });
});

describe('what happened since', () => {
  it('comes in order, a part at a time, and never with a hole', async () => {
    const { sharing, site, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    for (let i = 0; i < 5; i += 1) await ofWebsite(site, 'QuarryRepository.updateSupplier', 'quarry', { name: `Name ${i}`, notes: 'x'.repeat(400_000) });
    const sizes: number[] = [];
    let marker = phone.marker;
    for (let more = true; more; ) {
      const page = await sharing.changes(phone.who, marker);
      if (page.startAgain) throw new Error('start again');
      sizes.push(page.changes.length);
      ({ marker, more } = page);
    }
    expect(sizes.reduce((a, b) => a + b)).toBe(5);
    expect(sizes.length).toBeGreaterThan(1);
    await phone.ask();
    expect(await phone.own.phone.getAllAsync("SELECT name FROM suppliers WHERE id = 'quarry'")).toEqual([{ name: 'Name 4' }]);
    expect(await sharing.changes(phone.who, phone.marker)).toEqual({ startAgain: false, databaseVersion: rules.DATABASE_VERSION, changes: [], marker: phone.marker, more: false });

    // Somebody took a line out of the list by hand.
    await byForce(master, 'DELETE FROM dromex_save WHERE revision = 4');
    expect(await sharing.changes(phone.who, '3/' + (await master.query(`SELECT 's' || (extract(epoch FROM saved_at) * 1000000)::bigint AS s FROM dromex_save WHERE revision = 3`)).rows[0].s)).toEqual({ startAgain: true });
  });

  it('is not asked of another past: after a restored server the device takes everything again', async () => {
    const { sharing, site, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    await ofWebsite(site, 'QuarryRepository.updateSupplier', 'quarry', { name: 'Before' });
    await phone.ask();
    expect(await sharing.changes(phone.who, phone.marker)).toMatchObject({ startAgain: false });
    // The same number, but another save: the server was put back, and people went on.
    await byForce(master, "UPDATE dromex_save SET saved_at = saved_at + interval '1 second'");
    for (const marker of [phone.marker, '9/s1', '0/i1', 'nonsense', '']) expect(await sharing.changes(phone.who, marker)).toEqual({ startAgain: true });
  });
});

describe('a logo', () => {
  it('goes before the record that shows it', async () => {
    const { sharing, device, master } = await newServer();
    const phone = await Together.join(sharing, await device('Phone'));
    const { fingerprint } = await sharing.addLogo(phone.who, LOGO);
    const work = await phone.own.work((_does) => phone.own.phone.getAllAsync('SELECT 1'));
    const [row] = await phone.own.phone.getAllAsync<Record<string, string | number | null>>("SELECT * FROM company_settings WHERE id = 'company'");
    const packet = (logo: string) => ({ ...phone.own.packet({ ...work, id: randomUUID(), rows: [{ table: 'company_settings', changed: [{ ...row!, logo_uri: logo }] }], records: [{ table: 'company_settings', id: 'company' }] }) });
    await expect(sharing.packet(phone.who, packet('cd'.repeat(32)))).rejects.toThrow(/logo/);
    expect(await sharing.packet(phone.who, packet(fingerprint))).toMatchObject({ result: 'saved' });
    expect((await master.query('SELECT logo_uri AS logo FROM business.company_settings')).rows).toEqual([{ logo: fingerprint }]);
    await phone.ask();
    expect(await phone.own.phone.getAllAsync('SELECT logo_uri AS logo FROM company_settings')).toEqual([{ logo: fingerprint }]);
    expect((await sharing.logo(phone.who, fingerprint))!.bytes).toEqual(LOGO);
    expect(await sharing.logo(phone.who, 'cd'.repeat(32))).toBeNull();
  });
});

describe('photos', () => {
  it('stay on their device; the others learn how many and where, and never of a device that was taken away', async () => {
    const { sharing, device, master } = await newServer({ records: 'every table' });
    const [phone, laptop, stranger] = [await device('Owner phone'), await device('Office laptop'), await device('Not joined')];
    for (const each of [phone, laptop]) await sharing.join(each);
    // Until a device speaks for itself, what the backup said is all there is.
    const fromBackup = await sharing.photos(laptop, []);
    expect(fromBackup.map(([table, id, , place]) => [table, id, place])).toEqual([
      ['daily_project_reports', 'daily_project_reports-0', null],
      ['projects', 'projects-0', null],
      ['quarry_purchases', 'quarry_purchases-0', null],
    ]);

    expect(await sharing.photos(phone, [['projects', 'projects-0', 3], ['quarry_purchases', 'quarry_purchases-0', 1], ['projects', 'not-here-yet', 5]])).toEqual([]);
    expect(await sharing.photos(laptop, [['projects', 'projects-0', 2]])).toEqual([
      ['projects', 'projects-0', 3, 'Owner phone'],
      ['quarry_purchases', 'quarry_purchases-0', 1, 'Owner phone'],
    ]);
    // One photo more, and the ticket was thrown away.
    expect(await sharing.photos(phone, [['projects', 'projects-0', 4]])).toEqual([['projects', 'projects-0', 2, 'Office laptop']]);
    expect(await sharing.photos(laptop, [['projects', 'projects-0', 2]])).toEqual([['projects', 'projects-0', 4, 'Owner phone']]);

    await expect(sharing.photos(stranger, [])).rejects.toThrow(NotJoined);
    await master.query("UPDATE dromex_device SET revoked_at = now(), revoked_reason = 'owner_revoked' WHERE id = $1", [phone.deviceId]);
    expect(await sharing.photos(laptop, [['projects', 'projects-0', 2]])).toEqual([]);
  });
});
