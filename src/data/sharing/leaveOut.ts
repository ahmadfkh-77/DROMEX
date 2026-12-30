import type {Row,RowKey,SharedTable,TableRows,Value} from './rows';
import type {Tables} from './settle';
import {WAITING} from './waitingNumbers';

/**
 * Everything that only this device has goes to the server in one save when it begins to share, for example after an old
 * copy of the server was put back. A question is about one record in it. So only that one is left out, with what was
 * written because of it, and everything else still goes.
 */
export type RecordName=readonly [table:string,id:string];

/** What the app writes along with a change to a record, and which record that is. It means nothing without the change. */
const BECAUSE_OF:Readonly<Record<string,(row:Row)=>Value|undefined>>={
  load_versions:row=>row['load_id'],
  load_number_issues:row=>row['load_id'],
  contract_item_history:row=>loadIn(row)??row['contract_item_id'],
  contract_whole_target_history:row=>row['whole_target_id'],
  stock_rule_versions:row=>row['rule_id'],
  bitumen_use:row=>row['load_id'],
  stock_use:row=>row['load_id']??row['group_id'],
};
function loadIn(row:Row):string|undefined{
  try{const {loadId}=JSON.parse(String(row['details_json'])) as {loadId?:unknown};return typeof loadId==='string'?loadId:undefined;}catch{return undefined;}
}
/** A record is named by its ID, and in a list or a note by the ID in quotes. */
export const mentions=(row:Row,id:string)=>Object.values(row).some(value=>typeof value==='string'&&(value===id||value===`${WAITING}${id}`||(/^[[{]/.test(value)&&value.includes(`"${id}"`))));

/** The rows that stay. If the server does not have a record that is left out, nothing may speak of it any more. */
export async function withoutThese(tables:Tables,rows:readonly TableRows[],gone:readonly RecordName[],serverRow:(table:SharedTable,key:RowKey)=>Promise<Row|null>):Promise<TableRows[]>{
  const next=[...gone],seen=new Set<string>(),out=new Set<Row>();
  for(let one=next.pop();one;one=next.pop()){
    const [name,id]=one;
    if(seen.has(`${name} ${id}`))continue;
    seen.add(`${name} ${id}`);
    const stays=await serverRow(tables.get(name)!,[id])!==null;
    for(const each of rows){
      const record=tables.get(each.table)!.record;
      for(const row of [...(each.changed??[]),...(each.added??[])]){
        if(out.has(row))continue;
        const own=record?.table===name&&String(row[record.column])===id;
        if(!own&&BECAUSE_OF[each.table]?.(row)!==id&&(stays||!mentions(row,id)))continue;
        out.add(row);
        if(!own&&!stays&&record)next.push([record.table,String(row[record.column])]);
      }
    }
  }
  const left:TableRows[]=[];
  for(const each of rows){
    const table=tables.get(each.table)!,{record}=table,removed:RowKey[]=[];
    // A part that was taken away here from a record that is left out is still a part of it.
    for(const key of each.removed??[])if(!record||!seen.has(`${record.table} ${String((await serverRow(table,key))?.[record.column])}`))removed.push(key);
    const changed=each.changed?.filter(row=>!out.has(row)),added=each.added?.filter(row=>!out.has(row));
    if(removed.length||changed?.length||added?.length)left.push({table:each.table,...(removed.length&&{removed}),...(changed?.length&&{changed}),...(added?.length&&{added})});
  }
  return left;
}
