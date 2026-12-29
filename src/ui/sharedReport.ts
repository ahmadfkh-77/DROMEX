import Storage from 'expo-sqlite/kv-store';
import {useEffect,useState} from 'react';

import {arrivedAfter,arrivedText,readSharedReport,recordIdsOf} from '../domain/sharedReport';
import {useShares} from './sharing';

const keyOf=(report:string)=>`dromex.shared-report.${report}`;

/** Called with everything the report was made of, when it was given away. */
export async function rememberSharedReport(report:string,madeOf:unknown):Promise<void>{
  // The report itself was made; only the reminder would be missing.
  await Storage.setItem(keyOf(report),JSON.stringify({at:new Date().toISOString(),ids:[...recordIdsOf(madeOf)]})).catch(()=>{});
}

/** "2 records arrived after you shared this", or null. `madeOf` is what the page shows now; null while it is read. */
export function useArrivedAfterSharing(report:string,madeOf:unknown):string|null{
  const shares=useShares(),[text,setText]=useState<string|null>(null);
  useEffect(()=>{
    if(!shares||madeOf===null||madeOf===undefined){setText(null);return;}
    let active=true;
    Storage.getItem(keyOf(report)).then(stored=>{
      const count=arrivedAfter(readSharedReport(stored),recordIdsOf(madeOf));
      if(active)setText(count?arrivedText(count):null);
    }).catch(()=>{});
    return()=>{active=false;};
  },[report,madeOf,shares]);
  return text;
}
