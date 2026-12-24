/** Faults found in review of Phase 1, each shown failing before it was fixed. */
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,parse} from 'node:path';
import {pathToFileURL} from 'node:url';
import {afterEach,describe,expect,it} from 'vitest';

import {setBridge} from '../desktop/src/app/bridge';
import * as BackupFiles from '../desktop/src/app/shims/backup-files';
import {createFileHost,isOnThisComputer} from '../desktop/src/host/files';

const folders:string[]=[];
afterEach(()=>{for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});
const folder=()=>{const value=mkdtempSync(join(tmpdir(),'dromex-desk-fix-'));folders.push(value);return value;};

describe('a large backup is written as bytes, never as one huge text',()=>{
  const calls:Array<[string,unknown[]]>=[];
  const connect=(reply:(method:string)=>unknown)=>{calls.length=0;setBridge({documentDirectory:'file:///x/',cacheDirectory:'file:///y/',call:async(method,...args)=>{calls.push([method,args]);return reply(method);}});};
  const bytes=new Uint8Array([1,2,3]);

  it('saves the working copy with one raw write',async()=>{
    connect(()=>undefined);
    await BackupFiles.writeBytes('file:///x/a.partial',bytes);
    expect(calls).toEqual([['fs.writeBytes',['file:///x/a.partial',bytes]]]);
  });
  it('saves into the chosen folder the same way, and removes a half written file',async()=>{
    connect(method=>method==='fs.createFile'?'file:///z/b':method==='fs.readBytes'?bytes:undefined);
    expect(await BackupFiles.saveToSafDirectory('file:///z/','b','file:///x/a')).toBe('file:///z/b');
    expect(calls.map(([method])=>method)).toEqual(['fs.createFile','fs.readBytes','fs.writeBytes']);
    connect(method=>{if(method==='fs.writeBytes')throw new Error('disk full');return method==='fs.createFile'?'file:///z/b':bytes;});
    await expect(BackupFiles.saveToSafDirectory('file:///z/','b','file:///x/a')).rejects.toThrow('disk full');
    expect(calls.at(-1)).toEqual(['fs.remove',['file:///z/b',true]]);
  });
  it('writes the bytes to disk',()=>{
    const files=createFileHost(folder());
    files.writeBytes(`${files.documentDirectory}a.bin`,bytes);
    expect([...files.readBytes(`${files.documentDirectory}a.bin`)]).toEqual([1,2,3]);
  });
});

describe('folders',()=>{
  it('accepts a whole drive, such as a USB stick, as the chosen folder',()=>{
    const files=createFileHost(folder()),drive=parse(tmpdir()).root;
    files.grantFolder(drive);
    expect(files.pathOf(pathToFileURL(join(drive,'DROMEX.dromexbackup')).href)).toBe(join(drive,'DROMEX.dromexbackup'));
  });
  it('says plainly that a network folder cannot be used',()=>{
    expect(()=>createFileHost(folder()).grantFolder('\\\\server\\share')).toThrow('network folder');
  });
});

describe('nothing is loaded from another computer',()=>{
  it('allows only files on this one and pictures in memory',()=>{
    for(const url of['file:///C:/a.png','data:image/png;base64,AA','blob:file:///1','devtools://devtools/x'])expect(isOnThisComputer(url)).toBe(true);
    for(const url of['file://server/share/a.png','https://example.com/','http://127.0.0.1/','ws://x/','not an address'])expect(isOnThisComputer(url)).toBe(false);
  });
});

describe('private copies left by a crash',()=>{
  it('leaves the program engine\'s own Cache folder alone',()=>{
    const data=folder();mkdirSync(join(data,'Cache'),{recursive:true});writeFileSync(join(data,'Cache','index'),'engine');
    createFileHost(data);
    expect(existsSync(join(data,'Cache','index'))).toBe(true);
  });
  it('are cleared when the program starts',()=>{
    const data=folder(),cache=join(data,'working');
    mkdirSync(join(cache,'picked'),{recursive:true});
    for(const name of['page-1-1.html','print-2-1.pdf',join('picked','old.dromexbackup')])writeFileSync(join(cache,name),'private');
    createFileHost(data);
    for(const name of['page-1-1.html','print-2-1.pdf','picked'])expect(existsSync(join(cache,name))).toBe(false);
  });
});
