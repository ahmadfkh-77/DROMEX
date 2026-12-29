import {useEffect,useState} from 'react';

import {useArrivedAfterSharing} from '../sharedReport';
import {useShares} from '../sharing';
import {Feedback} from './AppPrimitives';

/** DEC-734. Under a report that was given away before another device sent its records of that day. Nothing is sent by itself. */
export function ArrivedAfterSharing({report,read,again}:{report:string;/** Everything the report is made of now. */read:()=>Promise<unknown>;/** Reads again when this changes. */again:string}){
  const shares=useShares(),[madeOf,setMadeOf]=useState<unknown>(null);
  // The reading is new on every drawing of the page; only `again` says that there is something new.
  useEffect(()=>{if(!shares)return;let active=true;read().then(found=>{if(active)setMadeOf(found);}).catch(()=>{});return()=>{active=false;};},[report,again,shares]);
  const text=useArrivedAfterSharing(report,madeOf);
  return text?<Feedback kind="warning">{text}</Feedback>:null;
}
