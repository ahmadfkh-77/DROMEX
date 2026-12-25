import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadAppRules, type AppDatabase, type AppRules } from '../../src/central/app-rules.ts';
import { openPhoneDatabase, type PhoneDatabase } from '../../src/central/phone-database.ts';
import { bundleAppCode, buildAppRules } from '../../tools/build-app-rules.ts';

// DEC-718 (2): the server calculates with the app's own code, built from the
// one source, never with a copy. Every record here is made up.

const APP = fileURLToPath(new URL('../../../../../', import.meta.url));
const SAMPLE_PASSWORD = 'made-up-sample-only';

interface MadeUpRecords {
  generateDemoBackup(options: { output: string; password: string; loadCount: number; now: Date; encryptionIterations: number }): Promise<unknown>;
  unzipSync(bytes: Uint8Array): Record<string, Uint8Array>;
}

let folder: string;
let rules: AppRules;
let filesOfApp: string[];
const open: PhoneDatabase[] = [];

function database(bytes?: Uint8Array): PhoneDatabase {
  const opened = openPhoneDatabase(bytes);
  open.push(opened);
  return opened;
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'dromex-app-rules-'));
  const file = join(folder, 'app-rules.mjs');
  filesOfApp = (await buildAppRules(file)).files;
  rules = await loadAppRules(pathToFileURL(file));
}, 60_000);

afterAll(async () => {
  for (const each of open) each.close();
  await rm(folder, { recursive: true, force: true });
});

describe('the app\'s rules on the server', () => {
  it('build a phone database and add it up to figures worked out by hand', async () => {
    const db = database();
    await rules.migrateDatabase(db);
    const at = '2026-08-19T10:00:00.000Z';
    await db.execAsync(`
      INSERT INTO customers (id,customer_type,name,created_at,updated_at) VALUES ('customer','company','Made-up Roads','${at}','${at}');
      INSERT INTO suppliers (id,name,created_at,updated_at) VALUES ('supplier','Made-up Fuel','${at}','${at}');
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at) VALUES ('project','customer','Made-up Project','Nowhere','active','2026-07-01','${at}','${at}');
      INSERT INTO categories (id,name,created_at,updated_at) VALUES ('category','Produced','${at}','${at}');
      INSERT INTO catalog_items (id,category_id,name,loads_enabled,created_at,updated_at) VALUES ('item','category','Asphalt',1,'${at}','${at}');
      PRAGMA foreign_keys=OFF;
    `);
    // 20 t for 1,000.00 of which 300.00 is paid; the cancelled 10 t for 500.00 must not count.
    for (const [id, number, quantity, cents, status, reason, cancelledAt] of [
      ['kept', 'MADE-UP-1', 20, 100_000, 'Active', null, null],
      ['cancelled', 'MADE-UP-2', 10, 50_000, 'Cancelled', 'Duplicate', at],
    ]) {
      await db.runAsync(
        `INSERT INTO loads (id,transaction_number,confirmed_at,project_id,project_name,customer_id,customer_name,item_id,item_name,category_name,driver_name,truck_plate,
           empty_weight_kg,full_weight_kg,net_weight_kg,conversion_id,conversion_name,conversion_rule,output_unit_symbol,converted_quantity,billed_quantity,
           unit_price_usd_cents,final_total_usd_cents,payment_status,company_name,status,cancellation_reason,cancelled_at)
         VALUES (?,?,?,'project','Made-up Project','customer','Made-up Roads','item','Asphalt','Produced','Driver','PLATE',10000,30000,20000,'conversion','Tons','1000 kg = 1 t','t',?,?,5000,?,'Unpaid','DROMEX',?,?,?)`,
        id, number, at, quantity, quantity, cents, status, reason, cancelledAt,
      );
    }
    await db.runAsync(`INSERT INTO payment_entries (id,target_type,load_id,amount_usd_cents,payment_date,status,created_at) VALUES ('payment','load','kept',30000,'2026-08-19','Active',?)`, at);
    await db.runAsync(`INSERT INTO opening_balances (id,party_type,customer_id,party_name,original_amount_usd_cents,as_of_date,created_at) VALUES ('opening','customer','customer','Made-up Roads',125050,'2026-01-01',?)`, at);
    // 1,000 litres in at 1.43551 a litre (stored as 143.551 cents), 250.5 litres out.
    await db.runAsync(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,reason,created_at) VALUES ('gauge','gauge','2026-08-01T05:00:00.000Z',500,'Opening',?)`, at);
    await db.runAsync(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,supplier_id,supplier_name,price_per_litre_usd_cents,final_total_usd_cents,payment_status,created_at) VALUES ('delivery','delivery','2026-08-01T06:00:00.000Z',1000,'supplier','Made-up Fuel',143.551,143551,'Unpaid',?)`, at);
    await db.runAsync(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,equipment_name,created_at) VALUES ('fill','fill','2026-08-02T06:00:00.000Z',250.5,'Generator',?)`, at);

    const money = await new rules.SqliteFinancialRepository(db).getOverview();
    const owed = Object.fromEntries(money.targets.map((target) => [target.id, [target.totalUsd, target.paidUsd, target.remainingUsd]]));
    expect(owed).toEqual({ kept: [1000, 300, 700], opening: [1250.5, 0, 1250.5], delivery: [1435.51, 0, 1435.51] });

    const fuel = await new rules.SqliteFuelRepository(db).getOverview();
    expect(fuel.currentBalanceLitres).toBe(1249.5);
    expect(fuel.movements.find((movement) => movement.id === 'delivery')?.pricePerLitreUsd).toBe(1.43551);

    const loads = await new rules.SqliteCompanyTotalsRepository(db).getCompanyLoadTotals(rules.emptyCompanyTotalsFilters());
    expect(loads.map((row) => [row.itemName, row.unitSymbol, row.status, row.quantity, row.loadCount]).sort()).toEqual([
      ['Asphalt', 't', 'Active', 20, 1],
      ['Asphalt', 't', 'Cancelled', 10, 1],
    ]);
  });

  it('open an encrypted made-up backup and give the same totals as the app\'s own source', async () => {
    const generator = join(folder, 'made-up-records.mjs');
    await bundleAppCode(fileURLToPath(new URL('../fixtures/made-up-records.entry.mjs', import.meta.url)), generator, ['scripts']);
    const madeUp = (await import(pathToFileURL(generator).href)) as MadeUpRecords;
    const backup = join(folder, 'made-up.dromexbackup');
    await madeUp.generateDemoBackup({ output: backup, password: SAMPLE_PASSWORD, loadCount: 120, now: new Date('2026-09-15T09:00:00.000Z'), encryptionIterations: 10_000 });

    const encrypted = new Uint8Array(await readFile(backup));
    await expect(rules.decryptBackupBytes(encrypted, 'another-made-up-password')).rejects.toThrow('The backup password is incorrect');
    const image = madeUp.unzipSync(await rules.decryptBackupBytes(encrypted, SAMPLE_PASSWORD))['database.sqlite'];
    const db = database(image);
    expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: rules.DATABASE_VERSION });

    const onServer = await everyTotal(rules, db);
    expect(onServer.money.targets.length).toBeGreaterThan(100);
    expect(onServer.fuel.movements.length).toBeGreaterThan(10);
    expect(onServer.company.deliveries.length).toBeGreaterThan(0);
    expect(onServer.loads.length).toBeGreaterThan(0);
    expect(Object.keys(onServer.projects).length).toBeGreaterThan(1);
    expect(onServer).toEqual(await everyTotal(await appSource(), db));
  }, 60_000);

  it('say how to build them when they are missing', async () => {
    await expect(loadAppRules(pathToFileURL(join(folder, 'not-built.mjs')))).rejects.toThrow('npm run build:rules');
  });
});

describe('the phone database on the server', () => {
  it('takes values the way the phone does', async () => {
    const db = database();
    await db.execAsync('CREATE TABLE t (a, b, c)');
    expect(await db.runAsync('INSERT INTO t VALUES (?,?,?)', true, undefined, 'x')).toEqual({ changes: 1, lastInsertRowId: 1 });
    expect(await db.runAsync('INSERT INTO t VALUES (?,?,?)', [false, 1.5, null])).toEqual({ changes: 1, lastInsertRowId: 2 });
    expect(await db.getAllAsync('SELECT * FROM t')).toEqual([{ a: 1, b: null, c: 'x' }, { a: 0, b: 1.5, c: null }]);
    expect(await db.getFirstAsync('SELECT * FROM t WHERE a = ?', 7)).toBeNull();
    expect(await db.getFirstAsync('SELECT "not a column" AS words')).toEqual({ words: 'not a column' });
    expect(await db.getFirstAsync('PRAGMA foreign_keys')).toEqual({ foreign_keys: 0 });
  });

  it('keeps nothing of a change that fails half way', async () => {
    const db = database();
    await db.execAsync('CREATE TABLE t (a)');
    await expect(
      db.withTransactionAsync(async () => {
        await db.runAsync('INSERT INTO t VALUES (1)');
        throw new Error('half way');
      }),
    ).rejects.toThrow('half way');
    expect(await db.getAllAsync('SELECT * FROM t')).toEqual([]);
    await db.withTransactionAsync(async () => {
      await db.runAsync('INSERT INTO t VALUES (2)');
    });
    expect(await db.getAllAsync('SELECT * FROM t')).toEqual([{ a: 2 }]);
  });

  it('refuses bytes that are not a phone database', () => {
    expect(() => openPhoneDatabase(new Uint8Array(4096).fill(7))).toThrow();
  });
});

type TotalsCode = Pick<AppRules, 'SqliteFinancialRepository' | 'SqliteFuelRepository' | 'SqliteCompanyTotalsRepository' | 'SqliteProjectTotalsRepository' | 'emptyCompanyTotalsFilters'>;

async function everyTotal(code: TotalsCode, db: AppDatabase) {
  const company = new code.SqliteCompanyTotalsRepository(db);
  const projects: Record<string, unknown> = {};
  for (const { id } of await db.getAllAsync<{ id: string }>('SELECT id FROM projects ORDER BY id')) {
    projects[id] = await new code.SqliteProjectTotalsRepository(db).getProjectTotals(id, { fromDate: '', toDate: '' });
  }
  return {
    money: await new code.SqliteFinancialRepository(db).getOverview(),
    fuel: await new code.SqliteFuelRepository(db).getOverview(),
    company: await company.getCompanyTotals(code.emptyCompanyTotalsFilters()),
    loads: await company.getCompanyLoadTotals(code.emptyCompanyTotalsFilters()),
    projects,
  };
}

/**
 * The app's source files, each on its own and unchanged, not the built file.
 * Nothing here may need the phone app's packages: the server never has them.
 */
async function appSource(): Promise<TotalsCode> {
  const outdir = join(folder, 'source');
  await build({ absWorkingDir: APP, entryPoints: filesOfApp, outbase: join(APP, 'src'), outdir, bundle: false, format: 'cjs', platform: 'node', target: 'node24', tsconfigRaw: {}, logLevel: 'silent' });
  const load = createRequire(join(outdir, 'app.js'));
  return {
    ...load('./data/repositories/SqliteFinancialRepository.js'),
    ...load('./data/repositories/SqliteFuelRepository.js'),
    ...load('./data/repositories/SqliteCompanyTotalsRepository.js'),
    ...load('./data/repositories/SqliteProjectTotalsRepository.js'),
    ...load('./domain/companyTotals.js'),
  } as TotalsCode;
}
