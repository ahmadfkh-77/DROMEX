import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

import { migrateDatabase } from '../src/data/database/migrations';
import { SqliteFinancialRepository } from '../src/data/repositories/SqliteFinancialRepository';
import { MAIN_OWN_RECORDS_LABEL } from '../src/domain/projectPlace';

class TestDatabase {
  readonly raw = new DatabaseSync(':memory:');
  execAsync(sql: string) { this.raw.exec(sql); return Promise.resolve(); }
  getFirstAsync<T>(sql: string, ...params: unknown[]) { return Promise.resolve((this.raw.prepare(sql).get(...params as never[]) ?? null) as T | null); }
  getAllAsync<T>(sql: string, ...params: unknown[]) { return Promise.resolve(this.raw.prepare(sql).all(...params as never[]) as T[]); }
  runAsync(sql: string, ...params: unknown[]) { const result = this.raw.prepare(sql).run(...params as never[]); return Promise.resolve({ changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) }); }
  async withTransactionAsync(action: () => Promise<void>) { this.raw.exec('BEGIN'); try { await action(); this.raw.exec('COMMIT'); } catch (cause) { this.raw.exec('ROLLBACK'); throw cause; } }
  close() { this.raw.close(); }
}

const loadColumns = 'id,transaction_number,confirmed_at,project_id,project_name,customer_id,customer_name,item_id,item_name,category_name,driver_name,truck_plate,empty_weight_kg,full_weight_kg,net_weight_kg,conversion_id,conversion_name,conversion_rule,output_unit_symbol,converted_quantity,billed_quantity,unit_price_usd_cents,final_total_usd_cents,payment_status,company_name,status';
const NOW = '2026-12-01T00:00:00.000Z';

describe('Step D (D6): the whole-project Financial Review', () => {
  const databases: TestDatabase[] = [];
  afterEach(() => { for (const database of databases.splice(0)) database.close(); });

  async function fixture() {
    const database = new TestDatabase();
    databases.push(database);
    await migrateDatabase(database as never);
    database.raw.exec(`
      INSERT INTO customers (id,customer_type,name,is_own_company,is_active,created_at,updated_at) VALUES ('c1','company','Client',0,1,'${NOW}','${NOW}');
      INSERT INTO suppliers (id,name,is_active,created_at,updated_at) VALUES ('s1','Quarry Co',1,'${NOW}','${NOW}');
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived) VALUES ('main','c1','Towers','x','active','2026-07-01','${NOW}','${NOW}',0);
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived) VALUES ('plain','c1','Plain Road','x','active','2026-07-01','${NOW}','${NOW}',0);
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived,parent_project_id) VALUES ('loc_b','c1','Block B','x','active','2026-07-01','${NOW}','${NOW}',0,'main');
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived,parent_project_id) VALUES ('loc_a','c1','Block A','x','active','2026-07-01','${NOW}','${NOW}',0,'main');
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived,parent_project_id) VALUES ('loc_z','c1','Block Z','x','active','2026-07-01','${NOW}','${NOW}',1,'main');
      INSERT INTO categories (id,name,created_at,updated_at) VALUES ('cat','Produced','${NOW}','${NOW}');
      INSERT INTO catalog_items (id,category_id,name,loads_enabled,is_active,created_at,updated_at) VALUES ('item','cat','Asphalt',1,1,'${NOW}','${NOW}');
    `);
    database.raw.exec('PRAGMA foreign_keys=OFF;');
    const load = (id: string, projectId: string, cents: number | null, status = 'Active') => database.raw.prepare(`INSERT INTO loads (${loadColumns}) VALUES (${loadColumns.split(',').map(() => '?').join(',')})`).run(
      id, `TXN-${id}`, '2026-12-05T10:00:00.000Z', projectId, projectId, 'c1', 'Client', 'item', 'Asphalt', 'Produced', 'D', 'A1', 10000, 30000, 20000, 'conv', 'c', 'r', 't', 20, 20,
      cents === null ? null : 2500, cents, cents === null ? 'Unpriced' : 'Unpaid', 'DROMEX', status);
    const pay = (id: string, loadId: string, cents: number) => database.raw.prepare(`INSERT INTO payment_entries (id,target_type,load_id,amount_usd_cents,payment_date,status,created_at) VALUES (?,'load',?,?,?,'Active',?)`).run(id, loadId, cents, '2026-12-06', NOW);
    const purchase = (id: string, projectId: string, cents: number) => database.raw.exec(`INSERT INTO quarry_purchases (id,purchase_number,confirmed_at,supplier_id,supplier_name,item_id,item_name,category_name,quantity_cubic_metres,driver_profile_id,driver_name,truck_profile_id,truck_plate,unit_price_usd_cents,final_total_usd_cents,payment_status,status,unit_symbol,project_id,project_name) VALUES ('${id}','SL-${id}','2026-12-05T09:00:00.000Z','s1','Quarry Co','item','Gravel','Purchased',6,'d','D','t','B2',1,${cents},'Unpaid','Active','m³','${projectId}','${projectId}');`);
    const fill = (id: string, projectId: string, litres: number, cents: number) => database.raw.exec(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,project_id,project_name,consumption_cost_usd_cents,status,created_at) VALUES ('${id}','fill','2026-12-05T09:00:00.000Z',${litres},'${projectId}','${projectId}',${cents},'Active','${NOW}');`);
    load('own', 'main', 10000); pay('p_own', 'own', 4000);
    load('a1', 'loc_a', 20000); pay('p_a1', 'a1', 5000);
    purchase('q_a', 'loc_a', 5000); database.raw.prepare(`INSERT INTO payment_entries (id,target_type,quarry_purchase_id,amount_usd_cents,payment_date,status,created_at) VALUES ('p_q','quarryPurchase','q_a',2000,'2026-12-06','Active',?)`).run(NOW);
    fill('f_a', 'loc_a', 100, 700);
    load('b1', 'loc_b', 30000); load('b_cancelled', 'loc_b', 9000, 'Cancelled'); load('b_unpriced', 'loc_b', null);
    fill('f_b', 'loc_b', 50, 350);
    load('z1', 'loc_z', 99999);          // an archived location is left out
    load('other', 'plain', 70000);       // another project is left out
    return new SqliteFinancialRepository(database as never);
  }

  it('counts the main project and its locations, each record once, and each whole figure is the sum of its places', async () => {
    const repository = await fixture();
    const whole = await repository.getProjectFinancials('main', 'family');
    expect(whole.byLocation!.map(entry => [entry.label, entry.isMainOwn])).toEqual([['Block A', false], ['Block B', false], [MAIN_OWN_RECORDS_LABEL, true]]);
    expect(whole.revenue).toMatchObject({ billedUsd: 600, paidUsd: 90, outstandingUsd: 510, recordCount: 3, excludedCancelled: 1, excludedUnpriced: 1 });
    expect(whole.supplierPayables).toMatchObject({ billedUsd: 50, paidUsd: 20, outstandingUsd: 30 });
    expect(whole.fuel).toMatchObject({ litres: 150, costUsd: 10.5, fillCount: 2 });
    const sum = (pick: (entry: NonNullable<typeof whole.byLocation>[number]) => number) => whole.byLocation!.reduce((total, entry) => total + pick(entry), 0);
    expect(sum(entry => entry.revenue.billedUsd)).toBeCloseTo(whole.revenue.billedUsd, 9);
    expect(sum(entry => entry.revenue.paidUsd)).toBeCloseTo(whole.revenue.paidUsd, 9);
    expect(sum(entry => entry.revenue.outstandingUsd)).toBeCloseTo(whole.revenue.outstandingUsd, 9);
    expect(sum(entry => entry.revenue.recordCount)).toBe(whole.revenue.recordCount);
    expect(sum(entry => entry.revenue.excludedCancelled)).toBe(whole.revenue.excludedCancelled);
    expect(sum(entry => entry.supplierPayables.outstandingUsd)).toBeCloseTo(whole.supplierPayables.outstandingUsd, 9);
    expect(sum(entry => entry.fuel.costUsd)).toBeCloseTo(whole.fuel.costUsd, 9);
    // The lists of the whole carry every record, labelled by place; payments stay with their load.
    expect(whole.revenue.targets.map(target => whole.locationLabels![target.projectId!]).sort()).toEqual(['Block A', 'Block B', MAIN_OWN_RECORDS_LABEL]);
  });

  it('keeps fuel as a cost only, never in supplier payables (DEC-392)', async () => {
    const repository = await fixture();
    const whole = await repository.getProjectFinancials('main', 'family');
    expect(whole.supplierPayables.targets.every(target => target.type === 'quarryPurchase')).toBe(true);
    expect(whole.supplierPayables.billedUsd).toBe(50);
  });

  it('leaves everything else exactly as before', async () => {
    const repository = await fixture();
    // The default scope counts the main project alone, as today.
    expect(await repository.getProjectFinancials('main')).toEqual(await repository.getProjectFinancials('main', 'own'));
    expect((await repository.getProjectFinancials('main')).revenue.billedUsd).toBe(100);
    // A location and a plain project are the same in either scope and have no split.
    for (const id of ['loc_a', 'plain']) {
      const family = await repository.getProjectFinancials(id, 'family');
      expect(family).toEqual(await repository.getProjectFinancials(id, 'own'));
      expect(family.byLocation).toBeUndefined();
    }
  });

  it('lists the main project\'s own records only when it has some', async () => {
    const repository = await fixture();
    const database = (repository as unknown as { db: TestDatabase }).db;
    database.raw.exec("UPDATE loads SET status='Cancelled' WHERE id='own'");
    // A cancelled own load still counts as an excluded record, so the section stays visible.
    expect((await repository.getProjectFinancials('main', 'family')).byLocation!.at(-1)!.isMainOwn).toBe(true);
    database.raw.exec("DELETE FROM payment_entries WHERE load_id='own'; DELETE FROM loads WHERE id='own'");
    const withoutOwn = await repository.getProjectFinancials('main', 'family');
    expect(withoutOwn.byLocation!.map(entry => entry.label)).toEqual(['Block A', 'Block B']);
  });
});
