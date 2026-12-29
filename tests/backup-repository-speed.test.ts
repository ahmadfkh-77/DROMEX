import {beforeEach,describe,expect,it,vi} from 'vitest';
import {strToU8,zipSync} from 'fflate';

/** The files the app can see, and what was written to the folder the owner picked. */
const files=new Map<string,Uint8Array>();
const base64Writes=vi.fn();
const directWrites=new Map<string,Uint8Array>();
let directWriteFails=false;
/** Bytes silently missing from the end of a write: what a nearly full phone can do. */
let shortBy={local:0,folder:0};
const replaced=vi.fn();
const deleted:string[]=[];
let copies=0;

vi.mock('react-native',()=>({Platform:{OS:'android'}}));
vi.mock('expo-crypto',()=>({randomUUID:()=>'backup-id',getRandomBytes:(size:number)=>Uint8Array.from({length:size},(_,i)=>i+1)}));
vi.mock('expo-document-picker',()=>({getDocumentAsync:async()=>({canceled:true,assets:[]})}));
vi.mock('expo-sharing',()=>({isAvailableAsync:async()=>true,shareAsync:async()=>undefined}));
vi.mock('expo-sqlite/kv-store',()=>({default:{getAllKeys:async()=>[],multiGet:async()=>[],multiRemove:async()=>undefined,multiSet:async()=>undefined}}));
const emptyDatabase={getFirstAsync:async(sql:string)=>sql.includes('integrity')?{integrity_check:'ok'}:sql.includes('sharing_state')?null:{user_version:9999,count:0},withTransactionAsync:async(work:()=>Promise<void>)=>work(),getAllAsync:async()=>[],runAsync:async()=>undefined,execAsync:async()=>undefined,closeAsync:async()=>undefined,serializeAsync:async()=>header()};
vi.mock('expo-sqlite',()=>({deserializeDatabaseAsync:async()=>emptyDatabase,backupDatabaseAsync:replaced}));
vi.mock('../src/data/database/migrations',()=>({DATABASE_VERSION:1,migrateDatabase:async()=>undefined}));
vi.mock('expo-file-system/legacy',()=>({
  documentDirectory:'file:///app/',EncodingType:{Base64:'base64'},
  makeDirectoryAsync:async()=>undefined,deleteAsync:async()=>undefined,
  moveAsync:async({from,to}:{from:string;to:string})=>{files.set(to,files.get(from)!);},
  // What Android really does for a folder chosen with the system picker: it cannot copy a file into it.
  copyAsync:async()=>{copies+=1;throw new Error('Unsupported scheme');},
  readAsStringAsync:async()=>'',
  writeAsStringAsync:async()=>{throw new Error('No space left on device');},
  StorageAccessFramework:{requestDirectoryPermissionsAsync:async()=>({granted:true,directoryUri:'content://folder'}),createFileAsync:async(_:string,name:string)=>`content://folder/${name}`,writeAsStringAsync:base64Writes,deleteAsync:async(uri:string)=>{deleted.push(uri);directWrites.delete(uri);}},
}));
vi.mock('expo-file-system',()=>({File:class{
  constructor(private readonly uri:string){}
  async bytes(){const value=files.get(this.uri);if(!value)throw new Error('missing');return value;}
  create(){if(this.uri.startsWith('content:'))throw new Error('create does not work with SAF Uris');}
  write(bytes:Uint8Array){if(this.uri.startsWith('content:')){if(directWriteFails)throw new Error('write refused');directWrites.set(this.uri,bytes.slice(0,bytes.length-shortBy.folder));return;}files.set(this.uri,bytes.slice(0,bytes.length-shortBy.local));}
  get size(){return(this.uri.startsWith('content:')?directWrites:files).get(this.uri)?.length??null;}
}}));

const crypto=await import('../src/services/backup/BackupCrypto');
const {SqliteBackupRepository}=await import('../src/data/repositories/SqliteBackupRepository');
const {BACKUP_ARCHIVE_FORMAT}=await import('../src/services/backup/BackupArchive');

function header(){const bytes=new Uint8Array(100);bytes.set(strToU8('SQLite format 3'));return bytes;}
const PASSWORD='correct horse battery',SAFETY='another long password';
async function storedBackup(uri='file:///cache/old.dromexbackup'){
  const manifest={format:BACKUP_ARCHIVE_FORMAT,formatVersion:1,backupId:'b1',createdAt:'2026-12-01T10:00:00.000Z',appVersion:'0.7.0',databaseVersion:1,recordCounts:{},preferenceCount:0,media:[]};
  const plain=zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'database.sqlite':header(),'preferences.json':strToU8('[]')});
  files.set(uri,await crypto.encryptBackupBytes(plain,PASSWORD,{iterations:10_000,randomBytes:size=>new Uint8Array(size)}));
  return{uri,name:'old.dromexbackup'};
}
const repository=()=>new SqliteBackupRepository(emptyDatabase as never);

describe('saving to the chosen Android folder',()=>{
  beforeEach(()=>{files.clear();directWrites.clear();base64Writes.mockClear();directWriteFails=false;copies=0;});
  it('writes the bytes straight into the file, without turning the backup into one giant text first',async()=>{
    const result=await repository().exportToSelectedFolder(PASSWORD);
    expect(directWrites.get(result.destinationUri)).toEqual(files.get(result.localUri));
    expect(base64Writes).not.toHaveBeenCalled();
    expect(copies).toBe(0);
  },60_000);
  it('still falls back to the old text route if the direct write is refused',async()=>{
    directWriteFails=true;
    await repository().exportToSelectedFolder(PASSWORD);
    expect(base64Writes).toHaveBeenCalledOnce();
  },60_000);
});

describe('a safety copy that did not fully reach the disk stops the restore',()=>{
  beforeEach(()=>{files.clear();directWrites.clear();deleted.length=0;replaced.mockClear();directWriteFails=false;shortBy={local:0,folder:0};});
  const attempt=async(break_:()=>void)=>{const source=await storedBackup(),repo=repository();await repo.inspectBackup(source,PASSWORD);break_();return repo.restoreBackup(source,PASSWORD,SAFETY);};
  it('refuses a cut-short copy inside the app, and replaces nothing',async()=>{
    await expect(attempt(()=>{shortBy.local=7;})).rejects.toThrow();
    expect(replaced).not.toHaveBeenCalled();
    expect(directWrites.size).toBe(0);
  },60_000);
  it('refuses a cut-short copy in the chosen folder, removes it, and replaces nothing',async()=>{
    await expect(attempt(()=>{shortBy.folder=7;})).rejects.toThrow('not saved completely');
    expect(replaced).not.toHaveBeenCalled();
    expect(deleted).toHaveLength(1);
  },60_000);
  it('removes the half-made file when neither way of writing works',async()=>{
    base64Writes.mockImplementationOnce(async()=>{throw new Error('out of memory');});
    await expect(attempt(()=>{directWriteFails=true;})).rejects.toThrow('out of memory');
    expect(replaced).not.toHaveBeenCalled();
    expect(deleted).toHaveLength(1);
  },60_000);
});

describe('restore after Unlock & Preview does not repeat the slow work',()=>{
  beforeEach(()=>{files.clear();directWrites.clear();directWriteFails=false;vi.restoreAllMocks();});
  const passwordSteps=(steps:string[])=>steps.filter((step,index)=>(step==='password'||step==='unlock')&&steps[index-1]!==step).length;
  const recorder=()=>{const steps:string[]=[];return{steps,note:(progress:{step:string})=>{steps.push(progress.step);}};};

  it('runs the password step once for the safety copy only, and still makes that copy',async()=>{
    const source=await storedBackup(),repo=repository();
    await repo.inspectBackup(source,PASSWORD);
    const{steps,note}=recorder();
    const result=await repo.restoreBackup(source,PASSWORD,SAFETY,note);
    expect(passwordSteps(steps)).toBe(1);
    expect(steps).not.toContain('decrypt');
    expect(directWrites.get(result.safetyBackupDestinationUri)?.length).toBeGreaterThan(0);
  },60_000);
  it('opens the file again for a different password, so a wrong one is still refused',async()=>{
    const source=await storedBackup(),repo=repository();
    await repo.inspectBackup(source,PASSWORD);
    await expect(repo.restoreBackup(source,'a wrong password here',SAFETY)).rejects.toThrow('incorrect');
    expect(directWrites.size).toBe(0);
  },60_000);
  it('forgets the opened backup when asked, and after a restore',async()=>{
    const source=await storedBackup(),repo=repository();
    await repo.inspectBackup(source,PASSWORD);repo.forgetCheckedBackup();
    const first=recorder();await repo.restoreBackup(source,PASSWORD,SAFETY,first.note);
    expect(passwordSteps(first.steps)).toBe(2);
    const second=recorder();await repo.restoreBackup(source,PASSWORD,SAFETY,second.note);
    expect(passwordSteps(second.steps)).toBe(2);
  },60_000);
});
