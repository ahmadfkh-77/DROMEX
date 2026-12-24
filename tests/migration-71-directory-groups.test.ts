import {afterEach,describe,expect,it} from 'vitest';

import {DATABASE_VERSION,migrateDatabase} from '../src/data/database/migrations';
import {SqliteCustomDirectoryRepository} from '../src/data/repositories/SqliteCustomDirectoryRepository';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** Migration 71 (DEC-563). Directory groups: four nullable/defaulted columns; every existing row reads as before. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});
const columns=(db:SqliteTestDatabase,table:string)=>db.raw.prepare(`PRAGMA table_info(${table})`).all().map(row=>(row as {name:string}).name);
const version=(db:SqliteTestDatabase)=>(db.raw.prepare('PRAGMA user_version').get() as {user_version:number}).user_version;
const all=(db:SqliteTestDatabase,sql:string)=>db.raw.prepare(sql).all();

/** Puts a migrated database back to its version-70 shape (the four columns removed). */
function downgradeTo70(db:SqliteTestDatabase){
  db.raw.exec(`
    DROP INDEX IF EXISTS idx_driver_profiles_group;DROP INDEX IF EXISTS idx_truck_profiles_group;DROP INDEX IF EXISTS idx_machine_profiles_group;
    ALTER TABLE driver_profiles DROP COLUMN group_id;ALTER TABLE truck_profiles DROP COLUMN group_id;ALTER TABLE machine_profiles DROP COLUMN group_id;
    ALTER TABLE custom_directories DROP COLUMN belongs_to;ALTER TABLE custom_directories DROP COLUMN title;
    PRAGMA user_version = 70;
  `);
}

describe('migration 71',()=>{
  it('brings a fresh database to version 71 with the group columns',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    expect(DATABASE_VERSION).toBeGreaterThanOrEqual(71);
    expect(version(db)).toBeGreaterThanOrEqual(71);
    expect(columns(db,'custom_directories')).toEqual(expect.arrayContaining(['belongs_to','title']));
    for(const table of ['driver_profiles','truck_profiles','machine_profiles'])expect(columns(db,table)).toContain('group_id');
  });

  it('upgrades a version-70 database with data: every directory is its own list, nobody is in a group, nothing else changes',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    downgradeTo70(db);
    expect(version(db)).toBe(70);
    db.raw.exec(`
      INSERT INTO custom_directories (id,name,name_key,description,display_order,is_active,created_at,updated_at) VALUES ('d1','Engineers','engineers','Site',0,1,'${SEED_TIME}','${SEED_TIME}'),('d2','Old','old',NULL,1,0,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO custom_directory_entries (id,directory_id,name,name_key,display_order,is_active,created_at,updated_at) VALUES ('e1','d1','Rami','rami',0,1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('p1','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');
      INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('t1','B123',1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO machine_profiles (id,name,is_active,created_at,updated_at) VALUES ('m1','Loader',1,'${SEED_TIME}','${SEED_TIME}');
    `);
    const before={entries:all(db,'SELECT * FROM custom_directory_entries'),directories:all(db,'SELECT * FROM custom_directories ORDER BY id')};
    await migrateDatabase(db as never);
    expect(version(db)).toBe(DATABASE_VERSION);
    expect(all(db,'SELECT id,belongs_to,title FROM custom_directories ORDER BY id')).toEqual([{id:'d1',belongs_to:'own',title:null},{id:'d2',belongs_to:'own',title:null}]);
    expect(all(db,'SELECT * FROM custom_directories ORDER BY id').map(row=>{const {belongs_to:_b,title:_t,...rest}=row as Record<string,unknown>;return rest;})).toEqual(before.directories);
    expect(all(db,'SELECT * FROM custom_directory_entries')).toEqual(before.entries);
    expect(all(db,"SELECT group_id FROM driver_profiles WHERE id='p1' UNION ALL SELECT group_id FROM truck_profiles WHERE id='t1' UNION ALL SELECT group_id FROM machine_profiles")).toEqual([{group_id:null},{group_id:null},{group_id:null}]);
    expect((await new SqliteCustomDirectoryRepository(db as never).listDirectories()).map(value=>[value.name,value.belongsTo,value.title])).toEqual([['Engineers','own',null],['Old','own',null]]);
    expect(db.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('is safe to run again after an interrupted first run',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    db.raw.exec('PRAGMA user_version = 70;');
    await migrateDatabase(db as never);
    expect(version(db)).toBe(DATABASE_VERSION);
  });

  it('rejects an unknown Belongs to value and a group id that is not a directory',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    expect(()=>db.raw.exec(`INSERT INTO custom_directories (id,name,name_key,belongs_to,created_at,updated_at) VALUES ('x','X','x','boss','${SEED_TIME}','${SEED_TIME}')`)).toThrow(/CHECK/);
    db.raw.exec('PRAGMA foreign_keys = ON;');
    expect(()=>db.raw.exec(`INSERT INTO truck_profiles (id,plate,group_id,created_at,updated_at) VALUES ('t9','Z9','missing','${SEED_TIME}','${SEED_TIME}')`)).toThrow(/FOREIGN KEY/);
  });
});
