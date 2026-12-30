import {thingOf,type RecordRow} from '../../domain/sharing';
import {isNumberGivenAgain,numberGivenAgain,TRANSACTION_NUMBER} from '../../domain/oldNumber';
import type {Raw,Row,SharedTable,TableRows,Value} from './rows';
import {isWaiting,NUMBERED,WAITING_FROM,waitingNumber} from './waitingNumbers';

/**
 * OQ-216. Two different records with one number, because an old copy of the server was put back: the one that is on the
 * server keeps it, and the one from this device waits for a new number, like something that was entered just now.
 */

const numberColumns=(table:string):readonly string[]=>table==='loads'?['load_number']:NUMBERED[table]??[];
/** Whether the rule that stands in the way is about the number of a record. */
export const isNumberRule=(table:string,rule:readonly string[])=>rule.some(column=>numberColumns(table).includes(column)||(column==='sequence'&&NUMBERED[table]!==undefined));
/** What a person calls the record by. */
export const numberIn=(table:string,row:Row):string|null=>numberColumns(table).map(column=>row[column]).filter(value=>typeof value==='string').at(-1)??null;

type Entry=Record<string,unknown>&{reason?:string;at?:string;correctedAt?:string};
const HISTORY:Readonly<Record<string,{column:string;entry:(row:Row,old:string,now:string,at:string,reason:string)=>Entry}>>={
  loads:{column:'correction_history_json',entry:(_row,originalValue,newValue,correctedAt,reason)=>({correctedAt,correctedBy:'DROMEX',reason,changes:[{field:'Load number',originalValue,newValue}]})},
  quarry_purchases:{column:'correction_history_json',entry:(_row,originalValue,newValue,correctedAt,reason)=>({correctedAt,correctedBy:'DROMEX',reason,changes:[{field:'Load number',originalValue,newValue}]})},
  fuel_batches:{column:'correction_history_json',entry:(_row,originalValue,newValue,correctedAt,reason)=>({correctedAt,kind:'correction',reason,changes:[{field:'Batch number',originalValue,newValue}]})},
  bitumen_batches:{column:'correction_history_json',entry:(_row,before,after,at,reason)=>({at,reason,changes:[{field:'Batch number',before,after}]})},
  stock_batches:{column:'correction_history_json',entry:(_row,before,after,at,reason)=>({at,reason,changes:[{field:'Batch number',before,after}]})},
  // Its history names the number of each step.
  business_documents:{column:'status_history_json',entry:(row,_old,documentNumber,at,reason)=>({status:row['status'],at,reason,documentNumber})},
};
const entriesOf=(value:Value|undefined):Entry[]=>{try{const found:unknown=JSON.parse(String(value??'[]'));return Array.isArray(found)?found as Entry[]:[];}catch{return[];}};
const timeOf=(entry:Entry)=>entry.correctedAt??entry.at??'';

/**
 * A number that is on the server never changes again. So a device that knows the record by another one takes it over, and
 * the line in the history that says what it was called before.
 */
export function withNumbersOf(table:string,row:Row,server:Row):Row{
  const other=[...numberColumns(table),...(table==='loads'?['transaction_number']:[])].filter(column=>typeof row[column]==='string'&&!isWaiting(row[column])&&typeof server[column]==='string'&&row[column]!==server[column]);
  if(!other.length)return row;
  const history=HISTORY[table]?.column,own=history===undefined?[]:entriesOf(row[history]);
  if(history!==undefined)for(const entry of entriesOf(server[history]).filter(isNumberGivenAgain)){
    if(own.some(each=>JSON.stringify(each)===JSON.stringify(entry)))continue;
    const later=own.findIndex(each=>timeOf(each)>timeOf(entry));
    own.splice(later<0?own.length:later,0,entry);
  }
  const taken=[...other,...(table==='loads'?other.includes('load_number')?SERIES:[]:row['sequence']!==undefined?['sequence']:[])];
  return{...row,...Object.fromEntries(taken.map(column=>[column,server[column]!])),...(history!==undefined&&own.length&&{[history]:JSON.stringify(own)})};
}
const SERIES=['load_number_series_id','load_number_series_name'];

/**
 * "It is another load": what becomes of a save that has the record in it, and of the later ones. `server` is the record
 * as it is there already, when the same question was answered on another device.
 */
export async function numberAgain(raw:Raw,table:SharedTable,row:Row,server:Row|null,all:readonly TableRows[][],now:string):Promise<(rows:readonly TableRows[])=>TableRows[]>{
  const name=table.name,id=String(row['id']),waiting=waitingNumber(id),old=new Map<string,string>();
  for(const column of numberColumns(name)){
    const value=row[column];
    if(typeof value==='string'&&!isWaiting(value)&&await raw.getFirstAsync(`SELECT 1 AS yes FROM "${name}" WHERE "${column}"=? AND id<>?`,value,id))old.set(column,value);
  }
  const reason=numberGivenAgain(thingOf(name,row as RecordRow)),entry=!old.has('draft_number')||old.size>1?HISTORY[name]?.entry(row,[...old.values()].at(-1)??'',waiting,now,reason):undefined;
  const sequence=row['sequence']===undefined?null:1+Math.max(WAITING_FROM,Number((await raw.getFirstAsync<{last:number|null}>(`SELECT MAX(sequence) AS last FROM "${name}"`))?.last??0),
    ...all.flat().filter(each=>each.table===name).flatMap(each=>[...(each.added??[]),...(each.changed??[])]).map(each=>Number(each['sequence'])));
  // The app never lets the number of a load change once it is there, so a load waits without one.
  if(name==='loads'&&!server)await raw.runAsync('INSERT OR IGNORE INTO sharing_waited_loads (load_id) VALUES (?)',id);

  const own=(one:Row):Row=>{
    if(String(one['id'])!==id)return one;
    if(server)return withNumbersOf(name,one,server);
    const columns=[...old].filter(([column,number])=>one[column]===number).map(([column])=>column);
    if(!columns.length)return one;
    const history=HISTORY[name]?.column;
    return{...one,
      ...(name==='loads'?{load_number:null,load_number_series_id:null,load_number_series_name:null}:Object.fromEntries(columns.map(column=>[column,waiting]))),
      ...(sequence!==null&&{sequence}),...(entry&&history!==undefined&&{[history]:JSON.stringify([...entriesOf(one[history]),entry])})};
  };
  const speaking=(one:Row,where:string):Row=>{const change=SPEAKS_OF_IT[where];return change?change(one,id,old,row,waiting):one;};
  return rows=>rows.map((each):TableRows=>{
    const change=(one:Row)=>each.table===name?own(one):speaking(one,each.table);
    // Which number a load got is written by whoever gives it.
    const added=each.added?.filter(one=>!(each.table==='load_number_issues'&&one['load_id']===id)).map(change);
    return{table:each.table,...(each.removed?.length&&{removed:each.removed}),...(each.changed?.length&&{changed:each.changed.map(change)}),...(added?.length&&{added})};
  }).filter(each=>each.removed??each.changed??each.added);
}

/**
 * The transaction number of a load is made by the app alone: the day, the code of the device and a running number. The
 * website always has the same code, so after an old copy of the server was put back it gives the same ones again. These
 * are two loads, whatever is in them, so nobody has to be asked: the one from this device gets one with its own code.
 * Null: none of them was given twice.
 */
export async function transactionsAgain(raw:Raw,rows:readonly TableRows[],isTaken:(number:string,id:string)=>Promise<boolean>,now:string):Promise<((rows:readonly TableRows[])=>TableRows[])|null>{
  const given=new Map<string,{old:string;now:string}>();
  for(const row of rows.find(each=>each.table==='loads')?.added??[]){
    const id=String(row['id']),old=String(row['transaction_number']);
    if(!await isTaken(old,id))continue;
    const own=(await raw.getFirstAsync<{code:string;next:number}>("SELECT device_code AS code,next_load_sequence AS next FROM device_state WHERE id='local'"))!;
    await raw.runAsync("UPDATE device_state SET next_load_sequence=? WHERE id='local'",own.next+1);
    given.set(id,{old,now:`${old.split('-')[0]}-${own.code}-${String(own.next).padStart(5,'0')}`});
  }
  if(!given.size)return null;
  const own=(row:Row):Row=>{
    const change=given.get(String(row['id']));
    if(!change||row['transaction_number']!==change.old)return row;
    const entry:Entry={correctedAt:now,correctedBy:'DROMEX',reason:numberGivenAgain('load'),changes:[{field:TRANSACTION_NUMBER,originalValue:change.old,newValue:change.now}]};
    return{...row,transaction_number:change.now,correction_history_json:JSON.stringify([...entriesOf(row['correction_history_json']),entry])};
  };
  // While a load waits for its number, its use of bitumen is written with this one.
  const use=(row:Row):Row=>{const change=given.get(String(row['load_id']));return change&&row['load_number']===change.old?{...row,load_number:change.now}:row;};
  return all=>all.map((each):TableRows=>{
    const change=each.table==='loads'?own:each.table==='bitumen_use'?use:null;
    return change?{...each,...(each.changed&&{changed:each.changed.map(change)}),...(each.added&&{added:each.added.map(change)})}:each;
  });
}

/**
 * Where the app itself writes the number of a load next to its ID. An invoice that was issued and the saved originals of
 * a corrected load are not here: they stay as they were given away.
 */
const SPEAKS_OF_IT:Readonly<Record<string,(one:Row,id:string,old:ReadonlyMap<string,string>,load:Row,waiting:string)=>Row>>={
  contract_item_history:(one,id,old,_load,waiting)=>{
    const details=JSON.parse(String(one['details_json']??'{}')) as {loadId?:unknown;reference?:unknown};
    return details.loadId===id&&[...old.values()].includes(String(details.reference))?{...one,details_json:JSON.stringify({...details,reference:waiting})}:one;
  },
  // Both are written without a number while a load waits for one.
  bitumen_use:(one,id,old,load)=>one['load_id']===id&&one['load_number']===old.get('load_number')?{...one,load_number:load['transaction_number']??null}:one,
  stock_use:(one,id,old)=>one['load_id']===id&&one['load_number']===old.get('load_number')?{...one,load_number:null}:one,
};
