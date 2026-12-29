import type {SQLiteDatabase} from 'expo-sqlite';

import {imageSql,keysAre,keySql,parts,quoted,readSharedTables,type Raw,type RecordVersion,type Row,type RowKey,type SharedTable,type TableRows,type Value} from './rows';
import {NEVER_SENT,WORKED_OUT} from './sharedTables';

/**
 * DEC-734. On a device that shares, the database itself notes which rows a save touched, so no page of the app can
 * forget it. At the end of the save the notes become one packet, inside the same transaction: the record and the packet
 * are both there, or neither. A device that does not share has none of this.
 */

export type NoteOptions={newId():string;now?():Date;timeZone?():string;
  /** How long the app must have been quiet before something else may use the database. */
  quiet?:number;
  /** Something of the sharing went wrong. The save itself was not stopped by it. */
  onTrouble?(cause:unknown):void};
/** Which version of a record this device had when the save was made. Null: the record is new. */
export type NotedVersion=[table:string,id:string,version:number|null];

export type Notes={
  readonly tables:ReadonlyMap<string,SharedTable>;
  /** Does this in one transaction, while nothing of the app reads or writes. What it writes is not noted, unless it says so. */
  alone<T>(work:(raw:Raw)=>Promise<T>):Promise<T>;
  /** Called after every save of the app. */
  onSaved(listener:()=>void):()=>void;
  /**
   * These records were changed elsewhere while the person had a page open. What is on that page is still the version
   * from before, so a save from it says so, and nobody's change is overwritten unseen.
   */
  arrived(records:readonly NotedVersion[]):void;
  /** Another page was opened, which has read the records as they are now. */
  looked():void;
  /** Gives the database back as it was. */
  close():Promise<void>;
};

const open=new WeakMap<object,Notes>();
const optionsOf=new WeakMap<Notes,NoteOptions>();
export const notesOf=(db:SQLiteDatabase):Notes|null=>open.get(db)??null;

/** For when the whole database is replaced by another one. What comes back notes again, if the old one was put back. */
export async function stopNotes(db:SQLiteDatabase):Promise<()=>Promise<void>>{
  const own=open.get(db);
  if(!own)return async()=>{};
  await own.close();
  return async()=>{await openNotes(db,optionsOf.get(own)!);};
}

/** Only a device that shares notes anything. */
const SHARES='(SELECT count(*) FROM sharing_state)';
const pause=(ms:number)=>new Promise<void>(done=>{setTimeout(done,ms);});
/** The words of SQLite when somebody else is in the middle of a save. */
const IN_A_SAVE=/within a transaction/i;

export function triggersFor(table:SharedTable):string{
  const {name,record}=table;
  const note=(place:'NEW'|'OLD',before:string,when='1')=>`INSERT INTO sharing_notes (table_name, row_key, record_id, row_before)
    SELECT '${name}', ${keySql(table,`${place}.`)}, ${record?`CAST(${place}."${record.column}" AS TEXT)`:'NULL'}, ${before}
     WHERE ${when} AND NOT EXISTS (SELECT 1 FROM sharing_notes WHERE table_name = '${name}' AND row_key = ${keySql(table,`${place}.`)});`;
  const trigger=(event:string,body:string)=>`CREATE TEMP TRIGGER "sharing_${event}_${name}" AFTER ${event} ON main."${name}" WHEN (SELECT noting FROM sharing_switch) BEGIN ${body} END;`;
  return[
    trigger('insert',note('NEW','NULL')),
    trigger('update',`${note('OLD',imageSql(table,'OLD.'))} ${note('NEW','NULL',`${keySql(table,'NEW.')} <> ${keySql(table,'OLD.')}`)}`),
    trigger('delete',note('OLD',imageSql(table,'OLD.'))),
  ].join('\n');
}

/** From here on every save of this device is noted. Asked twice, it is the same one. */
export async function openNotes(db:SQLiteDatabase,options:NoteOptions):Promise<Notes>{
  const already=open.get(db);
  if(already)return already;
  const own={execAsync:db.execAsync,runAsync:db.runAsync,getFirstAsync:db.getFirstAsync,getAllAsync:db.getAllAsync,withTransactionAsync:db.withTransactionAsync,serializeAsync:db.serializeAsync};
  const raw={execAsync:own.execAsync.bind(db),runAsync:own.runAsync.bind(db),getFirstAsync:own.getFirstAsync.bind(db),getAllAsync:own.getAllAsync.bind(db)} as unknown as Raw;
  const tables=await readSharedTables(raw);
  await raw.execAsync(`PRAGMA temp_store = MEMORY;
    CREATE TEMP TABLE IF NOT EXISTS sharing_switch (noting INTEGER NOT NULL);
    DELETE FROM sharing_switch; INSERT INTO sharing_switch (noting) VALUES (${SHARES});`);
  const there=new Set((await raw.getAllAsync<{name:string}>("SELECT name FROM sqlite_temp_schema WHERE type='trigger'")).map(row=>row.name));
  for(const some of parts([...tables.values()].filter(table=>!there.has(`sharing_insert_${table.name}`)),20))await raw.execAsync(some.map(triggersFor).join('\n'));

  const listeners=new Set<()=>void>();
  const now=options.now??(()=>new Date());
  const zone=options.timeZone??(()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Beirut');
  const quiet=options.quiet??300;
  /** Saves and questions of the app that are under way, and whoever has the database alone. They never overlap. */
  let busy=0,lastWrite=0,holder:Promise<void>|null=null,closed=false;
  let turn:Promise<unknown>=Promise.resolve();
  let inside=false;
  const onPage=new Map<string,number|null>();

  const enter=async()=>{while(holder)await holder;busy+=1;};
  const leave=()=>{busy-=1;};
  const saved=()=>{for(const listener of [...listeners])listener();};
  const waits=<Args extends unknown[],Result>(method:(...args:Args)=>Promise<Result>,writes=false)=>async(...args:Args):Promise<Result>=>{
    await enter();
    try{return await method.apply(db,args);}finally{leave();if(writes){lastWrite=Date.now();if(!inside)saved();}}
  };

  /** Leftovers of a write outside a transaction are packed on their own first. A mistake in here never stops the save. */
  const pack=async()=>{
    const waiting=await raw.getFirstAsync<{n:number}>('SELECT 1 AS n FROM sharing_notes LIMIT 1');
    if(!waiting)return;
    await raw.execAsync('SAVEPOINT sharing_pack');
    try{await packNotes(raw,tables,{id:options.newId(),madeAt:now().toISOString(),timeZone:zone()},onPage);await raw.execAsync('RELEASE sharing_pack');}
    catch(cause){await raw.execAsync('ROLLBACK TO sharing_pack; RELEASE sharing_pack');options.onTrouble?.(cause);}
  };

  const patched={
    execAsync:waits(own.execAsync,true),runAsync:waits(own.runAsync as never,true),getFirstAsync:waits(own.getFirstAsync as never),getAllAsync:waits(own.getAllAsync as never),
    ...(own.serializeAsync&&{serializeAsync:waits(own.serializeAsync as never)}),
    withTransactionAsync(action:()=>Promise<void>):Promise<void>{
      const mine=turn.then(async()=>{
        await enter();
        inside=true;
        try{await own.withTransactionAsync.call(db,async()=>{await pack();await action();await pack();});}finally{inside=false;leave();}
      });
      turn=mine.catch(()=>{});
      return mine.then(saved);
    },
  };
  Object.assign(db,patched);

  const begin=async()=>{
    for(let tries=0;;tries+=1){
      // Everything that is put in place is checked at the end instead, table by table. Possible only between two saves.
      try{await raw.execAsync('PRAGMA foreign_keys = OFF');await raw.execAsync('BEGIN');return;}
      catch(cause){if(tries>=100||!(cause instanceof Error)||!IN_A_SAVE.test(cause.message))throw cause;await pause(50);}
    }
  };

  const notes:Notes={
    tables,
    async alone(work){
      let free=()=>{};
      for(;;){
        if(holder){await holder;continue;}
        if(busy>0||(quiet>0&&Date.now()-lastWrite<quiet)){await pause(busy>0?5:quiet);continue;}
        holder=new Promise(done=>{free=done;});break;
      }
      try{
        if(closed)throw new Error('Sharing has ended on this device.');
        await begin();
        try{
          await pack();
          await raw.execAsync('UPDATE sharing_switch SET noting = 0');
          const result=await work(raw);
          await raw.execAsync(`UPDATE sharing_switch SET noting = ${SHARES}`);
          await raw.execAsync('COMMIT');
          return result;
        }catch(cause){await raw.execAsync('ROLLBACK');throw cause;}
      }finally{await raw.execAsync('PRAGMA foreign_keys = ON');holder=null;free();}
    },
    onSaved(listener){listeners.add(listener);return()=>{listeners.delete(listener);};},
    arrived(records){for(const [table,id,version] of records)if(!onPage.has(`${table} ${id}`))onPage.set(`${table} ${id}`,version);},
    looked(){onPage.clear();},
    async close(){
      if(closed)return;
      while(holder)await holder;
      closed=true;open.delete(db);
      Object.assign(db,own);
      for(const some of parts([...tables.keys()],20))await raw.execAsync(some.flatMap(name=>['insert','update','delete'].map(event=>`DROP TRIGGER IF EXISTS temp."sharing_${event}_${name}";`)).join('\n'));
    },
  };
  open.set(db,notes);optionsOf.set(notes,options);
  return notes;
}

type Note={table_name:string;row_key:string;record_id:string|null;row_before:string|null};
type Found={image:string;place:number;row:Row};

/** The rows with these keys as they are now, by the text of their key. */
export async function rowsNow(raw:Raw,table:SharedTable,keys:readonly RowKey[]):Promise<Map<string,Found>>{
  const found=new Map<string,Found>();
  for(const some of parts(keys)){
    const where=keysAre(table,some);
    for(const {'sharing key':key,'sharing image':image,'sharing place':place,...row} of await raw.getAllAsync<Row>(
      `SELECT ${keySql(table)} AS "sharing key", ${imageSql(table)} AS "sharing image", rowid AS "sharing place", ${quoted(table.columns)} FROM "${table.name}" WHERE ${where.sql}`,...where.values))
      found.set(String(key),{image:String(image),place:Number(place),row});
  }
  return found;
}

const isByHand=(table:string,row:Row)=>table==='bitumen_use'?row['kind']==='moved':row['source']!=='load';
/**
 * What the server wants to have of these rows. It counts by itself which batch a load or a fill took from; only what a
 * person decided, a load moved to another batch or a use of stock typed by hand, goes along.
 */
export function toSend(rows:readonly TableRows[]):TableRows[]{
  return rows.flatMap((each):TableRows[]=>{
    if(NEVER_SENT.has(each.table))return[];
    if(!WORKED_OUT.has(each.table))return[each];
    const group=(row:Row)=>row[each.table==='bitumen_use'?'load_id':'group_id'];
    const byHand=new Set((each.added??[]).filter(row=>isByHand(each.table,row)).map(group));
    return byHand.size?[{table:each.table,added:each.added!.filter(row=>byHand.has(group(row)))}]:[];
  });
}

/**
 * Empties the notes, and returns what is really different. The server's version of each of those rows is kept until the
 * save is answered. Something added and removed again, or written with the same values as before, is no change.
 */
export async function takeNotes(raw:Raw,tables:ReadonlyMap<string,SharedTable>):Promise<Map<SharedTable,Array<{note:Note;present:Found|undefined}>>>{
  const byTable=new Map<string,Note[]>();
  for(const note of await raw.getAllAsync<Note>('SELECT table_name,row_key,record_id,row_before FROM sharing_notes ORDER BY place')){
    const own=byTable.get(note.table_name);
    if(own)own.push(note);else byTable.set(note.table_name,[note]);
  }
  const different=new Map<SharedTable,Array<{note:Note;present:Found|undefined}>>();
  for(const [name,noted] of byTable){
    const table=tables.get(name)!,now=await rowsNow(raw,table,noted.map(note=>JSON.parse(note.row_key) as RowKey));
    const own=noted.map(note=>({note,present:now.get(note.row_key)})).filter(({note,present})=>present?present.image!==note.row_before:note.row_before!==null);
    if(own.length)different.set(table,own);
    for(const some of parts(own))await raw.runAsync(`INSERT INTO sharing_base (table_name,row_key,row_before) SELECT * FROM (VALUES ${some.map(()=>'(?,?,?)').join(',')}) AS noted
      WHERE NOT EXISTS (SELECT 1 FROM sharing_base b WHERE b.table_name=noted.column1 AND b.row_key=noted.column2)`,...some.flatMap(({note})=>[note.table_name,note.row_key,note.row_before]));
  }
  await raw.execAsync('DELETE FROM sharing_notes');
  return different;
}

/** Turns the notes into a packet that waits to be sent. */
export async function packNotes(raw:Raw,tables:ReadonlyMap<string,SharedTable>,made:{id:string;madeAt:string;timeZone:string},onPage:ReadonlyMap<string,number|null>=new Map()):Promise<void>{
  const rows:TableRows[]=[],records=new Map<string,[string,string]>();
  for(const [table,own] of await takeNotes(raw,tables)){
    const removed:RowKey[]=[],changed:Row[]=[],added:Array<{place:number;row:Row}>=[];
    for(const {note,present} of own){
      if(!present)removed.push(JSON.parse(note.row_key) as RowKey);
      else if(note.row_before===null)added.push(present);
      else changed.push(present.row);
      if(table.record&&note.record_id!==null)records.set(`${table.record.table} ${note.record_id}`,[table.record.table,note.record_id]);
    }
    if(removed.length||changed.length||added.length)rows.push({table:table.name,...(removed.length&&{removed}),...(changed.length&&{changed}),...(added.length&&{added:added.sort((a,b)=>a.place-b.place).map(each=>each.row)})});
  }
  const send=toSend(rows);
  if(send.length)await addPacket(raw,{...made,rows:send,records:await versionsOf(raw,[...records.values()],onPage)});
}

export async function addPacket(raw:Raw,packet:{id:string;madeAt:string;timeZone:string;rows:readonly TableRows[];records:readonly NotedVersion[]}):Promise<void>{
  await raw.runAsync('INSERT INTO sharing_packets (id,made_at,time_zone,rows_json,records_json) VALUES (?,?,?,?,?)',packet.id,packet.madeAt,packet.timeZone,JSON.stringify(packet.rows),JSON.stringify(packet.records));
}

/**
 * Which version the person had in front of them. While a save of this device waits, that is the version the save was
 * made on: what somebody else changed in the meantime is not on the screen, so it must not be overwritten unseen.
 */
async function versionsOf(raw:Raw,records:ReadonlyArray<[string,string]>,onPage:ReadonlyMap<string,number|null>):Promise<NotedVersion[]>{
  const waiting=new Map<string,number|null>();
  for(const {records_json} of await raw.getAllAsync<{records_json:string}>("SELECT records_json FROM sharing_packets WHERE state<>'saved' ORDER BY place"))
    for(const [table,id,version] of JSON.parse(records_json) as NotedVersion[])waiting.set(`${table} ${id}`,version);
  const found:NotedVersion[]=[];
  for(const [table,id] of records){
    const name=`${table} ${id}`;
    if(waiting.has(name)){found.push([table,id,waiting.get(name)!]);continue;}
    found.push([table,id,onPage.has(name)?onPage.get(name)!:await versionNow(raw,table,id)]);
  }
  return found;
}

export async function versionNow(raw:Raw,table:string,id:string):Promise<number|null>{
  return(await raw.getFirstAsync<{version:number}>('SELECT version FROM sharing_versions WHERE table_name=? AND record_id=?',table,id))?.version??null;
}

export async function raiseVersions(raw:Raw,records:readonly RecordVersion[]):Promise<void>{
  for(const some of parts(records)){
    const values:Value[]=some.flat();
    await raw.runAsync(`INSERT INTO sharing_versions (table_name,record_id,version) VALUES ${some.map(()=>'(?,?,?)').join(',')}
      ON CONFLICT (table_name,record_id) DO UPDATE SET version=MAX(version,excluded.version)`,...values);
  }
}
