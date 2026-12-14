/**
 * Saved settings (the phone's key-value store). One key is special: the chosen receipt printer belongs to the machine,
 * not to the records. The app reads and writes it one key at a time; a backup and a restore move settings in bulk.
 * So single-key calls see this laptop's printer, and bulk calls carry the phone's printer through unchanged.
 */
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const PER_MACHINE=new Set(['dromex.bluetooth-printer.v1']);

export function createPreferenceHost(directory:string){
  const db=new DatabaseSync(join(directory,'preferences.db'));
  db.exec('CREATE TABLE IF NOT EXISTS shared (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS machine (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const table=(key:string)=>PER_MACHINE.has(key)?'machine':'shared';
  const read=(from:string,key:string)=>(db.prepare(`SELECT value FROM ${from} WHERE key=?`).get(key) as {value:string}|undefined)?.value??null;
  const write=(into:string,key:string,value:string)=>{db.prepare(`INSERT INTO ${into} (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(key,value);};
  const remove=(from:string,key:string)=>{db.prepare(`DELETE FROM ${from} WHERE key=?`).run(key);};
  return{
    getItem:(key:string):string|null=>read(table(key),key),
    setItem:(key:string,value:string)=>write(table(key),key,value),
    removeItem:(key:string)=>remove(table(key),key),
    getAllKeys:():string[]=>(db.prepare('SELECT key FROM shared ORDER BY key').all() as Array<{key:string}>).map(row=>row.key),
    multiGet:(keys:string[]):Array<[string,string|null]>=>keys.map(key=>[key,read('shared',key)]),
    multiSet:(pairs:Array<[string,string]>)=>{for(const[key,value]of pairs)write('shared',key,value);},
    multiRemove:(keys:string[])=>{for(const key of keys)remove('shared',key);},
    close:()=>db.close(),
  };
}

export type PreferenceHost=ReturnType<typeof createPreferenceHost>;
