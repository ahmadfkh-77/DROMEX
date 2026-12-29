import type {SQLiteDatabase} from 'expo-sqlite';

import {WAITING,WAITING_FOR} from '../../domain/waitingNumber';

export {isWaiting,WAITING,waitingNumber} from '../../domain/waitingNumber';

/** Whether numbers wait on this device. Never on one that does not share, and never on the server. */
export async function numbersWait(db:Pick<SQLiteDatabase,'getFirstAsync'>):Promise<boolean>{
  return(await db.getFirstAsync<{shares:number}>('SELECT 1 AS shares FROM sharing_state'))!==null;
}

/** Far above every real one, so that a batch that waits is the last of its day and never in the way of one that has its number. */
export const WAITING_FROM=1_000_000_000;
export async function waitingSequence(db:Pick<SQLiteDatabase,'getFirstAsync'>,table:'fuel_batches'|'bitumen_batches'|'stock_batches'):Promise<number>{
  const row=await db.getFirstAsync<{last:number|null}>(`SELECT MAX(sequence) AS last FROM ${table} WHERE sequence>=${WAITING_FROM}`);
  return Number(row?.last??WAITING_FROM)+1;
}

/** DEC-715. The number of a company load, or the text that stands for it while the load waits on this device. */
export const loadNumberSql=(load:string)=>`COALESCE(${load}.load_number,(SELECT '${WAITING}'||load_id FROM sharing_waited_loads WHERE load_id=${load}.id))`;

/** Where each number stands, by table. A company load waits with an empty number, because the app never lets one change. */
export const NUMBERED:Readonly<Record<string,readonly string[]>>={
  quarry_purchases:['purchase_number'],quick_text_documents:['document_number'],fuel_batches:['batch_number'],bitumen_batches:['batch_number'],
  stock_batches:['batch_number'],business_documents:['draft_number','document_number'],
};

/** Replaces every number that waits by what `numberOf` knows of it. One nobody knows yet stays as it is. */
export async function putNumbersIn(text:string,numberOf:(recordId:string)=>Promise<string|null>):Promise<string>{
  if(!text.includes(WAITING))return text;
  const numbers=new Map<string,string|null>();
  for(const [,id] of text.matchAll(WAITING_FOR))if(!numbers.has(id!))numbers.set(id!,await numberOf(id!));
  return text.replace(WAITING_FOR,(all,id:string)=>numbers.get(id)??all);
}
