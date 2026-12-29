import {recalculateDieselBatches} from '../repositories/dieselBatches';
import type {BitumenPreferenceStore} from '../repositories/BitumenRepository';
import {SqliteBitumenRepository} from '../repositories/SqliteBitumenRepository';
import {SqliteStockRepository} from '../repositories/SqliteStockRepository';
import {raiseVersions,takeNotes,type NotedVersion} from './notes';
import {insertImage,insideOf,keyOf,keysAre,keySql,keyText,parts,placeInImage,quoted,type Raw,type RecordVersion,type Row,type RowKey,type SharedTable,type TableRows,type Value} from './rows';
import {NUMBERED,putNumbersIn,waitingNumber} from './waitingNumbers';

/**
 * DEC-734. Puts what the server handed out in place, so that this device is always the server's records with its own
 * unanswered saves on top:
 *
 * 1. the rows this device changed go back to how they are on the server;
 * 2. what was saved elsewhere, and what became of the own saves, is put in;
 * 3. the saves the server has not answered yet are done again on top of that.
 *
 * So nothing of the server can be missed, and nothing that was made here disappears while it waits.
 */

export type Tables=ReadonlyMap<string,SharedTable>;
/** The rows do not fit the tables of this version of the app. */
export class OtherVersion extends Error{}
/** What came does not fit together with what is here. Nothing was changed. */
export class NotInStep extends Error{}

/**
 * How a row is going to be: gone, as it was, or with these values. It keeps its place among the others, or it comes
 * `last` because it is new.
 */
type Final={key:RowKey;place:number|'its own'|'last'}&({as:'gone'}|{as:'before';image:string}|{as:'row';row:Row});
type Finals=Map<string,Map<string,Final>>;

const finalsOf=(finals:Finals,table:string)=>{let own=finals.get(table);if(!own)finals.set(table,own=new Map());return own;};

function checked(table:SharedTable|undefined,row:Row,name:string):Row{
  if(!table)throw new OtherVersion(name);
  const own=Object.keys(row);
  if(own.length!==table.columns.length||!table.columns.every(column=>Object.hasOwn(row,column)))throw new OtherVersion(name);
  return row;
}

/** Adds the rows of a save to what is already going to be. The last one counts. */
export function addRows(tables:Tables,finals:Finals,rows:readonly TableRows[]):void{
  for(const {table:name,removed=[],changed=[],added=[]} of rows){
    const table=tables.get(name);if(!table)throw new OtherVersion(name);
    const own=finalsOf(finals,name);
    const set=(key:RowKey,final:{as:'gone'}|{as:'row';row:Row})=>{
      const text=keyText(key),before=own.get(text);
      if(before?.as==='gone')own.delete(text);
      own.set(text,{key,place:final.as==='gone'?'last':before?.place??'its own',...final});
    };
    for(const key of removed)set(key,{as:'gone'});
    for(const row of [...changed,...added])set(keyOf(table,checked(table,row,name)),{as:'row',row});
  }
}

/** The app's own rules that say "this never changes" also count for putting rows in place, so they step aside for that long. */
async function withoutRules<T>(raw:Raw,names:Iterable<string>,work:()=>Promise<T>):Promise<T>{
  const list=[...names];
  const rules=list.length?await raw.getAllAsync<{name:string;sql:string}>(`SELECT name,sql FROM main.sqlite_schema WHERE type='trigger' AND tbl_name IN (${list.map(()=>'?').join(',')})`,...list):[];
  for(const {name} of rules)await raw.execAsync(`DROP TRIGGER main."${name}"`);
  const result=await work();
  for(const {sql} of rules)await raw.execAsync(sql);
  return result;
}

/** Makes the rows what they are going to be. A list of photos is never part of that: it stays with its record. */
async function put(raw:Raw,tables:Tables,finals:Finals):Promise<void>{
  for(const [name,own] of finals){
    const table=tables.get(name)!,all=[...own.values()];
    for(const some of parts(all)){
      const where=keysAre(table,some.map(final=>final.key));
      for(const {key,place} of await raw.getAllAsync<{key:string;place:number}>(`SELECT ${keySql(table)} AS key, rowid AS place FROM "${name}" WHERE ${where.sql}`,...where.values)){
        const final=own.get(key);
        if(final?.as==='row'&&final.place==='its own')final.place=place;
      }
      if(table.photos){
        await raw.runAsync(`DELETE FROM sharing_photos WHERE table_name=? AND row_key IN (SELECT ${keySql(table)} FROM "${name}" WHERE ${where.sql})`,name,...where.values);
        await raw.runAsync(`INSERT INTO sharing_photos (table_name,row_key,photos_json) SELECT ?,${keySql(table)},"${table.photos}" FROM "${name}" WHERE ${where.sql} AND "${table.photos}"<>'[]'`,name,...where.values);
      }
      // All of them first: something only one row may have can move from one to another.
      await raw.runAsync(`DELETE FROM "${name}" WHERE ${where.sql}`,...where.values);
    }
  }
  for(const [name,own] of finals){
    const table=tables.get(name)!,all=[...own.values()];
    const last:Row[]=[];
    for(const final of all){
      if(final.as==='before')await raw.execAsync(insertImage(table,final.image));
      else if(final.as==='row'&&typeof final.place==='number')await insertRows(raw,table,[final.row],final.place);
      else if(final.as==='row')last.push(final.row);
    }
    await insertRows(raw,table,last);
    if(table.photos){
      for(const some of parts(all)){
        const where=keysAre(table,some.map(final=>final.key));
        await raw.runAsync(`UPDATE "${name}" SET "${table.photos}"=(SELECT photos_json FROM sharing_photos p WHERE p.table_name=? AND p.row_key=${keySql(table,`"${name}".`)})
          WHERE ${where.sql} AND EXISTS (SELECT 1 FROM sharing_photos p WHERE p.table_name=? AND p.row_key=${keySql(table,`"${name}".`)})`,name,...where.values,name);
      }
    }
  }
}

/** SQLite takes many values at once, but every phone at least this many. */
const VALUES_AT_ONCE=900;
export async function insertRows(raw:Raw,table:SharedTable,rows:readonly Row[],place:number|null=null):Promise<void>{
  const withPlace=place!==null&&table.placed;
  const columns=table.columns,each=`(${[...(withPlace?['?']:[]),...columns.map(()=>'?')].join(',')})`;
  for(const some of parts(rows,Math.max(1,Math.floor(VALUES_AT_ONCE/columns.length))))
    await raw.runAsync(`INSERT INTO "${table.name}" (${withPlace?'rowid, ':''}${quoted(columns)}) VALUES ${some.map(()=>each).join(',')}`,...some.flatMap(row=>[...(withPlace?[place]:[]),...columns.map(column=>row[column]??null)] as Value[]));
}

type Pending={place:number;id:string;rows_json:string;state:'waiting'|'saved'|'refused';revision:number|null;is_hidden:number};
/** SQLite: "a rule of a table does not allow this". Everything else is a mistake that must not be passed over. */
const NOT_ALLOWED=/constraint/i;

export type Settle={
  /** What was saved after the last time, in its order. */
  incoming:ReadonlyArray<{rows:readonly TableRows[];records:readonly RecordVersion[]}>;
  /** Up to where this device has everything then. Null: nothing new came. */
  marker:string|null;
  /** The switches of this device that the app's own counting looks at. */
  preferences?:BitumenPreferenceStore;
};

export const revisionOf=(marker:string)=>Number(marker.split('/')[0]);

export async function settle(raw:Raw,tables:Tables,{incoming,marker,preferences}:Settle):Promise<void>{
  const finals:Finals=new Map();
  for(const {table_name,row_key,row_before} of await raw.getAllAsync<{table_name:string;row_key:string;row_before:string|null}>('SELECT table_name,row_key,row_before FROM sharing_base ORDER BY rowid')){
    const table=tables.get(table_name)!,key=JSON.parse(row_key) as RowKey;
    finalsOf(finals,table_name).set(row_key,row_before===null?{key,place:'last',as:'gone'}:{key,place:placeInImage(table,row_before)??'last',as:'before',image:row_before});
  }
  for(const {rows} of incoming)addRows(tables,finals,rows);
  if(marker!==null)await raw.runAsync('UPDATE sharing_state SET marker=?',marker);
  const state=await raw.getFirstAsync<{marker:string}>('SELECT marker FROM sharing_state');
  await raw.runAsync("DELETE FROM sharing_packets WHERE state='saved' AND (revision IS NULL OR revision<=?)",revisionOf(state!.marker));
  const pending=await raw.getAllAsync<Pending>('SELECT place,id,rows_json,state,revision,is_hidden FROM sharing_packets ORDER BY place');
  const again=pending.map(packet=>({...packet,rows:JSON.parse(packet.rows_json) as TableRows[]}));

  const concerned=new Set([...finals.keys(),...again.flatMap(packet=>packet.rows.map(each=>each.table))]);
  await withoutRules(raw,concerned,async()=>{
    await put(raw,tables,finals);
    await raiseVersions(raw,incoming.flatMap(each=>each.records));
    await raw.execAsync('DELETE FROM sharing_base');
    await refuseBroken(raw,concerned,[...finals.values()].some(own=>[...own.values()].some(final=>final.as==='gone')));
    // From here on, what is different from the server is noted again.
    await raw.execAsync('UPDATE sharing_switch SET noting = 1');
    for(const packet of again)await doAgain(raw,tables,packet);
  });
  await photosBack(raw);
  if(again.length)await countAgain(raw,again.flatMap(packet=>packet.rows.map(each=>each.table)),preferences);
  await raw.execAsync('UPDATE sharing_switch SET noting = 0');
  await takeNotes(raw,tables);
}

/**
 * Photos of a project belong to this device only. When the project is not there for a while, because the save that added
 * it waits, they are kept aside, or a backup made in that moment would have a broken link.
 */
async function photosOut(raw:Raw):Promise<void>{
  await raw.execAsync(`INSERT OR REPLACE INTO sharing_photos (table_name,row_key,photos_json)
    SELECT 'project_media',id,json_array(project_id,uri,caption,created_at) FROM project_media WHERE project_id NOT IN (SELECT id FROM projects);
    DELETE FROM project_media WHERE project_id NOT IN (SELECT id FROM projects)`);
}
async function photosBack(raw:Raw):Promise<void>{
  await raw.execAsync(`INSERT INTO project_media (id,project_id,uri,caption,created_at)
    SELECT row_key,json_extract(photos_json,'$[0]'),json_extract(photos_json,'$[1]'),json_extract(photos_json,'$[2]'),json_extract(photos_json,'$[3]') FROM sharing_photos
     WHERE table_name='project_media' AND json_extract(photos_json,'$[0]') IN (SELECT id FROM projects);
    DELETE FROM sharing_photos WHERE table_name='project_media' AND row_key IN (SELECT id FROM project_media)`);
}

/** Every link has to lead somewhere. */
async function broken(raw:Raw,names:Iterable<string>|null):Promise<boolean>{
  if(names===null){await photosOut(raw);return(await raw.getAllAsync('PRAGMA foreign_key_check')).length>0;}
  for(const name of names)if((await raw.getAllAsync(`PRAGMA foreign_key_check("${name}")`)).length>0)return true;
  return false;
}
async function refuseBroken(raw:Raw,names:Iterable<string>,somethingWent:boolean){
  if(await broken(raw,somethingWent?null:names))throw new NotInStep('A link between two records is broken.');
}

/** One own save on top of the records of the server. If it does not fit there, it stays out of sight until it is answered. */
async function doAgain(raw:Raw,tables:Tables,packet:Pending&{rows:TableRows[]}):Promise<void>{
  await raw.execAsync('SAVEPOINT sharing_again');
  let fits=true;
  try{
    const finals:Finals=new Map(),counted:Array<[SharedTable,Row]>=[];
    for(const each of packet.rows){
      const table=tables.get(each.table);if(!table)continue;
      // A number the database counts itself was only this device's: the row gets the next free one.
      if(table.counted)counted.push(...(each.added??[]).map((row):[SharedTable,Row]=>[table,row]));
      const changed:Row[]=[],added:Row[]=[];
      for(const row of each.changed??[])changed.push(await withNumbers(raw,table,row));
      for(const row of table.counted?[]:each.added??[])added.push(await withNumbers(raw,table,row));
      addRows(tables,finals,[{table:each.table,removed:each.removed??[],changed,added}]);
    }
    await put(raw,tables,finals);
    for(const [table,row] of counted){
      const columns=table.columns.filter(column=>!table.keys.includes(column));
      await raw.runAsync(`INSERT INTO "${table.name}" (${quoted(columns)}) VALUES (${columns.map(()=>'?').join(',')})`,...columns.map(column=>row[column]??null));
    }
    if(await broken(raw,[...finals.values()].some(own=>[...own.values()].some(final=>final.as==='gone'))?null:packet.rows.map(each=>each.table)))fits=false;
  }catch(cause){
    if(!(cause instanceof Error)||!NOT_ALLOWED.test(cause.message))throw cause;
    fits=false;
  }
  await raw.execAsync(fits?'RELEASE sharing_again':'ROLLBACK TO sharing_again; RELEASE sharing_again');
  if(packet.is_hidden!==(fits?0:1))await raw.runAsync('UPDATE sharing_packets SET is_hidden=? WHERE place=?',fits?0:1,packet.place);
}

/** A record that was changed again before its number came must not lose the number. */
async function withNumbers(raw:Raw,table:SharedTable,row:Row):Promise<Row>{
  let changed=row;
  const id=String(row[table.keys[0]!]);
  for(const column of NUMBERED[table.name]??[]){
    if(row[column]!==waitingNumber(id))continue;
    const own=await raw.getFirstAsync<Row>(`SELECT "${column}" AS number${row['sequence']===undefined?'':',sequence'} FROM "${table.name}" WHERE id=?`,id);
    if(!own||own['number']===null||own['number']===row[column])continue;
    changed={...changed,[column]:own['number']!,...(row['sequence']!==undefined&&{sequence:own['sequence']!})};
  }
  if(table.name==='loads'&&row['load_number']===null){
    const numbers=await raw.getFirstAsync<Row>('SELECT load_number,load_number_series_id,load_number_series_name FROM loads WHERE id=? AND load_number IS NOT NULL',id);
    if(numbers)changed={...changed,...numbers};
  }
  for(const [column,value] of Object.entries(changed)){
    if(typeof value!=='string')continue;
    const next=await putNumbersIn(value,recordId=>numberOf(raw,recordId));
    if(next!==value)changed={...changed,[column]:next};
  }
  return changed;
}

/** The number a record has by now, or null while it waits. */
export async function numberOf(raw:Pick<Raw,'getFirstAsync'>,recordId:string):Promise<string|null>{
  for(const [name,[column]] of Object.entries(NUMBERED)){
    const found=await raw.getFirstAsync<{number:string|null}>(`SELECT "${column!}" AS number FROM "${name}" WHERE id=?`,recordId);
    if(found)return found.number===null||found.number===waitingNumber(recordId)?null:found.number;
  }
  return(await raw.getFirstAsync<{number:string|null}>('SELECT load_number AS number FROM loads WHERE id=?',recordId))?.number??null;
}

/** Which batch a fill or a load takes from, counted by the app's own code as after every save. */
async function countAgain(raw:Raw,names:readonly string[],preferences?:BitumenPreferenceStore):Promise<void>{
  const concerns=(which:RegExp)=>names.some(name=>which.test(name)),db=insideOf(raw);
  if(concerns(/^(fuel_movements|fuel_batches|fuel_batch_settings|batch_closures)$/))await recalculateDieselBatches(db,null);
  if(concerns(/^(loads|bitumen_\w+|batch_closures)$/))await new SqliteBitumenRepository(db,preferences).syncUse();
  if(concerns(/^(loads|stock_\w+|batch_closures)$/))await new SqliteStockRepository(db).syncUse();
}

/** Every record of the server takes the place of everything that was here. Photos stay. */
export async function replaceAll(raw:Raw,tables:Tables,all:readonly TableRows[]):Promise<void>{
  const byTable=new Map<string,Row[]>();
  for(const {table,added=[]} of all)byTable.set(table,[...(byTable.get(table)??[]),...added]);
  for(const name of byTable.keys())if(!tables.has(name))throw new OtherVersion(name);
  await withoutRules(raw,tables.keys(),async()=>{
    for(const table of tables.values()){
      if(table.photos){
        await raw.runAsync('DELETE FROM sharing_photos WHERE table_name=?',table.name);
        await raw.runAsync(`INSERT INTO sharing_photos (table_name,row_key,photos_json) SELECT ?,${keySql(table)},"${table.photos}" FROM "${table.name}" WHERE "${table.photos}"<>'[]'`,table.name);
      }
      await raw.execAsync(`DELETE FROM "${table.name}"`);
      const rows=byTable.get(table.name)??[];
      for(const row of rows)checked(table,row,table.name);
      await insertRows(raw,table,rows);
      if(table.photos)await raw.runAsync(`UPDATE "${table.name}" SET "${table.photos}"=(SELECT photos_json FROM sharing_photos p WHERE p.table_name=? AND p.row_key=${keySql(table,`"${table.name}".`)}) WHERE EXISTS (SELECT 1 FROM sharing_photos p WHERE p.table_name=? AND p.row_key=${keySql(table,`"${table.name}".`)})`,table.name,table.name);
    }
    await refuseBroken(raw,[],true);
  });
}

/** What the server answered to one packet. */
export type Answered=
  |{result:'saved';revision:number|null;records:readonly RecordVersion[]}
  |{result:'refused';reason:string;records:readonly RecordVersion[]};

export async function writeAnswer(raw:Raw,packetId:string,answer:Answered):Promise<void>{
  const packet=await raw.getFirstAsync<{place:number;records_json:string}>('SELECT place,records_json FROM sharing_packets WHERE id=?',packetId);
  if(!packet)return;
  if(answer.result==='refused'){
    await raw.runAsync("UPDATE sharing_packets SET state='refused',reason=?,about_json=? WHERE place=?",answer.reason,JSON.stringify(answer.records),packet.place);
    return;
  }
  await raw.runAsync("UPDATE sharing_packets SET state='saved',revision=?,reason=NULL,about_json=NULL WHERE place=?",answer.revision,packet.place);
  await raiseVersions(raw,answer.records);
  // A later save of this device was made on top of this one, so it has the version this one became.
  const became=new Map((JSON.parse(packet.records_json) as NotedVersion[]).map(([table,id,version])=>[`${table} ${id}`,version]));
  for(const [table,id,version] of answer.records)became.set(`${table} ${id}`,version);
  for(const later of await raw.getAllAsync<{place:number;records_json:string}>("SELECT place,records_json FROM sharing_packets WHERE place>? AND state<>'saved'",packet.place)){
    const records=(JSON.parse(later.records_json) as NotedVersion[]).map(([table,id,version]):NotedVersion=>[table,id,became.has(`${table} ${id}`)?became.get(`${table} ${id}`)!:version]);
    if(JSON.stringify(records)!==later.records_json)await raw.runAsync('UPDATE sharing_packets SET records_json=? WHERE place=?',JSON.stringify(records),later.place);
  }
}
