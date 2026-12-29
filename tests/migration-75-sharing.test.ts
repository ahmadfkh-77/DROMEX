import {afterEach,describe,expect,it} from 'vitest';

import {DATABASE_VERSION,migrateDatabase} from '../src/data/database/migrations';
import {DEVICE_TABLES,PART_OF,PHOTO_COLUMNS,SHARED_TABLES,isRecordTable} from '../src/data/sharing/sharedTables';
import {SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** Migration 75 (DEC-734). Only empty lists for sharing are added: no table that was there, no rule and no record is touched. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});
const NEW=['sharing_base','sharing_logos','sharing_notes','sharing_packets','sharing_photo_notes','sharing_photos','sharing_state','sharing_versions','sharing_waited_loads'];
const version=(db:SqliteTestDatabase)=>(db.raw.prepare('PRAGMA user_version').get() as {user_version:number}).user_version;
const tables=(db:SqliteTestDatabase)=>db.raw.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name").all().map(row=>(row as {name:string}).name);
const schema=(db:SqliteTestDatabase)=>db.raw.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all().filter(row=>!NEW.includes((row as {tbl_name:string}).tbl_name)).map(row=>({...row}));
const everything=(db:SqliteTestDatabase)=>Object.fromEntries(tables(db).filter(name=>!NEW.includes(name)).map(name=>[name,db.raw.prepare(`SELECT rowid AS place,* FROM "${name}" ORDER BY rowid`).all().map(row=>({...row}))]));

/** One row in every table, whatever its columns are: what is asked for is that nothing of it changes. */
function oneRowInEveryTable(db:SqliteTestDatabase){
  db.raw.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON');
  for(const name of tables(db)){
    const columns=db.raw.prepare(`PRAGMA table_info("${name}")`).all() as Array<{name:string;type:string}>;
    const value=(column:{name:string;type:string},at:number)=>column.type==='TEXT'?`made up ${name} ${column.name}`:column.type==='REAL'?0.1+at:at+900_000;
    db.raw.prepare(`INSERT INTO "${name}" (${columns.map(column=>`"${column.name}"`).join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(value));
  }
  db.raw.exec('PRAGMA ignore_check_constraints = OFF; PRAGMA foreign_keys = ON');
}

async function oldDatabase(){
  const db=await migratedDatabaseWithProject(databases);
  db.raw.exec(`${NEW.map(name=>`DROP TABLE ${name};`).join(' ')} PRAGMA user_version = 74;`);
  return db;
}

describe('migration 75',()=>{
  it('adds only empty lists to a database of version 74 and changes nothing else in it',async()=>{
    const db=await oldDatabase();
    oneRowInEveryTable(db);
    const before={schema:schema(db),everything:everything(db)};
    expect(Object.keys(before.everything).length).toBeGreaterThan(90);
    expect(Object.values(before.everything).every(rows=>rows.length>0)).toBe(true);
    await migrateDatabase(db as never);
    expect(version(db)).toBe(DATABASE_VERSION);
    expect({schema:schema(db),everything:everything(db)}).toEqual(before);
    for(const name of NEW)expect(db.raw.prepare(`SELECT COUNT(*) n FROM ${name}`).get()).toMatchObject({n:0});
    await migrateDatabase(db as never);
    expect({schema:schema(db),everything:everything(db)}).toEqual(before);
  });

  it('puts no rule on a table that was there: without sharing the app works as before',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    const rules=db.raw.prepare("SELECT name,tbl_name FROM sqlite_schema WHERE type='trigger' AND sql LIKE '%sharing%'").all();
    expect(rules).toEqual([]);
    expect(db.raw.prepare("SELECT COUNT(*) n FROM sqlite_temp_schema").get()).toMatchObject({n:0});
  });

  it('knows of every table whether it is shared or stays on the device',async()=>{
    const db=await migratedDatabaseWithProject(databases);
    expect([...SHARED_TABLES,...Object.keys(DEVICE_TABLES)].sort()).toEqual(tables(db));
    expect(new Set(SHARED_TABLES).size).toBe(SHARED_TABLES.length);
    for(const [table,part] of Object.entries(PART_OF)){
      expect(isRecordTable(part.table)).toBe(true);
      expect(db.raw.prepare(`PRAGMA table_info("${table}")`).all().map(row=>(row as {name:string}).name)).toContain(part.column);
    }
    for(const [table,column] of Object.entries(PHOTO_COLUMNS))expect(db.raw.prepare(`PRAGMA table_info("${table}")`).all().map(row=>(row as {name:string}).name)).toContain(column);
  });
});
