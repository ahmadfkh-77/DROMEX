import {useEffect,useState} from 'react';
import Storage from 'expo-sqlite/kv-store';

/** DEC-562. "Include conversion" on a load's Receipt and Delivery Authorization: on until turned off, then the last choice. */
const KEY='dromex.receipt.include-conversion.v1';

export async function loadIncludeConversion():Promise<boolean>{
  try{return await Storage.getItem(KEY)!=='off';}catch{return true;}
}
export const saveIncludeConversion=(on:boolean)=>Storage.setItem(KEY,on?'on':'off').catch(()=>undefined);

/** The choice as a print or share must read it: what was just chosen, otherwise the stored value once it has arrived. */
export function createConversionChoice(){
  let chosen:boolean|null=null;
  const stored=loadIncludeConversion();
  return {
    current:():Promise<boolean>=>chosen===null?stored:Promise.resolve(chosen),
    choose(on:boolean){chosen=on;void saveIncludeConversion(on);},
  };
}

/** The switch's value (on until the stored one arrives), its setter, and the value to print or share with. */
export function useIncludeConversion():[boolean,(on:boolean)=>void,()=>Promise<boolean>]{
  const [choice]=useState(createConversionChoice);
  const [on,setOn]=useState(true);
  useEffect(()=>{let active=true;void choice.current().then(value=>{if(active)setOn(value);});return()=>{active=false;};},[choice]);
  return [on,(next:boolean)=>{choice.choose(next);setOn(next);},choice.current];
}
