/**
 * DEC-717. The sign-in of this laptop, locked by Windows to the person who is logged in to Windows. Copied to another
 * computer or user it cannot be opened, and reads as signed out. It is apart from the records, so no backup holds it.
 */
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

export type Lock={available():Promise<boolean>;lock(text:string):Promise<Buffer>;unlock(bytes:Buffer):Promise<string>};

const NAME='dromex.account.v1';

export function createSecretHost(directory:string,lock:Lock){
  mkdirSync(directory,{recursive:true});
  const file=join(directory,'account.locked'),fresh=`${file}.new`;
  const known=(name:string)=>{if(name!==NAME)throw new Error('Unknown request: that name is not kept.');};
  return{
    async read(name:string):Promise<string|null>{
      known(name);
      // Damaged, from another computer, or from another Windows user: signed out, never an error (section 28.4).
      try{return existsSync(file)&&await lock.available()?await lock.unlock(readFileSync(file)):null;}catch{return null;}
    },
    async write(name:string,text:string):Promise<void>{
      known(name);
      if(!await lock.available())throw new Error('Windows has no locked storage for this user.');
      const locked=await lock.lock(text);
      // The old one stays whole until the new one is completely written.
      try{writeFileSync(fresh,locked,{flush:true});renameSync(fresh,file);}catch(cause){rmSync(fresh,{force:true});throw cause;}
    },
  };
}
