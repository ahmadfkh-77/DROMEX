/**
 * The phone app's own backup code, running on the laptop's database, files and settings. Only the Windows windows
 * are stood in for.
 */
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,describe,expect,it,vi} from 'vitest';

vi.mock('react-native',()=>({Platform:{OS:'android'}}));
vi.mock('expo-sqlite',()=>import('../desktop/src/app/shims/expo-sqlite'));
vi.mock('expo-sqlite/kv-store',()=>import('../desktop/src/app/shims/kv-store'));
vi.mock('../src/services/backup/BackupFiles',()=>import('../desktop/src/app/shims/backup-files'));
vi.mock('expo-file-system/legacy',()=>import('../desktop/src/app/shims/file-system-legacy'));
vi.mock('expo-crypto',()=>import('../desktop/src/app/shims/crypto'));
vi.mock('expo-document-picker',()=>import('../desktop/src/app/shims/document-picker'));
vi.mock('expo-sharing',()=>import('../desktop/src/app/shims/sharing'));

import {setBridge} from '../desktop/src/app/bridge';
import {openDatabaseAsync} from '../desktop/src/app/shims/expo-sqlite';
import Storage from '../desktop/src/app/shims/kv-store';
import {createHost,type HostUi} from '../desktop/src/host/host';
import {migrateDatabase} from '../src/data/database/migrations';
import {SqliteBackupRepository} from '../src/data/repositories/SqliteBackupRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {notesOf,openNotes} from '../src/data/sharing/notes';

const PASSWORD='a long test password';
const folders:string[]=[];
const hosts:Array<{close():void}>=[];
afterEach(()=>{for(const host of hosts.splice(0))host.close();for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});
const folder=()=>{const value=mkdtempSync(join(tmpdir(),'dromex-desk-trip-'));folders.push(value);return value;};

/** One installed copy of the laptop program, with the answers its Windows windows would give. */
async function install(answers:{folder?:string|null;file?:string|null}={}){
  const ui:HostUi={
    pickFolder:async()=>answers.folder??null,pickFile:async()=>answers.file??null,saveAs:async()=>null,
    alert:async()=>0,renderPdf:async()=>new Uint8Array(),print:async()=>undefined,openPrinterSettings:async()=>undefined,
  };
  const host=createHost({dataDirectory:folder(),ui});hosts.push(host);
  // Copying both ways stands in for the trip between the screen and the program.
  const use=()=>setBridge({documentDirectory:host.documentDirectory,cacheDirectory:host.cacheDirectory,call:async(method,...args)=>structuredClone(await host.invoke(method,structuredClone(args)))});
  use();
  const db=await openDatabaseAsync('dromex.db');
  await migrateDatabase(db as never);
  return{db,use,repository:new SqliteBackupRepository(db as never)};
}

describe('a backup moves between two laptop installs with the phone’s own backup code',()=>{
  it('saves into the chosen folder and restores every record, setting and photo',async()=>{
    const out=folder();
    const first=await install({folder:out});
    const photos=`${(await import('../desktop/src/app/shims/file-system-legacy')).documentDirectory}project-media/`;
    const FileSystem=await import('../desktop/src/app/shims/file-system-legacy');
    await FileSystem.makeDirectoryAsync(photos,{intermediates:true});
    await FileSystem.writeAsStringAsync(`${photos}site.jpg`,Buffer.from('picture').toString('base64'),{encoding:'base64'});
    await first.db.execAsync(`INSERT INTO customers (id,customer_type,name,is_own_company,is_active,created_at,updated_at) VALUES ('c1','company','Road Co',0,1,'2026-09-01','2026-09-01')`);
    await first.db.runAsync(`INSERT INTO company_settings (id,company_name,logo_uri,updated_at) VALUES ('company','Co',?,'2026-09-01') ON CONFLICT(id) DO UPDATE SET logo_uri=excluded.logo_uri`,`${photos}site.jpg`);
    await Storage.setItem('dromex.test','kept');

    const saved=await first.repository.exportToSelectedFolder(PASSWORD);
    const files=readdirSync(out);
    expect(files).toHaveLength(1);
    expect(fileURLToPath(saved.destinationUri)).toBe(join(out,files[0]!));
    expect(readFileSync(join(out,files[0]!),'utf8').startsWith('{"magic":"DROMEX-ENCRYPTED-BACKUP"')).toBe(true);

    const second=await install({folder:folder(),file:join(out,files[0]!)});
    const source=await second.repository.selectBackup();
    const preview=await second.repository.inspectBackup(source!,PASSWORD);
    expect(preview.recordCounts.customers).toBe(1);
    expect(preview.mediaCount).toBe(1);
    const restored=await second.repository.restoreBackup(source!,PASSWORD,'another long password');
    expect(existsSync(fileURLToPath(restored.safetyBackupDestinationUri))).toBe(true);
    expect(await second.db.getFirstAsync('SELECT name FROM customers WHERE id=?','c1')).toEqual({name:'Road Co'});
    expect(await Storage.getItem('dromex.test')).toBe('kept');
    const logo=(await second.db.getFirstAsync<{logo_uri:string}>('SELECT logo_uri FROM company_settings'))!.logo_uri;
    expect(logo.startsWith((await import('../desktop/src/app/shims/file-system-legacy')).documentDirectory!)).toBe(true);
    expect(readFileSync(fileURLToPath(logo),'utf8')).toBe('picture');
  },60000);

  /** A program that shares, with one save that waits to be sent. */
  async function sharing(answers:{folder:string;file?:string}){
    const own=await install(answers),db=own.db as never;
    await own.db.execAsync(`INSERT INTO suppliers (id,name,is_active,created_at,updated_at) VALUES ('quarry','Quarry',1,'2026-09-01','2026-09-01');
      INSERT INTO sharing_state (id,device,code,marker,must_compare,joined_at) VALUES ('this_device','7','K7M2','1/i1',0,'2026-09-01')`);
    let ids=0;
    await openNotes(db,{newId:()=>`packet-${ids+=1}`,quiet:0});
    await new SqliteQuarryRepository(db).updateSupplier('quarry',{name:'Quarry One'} as never);
    await notesOf(db)!.alone(async()=>{});
    expect(await own.db.getAllAsync('SELECT id,state FROM sharing_packets')).toEqual([{id:'packet-1',state:'waiting'}]);
    return own;
  }
  const TABLES=['sharing_state','sharing_notes','sharing_base','sharing_packets','sharing_versions','sharing_logos','sharing_photos','sharing_photo_notes'];

  it('ends the sharing of this device, because an old file knows nothing of what happened on the server since (DEC-734)',async()=>{
    const out=folder(),first=await sharing({folder:out});
    await first.db.execAsync("UPDATE device_state SET next_quarry_sequence=4");
    await first.repository.exportToSelectedFolder(PASSWORD);
    const second=await sharing({folder:folder(),file:join(out,readdirSync(out)[0]!)});
    const triggers="SELECT count(*) AS n FROM sqlite_temp_schema WHERE type='trigger'";
    expect(await second.db.getFirstAsync(triggers)).not.toEqual({n:0});
    await second.repository.restoreBackup((await second.repository.selectBackup())!,PASSWORD,'another long password');
    expect(notesOf(second.db as never)).toBeNull();
    for(const table of TABLES)expect(await second.db.getAllAsync(`SELECT * FROM ${table}`)).toEqual([]);
    expect(await second.db.getFirstAsync(triggers)).toEqual({n:0});
    await new SqliteQuarryRepository(second.db as never).updateSupplier('quarry',{name:'Quarry Two'} as never);
    for(const table of TABLES)expect(await second.db.getAllAsync(`SELECT * FROM ${table}`)).toEqual([]);
    expect(await second.db.getFirstAsync('SELECT name FROM suppliers')).toEqual({name:'Quarry Two'});
  },60000);

  it('goes on sharing when the restore did not work and everything was put back',async()=>{
    const out=folder(),first=await sharing({folder:out});
    await first.repository.exportToSelectedFolder(PASSWORD);
    const second=await sharing({folder:folder(),file:join(out,readdirSync(out)[0]!)});
    const source=(await second.repository.selectBackup())!,failing=vi.spyOn(Storage,'multiRemove').mockRejectedValueOnce(new Error('disk'));
    await Storage.setItem('dromex.test','kept');
    await expect(second.repository.restoreBackup(source,PASSWORD,'another long password')).rejects.toThrow('disk');
    failing.mockRestore();
    expect(await second.db.getAllAsync('SELECT id FROM sharing_packets')).toEqual([{id:'packet-1'}]);
    expect(await second.db.getAllAsync('SELECT code FROM sharing_state')).toEqual([{code:'K7M2'}]);
    await new SqliteQuarryRepository(second.db as never).updateSupplier('quarry',{name:'Quarry Two'} as never);
    await notesOf(second.db as never)!.alone(async()=>{});
    expect(await second.db.getAllAsync('SELECT id FROM sharing_packets')).toEqual([{id:'packet-1'},{id:'packet-2'}]);
  },60000);

  it('changes nothing when no folder is chosen',async()=>{
    const only=await install({folder:null});
    await expect(only.repository.exportToSelectedFolder(PASSWORD)).rejects.toThrow('No backup folder was selected');
  },60000);
});
