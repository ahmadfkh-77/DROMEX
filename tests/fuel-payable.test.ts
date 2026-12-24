import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

import { migrateDatabase } from '../src/data/database/migrations';
import { SqliteBusinessReportRepository } from '../src/data/repositories/SqliteBusinessReportRepository';
import { SqliteFinancialRepository } from '../src/data/repositories/SqliteFinancialRepository';
import { SqliteFuelRepository } from '../src/data/repositories/SqliteFuelRepository';
import { buildDashboardSnapshot, resolveDashboardRange } from '../src/domain/dashboard';

class TestDatabase {
  readonly raw = new DatabaseSync(':memory:');
  execAsync(sql: string) { this.raw.exec(sql); return Promise.resolve(); }
  getFirstAsync<T>(sql: string, ...params: unknown[]) { return Promise.resolve((this.raw.prepare(sql).get(...params as never[]) ?? null) as T | null); }
  getAllAsync<T>(sql: string, ...params: unknown[]) { return Promise.resolve(this.raw.prepare(sql).all(...params as never[]) as T[]); }
  runAsync(sql: string, ...params: unknown[]) { const r = this.raw.prepare(sql).run(...params as never[]); return Promise.resolve({ changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) }); }
  async withTransactionAsync(action: () => Promise<void>) { this.raw.exec('BEGIN'); try { await action(); this.raw.exec('COMMIT'); } catch (cause) { this.raw.exec('ROLLBACK'); throw cause; } }
  close() { this.raw.close(); }
}

/**
 * Who is owed money for fuel. DEC-150 and DEC-301: a priced diesel delivery is a supplier payable; an unpriced one is quantity only with
 * no balance. DEC-392: gasoline has no delivery record, so a gasoline fill is fill cost only and never a supplier payable.
 */
describe('fuel supplier payables', () => {
  const databases: TestDatabase[] = [];
  afterEach(() => { for (const database of databases.splice(0)) database.close(); });

  async function setup() {
    const database = new TestDatabase();
    databases.push(database);
    await migrateDatabase(database as never);
    const now = '2026-12-01T00:00:00Z';
    database.raw.exec(`
      INSERT INTO customers (id,customer_type,name,is_own_company,is_active,created_at,updated_at) VALUES ('customer','company','Road Co',0,1,'${now}','${now}');
      INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived) VALUES ('project','customer','Road','Aley','active','2026-01-01','${now}','${now}',0);
      INSERT INTO machine_profiles (id,name,is_active,created_at,updated_at) VALUES ('machine','Excavator',1,'${now}','${now}');
      INSERT INTO suppliers (id,name,is_active,created_at,updated_at) VALUES ('supplier','Test Fuel Supply',1,'${now}','${now}');
      INSERT INTO tax_settings (id,vat_rate_basis_points,updated_at) VALUES ('tax',1100,'${now}');
    `);
    const fuel = new SqliteFuelRepository(database as never), financial = new SqliteFinancialRepository(database as never);
    const owed = async () => {
      const targets = (await financial.getOverview()).targets.filter((target) => target.type === 'fuelDelivery');
      const snapshot = buildDashboardSnapshot(await new SqliteBusinessReportRepository(database as never).getReportData(), resolveDashboardRange('custom', '2026-12-23', '', ''));
      return { targets, payableUsd: snapshot.financial.payableUsd, suppliers: snapshot.financial.largestBalances.filter((balance) => balance.partyType === 'supplier') };
    };
    return { fuel, owed };
  }

  const delivery = (over: Record<string, unknown> = {}) => ({ recordDate: '2026-12-19', litres: '2500', supplierId: 'supplier', ticketNumber: 'T-1', pricePerLitreUsd: '', updateCurrentPrice: false, notes: '', ...over });
  const fill = (over: Record<string, unknown> = {}) => ({ fuelType: 'diesel' as const, recordDate: '2026-12-19', equipmentType: 'machine' as const, equipmentId: 'machine', projectId: 'project', litres: '40', odometerReading: '', pricePerLitreUsd: '', priceOverrideReason: '', notes: '', ...over });

  it('(a) shows a priced diesel delivery as owed to the supplier, in Financials and on the dashboard', async () => {
    const { fuel, owed } = await setup();
    const created = await fuel.recordDelivery(delivery({ pricePerLitreUsd: '0.95' }));
    const { targets, payableUsd, suppliers } = await owed();
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ id: created.id, partyName: 'Test Fuel Supply', totalUsd: 2375, remainingUsd: 2375 });
    expect(payableUsd).toBe(2375);
    expect(suppliers.map((balance) => [balance.name, balance.remainingUsd, balance.recordCount])).toEqual([['Test Fuel Supply', 2375, 1]]);
  });

  it('(b) keeps an unpriced diesel delivery out of every balance', async () => {
    const { fuel, owed } = await setup();
    await fuel.recordDelivery(delivery());
    expect(await owed()).toEqual({ targets: [], payableUsd: 0, suppliers: [] });
  });

  it('(c) never turns a gasoline fill into a supplier payable, priced or not', async () => {
    const { fuel, owed } = await setup();
    await fuel.setCurrentPrice({ fuelType: 'gasoline', pricePerLitreUsd: '1.25', reason: 'Gasoline' });
    await fuel.recordFill(fill({ fuelType: 'gasoline', litres: '30' }));
    await fuel.recordFill(fill({ fuelType: 'gasoline', litres: '20', pricePerLitreUsd: '1.40', priceOverrideReason: 'Station price' }));
    expect(await owed()).toEqual({ targets: [], payableUsd: 0, suppliers: [] });
  });
});
