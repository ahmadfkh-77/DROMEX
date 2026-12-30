import type {BitumenPreferenceStore} from '../repositories/BitumenRepository';
import {addPacket,raiseVersions,toSend,type NotedVersion} from './notes';
import {withNumbersOf} from './numberAgain';
import {putInOrder} from './questions';
import {keyOf,keyText,quoted,type Raw,type RecordVersion,type Row,type SharedTable,type TableRows,type Value} from './rows';
import {replaceAll,settle,type Tables} from './settle';
import {ADDED_ONLY,isAsTheAppMadeIt,LOGO_COLUMNS,MAY_BE_REMOVED,NEVER_SENT} from './sharedTables';
import {NUMBERED,putNumbersIn,WAITING,waitingNumber} from './waitingNumbers';

/**
 * DEC-734. Before a device shares, each of its records is laid next to the one on the server. A person then decides:
 * send what only this device has, or take everything from the server. Nothing is replaced before that.
 */

/** Everything the server has. A logo is the path of the file on this device. */
export type OnServer={rows:readonly TableRows[];records:readonly RecordVersion[]};
export type RecordPlace='here'|'server'|'different';
export type DifferentRecord={table:string;id:string;where:RecordPlace};
export type Comparison={
  same:number;here:number;server:number;different:number;
  /** Which ones, for the person to look at. */
  records:DifferentRecord[];
  /** What this device has besides, and the versions the server has of those records. */
  own:{rows:TableRows[];records:NotedVersion[]};
};

/** Counted by whoever has the number, so a difference says nothing. */
const COUNTED_THERE:Readonly<Record<string,readonly string[]>>={stock_items:['next_number']};
/** A cancelled fill of bitumen can never change, says the table itself. What the server has is what everybody gets. */
const IS_FINAL:Readonly<Record<string,(other:Row)=>boolean>>={bitumen_fills:other=>other['status']==='Cancelled'};
/** Between devices a picture goes by its fingerprint: two files can be the same picture. */
export type SamePicture=(one:Value,other:Value)=>boolean;

export async function compare(raw:Raw,tables:Tables,server:OnServer,samePicture:SamePicture):Promise<Comparison>{
  const there=new Map<string,Row[]>();
  for(const {table,added=[]} of server.rows)there.set(table,[...(there.get(table)??[]),...added]);
  const versions=new Map(server.records.map(([table,id,version])=>[`${table} ${id}`,version]));
  const numbers=new Map<string,string>();
  for(const [name,[column]] of Object.entries(NUMBERED))for(const row of there.get(name)??[])if(row[column!]!==null)numbers.set(String(row['id']),String(row[column!]));
  const numberOf=async(id:string)=>numbers.get(id)??null;

  const found=new Map<string,DifferentRecord&{head:boolean}>(),all=new Set<string>(),rows:TableRows[]=[];
  for(const table of tables.values()){
    if(NEVER_SENT.has(table.name))continue;
    const own=await raw.getAllAsync<Row>(`SELECT ${quoted(table.columns)} FROM "${table.name}" ORDER BY rowid`),theirs=there.get(table.name)??[];
    const nameIn=(row:Row)=>table.counted?JSON.stringify(table.columns.filter(column=>!table.keys.includes(column)).map(column=>row[column])):keyText(keyOf(table,row));
    // The same thing can have happened twice at the same moment, so each one is counted.
    const left=new Map<string,Row[]>();
    for(const row of theirs)left.set(nameIn(row),[...(left.get(nameIn(row))??[]),row]);
    const removed:Value[][]=[],changed:Row[]=[],added:Row[]=[];
    const note=(row:Row,where:RecordPlace)=>{
      if(!table.record)return;
      const id=String(row[table.record.column]),name=`${table.record.table} ${id}`,head=table.record.table===table.name,before=found.get(name);
      // Whether the record itself is there decides; a part of it only makes it different.
      if(head)found.set(name,{table:table.record.table,id,where,head});
      else if(!before)found.set(name,{table:table.record.table,id,where:'different',head:false});
    };
    for(const row of own){
      if(table.record&&table.record.table===table.name)all.add(`${table.name} ${String(row[table.record.column])}`);
      const other=left.get(nameIn(row))?.shift();
      if(!other){added.push(row);note(row,'here');continue;}
      if(isAsTheAppMadeIt(table.name,row)||await isSame(table,row,other,numberOf,samePicture))continue;
      if(ADDED_ONLY.has(table.name))continue;
      // The app never changes it again, so there is only one answer.
      if(IS_FINAL[table.name]?.(other)){note(row,'different');continue;}
      changed.push(await keepNumbers(table,row,other,numberOf));note(row,'different');
    }
    for(const row of [...left.values()].flat()){
      if(table.record&&table.record.table===table.name)all.add(`${table.name} ${String(row[table.record.column])}`);
      note(row,'server');
      // A row of a record that this device has too, and without that row.
      if(table.record&&table.record.table!==table.name&&MAY_BE_REMOVED.has(table.name))removed.push(keyOf(table,row));
    }
    if(removed.length||changed.length||added.length)rows.push({table:table.name,...(removed.length&&{removed}),...(changed.length&&{changed}),...(added.length&&{added})});
  }

  // The parts of a record that is only on the server stay there with it.
  const mine=(table:SharedTable,row:Row|undefined)=>{const each=row&&table.record?found.get(`${table.record.table} ${String(row[table.record.column])}`):undefined;return each!==undefined&&each.where!=='server';};
  const own=toSend(rows).map((each):TableRows=>{
    const table=tables.get(each.table)!;
    if(!each.removed||!table.record)return each;
    const gone=new Map((there.get(each.table)??[]).map(row=>[keyText(keyOf(table,row)),row]));
    const removed=each.removed.filter(key=>mine(table,gone.get(keyText(key))));
    const {removed:_,...rest}=each;
    return removed.length?{...rest,removed}:rest;
  }).filter(each=>each.removed||each.changed||each.added);
  const records=[...found.values()].map(({table,id,where}):DifferentRecord=>({table,id,where}));
  const count=(where:RecordPlace)=>records.filter(record=>record.where===where).length;
  return{
    same:all.size-records.filter(record=>all.has(`${record.table} ${record.id}`)).length,here:count('here'),server:count('server'),different:count('different'),records,
    own:{rows:own,records:touched(tables,own,there).map(([table,id]):NotedVersion=>[table,id,versions.get(`${table} ${id}`)??null])},
  };
}

function touched(tables:Tables,rows:readonly TableRows[],there:ReadonlyMap<string,Row[]>):Array<[string,string]>{
  const found=new Map<string,[string,string]>();
  for(const {table:name,removed=[],changed=[],added=[]} of rows){
    const table=tables.get(name)!;if(!table.record)continue;
    const gone=removed.length?(there.get(name)??[]).filter(row=>removed.some(key=>keyText(key)===keyText(keyOf(table,row)))):[];
    for(const row of [...gone,...changed,...added]){const id=String(row[table.record.column]);found.set(`${table.record.table} ${id}`,[table.record.table,id]);}
  }
  return[...found.values()];
}

type NumberOf=(id:string)=>Promise<string|null>;
/** A number that waits here and was given there is no difference. */
async function keepNumbers(table:SharedTable,row:Row,other:Row,numberOf:NumberOf):Promise<Row>{
  let kept=withNumbersOf(table.name,row,other);
  if(table.name==='loads'&&row['load_number']===null&&other['load_number']!==null)kept={...kept,load_number:other['load_number']!,load_number_series_id:other['load_number_series_id']!,load_number_series_name:other['load_number_series_name']!};
  if(row['sequence']!==undefined&&row['batch_number']===waitingNumber(String(row['id'])))kept={...kept,sequence:other['sequence']!};
  for(const [column,value] of Object.entries(kept))if(typeof value==='string'&&value.includes(WAITING))kept={...kept,[column]:await putNumbersIn(value,numberOf)};
  return kept;
}

async function isSame(table:SharedTable,row:Row,other:Row,numberOf:NumberOf,samePicture:SamePicture):Promise<boolean>{
  const mine=await keepNumbers(table,row,other,numberOf);
  return table.columns.every(column=>
    mine[column]===other[column]||(table.counted&&table.keys.includes(column))||(COUNTED_THERE[table.name]?.includes(column)??false)
    ||((LOGO_COLUMNS[table.name]?.includes(column)??false)&&samePicture(mine[column]!,other[column]!)));
}

export type Start={
  how:'send'|'take';
  server:OnServer;
  samePicture:SamePicture;
  device:string;code:string;marker:string;
  packet:{id:string;madeAt:string;timeZone:string};
  preferences?:BitumenPreferenceStore;
};

/** From here on this device shares: it has the records of the server, and on top of them, if the person chose so, its own. */
export async function startSharing(raw:Raw,tables:Tables,{how,server,samePicture,device,code,marker,packet,preferences}:Start):Promise<void>{
  const {own}=how==='send'?await compare(raw,tables,server,samePicture):{own:{rows:[] as TableRows[],records:[]}};
  await raw.execAsync('DELETE FROM sharing_state; DELETE FROM sharing_notes; DELETE FROM sharing_base; DELETE FROM sharing_packets; DELETE FROM sharing_versions');
  await raw.runAsync('INSERT INTO sharing_state (id,device,code,marker,must_compare,joined_at) VALUES (?,?,?,?,0,?)','this_device',device,code,marker,packet.madeAt);
  await replaceAll(raw,tables,server.rows);
  await raiseVersions(raw,server.records);
  await useCode(raw,code,own.rows);
  // The server can be an older one than before, so what it does not speak of goes to it once more.
  await raw.runAsync('DELETE FROM sharing_logos WHERE uri NOT IN (SELECT value FROM json_each(?))',JSON.stringify(logosIn(server.rows)));
  if(own.rows.length){
    await addPacket(raw,{...packet,...own});
    // The saved originals of a load are numbered on from the ones on the server.
    await putInOrder(raw,tables);
  }
  await settle(raw,tables,{incoming:[],marker:null,preferences});
}

const logosIn=(rows:readonly TableRows[])=>[...new Set(rows.flatMap(({table,added=[]})=>(LOGO_COLUMNS[table]??[]).flatMap(column=>added.map(row=>row[column]))).filter(uri=>typeof uri==='string'))];

/** The code stands in the transaction number of every load made here, so that two devices never make the same one. */
export async function useCode(raw:Raw,code:string,waiting:readonly TableRows[]=[]):Promise<void>{
  const used=await raw.getAllAsync<{number:string}>("SELECT transaction_number AS number FROM loads WHERE transaction_number LIKE '%-'||?||'-%'",code);
  // The own loads are put back in place after this. Some can have the code already.
  const own=waiting.filter(each=>each.table==='loads').flatMap(each=>[...(each.added??[]),...(each.changed??[])]).map(row=>String(row['transaction_number'])).filter(number=>number.includes(`-${code}-`));
  const last=Math.max(0,...[...used.map(({number})=>number),...own].map(number=>Number(/-(\d+)$/.exec(number)?.[1]??0)));
  await raw.runAsync('UPDATE device_state SET device_code=?,next_load_sequence=?',code,last+1);
}

