import type {SQLiteDatabase} from 'expo-sqlite';

import {WAITING,WAITING_FOR,WAITING_WORDS,waitingNumber,waitingWords} from '../../domain/waitingNumber';
import {numberOf} from './settle';
import {NUMBERED} from './waitingNumbers';

/**
 * DEC-715. The database as the app reads it. Where a number still has to come, the database holds the ID of the record
 * that waits, so the server can put the number in the right places. A page, receipt, PDF, Excel file or shared text reads
 * "Waiting for number (K7Q4M)" instead, always and everywhere, because all of them get their records from here.
 *
 * When such words are saved again, for example as part of an invoice, the ID takes their place, or the number if it came
 * in the meantime.
 */
export function spoken(db:SQLiteDatabase):SQLiteDatabase{
  /** Which record each reference that was read belongs to. */
  const records=new Map<string,string>();
  const inWords=(text:string)=>text.replace(WAITING_FOR,(_all,id:string)=>{const words=waitingWords(id);records.set(words,id);return words;});
  const read=<T>(row:T):T=>{
    if(row&&typeof row==='object')for(const name in row){
      const value=row[name];
      if(typeof value==='string'&&value.includes(WAITING))row[name]=inWords(value) as typeof value;
    }
    return row;
  };

  /** Words this app has not read since it opened, for example from an unfinished form of yesterday. */
  const readAgain=async()=>{
    const lists=Object.entries(NUMBERED).flatMap(([table,columns])=>columns.map(column=>`SELECT id FROM "${table}" WHERE "${column}"='${WAITING}'||id`));
    for(const {id} of await db.getAllAsync<{id:string}>([...lists,'SELECT load_id FROM sharing_waited_loads'].join(' UNION ')))records.set(waitingWords(id),id);
  };
  const written=async(value:unknown):Promise<unknown>=>{
    if(typeof value!=='string'||!value.includes(WORDS))return value;
    const found=[...new Set(value.match(WAITING_WORDS)??[])];
    if(found.some(words=>!records.has(words)))await readAgain();
    let text=value;
    for(const words of found){
      const id=records.get(words);
      // Somebody typed it, and it stands for nothing.
      if(id===undefined)continue;
      text=text.split(words).join(await numberOf(db,id)??waitingNumber(id));
    }
    return text;
  };
  const values=async(given:unknown[]):Promise<never[]>=>{
    const [first]=given;
    if(given.length===1&&first&&typeof first==='object'&&!(first instanceof Uint8Array)){
      if(Array.isArray(first))return[await Promise.all(first.map(written))] as never[];
      return[Object.fromEntries(await Promise.all(Object.entries(first).map(async([name,value])=>[name,await written(value)])))] as never[];
    }
    return await Promise.all(given.map(written)) as never[];
  };
  const speaks=(given:unknown[])=>given.some(value=>typeof value==='string'?value.includes(WORDS):!!value&&typeof value==='object'&&!(value instanceof Uint8Array)&&Object.values(value).some(each=>typeof each==='string'&&each.includes(WORDS)));

  const own={
    runAsync:async(sql:string,...given:never[])=>db.runAsync(sql,...(speaks(given)?await values(given):given)),
    getFirstAsync:async(sql:string,...given:never[])=>read(await db.getFirstAsync(sql,...(speaks(given)?await values(given):given))),
    getAllAsync:async(sql:string,...given:never[])=>{const rows=await db.getAllAsync(sql,...(speaks(given)?await values(given):given));for(const row of rows)read(row);return rows;},
  };
  return new Proxy(db,{get(target,name){
    if(name in own)return own[name as keyof typeof own];
    const value=Reflect.get(target,name) as unknown;
    return typeof value==='function'?value.bind(target):value;
  }});
}
const WORDS='Waiting for number (';
