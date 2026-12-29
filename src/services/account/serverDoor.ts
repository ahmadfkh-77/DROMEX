import {Platform} from 'react-native';

import type {DeviceWord} from '../../domain/account';
import type {Post} from './AccountSession';

/** How this device reaches the one server, and what it is called. The Windows program has its own version of this file. */
export const devicePlatform:'android'|'windows'='android';
export const deviceWord:DeviceWord='phone';

const LONGEST_MS=60_000;
const LONGEST_WITH_RECORDS_MS=180_000;

export function createPost(address:string):Post{
  return async(path,body,credential)=>{
    const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),credential===undefined?LONGEST_MS:LONGEST_WITH_RECORDS_MS);
    try{
      const response=await fetch(address+path,{method:'POST',headers:{accept:'application/json','content-type':'application/json',...(credential!==undefined&&{authorization:`Device ${credential}`})},body:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',signal:stop.signal});
      const text=await response.text();
      let read:unknown=null;try{read=JSON.parse(text);}catch{/* Not from this server; the caller sees an answer without content. */}
      return{kind:'answer',status:response.status,body:read};
    }catch{return{kind:stop.signal.aborted?'silent':'unreachable'};}
    finally{clearTimeout(timer);}
  };
}

/** For example "Samsung SM-S911B". The person may change it. */
export function suggestedDeviceName():string{
  const{Brand='',Model=''}=Platform.constants as{Brand?:string;Model?:string};
  const name=Model.toLowerCase().startsWith(Brand.toLowerCase())?Model:`${Brand} ${Model}`;
  return name.trim().replace(/^./,first=>first.toUpperCase()).slice(0,60)||'Phone';
}
