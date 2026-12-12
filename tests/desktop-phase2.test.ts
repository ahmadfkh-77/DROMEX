/** Phase 2: laptop wording, the warning before an older restore, and the network printer address. */
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

import {setBridge} from '../desktop/src/app/bridge';
import {findLoss,lossWarning} from '../desktop/src/app/older-backup';
import {networkPrinterAddress} from '../desktop/src/printer-address';
import {createHost} from '../desktop/src/host/host';
import {laptopScreens,reword} from '../desktop/src/app/laptop-screens.mjs';

vi.mock('expo-sqlite',()=>import('../desktop/src/app/shims/expo-sqlite'));

describe('the phone screens as the laptop shows them',()=>{
  const read=(file:string)=>readFileSync(resolve(file),'utf8');
  it('still finds every piece of phone text it replaces',()=>{
    for(const file of Object.keys(laptopScreens))expect(()=>reword(read(file),file)).not.toThrow();
  });
  it('stops the build when a phone screen changed and a piece is gone',()=>{
    expect(()=>reword('something else','src/ui/screens/BackupRestoreScreen.tsx')).toThrow('no longer contains');
  });
  it('speaks of the laptop, not the phone',()=>{
    const backup=reword(read('src/ui/screens/BackupRestoreScreen.tsx'),'src/ui/screens/BackupRestoreScreen.tsx');
    for(const words of['Replace all data on this laptop?','Choose Folder & Back Up','any folder, a USB stick, or your Drive folder'])expect(backup).toContain(words);
    expect(backup).not.toContain('Replace all data on this phone?');
    const printer=reword(read('src/ui/screens/BluetoothPrinterScreen.tsx'),'src/ui/screens/BluetoothPrinterScreen.tsx');
    expect(printer).toContain('title="Receipt printer"');
    expect(printer).toContain('<LaptopNetworkPrinter');
    expect(printer).not.toContain('Samsung');
  });
});

describe('a network printer typed in by hand',()=>{
  it('becomes the address the program prints to',()=>{
    expect(networkPrinterAddress(' 192.168.1.50 ','9100')).toBe('lan:192.168.1.50:9100');
    expect(networkPrinterAddress('10.0.0.7','')).toBe('lan:10.0.0.7:9100');
  });
  it('is refused unless it is a printer on the local network',()=>{
    for(const[ip,port]of[['8.8.8.8','9100'],['printer.local','9100'],['192.168.1.050','9100'],['192.168.1.50','70000'],['192.168.1.50','abc'],['','9100']])expect(()=>networkPrinterAddress(ip!,port!)).toThrow();
  });
});

// One laptop program for the database tests below.
const folder=mkdtempSync(join(tmpdir(),'dromex-desk-loss-'));
let host:ReturnType<typeof createHost>;
beforeAll(()=>{
  host=createHost({dataDirectory:folder,ui:{} as never,printerSystem:{} as never});
  setBridge({documentDirectory:host.documentDirectory,cacheDirectory:host.cacheDirectory,call:async(method,...args)=>host.invoke(method,args) as never});
});
afterAll(async()=>{vi.useRealTimers();await host.close();rmSync(folder,{recursive:true,force:true});});

describe('restoring a backup that is older than the laptop',()=>{
  /** A database created and filled at a given moment, as a phone or laptop would. */
  async function made(name:string,at:string){
    const{openDatabaseAsync}=await import('../desktop/src/app/shims/expo-sqlite');
    const{migrateDatabase}=await import('../src/data/database/migrations');
    vi.useFakeTimers({toFake:['Date'],now:new Date(at)});
    const db=await openDatabaseAsync(name);await migrateDatabase(db as never);
    vi.useRealTimers();
    return db as never as Parameters<typeof findLoss>[0]&{runAsync(sql:string,...params:unknown[]):Promise<unknown>};
  }
  const addCustomer=(db:Awaited<ReturnType<typeof made>>,id:string,name:string,at:string)=>db.runAsync('INSERT INTO customers (id,customer_type,name,created_at,updated_at) VALUES (?,\'company\',?,?,?)',id,name,at,at);

  it('says nothing is lost when the laptop only holds the starting rows, though it was set up later',async()=>{
    const backup=await made('backup-a.db','2026-01-01T08:00:00.000Z'),laptop=await made('laptop-a.db','2026-03-01T08:00:00.000Z');
    expect(await findLoss(laptop,backup)).toBeNull();
  });
  it('counts records the backup does not have, and records changed since',async()=>{
    const backup=await made('backup-b.db','2026-01-01T08:00:00.000Z'),laptop=await made('laptop-b.db','2026-01-01T08:00:00.000Z');
    await addCustomer(backup,'c1','Ali','2026-01-02T08:00:00.000Z');
    await addCustomer(laptop,'c1','Ali','2026-01-02T08:00:00.000Z');
    await laptop.runAsync("UPDATE customers SET name='Ali Hassan',updated_at='2026-02-05T09:00:00.000Z' WHERE id='c1'");
    await addCustomer(laptop,'c2','Sami','2026-02-06T10:00:00.000Z');
    expect(await findLoss(laptop,backup)).toEqual({records:2,drafts:0,
      laptop:{newest:'2026-02-06T10:00:00.000Z',loads:0},backup:{newest:'2026-01-02T08:00:00.000Z',loads:0}});
  });
  it('says nothing is lost when the backup is the newer one',async()=>{
    const backup=await made('backup-c.db','2026-01-01T08:00:00.000Z'),laptop=await made('laptop-c.db','2026-01-01T08:00:00.000Z');
    await addCustomer(laptop,'c1','Ali','2026-01-02T08:00:00.000Z');
    await addCustomer(backup,'c1','Ali Hassan','2026-01-02T08:00:00.000Z');
    await backup.runAsync("UPDATE customers SET updated_at='2026-02-01T08:00:00.000Z' WHERE id='c1'");
    await addCustomer(backup,'c2','Sami','2026-02-02T08:00:00.000Z');
    expect(await findLoss(laptop,backup)).toBeNull();
  });
});

describe('changes that leave no date behind, and unfinished work',()=>{
  const open=async(name:string)=>{const{openDatabaseAsync}=await import('../desktop/src/app/shims/expo-sqlite');const{migrateDatabase}=await import('../src/data/database/migrations');const db=await openDatabaseAsync(name);await migrateDatabase(db as never);return db as never as Parameters<typeof findLoss>[0]&{runAsync(sql:string,...params:unknown[]):Promise<unknown>};};
  const customer="INSERT INTO customers (id,customer_type,name,created_at,updated_at) VALUES ('c1','company','Ali','2026-01-02T08:00:00.000Z','2026-01-03T08:00:00.000Z')";
  const pair=async(letter:string)=>{const laptop=await open('l-'+letter+'.db'),backup=await open('b-'+letter+'.db');await laptop.runAsync(customer);await backup.runAsync(customer);return{laptop,backup};};

  it('counts a change that did not move the record\'s date',async()=>{
    const{laptop,backup}=await pair('d');
    await laptop.runAsync("UPDATE customers SET name='Ali Hassan' WHERE id='c1'");
    expect((await findLoss(laptop,backup))?.records).toBe(1);
  });
  it('counts rows in a table that has no id column, and ignores number counters',async()=>{
    const{laptop,backup}=await pair('e');
    await laptop.runAsync('CREATE TABLE keyed (item TEXT PRIMARY KEY, value TEXT)');await backup.runAsync('CREATE TABLE keyed (item TEXT PRIMARY KEY, value TEXT)');
    await laptop.runAsync('CREATE TABLE some_counters (day TEXT PRIMARY KEY, last INTEGER)');await backup.runAsync('CREATE TABLE some_counters (day TEXT PRIMARY KEY, last INTEGER)');
    await laptop.runAsync("INSERT INTO some_counters VALUES ('a',5)");await backup.runAsync("INSERT INTO some_counters VALUES ('a',7)");
    expect(await findLoss(laptop,backup)).toBeNull();
    await laptop.runAsync("INSERT INTO keyed VALUES ('x','rule')");
    expect((await findLoss(laptop,backup))?.records).toBe(1);
  });
  it('does not blame the laptop for a starting row the owner only changed on the phone',async()=>{
    const{laptop,backup}=await pair('f');
    await backup.runAsync("UPDATE measurement_units SET name=name||' renamed',updated_at='2099-01-05T08:00:00.000Z'");
    expect(await findLoss(laptop,backup)).toBeNull();
  });
  it('does not count forms that were only opened',async()=>{
    const{laptop,backup}=await pair('h');
    const opened:[string,string][]=[
      ['dromex.draft.fuel.v2',JSON.stringify({tab:'delivery',delivery:{recordDate:'2026-12-11',litres:'',notes:''},fill:{litres:''}})],
      ['dromex.draft.daily-report.p1.v1',JSON.stringify({projectId:'p1',workDate:'2026-12-11',workDescription:'',workers:[]})],
      ['dromex.draft.quarry.v1',JSON.stringify({projectId:'p1',supplierId:'',notes:''})],
    ];
    await laptop.runAsync("INSERT INTO load_drafts (id,payload_json,updated_at) VALUES ('current',?,'2026-12-11T08:00:00.000Z')",JSON.stringify({destinationAddress:'',itemId:'',driverId:'',truckId:'',driverName:'',truckPlate:'',quantityMethod:'weighbridge',requestedQuantityKg:'',emptyWeightKg:'',fullWeightKg:'',conversionId:'',directQuantity:'',directUnitId:'',unitPriceUsd:'',notes:'',driverSignaturePaths:[]}));
    expect(await findLoss(laptop,backup,{laptop:opened,backup:[]})).toBeNull();
  });
  it('counts unfinished drafts that the backup does not hold',async()=>{
    const{laptop,backup}=await pair('g');
    const draft=(key:string,payload:object):[string,string]=>[key,JSON.stringify(payload)];
    const same=draft('dromex.draft.quick-text.v1',{message:'Closed on Sunday'}),mine=draft('dromex.draft.daily-report.p1.v1',{workDescription:'Paving'}),fuel=draft('dromex.draft.fuel.v2',{tab:'fill',fill:{litres:'40'}});
    expect(await findLoss(laptop,backup,{laptop:[same,['dromex.dashboard.visibility.v1','x']],backup:[same]})).toBeNull();
    expect(await findLoss(laptop,backup,{laptop:[same,mine,fuel],backup:[same]})).toMatchObject({records:0,drafts:2});
  });
});

describe('the words of the warning',()=>{
  const side=(newest:string,loads:number)=>({newest,loads});
  it('says the backup is older, with both dates and counts',()=>{
    const warning=lossWarning({records:3,drafts:2,laptop:side('2026-02-06T10:00:00.000Z',14),backup:side('2026-01-02T08:00:00.000Z',1)});
    expect(warning.title).toBe('This backup is OLDER than your records');
    for(const words of['14 loads.','1 load.',new Date('2026-02-06T10:00:00.000Z').toLocaleString(),new Date('2026-01-02T08:00:00.000Z').toLocaleString(),'erase 3 newer records and 2 unfinished drafts'])expect(warning.message).toContain(words);
  });
  it('does not call a newer backup older when only the laptop has some records of its own',()=>{
    expect(lossWarning({records:1,drafts:0,laptop:side('2026-01-02T08:00:00.000Z',2),backup:side('2026-02-06T10:00:00.000Z',9)}).title).toBe('This restore will erase records on this laptop');
  });
});
