import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {DATABASE_VERSION,migrateDatabase} from '../src/data/database/migrations';
import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteWholeTargetRepository} from '../src/data/repositories/SqliteWholeTargetRepository';
import {BACKUP_COUNT_TABLES} from '../src/domain/backup';
import {emptyLoadDraft} from '../src/domain/loads';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/**
 * DEC-589. Build 55 shipped database version 71 and build 54 version 70 (docs/claude-context.md). Migrations 72 to 74 were unreleased and
 * edited, migration 75 removed. A backup from either build must restore (a copy of its database file, opened and migrated, as
 * SqliteBackupRepository does) and upgrade to the current version with every existing row intact.
 */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

const version=(db:SqliteTestDatabase)=>(db.raw.prepare('PRAGMA user_version').get() as {user_version:number}).user_version;
const columns=(db:SqliteTestDatabase,table:string)=>db.raw.prepare(`PRAGMA table_info(${table})`).all().map(row=>(row as {name:string}).name);
const tables=(db:SqliteTestDatabase)=>db.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>(row as {name:string}).name);
const snapshot=(db:SqliteTestDatabase)=>Object.fromEntries(tables(db).map(name=>[name,db.raw.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]));

/** What migrations 72 to 75 add; removed to give the version-71 shape build 55 shipped. */
const TO_71=`PRAGMA foreign_keys = OFF;
  DROP TABLE sharing_state;DROP TABLE sharing_notes;DROP TABLE sharing_base;DROP TABLE sharing_packets;DROP TABLE sharing_versions;DROP TABLE sharing_logos;DROP TABLE sharing_photos;DROP TABLE sharing_waited_loads;DROP TABLE sharing_photo_notes;
  DROP TABLE contract_whole_target_history;DROP TABLE contract_whole_targets;DROP INDEX idx_contract_items_whole;ALTER TABLE contract_items DROP COLUMN whole_target_id;
  ALTER TABLE loads DROP COLUMN sub_project_name;
  DROP INDEX idx_projects_parent;ALTER TABLE projects DROP COLUMN parent_project_id;
  PRAGMA foreign_keys = ON;PRAGMA user_version = 71;`;
/** What migration 71 adds; removed as well to give the version-70 shape build 54 shipped. */
const TO_70=`${TO_71}PRAGMA foreign_keys = OFF;
  DROP INDEX idx_driver_profiles_group;DROP INDEX idx_truck_profiles_group;DROP INDEX idx_machine_profiles_group;
  ALTER TABLE driver_profiles DROP COLUMN group_id;ALTER TABLE truck_profiles DROP COLUMN group_id;ALTER TABLE machine_profiles DROP COLUMN group_id;
  ALTER TABLE custom_directories DROP COLUMN belongs_to;ALTER TABLE custom_directories DROP COLUMN title;
  PRAGMA foreign_keys = ON;PRAGMA user_version = 70;`;
/** Every column the current version adds after each shipped version: an upgraded row is the old row plus these, all empty or default. */
const ADDED_AFTER_71:Record<string,Record<string,unknown>>={contract_items:{whole_target_id:null},loads:{sub_project_name:null},projects:{parent_project_id:null}};
const ADDED_AFTER_70:Record<string,Record<string,unknown>>={...ADDED_AFTER_71,driver_profiles:{group_id:null},truck_profiles:{group_id:null},machine_profiles:{group_id:null},custom_directories:{belongs_to:'own',title:null}};

/** A database with the records a site phone holds: a project, a Quantity Target with a company and a supplier load, an adjustment, people and a directory. */
async function withRecords(){
  const db=await migratedDatabaseWithProject(databases);
  db.raw.exec(`
    INSERT INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','${SEED_TIME}');
    INSERT INTO tax_settings (id,vat_rate_basis_points,updated_at) VALUES ('tax',1000,'${SEED_TIME}');
    INSERT INTO categories (id,name,created_at,updated_at) VALUES ('cat','Aggregates','${SEED_TIME}','${SEED_TIME}');
    INSERT INTO catalog_items (id,category_id,name,default_unit_id,loads_enabled,quarry_enabled,created_at,updated_at) VALUES ('asphalt','cat','Asphalt','unit_ton',1,1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO suppliers (id,name,is_active,created_at,updated_at) VALUES ('sup','Quarry',1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');
    INSERT INTO machine_profiles (id,name,is_active,created_at,updated_at) VALUES ('loader','Loader',1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO custom_directories (id,name,name_key,description,display_order,is_active,created_at,updated_at) VALUES ('dir','Engineers','engineers','Site',0,1,'${SEED_TIME}','${SEED_TIME}');
  `);
  const contracts=new SqliteContractQuantitiesRepository(db as never);
  const target=await contracts.createItem('road',{name:'Asphalt',unitId:'unit_ton',quantity:'80',unitPriceUsd:'90',materialIds:['asphalt']});
  await new SqliteLoadRepository(db as never).confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:'2026-12-10',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'weighbridge',emptyWeightKg:'10000',fullWeightKg:'29500',conversionId:'conversion_kg_ton',unitPriceUsd:'',contractItemId:target.id});
  await new SqliteQuarryRepository(db as never).confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:'2026-12-10',supplierId:'sup',destinationType:'project',projectId:'road',itemId:'asphalt',unitId:'unit_ton',quantityCubicMetres:'30',deliveryMethod:'supplier',supplierTruckPlate:'T-1',contractItemId:target.id});
  await contracts.addAdjustment(target.id,{amount:'0.5',reason:'Weighbridge'});
  return {db,targetId:target.id};
}

/** Restores a copy of the old database file, as a backup restore does, and migrates it; returns the opened copy. */
async function restoreAndUpgrade(db:SqliteTestDatabase,folder:string):Promise<SqliteTestDatabase>{
  const file=join(folder,'restored.db');
  db.raw.exec(`VACUUM INTO '${file.replace(/'/g,"''")}'`);
  const restored=new SqliteTestDatabase(file);
  await migrateDatabase(restored as never);
  return restored;
}

for(const shipped of [{build:55,version:71,downgrade:TO_71,added:ADDED_AFTER_71},{build:54,version:70,downgrade:TO_70,added:ADDED_AFTER_70}]){
  describe(`a backup from build ${shipped.build} (database version ${shipped.version})`,()=>{
    it('restores, upgrades to the current version and keeps every existing row as it was',async()=>{
      const {db,targetId}=await withRecords();
      if(shipped.version===71)db.raw.exec("UPDATE driver_profiles SET group_id='dir' WHERE id='driver'");
      db.raw.exec(shipped.downgrade);
      expect(version(db)).toBe(shipped.version);
      expect(tables(db)).not.toContain('contract_whole_targets');
      const before=snapshot(db);
      const folder=mkdtempSync(join(tmpdir(),`dromex-v${shipped.version}-`));
      let restored:SqliteTestDatabase|null=null;
      try{
        restored=await restoreAndUpgrade(db,folder);
        expect(version(restored)).toBe(DATABASE_VERSION);
        expect(DATABASE_VERSION).toBe(75);
        // The General tables and columns of the removed feature are never created.
        expect(tables(restored)).not.toContain('contract_general_moves');
        expect(columns(restored,'contract_items')).not.toEqual(expect.arrayContaining(['general_project_id']));
        expect(columns(restored,'contract_items')).not.toContain('merged_into_id');
        expect(tables(restored)).toEqual(expect.arrayContaining(['contract_whole_targets','contract_whole_target_history']));
        // Every row of every old table is intact; the only difference is the new empty columns.
        const after=snapshot(restored);
        for(const [table,rows] of Object.entries(before)){
          const extra=shipped.added[table]??{};
          expect(after[table],table).toEqual((rows as Record<string,unknown>[]).map(row=>({...row,...extra})));
        }
        expect(restored.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
        expect(restored.raw.prepare('PRAGMA integrity_check').get()).toEqual({integrity_check:'ok'});
        {const opened=restored;for(const table of BACKUP_COUNT_TABLES)expect(()=>opened.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get(),table).not.toThrow();}
        // The old target reads exactly as before: 19.5 t + 30 t + 0.5 t of 80 t.
        const contracts=new SqliteContractQuantitiesRepository(restored as never);
        expect((await contracts.getItem(targetId)).usage).toMatchObject({allowed:80,used:50,percentUsed:62.5,warning:'none'});
        // The upgraded database takes sub-projects and whole-project targets, and the old load stays on the main target.
        const sub=await new SqliteLoadRepository(restored as never).createSubProject('road',{name:'Location A',location:'A',startDate:'2026-09-01'});
        const subTarget=await contracts.createItem(sub.id,{name:'Asphalt',unitId:'unit_ton',quantity:'100',unitPriceUsd:'',materialIds:['asphalt']});
        const whole=await new SqliteWholeTargetRepository(restored as never).createWholeTarget('road',{name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[{subProjectId:sub.id,itemId:subTarget.id}]});
        expect((await new SqliteWholeTargetRepository(restored as never).getWholeTarget(whole.id)).figures.members.map(value=>value.itemId)).toEqual([subTarget.id]);
        expect((await contracts.getItem(targetId)).usage.used).toBe(50);
        // Running the upgrade again changes nothing.
        restored.raw.exec(`PRAGMA user_version = ${shipped.version}`);
        await migrateDatabase(restored as never);
        expect(version(restored)).toBe(DATABASE_VERSION);
      }finally{restored?.close();rmSync(folder,{recursive:true,force:true});}
    });
  });
}
