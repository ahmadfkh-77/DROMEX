import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup, type OpenedBackup } from '../../src/central/backup-file.ts';
import { bringIn } from '../../src/central/bring-in.ts';
import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { PHOTO_COLUMNS, STAYS_ON_THE_DEVICE } from '../../src/central/tables.ts';
import { takeOut, type TakeOutOptions, type TakenOut } from '../../src/central/take-out.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, everyTableFilled, LOGO, MADE_UP_PASSWORD, MINISTRY_LOGO, scriptedBackup } from '../helpers/made-up-backup.ts';
import { freshAppRules, readPhoneTables } from '../helpers/phone-schema.ts';

/**
 * Taking the records out again as an ordinary DROMEX backup (DEC-718 step 5).
 * Made-up records only. What comes out is compared here with what went in, by
 * this test and not by the tool.
 */

const NEW_PASSWORD = 'made-up-for-the-way-back';
const AT = new Date('2026-12-01T08:00:00.000Z');

let rules: AppRules;
let full: Uint8Array;
let ready: EphemeralDatabase;
const cleanUp: Array<() => Promise<unknown>> = [];

beforeAll(async () => {
  rules = await freshAppRules();
  const phone = await everyTableFilled(rules);
  full = await backupOf(rules, phone);
  phone.close();
  ready = await createEphemeralDatabase();
  const master = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(master);
  await master.end();
});

afterAll(() => ready?.drop());

afterEach(async () => {
  for (const each of cleanUp.splice(0).reverse()) await each();
});

async function opened(backup: Uint8Array, password: string): Promise<OpenedBackup> {
  const result = await openBackup(backup, password, rules);
  cleanUp.push(async () => result.phone.close());
  return result;
}

interface Server {
  /** With the key that only reads: taking out needs no more. */
  reader: Pool;
  master: Pool;
  logoFolder: string;
}

/** A server that holds the records of this backup, or none. */
async function serverWith(backup?: Uint8Array, password = MADE_UP_PASSWORD): Promise<Server & { before: PhoneDatabase }> {
  const database = await createEphemeralDatabase(ready);
  const reader = new Pool({ connectionString: database.readerUri });
  const master = new Pool({ connectionString: database.uri });
  const logoFolder = await mkdtemp(join(tmpdir(), 'dromex-logos-'));
  cleanUp.push(() => database.drop(), () => reader.end(), () => master.end(), () => rm(logoFolder, { recursive: true, force: true }));
  const from = backup === undefined ? undefined : await opened(backup, password);
  if (from !== undefined) expect(await bringIn({ master, backup: from, logoFolder, checkOnly: false })).toMatchObject({ saved: true });
  return { reader, master, logoFolder, before: from?.phone as PhoneDatabase };
}

const out = (server: Server, options: Partial<TakeOutOptions> = {}): Promise<TakenOut> =>
  takeOut({ database: server.reader, logoFolder: server.logoFolder, password: NEW_PASSWORD, rules, now: AT, iterations: 10_000, ...options });

/** Every table and column of the phone, except what stays on the device. Counters are compared as well. */
async function expectTheSamePhone(before: PhoneDatabase, after: PhoneDatabase): Promise<number> {
  let values = 0;
  for (const { name, columns } of await readPhoneTables(before)) {
    const counters = name.endsWith('_counters');
    if (STAYS_ON_THE_DEVICE[name] !== undefined && !counters) continue;
    const some = columns.map((column) => column.name).filter((column) => PHOTO_COLUMNS[name] !== column);
    const sql = `SELECT ${some.map((column) => `"${column}"`).join()} FROM "${name}" ORDER BY ${counters ? '1, 2' : 'rowid'}`;
    const [was, is] = [await before.getAllAsync(sql), await after.getAllAsync(sql)];
    expect(is, name).toEqual(was);
    values += was.length * some.length;
  }
  return values;
}

/** The figures people look at, worked out by the app's own code. */
async function totals(db: PhoneDatabase): Promise<unknown> {
  const filters = rules.emptyCompanyTotalsFilters();
  const projects = await db.getAllAsync<{ id: string }>('SELECT id FROM projects ORDER BY id');
  return {
    money: await new rules.SqliteFinancialRepository(db).getOverview(),
    fuel: await new rules.SqliteFuelRepository(db).getOverview(),
    company: await new rules.SqliteCompanyTotalsRepository(db).getCompanyTotals(filters),
    loads: await new rules.SqliteCompanyTotalsRepository(db).getCompanyLoadTotals(filters),
    projects: await Promise.all(projects.map(({ id }) => new rules.SqliteProjectTotalsRepository(db).getProjectTotals(id, { fromDate: '', toDate: '' }))),
  };
}

describe('a backup that is taken out', () => {
  it('has every value that was brought in, in every table, and the counters', async () => {
    const server = await serverWith(full);
    const result = await out(server);
    const { phone, logos, madeAt, databaseVersion } = await opened(result.backup, NEW_PASSWORD);
    expect(result.values).toBeGreaterThan(1900);
    expect(await expectTheSamePhone(server.before, phone)).toBeGreaterThanOrEqual(result.values);
    expect(result).toMatchObject({ photosLeftOut: 5, logos: 2 });
    expect({ madeAt, databaseVersion }).toEqual({ madeAt: AT.toISOString(), databaseVersion: rules.DATABASE_VERSION });
    expect([...logos.values()].map((logo) => logo.bytes)).toEqual(expect.arrayContaining([LOGO.bytes, MINISTRY_LOGO.bytes]));

    const numbers = 'SELECT next_quarry_sequence, next_quick_text_sequence FROM device_state';
    expect(await phone.getAllAsync(numbers)).toEqual([{ next_quarry_sequence: 57, next_quick_text_sequence: 12 }]);
  });

  it.each(['large', 'customer', 'whole project'] as const)('gives the same records and the same totals for the made-up %s backup', async (which) => {
    const server = await serverWith(await scriptedBackup(which));
    const { phone } = await opened((await out(server)).backup, NEW_PASSWORD);
    await expectTheSamePhone(server.before, phone);
    const before = await totals(server.before);
    expect(await totals(phone)).toEqual(before);
    expect(JSON.stringify(before).length).toBeGreaterThan(2000);
  });

  it('has no photo, says how many there are, and is a device of its own', async () => {
    const server = await serverWith(full);
    const { backup } = await out(server);
    const { phone } = await opened(backup, NEW_PASSWORD);
    expect(await phone.getAllAsync('SELECT * FROM project_media')).toEqual([]);
    expect(await phone.getAllAsync(`SELECT DISTINCT photos_json FROM daily_project_reports UNION SELECT photos_json FROM quarry_purchases`)).toEqual([{ photos_json: '[]' }]);
    const plain = Buffer.from(rules.decodeBackupArchive(await rules.decryptBackupBytes(backup, NEW_PASSWORD)).databaseBytes).toString('latin1');
    for (const secret of ['photo-secret-name', '/data/user', 'com.dromex.management']) expect(plain).not.toContain(secret);
    const code = 'SELECT device_code FROM device_state';
    expect(await phone.getFirstAsync(code)).not.toEqual(await server.before.getFirstAsync(code));
  });

  it('can be brought into another empty server, and comes out the same again', async () => {
    const first = await serverWith(full);
    const { backup } = await out(first);
    const second = await serverWith(backup, NEW_PASSWORD);
    const { phone } = await opened((await out(second)).backup, NEW_PASSWORD);
    await expectTheSamePhone(first.before, phone);
  });

  it('is one moment: a record that arrives meanwhile is not half in it', async () => {
    const server = await serverWith(full);
    let arrived = false;
    const slow: AppRules = {
      ...rules,
      migrateDatabase: async (db) => {
        if (!arrived) await server.master.query(`INSERT INTO business.customers (id, customer_type, name, is_active, created_at, updated_at) VALUES ('late', 'company', 'Late', 1, '2026-12-01T08:00:00.000Z', '2026-12-01T08:00:00.000Z')`);
        arrived = true;
        await rules.migrateDatabase(db);
      },
    };
    const { backup, tables } = await out(server, { rules: slow });
    expect(tables['customers']).toBe(2);
    expect(await (await opened(backup, NEW_PASSWORD)).phone.getAllAsync(`SELECT id FROM customers WHERE id = 'late'`)).toEqual([]);
  });

});

describe('what is refused', () => {
  it('a server without records', async () => {
    await expect(out(await serverWith())).rejects.toThrow('This database has no records. Nothing was saved.');
  });

  it('a password that is too short for a backup, before anything is read', async () => {
    const server = await serverWith();
    await expect(out(server, { password: 'short' })).rejects.toThrow('Use a backup password of at least 12 characters.');
  });

  it('a logo that is missing from the folder, or is something else now', async () => {
    const server = await serverWith(full);
    const [file] = (await readdir(server.logoFolder)).filter((name) => name.endsWith('.png'));
    await writeFile(join(server.logoFolder, file!), 'something else');
    await expect(out(server)).rejects.toThrow('A file in the logo folder is not what its name says. Nothing was saved.');
    await rm(join(server.logoFolder, file!));
    await expect(out(server)).rejects.toThrow('A logo is missing from the logo folder. Nothing was saved.');
  });

  it('one value that comes out different, one record that gets lost', async () => {
    const server = await serverWith(full);
    const spoiling = (sql: string): AppRules => ({
      ...rules,
      createBackupArchive: async (db, ...rest) => {
        await db.execAsync(`PRAGMA foreign_keys = OFF; ${sql}`);
        return rules.createBackupArchive(db, ...rest);
      },
    });
    await expect(out(server, { rules: spoiling(`UPDATE customers SET name = name || ' '`) })).rejects.toThrow('A value of customers.name is different in the backup. Nothing was saved.');
    await expect(out(server, { rules: spoiling(`DELETE FROM waste_dumps WHERE id = 'waste_dumps-1'`) })).rejects.toThrow('waste_dumps has 1 of 2 records in the backup. Nothing was saved.');
  });

  it('a database without the tables of the records, or that does not answer', async () => {
    const database = await createEphemeralDatabase();
    const empty = new Pool({ connectionString: database.uri });
    const gone = new Pool({ connectionString: 'postgresql://nobody@127.0.0.1:1/nothing' });
    cleanUp.push(() => database.drop(), () => empty.end(), () => gone.end());
    const server = { logoFolder: tmpdir(), master: empty };
    await expect(out({ ...server, reader: empty })).rejects.toThrow('This database does not have the tables of this version.');
    await expect(out({ ...server, reader: gone })).rejects.toThrow('The database does not answer. Nothing was changed.');
  });
});
