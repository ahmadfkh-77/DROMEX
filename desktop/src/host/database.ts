/**
 * The laptop's database: Node's built-in SQLite, set up to behave as expo-sqlite does on the phone, so the app's
 * own repositories and migrations run on it unchanged.
 */
import {join} from 'node:path';
import {backup,DatabaseSync,type SQLInputValue} from 'node:sqlite';

export type RunResult={changes:number;lastInsertRowId:number};

// As on the phone: foreign keys stay off until a migration turns them on, and "double quoted" text is accepted.
const OPTIONS={enableForeignKeyConstraints:false,enableDoubleQuotedStringLiterals:true};

export function createDatabaseHost(directory:string){
  const open=new Map<number,DatabaseSync>();
  let nextHandle=0;
  const keep=(db:DatabaseSync)=>{nextHandle+=1;open.set(nextHandle,db);return nextHandle;};
  const get=(handle:number)=>{const db=open.get(handle);if(!db)throw new Error('The database is not open.');return db;};

  return{
    open(name:string):number{
      if(!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(name))throw new Error(`Invalid database name: ${name}`);
      return keep(new DatabaseSync(join(directory,name),OPTIONS));
    },
    close(handle:number){get(handle).close();open.delete(handle);},
    closeAll(){for(const db of open.values())db.close();open.clear();},
    exec(handle:number,sql:string){get(handle).exec(sql);},
    run(handle:number,sql:string,params:unknown[]):RunResult{
      const result=get(handle).prepare(sql).run(...values(params));
      return{changes:Number(result.changes),lastInsertRowId:Number(result.lastInsertRowid)};
    },
    first(handle:number,sql:string,params:unknown[]):Record<string,unknown>|null{
      const row=get(handle).prepare(sql).get(...values(params));
      return row?{...row}:null;
    },
    all(handle:number,sql:string,params:unknown[]):Array<Record<string,unknown>>{
      return get(handle).prepare(sql).all(...values(params)).map(row=>({...row}));
    },
    serialize(handle:number):Uint8Array{return get(handle).serialize();},
    deserialize(bytes:Uint8Array):number{
      const db=new DatabaseSync(':memory:',OPTIONS);
      try{db.deserialize(bytes);}catch(cause){db.close();throw cause;}
      return keep(db);
    },
    /** Copies one open database over another, replacing everything in it. */
    async backup(source:number,destination:number):Promise<void>{
      const path=get(destination).location();
      if(!path)throw new Error('Only the saved database can be replaced.');
      await backup(get(source),path);
    },
    /** A screen that reloads in the middle of saving must not leave half a record behind. */
    rollbackOpenTransactions(){for(const db of open.values())if(db.isTransaction)db.exec('ROLLBACK');},
  };
}

export type DatabaseHost=ReturnType<typeof createDatabaseHost>;

/** expo-sqlite takes values one by one or as one list, and accepts true, false and undefined. */
function values(params:unknown[]):SQLInputValue[]{
  const list=params.length===1&&Array.isArray(params[0])?params[0] as unknown[]:params;
  return list.map(value=>value===undefined?null:typeof value==='boolean'?Number(value):value as SQLInputValue);
}
