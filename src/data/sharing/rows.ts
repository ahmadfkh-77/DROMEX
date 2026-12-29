import type {SQLiteDatabase} from 'expo-sqlite';

import {isRecordTable,PART_OF,PHOTO_COLUMNS,SHARED_TABLES} from './sharedTables';

/** Whole rows, as they are noted, sent and put in place (DEC-734). */
export type Value=string|number|null;
export type Row=Record<string,Value>;
export type RowKey=Value[];
/** What one save changed in one table. A removed row is its key. */
export type TableRows={table:string;removed?:RowKey[];changed?:Row[];added?:Row[]};
export type RecordVersion=[table:string,id:string,version:number];

/** The database itself, for whoever has it alone. */
export type Raw={
  execAsync(sql:string):Promise<void>;
  runAsync(sql:string,...values:Value[]):Promise<{changes:number;lastInsertRowId:number}>;
  getFirstAsync<T>(sql:string,...values:Value[]):Promise<T|null>;
  getAllAsync<T>(sql:string,...values:Value[]):Promise<T[]>;
};

export type SharedTable={
  name:string;
  /** Every column but the list of photos. */
  columns:string[];
  photos:string|null;
  /** The columns of the primary key. */
  keys:string[];
  /** The column that says which record a row belongs to, and the table of that record. Null: worked out. */
  record:{table:string;column:string}|null;
  /** The key is a number the database counts itself, so it is only this device's own. */
  counted:boolean;
  /** The app lists rows of the same moment in the order they were added, so their place is kept too. */
  placed:boolean;
};

export async function readSharedTables(db:Pick<Raw,'getAllAsync'>):Promise<Map<string,SharedTable>>{
  const tables=new Map<string,SharedTable>();
  const rows=await db.getAllAsync<{table:string;name:string;type:string;pk:number}>(
    `SELECT m.name AS "table",c.name AS name,c.type AS type,c.pk AS pk FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type='table' ORDER BY m.name,c.cid`);
  for(const name of SHARED_TABLES){
    const all=rows.filter(row=>row.table===name),keys=all.filter(row=>row.pk>0);
    if(!keys.length)throw new Error(`${name} is not in this database.`);
    const part=PART_OF[name],photos=PHOTO_COLUMNS[name]??null;
    const counted=keys.length===1&&keys[0]!.type.toUpperCase()==='INTEGER';
    tables.set(name,{
      name,photos,columns:all.map(row=>row.name).filter(column=>column!==photos),keys:keys.map(row=>row.name),
      record:part??(isRecordTable(name)?{table:name,column:keys.find(row=>row.pk===1)!.name}:null),
      // The diesel allocations are all written anew after every fill, each with its own position.
      counted,placed:!counted&&name!=='fuel_batch_allocations',
    });
  }
  return tables;
}

export const quoted=(columns:readonly string[])=>columns.map(column=>`"${column}"`).join(', ');
const from=(place:string,column:string)=>`${place}"${column}"`;
/** The key of a row as one text, the same as {@link keyText}. `place` is empty, `NEW.` or `OLD.`. */
export const keySql=(table:SharedTable,place='')=>`json_array(${table.keys.map(key=>from(place,key)).join(', ')})`;
export const keyText=(key:readonly Value[])=>JSON.stringify(key);
export const keyOf=(table:SharedTable,row:Row):RowKey=>table.keys.map(key=>row[key]??null);

/**
 * A whole row as SQL, exactly as it is: SQLite's own quote() loses nothing, also not of a fraction. The first value is
 * the place of the row, because the app lists some rows in the order they were added.
 */
export const imageSql=(table:SharedTable,place='')=>
  [...(table.placed?[`quote(${place}rowid)`]:[]),...table.columns.map(column=>`quote(${from(place,column)})`)].join(`||','||`);
const imageColumns=(table:SharedTable)=>`${table.placed?'rowid, ':''}${quoted(table.columns)}`;
export const insertImage=(table:SharedTable,image:string)=>`INSERT INTO "${table.name}" (${imageColumns(table)}) VALUES (${image})`;
export const placeInImage=(table:SharedTable,image:string)=>!table.placed?null:Number(/^\d+/.exec(image)?.[0]??NaN)||null;

const AT_ONCE=200;
export function *parts<T>(list:readonly T[],size=AT_ONCE):Generator<T[]>{for(let at=0;at<list.length;at+=size)yield list.slice(at,at+size);}
/** `WHERE` these keys are, with their values. */
export function keysAre(table:SharedTable,keys:readonly RowKey[]):{sql:string;values:Value[]}{
  const one=table.keys.length===1;
  return{sql:one?`"${table.keys[0]}" IN (${keys.map(()=>'?').join(',')})`:`(${quoted(table.keys)}) IN (VALUES ${keys.map(key=>`(${key.map(()=>'?').join(',')})`).join(',')})`,values:keys.flat()};
}

/** A database for the app's own code inside a transaction that is already open. */
export function insideOf(raw:Raw):SQLiteDatabase{
  return{...raw,async withTransactionAsync(action:()=>Promise<void>){
    await raw.execAsync('SAVEPOINT sharing_inside');
    try{await action();await raw.execAsync('RELEASE sharing_inside');}
    catch(cause){await raw.execAsync('ROLLBACK TO sharing_inside; RELEASE sharing_inside');throw cause;}
  }} as unknown as SQLiteDatabase;
}
