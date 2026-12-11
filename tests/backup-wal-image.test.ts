import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';

vi.mock('expo-file-system',()=>({File:class{}}));
vi.mock('expo-file-system/legacy',()=>({documentDirectory:'file:///test/'}));

import {createBackupArchive,decodeBackupArchive,openableImage} from '../src/services/backup/BackupArchive';
import {BACKUP_COUNT_TABLES} from '../src/domain/backup';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {DatabaseSync,backup}=require('node:sqlite') as typeof import('node:sqlite');

const folders:string[]=[];
const open:Array<{close():void}>=[];
afterEach(()=>{for(const database of open.splice(0))database.close();for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});

/** A database kept the way the phone keeps it: in WAL mode, on disk. */
function phoneDatabase(rows:number){
  const folder=mkdtempSync(join(tmpdir(),'dromex-wal-'));folders.push(folder);
  const path=join(folder,'dromex.db'),db=new DatabaseSync(path);open.push(db);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA user_version = 71; CREATE TABLE notes (value INTEGER)');
  for(let row=0;row<rows;row+=1)db.exec(`INSERT INTO notes VALUES (${row})`);
  return{db,path};
}
const count=(db:InstanceType<typeof DatabaseSync>)=>(db.prepare('SELECT COUNT(*) c FROM notes').get() as {c:number}).c;
function reopen(image:Uint8Array){const memory=new DatabaseSync(':memory:');open.push(memory);memory.deserialize(image);return memory;}

describe('a backup made on the phone can be opened again',()=>{
  it('shows the fault: the phone database image as it is cannot be reopened',()=>{
    const{db}=phoneDatabase(3);const image=db.serialize();
    expect([image[18],image[19]]).toEqual([2,2]);
    expect(()=>reopen(image).prepare('PRAGMA integrity_check').get()).toThrow('unable to open database file');
  });
  it('opens an image saved by an earlier build, with every record, without altering the original bytes',()=>{
    const{db}=phoneDatabase(3);const image=db.serialize();
    expect(count(reopen(openableImage(image)))).toBe(3);
    expect(image[18]).toBe(2);
  });
  it('leaves an image that already opens exactly as it is',()=>{
    const memory=new DatabaseSync(':memory:');open.push(memory);memory.exec('CREATE TABLE notes (value INTEGER)');
    const image=memory.serialize();expect(openableImage(image)).toBe(image);
  });
  it('writes new backups so that builds without this fix can open them too',async()=>{
    const{db}=phoneDatabase(5);
    for(const table of BACKUP_COUNT_TABLES)db.exec(`CREATE TABLE ${table} (id TEXT)`);
    const adapter={execAsync:async(sql:string)=>{db.exec(sql);},getFirstAsync:async(sql:string)=>db.prepare(sql).get(),getAllAsync:async()=>[],serializeAsync:async()=>db.serialize()};
    const archive=await createBackupArchive(adapter as never,[],'backup-wal','2026-12-11T10:00:00.000Z');
    expect(count(reopen(decodeBackupArchive(archive.bytes).databaseBytes))).toBe(5);
  });
  it('restores into the phone database and goes back to WAL mode',async()=>{
    const source=phoneDatabase(7),target=phoneDatabase(1);
    const memory=reopen(openableImage(source.db.serialize()));
    await backup(memory,target.path);
    target.db.exec('PRAGMA journal_mode = WAL');
    expect(count(target.db)).toBe(7);
    expect(target.db.prepare('PRAGMA journal_mode').get()).toEqual({journal_mode:'wal'});
  });
});
