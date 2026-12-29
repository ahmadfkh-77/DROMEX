import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { AppRules } from '../../src/central/app-rules.ts';
import { openBackup } from '../../src/central/backup-file.ts';
import { bringIn, type BringInOptions, type BroughtIn } from '../../src/central/bring-in.ts';
import type { PhoneDatabase } from '../../src/central/phone-database.ts';
import { BUSINESS_TABLES, LOGO_COLUMNS, PHOTO_COLUMNS } from '../../src/central/tables.ts';
import { migrateAuthSchema } from '../helpers/auth-fixtures.ts';
import { createEphemeralDatabase, type EphemeralDatabase } from '../helpers/db.ts';
import { backupOf, changedBackup, everyTableFilled, LOGO, MADE_UP_PASSWORD, MINISTRY_LOGO, PHOTO, scriptedBackup } from '../helpers/made-up-backup.ts';
import { freshAppRules } from '../helpers/phone-schema.ts';

/**
 * Bringing a phone's backup into the server (DEC-718 step 4). Every record is
 * made up. The values on the server are compared here once more, by this test
 * and not by the tool.
 */

let rules: AppRules;
let phone: PhoneDatabase;
let full: Uint8Array;
let ready: EphemeralDatabase;
const cleanUp: Array<() => Promise<unknown>> = [];

beforeAll(async () => {
  rules = await freshAppRules();
  phone = await everyTableFilled(rules);
  full = await backupOf(rules, phone);
  // Once with all migrations; every test gets a copy of it.
  ready = await createEphemeralDatabase();
  const master = new Pool({ connectionString: ready.uri });
  await migrateAuthSchema(master);
  await master.end();
});

afterAll(async () => {
  phone?.close();
  await ready?.drop();
});

afterEach(async () => {
  for (const each of cleanUp.splice(0).reverse()) await each();
});

interface Server {
  database: EphemeralDatabase;
  master: Pool;
  logos: string;
}

async function newServer(): Promise<Server> {
  const database = await createEphemeralDatabase(ready);
  const master = new Pool({ connectionString: database.uri });
  master.on('error', () => undefined);
  const logos = await mkdtemp(join(tmpdir(), 'dromex-logos-'));
  cleanUp.push(() => database.drop(), () => master.end(), () => rm(logos, { recursive: true, force: true }));
  return { database, master, logos };
}

async function bring(server: Server, backup: Uint8Array, options: Partial<BringInOptions> = {}): Promise<BroughtIn> {
  const opened = await openBackup(backup, MADE_UP_PASSWORD, rules);
  try {
    return await bringIn({ master: server.master, backup: opened, logoFolder: server.logos, checkOnly: false, ...options });
  } finally {
    opened.phone.close();
  }
}

/** The made-up phone with one thing changed, as a backup. The change is undone. */
async function spoiled(...changes: string[]): Promise<Uint8Array> {
  await phone.execAsync('SAVEPOINT spoiled; PRAGMA ignore_check_constraints = ON');
  try {
    for (const change of changes) await phone.execAsync(change);
    const image = await rules.openableImage(await phone.serializeAsync());
    return await changedBackup(rules, full, (files) => void (files['database.sqlite'] = image));
  } finally {
    await phone.execAsync('ROLLBACK TO spoiled; RELEASE spoiled; PRAGMA ignore_check_constraints = OFF');
  }
}

async function saved(master: Pool): Promise<number> {
  const tables = [...Object.keys(BUSINESS_TABLES).map((table) => `business.${table}`), 'dromex_record', 'dromex_import', 'dromex_media', 'dromex_photo_note', 'dromex_number_series', 'dromex_number_issue'];
  const { rows } = await master.query<{ n: number }>(`SELECT (${tables.map((table) => `(SELECT count(*) FROM ${table})`).join(' + ')})::int AS n`);
  return rows[0]!.n;
}

const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Every value of every table, read from both sides by this test. */
async function expectTheSame(from: PhoneDatabase, master: Pool, logos: Record<string, string>): Promise<number> {
  let values = 0;
  for (const table of Object.keys(BUSINESS_TABLES)) {
    const onPhone = await from.getAllAsync<Record<string, unknown>>(`SELECT * FROM "${table}" ORDER BY rowid`);
    const { rows: onServer } = await master.query<Record<string, unknown>>(`SELECT * FROM business.${table} ORDER BY dromex_position`);
    expect(onServer.length, table).toBe(onPhone.length);
    for (const [i, row] of onPhone.entries()) {
      for (const [column, value] of Object.entries(row)) {
        if (PHOTO_COLUMNS[table] === column) {
          expect(onServer[i]).not.toHaveProperty(column);
          continue;
        }
        const back = onServer[i]![column];
        const expected = LOGO_COLUMNS[table]?.includes(column) && value !== null ? logos[String(value)] : value;
        // The driver hands a bigint over as text.
        const same = typeof expected === 'number' ? Number(back) : back;
        if (!Object.is(same, expected)) expect({ where: `${table}.${column}`, value: back }).toEqual({ where: `${table}.${column}`, value: expected });
        values += 1;
      }
    }
  }
  return values;
}

describe('a backup that is brought in', () => {
  it('is on the server value by value, with every table and every odd value', async () => {
    const server = await newServer();
    const result = await bring(server, full);
    expect(result).toMatchObject({ saved: true, problems: [], photosLeftOut: 5, logos: 2 });
    expect(Object.keys(result.tables)).toEqual(Object.keys(BUSINESS_TABLES));

    const values = await expectTheSame(phone, server.master, { [LOGO.path]: fingerprint(LOGO.bytes), [MINISTRY_LOGO.path]: fingerprint(MINISTRY_LOGO.bytes) });
    expect(values).toBeGreaterThan(1900);
    expect(result.values).toBe(values);
  });

  it('leaves no photo, no name of a photo and no path of the phone behind, only how many there are', async () => {
    const server = await newServer();
    await bring(server, full);
    const { rows } = await server.master.query(`SELECT table_name, record_id, photo_count, device_id, import_id::int FROM dromex_photo_note ORDER BY table_name`);
    expect(rows).toEqual([
      { table_name: 'daily_project_reports', record_id: 'daily_project_reports-0', photo_count: 2, device_id: null, import_id: 1 },
      { table_name: 'projects', record_id: 'projects-0', photo_count: 2, device_id: null, import_id: 1 },
      { table_name: 'quarry_purchases', record_id: 'quarry_purchases-0', photo_count: 1, device_id: null, import_id: 1 },
    ]);

    const everything = await server.master.query<{ text: string }>(`SELECT query_to_xml(format('SELECT * FROM %I.%I', schemaname, tablename), true, true, '')::text AS text FROM pg_tables WHERE schemaname IN ('public', 'business')`);
    const text = everything.rows.map((row) => row.text).join('\n');
    expect(text).toContain('مشروع');
    for (const secret of ['photo-secret-name', 'file://', '/data/user']) expect(text).not.toContain(secret);
    expect(await readdir(server.logos)).not.toContain(expect.stringContaining(fingerprint(PHOTO.bytes)));
  });

  it('puts each logo in the folder once, byte for byte, by its fingerprint', async () => {
    const server = await newServer();
    await bring(server, full);
    expect((await readdir(server.logos)).sort()).toEqual([`${fingerprint(LOGO.bytes)}.png`, `${fingerprint(MINISTRY_LOGO.bytes)}.jpg`].sort());
    expect(new Uint8Array(await readFile(join(server.logos, `${fingerprint(LOGO.bytes)}.png`)))).toEqual(LOGO.bytes);
    const { rows } = await server.master.query('SELECT fingerprint, extension, byte_count::int FROM dromex_media ORDER BY extension');
    expect(rows).toEqual([
      { fingerprint: fingerprint(MINISTRY_LOGO.bytes), extension: 'jpg', byte_count: MINISTRY_LOGO.bytes.length },
      { fingerprint: fingerprint(LOGO.bytes), extension: 'png', byte_count: LOGO.bytes.length },
    ]);
  });

  it('gives every record its first version, and says which backup it came from', async () => {
    const server = await newServer();
    const result = await bring(server, full);
    const { rows: imports } = await server.master.query('SELECT backup_fingerprint, backup_made_at, phone_database_version, counts_json, values_compared::int, photos_left_out FROM dromex_import');
    expect(imports).toEqual([
      {
        backup_fingerprint: fingerprint(full),
        backup_made_at: new Date('2026-11-01T06:30:00.000Z'),
        phone_database_version: rules.DATABASE_VERSION,
        counts_json: JSON.stringify(result.tables),
        values_compared: result.values,
        photos_left_out: 5,
      },
    ]);
    const { rows } = await server.master.query<{ table_name: string; n: number }>('SELECT table_name, count(*)::int AS n FROM dromex_record WHERE version = 1 AND import_id IS NOT NULL GROUP BY 1');
    const counted = Object.fromEntries(rows.map((row) => [row.table_name, row.n]));
    // Parts belong to their record; what is worked out is no record.
    expect(counted).toMatchObject({ loads: 2, load_versions: 2, load_number_issues: 2, document_signer_events: 2, stock_items: 2, company_settings: 1 });
    for (const table of ['wall_layers', 'bitumen_fill_portions', 'fuel_batch_allocations', 'stock_use', 'bitumen_use']) expect(counted).not.toHaveProperty(table);
    expect((await server.master.query(`SELECT record_id FROM dromex_record WHERE table_name = 'stock_items' ORDER BY 1`)).rows).toEqual([{ record_id: 'catalog_items-0' }, { record_id: 'catalog_items-1' }]);
  });

  it.each(['large', 'customer', 'whole project'] as const)('is the same for the made-up %s backup', async (which) => {
    const backup = await scriptedBackup(which);
    const server = await newServer();
    const result = await bring(server, backup);
    expect(result).toMatchObject({ saved: true, problems: [] });
    const again = await openBackup(backup, MADE_UP_PASSWORD, rules);
    try {
      expect(await expectTheSame(again.phone, server.master, {})).toBe(result.values);
    } finally {
      again.phone.close();
    }
  });

  it.each([71, 70])('may be of version %i: the app brings it up to date in memory first', async (version) => {
    const to71 = `DROP TABLE contract_whole_target_history; DROP TABLE contract_whole_targets; DROP INDEX idx_contract_items_whole; ALTER TABLE contract_items DROP COLUMN whole_target_id;
      ALTER TABLE loads DROP COLUMN sub_project_name; DROP INDEX idx_projects_parent; ALTER TABLE projects DROP COLUMN parent_project_id; PRAGMA user_version = 71;`;
    const to70 = `DROP INDEX idx_driver_profiles_group; DROP INDEX idx_truck_profiles_group; DROP INDEX idx_machine_profiles_group;
      ALTER TABLE driver_profiles DROP COLUMN group_id; ALTER TABLE truck_profiles DROP COLUMN group_id; ALTER TABLE machine_profiles DROP COLUMN group_id;
      ALTER TABLE custom_directories DROP COLUMN belongs_to; ALTER TABLE custom_directories DROP COLUMN title; PRAGMA user_version = 70;`;
    const image = await spoiled(to71, ...(version === 70 ? [to70] : []));
    const old = await changedBackup(rules, image, (files) => {
      const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString()) as { databaseVersion: number };
      files['manifest.json'] = Buffer.from(JSON.stringify({ ...manifest, databaseVersion: version }));
    });
    const server = await newServer();
    expect(await bring(server, old)).toMatchObject({ saved: true, problems: [], logos: 2 });
    const { rows } = await server.master.query('SELECT phone_database_version FROM dromex_import');
    expect(rows).toEqual([{ phone_database_version: version }]);
    expect((await server.master.query(`SELECT parent_project_id, name FROM business.projects WHERE id = 'projects-1'`)).rows).toEqual([{ parent_project_id: null, name: 'x' }]);
    expect((await server.master.query('SELECT count(*)::int AS n FROM business.contract_whole_targets')).rows).toEqual([{ n: 0 }]);
  });
});

describe('a check only', () => {
  it('does everything and keeps nothing', async () => {
    const server = await newServer();
    const checked = await bring(server, full, { checkOnly: true });
    expect(checked).toMatchObject({ saved: false, problems: [] });
    expect(await saved(server.master)).toBe(0);
    expect(await readdir(server.logos)).toEqual([]);
    expect(await bring(server, full)).toEqual({ ...checked, saved: true });
  });
});

describe('what is refused', () => {
  const refused = async (backup: Promise<Uint8Array> | Uint8Array, problems: BroughtIn['problems']) => {
    const server = await newServer();
    const result = await bring(server, await backup);
    expect(result).toMatchObject({ saved: false, problems });
    expect(await saved(server.master)).toBe(0);
    expect(await readdir(server.logos)).toEqual([]);
  };

  it('a wrong password, a damaged file, and something that is no backup', async () => {
    await expect(openBackup(full, 'another-made-up-password', rules)).rejects.toThrow('The backup password is incorrect');
    const damaged = full.slice();
    damaged[damaged.length - 200] = damaged[damaged.length - 200] === 65 ? 66 : 65;
    await expect(openBackup(damaged, MADE_UP_PASSWORD, rules)).rejects.toThrow('The backup password is incorrect, or the backup file is damaged.');
    await expect(openBackup(full.slice(0, 5000), MADE_UP_PASSWORD, rules)).rejects.toThrow(/damaged|not a valid/);
    await expect(openBackup(new Uint8Array(100), MADE_UP_PASSWORD, rules)).rejects.toThrow('This is not a valid DROMEX backup file.');
    const half = await changedBackup(rules, full, (files) => void (files['database.sqlite'] = files['database.sqlite']!.slice(0, 40_960)));
    await expect(openBackup(half, MADE_UP_PASSWORD, rules)).rejects.toThrow('The database in the backup is damaged.');
  });

  it('a database that still opens, but whose list of loads misses one', async () => {
    const [index] = await phone.getAllAsync<{ rootpage: number }>(`SELECT rootpage FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'loads' AND sql IS NOT NULL`);
    const damaged = await changedBackup(rules, full, (files) => {
      const image = Buffer.from(files['database.sqlite']!);
      const page = image.subarray((index!.rootpage - 1) * image.readUInt16BE(16));
      expect([page[0], page.readUInt16BE(3)]).toEqual([10, 2]);
      page.writeUInt16BE(1, 3);
      files['database.sqlite'] = new Uint8Array(image);
    });
    await expect(openBackup(damaged, MADE_UP_PASSWORD, rules)).rejects.toThrow('The database in the backup is damaged.');
  });

  it('a backup of a newer app, also when only the database in it says so', async () => {
    const newer = 'This backup was made by a newer DROMEX version. Update the server first.';
    const inManifest = await changedBackup(rules, full, (files) => {
      const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString()) as object;
      files['manifest.json'] = Buffer.from(JSON.stringify({ ...manifest, databaseVersion: rules.DATABASE_VERSION + 1 }));
    });
    await expect(openBackup(inManifest, MADE_UP_PASSWORD, rules)).rejects.toThrow(newer);
    await expect(openBackup(await spoiled(`PRAGMA user_version = ${rules.DATABASE_VERSION + 1}`), MADE_UP_PASSWORD, rules)).rejects.toThrow(newer);
  });

  it('links to records that are not there: every one is counted, none is saved', async () => {
    await refused(spoiled(`UPDATE projects SET customer_id = 'gone'`, `UPDATE loads SET item_id = 'gone' WHERE id = 'loads-0'`), [
      { what: 'link to a record that is not there', where: 'projects.customer_id', count: 2 },
      { what: 'link to a record that is not there', where: 'loads.item_id', count: 1 },
    ]);
  });

  it('values of the wrong kind: unreadable dates and lists, halves of a cent, numbers too large', async () => {
    await refused(
      spoiled(
        `UPDATE loads SET confirmed_at = 'yesterday' WHERE id = 'loads-0'`,
        `UPDATE projects SET start_date = '2026-02-30'`,
        `UPDATE quarry_purchases SET correction_history_json = '[1,' WHERE id = 'quarry_purchases-0'`,
        `UPDATE payment_entries SET amount_usd_cents = 12.5 WHERE id = 'payment_entries-0'`,
        `UPDATE opening_balances SET original_amount_usd_cents = 'much' WHERE id = 'opening_balances-0'`,
        `UPDATE customers SET name = CAST(x'00ff' AS BLOB) WHERE id = 'customers-0'`,
        `UPDATE suppliers SET notes = 'a' || char(0) || 'b' WHERE id = 'suppliers-0'`,
        `UPDATE account_payments SET amount_usd_cents = 9007199254740993 WHERE id = 'account_payments-0'`,
      ),
      [
        { what: 'value the server cannot read', where: 'customers.name', count: 1 },
        { what: 'value the server cannot read', where: 'suppliers.notes', count: 1 },
        { what: 'value the server cannot read', where: 'projects.start_date', count: 2 },
        { what: 'value the server cannot read', where: 'loads.confirmed_at', count: 1 },
        { what: 'value the server cannot read', where: 'quarry_purchases.correction_history_json', count: 1 },
        { what: 'value the server cannot read', where: 'account_payments.amount_usd_cents', count: 1 },
        { what: 'value the server cannot read', where: 'opening_balances.original_amount_usd_cents', count: 1 },
        { what: 'value the server cannot read', where: 'payment_entries.amount_usd_cents', count: 1 },
      ],
    );
  });

  it('a logo that is not in the backup', async () => {
    await refused(spoiled(`UPDATE loads SET company_logo_uri = 'file:///somewhere/else.png' WHERE id = 'loads-1'`).then((backup) =>
      changedBackup(rules, backup, (files) => {
        const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString()) as { media: { table: string; recordId: string }[] };
        manifest.media = manifest.media.filter((file) => file.recordId !== 'loads-1');
        files['manifest.json'] = Buffer.from(JSON.stringify(manifest));
      })), [{ what: 'logo that is not in the backup', where: 'loads.company_logo_uri', count: 1 }]);
  });

  it('a device that shared and still has something to send', async () => {
    const packet = (id: string, state: string) => `INSERT INTO sharing_packets (id, made_at, time_zone, rows_json, records_json, state) VALUES ('${id}', 'x', 'Asia/Beirut', '[]', '[]', '${state}')`;
    await refused(spoiled(packet('one', 'waiting'), packet('two', 'refused'), packet('three', 'saved')), [{ what: 'save that this device has not sent to the server yet', where: 'sharing_packets', count: 2 }]);
  });

  it('two records with one number, although the phone would never allow it', async () => {
    const against = await phone.getAllAsync<{ drop: string }>(
      `SELECT 'DROP ' || type || ' ' || name AS "drop" FROM sqlite_schema WHERE tbl_name = 'loads' AND (type = 'trigger' OR (type = 'index' AND sql LIKE '%UNIQUE%load_number%'))`,
    );
    const twice = await spoiled(...against.map((each) => each.drop), `UPDATE loads SET load_number = 'ASP-2026-0001'`);
    const server = await newServer();
    await expect(bring(server, twice)).rejects.toThrow(/^The server's rules refuse the records of loads \(\w*load_number\w*\)\. Nothing was saved\.$/);
    expect(await saved(server.master)).toBe(0);
  });

  it('a second backup, the same or another: the records are there already', async () => {
    const server = await newServer();
    await bring(server, full);
    const before = await saved(server.master);
    const words = 'This database already has records. A backup is only brought into an empty one. Nothing was changed.';
    await expect(bring(server, full)).rejects.toThrow(words);
    await expect(bring(server, await scriptedBackup('customer'))).rejects.toThrow(words);
    expect(await saved(server.master)).toBe(before);
  });

  it('a database without the tables of the records', async () => {
    const database = await createEphemeralDatabase();
    const master = new Pool({ connectionString: database.uri });
    cleanUp.push(() => database.drop(), () => master.end());
    await expect(bring({ database, master, logos: tmpdir() }, full)).rejects.toThrow('This database does not have the tables of this version. Run its migrations first. Nothing was changed.');
  });
});

describe('when something goes wrong half way', () => {
  it('one value that comes out different undoes everything', async () => {
    const server = await newServer();
    await server.master.query(`
      CREATE FUNCTION public.spoil() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.notes := NEW.notes || '' ''; RETURN NEW; END';
      CREATE TRIGGER spoil BEFORE INSERT ON business.waste_dumps FOR EACH ROW EXECUTE FUNCTION public.spoil()`);
    await expect(bring(server, full)).rejects.toThrow('A value of waste_dumps.notes is different on the server. Nothing was saved.');
    expect(await saved(server.master)).toBe(0);
    expect(await readdir(server.logos)).toEqual([]);
  });

  it('one record that gets lost undoes everything', async () => {
    const server = await newServer();
    await server.master.query(`CREATE RULE lose AS ON INSERT TO business.waste_dumps WHERE NEW.id = 'waste_dumps-1' DO INSTEAD NOTHING`);
    await expect(bring(server, full)).rejects.toThrow('waste_dumps has 1 of 2 records on the server. Nothing was saved.');
    expect(await saved(server.master)).toBe(0);
  });

  it('a lost connection, at every point, leaves an empty database that can be used again', async () => {
    const server = await newServer();
    const admin = new Pool({ connectionString: server.database.adminUri });
    cleanUp.push(() => admin.end());
    for (const point of ['saving', 'comparing', 'finishing'] as const) {
      const cut = async (step: string) => {
        if (step === point) await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = 'idle in transaction' AND datname = current_database()`);
      };
      await expect(bring(server, full, { onStep: cut }), point).rejects.toThrow('The connection to the database was lost. Nothing was saved.');
      expect(await saved(server.master), point).toBe(0);
      expect(await readdir(server.logos), point).toEqual([]);
    }
    expect(await bring(server, full)).toMatchObject({ saved: true });
  });

  it('an answer lost at the very last moment is called what it is: not known', async () => {
    const server = await newServer();
    // The database saves, but its answer does not arrive.
    const client = await server.master.connect();
    const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
    const deaf = Object.assign(Object.create(client) as typeof client, {
      query: async (...args: unknown[]) => {
        const answer = await query(...args);
        if (args[0] === 'COMMIT') throw new Error('Connection terminated unexpectedly');
        return answer;
      },
    });
    const master = { connect: async () => deaf } as unknown as Pool;
    await expect(bring(server, full, { master })).rejects.toThrow('The connection was lost at the very last moment. Whether the records were saved is not known: a check will tell.');
    expect(await saved(server.master)).toBeGreaterThan(0);
    // They would be missed if it was saved, and are in nobody's way if not.
    expect(await readdir(server.logos)).toHaveLength(2);
  });

  it('a logo folder with something else under the same name is not used', async () => {
    const server = await newServer();
    await writeFile(join(server.logos, `${fingerprint(LOGO.bytes)}.png`), 'something else');
    await expect(bring(server, full)).rejects.toThrow('A file in the logo folder is not what its name says. Nothing was saved.');
    expect(await saved(server.master)).toBe(0);
    expect(await readdir(server.logos)).toEqual([`${fingerprint(LOGO.bytes)}.png`]);
  });

  it('two at the same moment: one is saved, the other is refused', async () => {
    const server = await newServer();
    const results = await Promise.allSettled([bring(server, full), bring(server, full)]);
    const refusals = results.filter((result) => result.status === 'rejected').map((result) => (result.reason as Error).message);
    expect(refusals).toEqual(['This database already has records. A backup is only brought into an empty one. Nothing was changed.']);
    expect((await server.master.query('SELECT count(*)::int AS n FROM dromex_import')).rows).toEqual([{ n: 1 }]);
  });
});
