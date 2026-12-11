import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pbkdf2Sync} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {strToU8} from 'fflate';

import {decryptBackupBytes,encryptBackupBytes,type BackupStep} from '../src/services/backup/BackupCrypto';
import {pbkdf2Sha256} from '../src/services/backup/Pbkdf2Sha256';

const random=(size:number)=>Uint8Array.from({length:size},(_,index)=>(index*17+size)%256);
const native=(password:Uint8Array,salt:Uint8Array,iterations:number)=>new Uint8Array(pbkdf2Sync(password,salt,iterations,32,'sha256'));

describe('the faster password step gives exactly the same key (same strength, same file format)',()=>{
  it('matches Node crypto for short, exact-block, over-long and non-Latin passwords',async()=>{
    const passwords=['correct horse battery','a'.repeat(63),'b'.repeat(64),'c'.repeat(65),'d'.repeat(200),'كلمة سر طويلة جدا'];
    for(const text of passwords){
      for(const iterations of [1,2,3,1000]){
        const password=strToU8(text),salt=random(16);
        expect(await pbkdf2Sha256(password,salt,iterations)).toEqual(native(password,salt,iterations));
      }
    }
  });
  it('matches for every salt length around the SHA-256 block edges',async()=>{
    const password=strToU8('correct horse battery');
    for(let length=0;length<=130;length+=1)expect(await pbkdf2Sha256(password,random(length),2)).toEqual(native(password,random(length),2));
  });
  it('matches at the real 310,000 rounds',async()=>{
    const password=strToU8('correct horse battery'),salt=random(16);
    expect(await pbkdf2Sha256(password,salt,310_000)).toEqual(native(password,salt,310_000));
  },60_000);
  it('lets the screen update while it works, and reports progress up to 100%',async()=>{
    let timers=0;const seen:number[]=[];
    const timer=setInterval(()=>{timers+=1;},1);
    try{await pbkdf2Sha256(strToU8('correct horse battery'),random(16),310_000,fraction=>seen.push(fraction));}finally{clearInterval(timer);}
    expect(timers).toBeGreaterThan(0);
    expect(seen.at(-1)).toBe(1);
    expect([...seen].sort((a,b)=>a-b)).toEqual(seen);
  },60_000);
});

describe('backups made before the speed work',()=>{
  it('still open with their password',async()=>{
    const file=new Uint8Array(readFileSync(join(__dirname,'fixtures','backup-envelope-before-speedup.dromexbackup')));
    const plain=await decryptBackupBytes(file,'fixture-password-2026 كلمة');
    expect(new TextDecoder().decode(plain)).toBe('DROMEX backup written before the speed work');
    await expect(decryptBackupBytes(file,'fixture-password-2027 كلمة')).rejects.toThrow('incorrect');
  },60_000);
});

describe('progress of encrypt and decrypt',()=>{
  it('names each step in order',async()=>{
    const steps:BackupStep[]=[];
    const note=(step:BackupStep)=>{if(steps.at(-1)!==step)steps.push(step);};
    const encrypted=await encryptBackupBytes(strToU8('records'),'correct horse battery',{iterations:10_000,randomBytes:random,onProgress:note});
    expect(steps).toEqual(['password','encrypt']);
    steps.length=0;
    await decryptBackupBytes(encrypted,'correct horse battery',{onProgress:note});
    expect(steps).toEqual(['unlock','decrypt']);
  });
});
