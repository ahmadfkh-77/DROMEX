/** expo-sqlite, as far as DROMEX uses it. */
import {createContext,createElement,useContext,useEffect,useState,type ReactNode} from 'react';

import {call} from '../bridge';

export class SQLiteDatabase{
  constructor(readonly handle:number){}
  execAsync(sql:string){return call('db.exec',this.handle,sql);}
  runAsync(sql:string,...params:unknown[]){return call<{changes:number;lastInsertRowId:number}>('db.run',this.handle,sql,params);}
  getFirstAsync<T>(sql:string,...params:unknown[]){return call<T|null>('db.first',this.handle,sql,params);}
  getAllAsync<T>(sql:string,...params:unknown[]){return call<T[]>('db.all',this.handle,sql,params);}
  serializeAsync(){return call<Uint8Array>('db.serialize',this.handle);}
  closeAsync(){return call('db.close',this.handle);}
  /** The same as on the phone: one connection, so anything asked for during a transaction joins it. */
  async withTransactionAsync(action:()=>Promise<void>){
    await this.execAsync('BEGIN');
    try{await action();await this.execAsync('COMMIT');}catch(cause){await this.execAsync('ROLLBACK');throw cause;}
  }
}

export async function openDatabaseAsync(name:string){return new SQLiteDatabase(await call<number>('db.open',name));}
export async function deserializeDatabaseAsync(bytes:Uint8Array){return new SQLiteDatabase(await call<number>('db.deserialize',bytes));}
export function backupDatabaseAsync({sourceDatabase,destDatabase}:{sourceDatabase:SQLiteDatabase;destDatabase:SQLiteDatabase}){return call('db.backup',sourceDatabase.handle,destDatabase.handle);}

const Context=createContext<SQLiteDatabase|null>(null);

export function useSQLiteContext(){const database=useContext(Context);if(!database)throw new Error('The database is not ready.');return database;}

let opened:Promise<SQLiteDatabase>|null=null;

export function SQLiteProvider({databaseName,onInit,children}:{databaseName:string;onInit?:(db:SQLiteDatabase)=>Promise<void>;children?:ReactNode;useSuspense?:boolean}){
  const[database,setDatabase]=useState<SQLiteDatabase|null>(null);
  const[failure,setFailure]=useState<Error|null>(null);
  useEffect(()=>{
    // Opened once for the life of the window, however often the screen is drawn.
    opened??=openDatabaseAsync(databaseName).then(async db=>{await onInit?.(db);return db;});
    opened.then(setDatabase,setFailure);
  },[databaseName,onInit]);
  if(failure)throw failure;
  return database?createElement(Context.Provider,{value:database},children):null;
}
