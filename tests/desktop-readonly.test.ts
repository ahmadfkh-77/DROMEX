import {chmodSync,existsSync,mkdirSync,mkdtempSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {createFileHost} from '../desktop/src/host/files';

const folder=()=>mkdtempSync(join(tmpdir(),'dromex-ro-'));
const writable=(path:string)=>(statSync(path).mode&0o200)!==0;

describe('read-only files must not stop the laptop program',()=>{
  it('starts and clears the working folder even when a leftover copy is read-only',()=>{
    const data=folder(),picked=join(data,'working','picked');
    mkdirSync(picked,{recursive:true});
    const leftover=join(picked,'DROMEX-Backup.dromexbackup');
    writeFileSync(leftover,'x');chmodSync(leftover,0o444);
    expect(()=>createFileHost(data)).not.toThrow();
    expect(existsSync(leftover)).toBe(false);
  });
  it('keeps its own working copy of a read-only file writable, and leaves the original alone',()=>{
    const data=folder(),outside=folder(),source=join(outside,'phone.dromexbackup');
    writeFileSync(source,'x');chmodSync(source,0o444);
    const host=createFileHost(data);
    const{uri}=host.importFile(source);
    expect(writable(host.pathOf(uri))).toBe(true);
    expect(writable(source)).toBe(false);
  });
});
