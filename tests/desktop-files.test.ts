import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {afterEach,describe,expect,it} from 'vitest';

import {createFileHost} from '../desktop/src/host/files';

const folders:string[]=[];
afterEach(()=>{for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});
const folder=()=>{const value=mkdtempSync(join(tmpdir(),'dromex-desk-files-'));folders.push(value);return value;};

describe('laptop files',()=>{
  it('writes, reads, moves and deletes inside the app folder',()=>{
    const files=createFileHost(folder());
    const root=files.documentDirectory;
    expect(root.startsWith('file:///')).toBe(true);
    expect(root.endsWith('/')).toBe(true);
    files.makeDirectory(`${root}backups/`);
    files.writeBase64(`${root}backups/a.partial`,Buffer.from('abc').toString('base64'));
    files.move(`${root}backups/a.partial`,`${root}backups/a.bin`);
    expect(Buffer.from(files.readBytes(`${root}backups/a.bin`)).toString()).toBe('abc');
    expect(files.info(`${root}backups/a.bin`)).toMatchObject({exists:true,size:3,isDirectory:false});
    files.remove(`${root}backups/a.bin`,true);
    expect(files.info(`${root}backups/a.bin`).exists).toBe(false);
  });
  it('refuses any file outside the app folder',()=>{
    const files=createFileHost(folder());
    const secret=join(folder(),'secret.txt');writeFileSync(secret,'x');
    expect(()=>files.readBytes(pathToFileURL(secret).href)).toThrow('not allowed');
    expect(()=>files.readBytes(`${files.documentDirectory}..%2f..%2fsecret.txt`)).toThrow();
    expect(()=>files.readBytes(`${files.documentDirectory}../../secret.txt`)).toThrow('not allowed');
    expect(()=>files.writeBase64('file://server/share/a','')).toThrow();
  });
  it('allows a folder once the user has chosen it in the Windows window',()=>{
    const files=createFileHost(folder()),chosen=folder();
    const directory=files.grantFolder(chosen);
    const target=files.createFile(directory,'DROMEX-Backup.dromexbackup');
    files.writeBase64(target,Buffer.from('z').toString('base64'));
    expect(Buffer.from(files.readBytes(target)).toString()).toBe('z');
  });
  it('does not let a file name climb out of the chosen folder or replace a file',()=>{
    const files=createFileHost(folder()),chosen=folder();
    const directory=files.grantFolder(chosen);
    expect(()=>files.createFile(directory,'..\\x')).toThrow('file name');
    files.createFile(directory,'a.txt');
    const second=files.createFile(directory,'a.txt');
    expect(second.endsWith('a%20(2).txt')).toBe(true);
  });
  it('copies a chosen file into the app so the app can read it',()=>{
    const files=createFileHost(folder()),source=join(folder(),'my backup.dromexbackup');writeFileSync(source,'data');
    const copy=files.importFile(source);
    expect(copy.name).toBe('my backup.dromexbackup');
    expect(Buffer.from(files.readBytes(copy.uri)).toString()).toBe('data');
  });
});
