/**
 * What restoring a backup would erase: records and unfinished drafts this laptop has that the backup does not, and
 * records that differ from the backup's unless the backup's version is clearly the later one. Both are only read.
 * Not covered: something deleted on the laptop comes back with the backup, which erases nothing.
 */
import {isMeaningfulLoadDraft,type LoadDraft} from '../../../src/domain/loads';
import {isMeaningfulStoredDraft} from '../../../src/ui/draftRecognition';

type Row=Record<string,unknown>;
type Database={getAllAsync<T>(sql:string,...params:unknown[]):Promise<T[]>};
type Side={newest:string;loads:number};
type Preferences=Array<[string,string]>;
export type Loss={records:number;drafts:number;laptop:Side;backup:Side};

/** Bookkeeping and figures worked out from other records, not something the owner entered. */
const ignored=/^(sqlite_|sync_outbox$|cloud_sync|device_state$|fuel_batch_allocations$)|_counters$/;
/** Setup lists whose starting rows are dated when the app was installed; they do not say when work was last recorded. */
const setup=/^(measurement_units|conversion_options|driver_profiles|truck_profiles|load_number_series|business_document_settings|steel_settings|bitumen_grades|load_drafts)$/;
/** When a row was written. Dates the owner picks, such as the delivery date, are not among these. */
const written=['created_at','updated_at','cancelled_at','confirmed_at','entered_at','corrected_at','closed_at','reopened_at','issued_at','added_at','removed_at'];

const time=(value:unknown)=>{if(typeof value!=='string'||!value)return 0;const parsed=Date.parse(value.includes('T')?value:`${value.replace(' ','T')}Z`);return Number.isNaN(parsed)?0:parsed;};
const stamp=(row:Row)=>Math.max(0,...written.map(name=>time(row[name])));
const untouched=(row:Row)=>typeof row.updated_at==='string'&&row.updated_at===row.created_at;

async function tables(db:Database){
  const names=await db.getAllAsync<{name:string}>("SELECT name FROM sqlite_master WHERE type='table'");
  const found=new Map<string,{columns:string[];key:string[]}>();
  for(const{name}of names){
    if(ignored.test(name))continue;
    const info=await db.getAllAsync<{name:string;pk:number}>(`PRAGMA table_info("${name}")`);
    const key=info.filter(column=>column.pk>0).map(column=>column.name);
    if(key.length)found.set(name,{key,columns:info.map(column=>column.name)});
  }
  return found;
}

/** A form that was only opened is saved by the app but holds nothing; the app's own rules say which drafts count. */
function filledForm(key:string,value:string){
  if(!key.startsWith('dromex.draft.')||key==='dromex.draft.trash.v1')return false;
  try{
    const payload=JSON.parse(value) as Record<string,unknown>;
    return isMeaningfulStoredDraft(key,payload);
  }catch{return true;}
}
function filledReceipt(row:Row){try{return isMeaningfulLoadDraft(JSON.parse(String(row.payload_json)) as LoadDraft);}catch{return true;}}

export async function findLoss(laptop:Database,backup:Database,preferences:{laptop:Preferences;backup:Preferences}={laptop:[],backup:[]}):Promise<Loss|null>{
  const here=await tables(laptop),there=await tables(backup);
  const newest={laptop:0,backup:0};let records=0,drafts=0;
  for(const[name,{columns,key}]of here){
    const theirs=there.has(name)?await backup.getAllAsync<Row>(`SELECT * FROM "${name}"`):[];
    const identity=(row:Row)=>JSON.stringify(key.map(column=>row[column]));
    const byKey=new Map(theirs.map(row=>[identity(row),row]));
    // Without the two dates that differ between two otherwise identical starting rows.
    const compared=columns.filter(column=>column!=='created_at'&&column!=='updated_at'&&(there.get(name)?.columns??[]).includes(column));
    const content=(row:Row)=>JSON.stringify(compared.map(column=>row[column]??null));
    if(!setup.test(name))for(const row of theirs)newest.backup=Math.max(newest.backup,stamp(row));
    for(const row of await laptop.getAllAsync<Row>(`SELECT * FROM "${name}"`)){
      if(!setup.test(name))newest.laptop=Math.max(newest.laptop,stamp(row));
      const other=byKey.get(identity(row));
      // A starting row never changed here but changed in the backup is the backup's change, not something to lose.
      const lost=!other||(content(row)!==content(other)&&stamp(row)>=stamp(other)&&!(untouched(row)&&!untouched(other)));
      if(!lost)continue;
      // A receipt still being filled in is a draft, not a record.
      if(name!=='load_drafts')records+=1;else if(filledReceipt(row))drafts+=1;
    }
  }
  const saved=new Map(preferences.backup);
  drafts+=preferences.laptop.filter(([key,value])=>filledForm(key,value)&&saved.get(key)!==value).length;
  if(!records&&!drafts)return null;
  const loads=async(db:Database)=>(await db.getAllAsync<{count:number}>('SELECT count(*) AS count FROM loads'))[0]?.count??0;
  const when=(value:number)=>value?new Date(value).toISOString():'';
  return{records,drafts,laptop:{newest:when(newest.laptop),loads:await loads(laptop)},backup:{newest:when(newest.backup),loads:await loads(backup)}};
}

export function lossWarning(loss:Loss){
  const older=Date.parse(loss.backup.newest||'1970-01-01')<Date.parse(loss.laptop.newest||'1970-01-01');
  const side=(label:string,value:Side)=>`${label}: newest record ${value.newest?new Date(value.newest).toLocaleString():'none'}, ${value.loads} ${value.loads===1?'load':'loads'}.`;
  const count=(number:number,word:string)=>`${number} ${word}${number===1?'':'s'}`;
  const erased=[loss.records?count(loss.records,'newer record'):'',loss.drafts?count(loss.drafts,'unfinished draft'):''].filter(Boolean).join(' and ');
  return{
    title:older?'This backup is OLDER than your records':'This restore will erase records on this laptop',
    message:`${side('On this laptop',loss.laptop)}\n${side('In the backup',loss.backup)}\n\nRestoring will erase ${erased} from this laptop. A safety backup is saved first.`,
  };
}
