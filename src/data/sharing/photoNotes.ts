import {parts,type Raw} from './rows';
import {PHOTO_COLUMNS} from './sharedTables';

/** DEC-719. Photos stay on the device where they were added. The others only say "3 photos on Owner phone". */

export type PhotoCount=[table:string,id:string,count:number];
const MOST=10_000;

/** The newest ones, if there really are that many. */
export async function readPhotos(raw:Raw):Promise<PhotoCount[]>{
  const lists=Object.entries(PHOTO_COLUMNS).map(([table,column])=>`SELECT '${table}' AS name,id,json_array_length("${column}") AS photos,rowid AS place FROM "${table}" WHERE "${column}"<>'[]' AND json_valid("${column}")`);
  const rows=await raw.getAllAsync<{name:string;id:string;photos:number}>(`SELECT name,id,photos FROM (${lists.join(' UNION ALL ')}
    UNION ALL SELECT 'projects',project_id,count(*),max(rowid) FROM project_media GROUP BY project_id) WHERE photos>0 ORDER BY place DESC LIMIT ${MOST}`);
  return rows.map(({name,id,photos})=>[name,id,photos]);
}

/** Whether anything is different from what this device knew. */
export async function savePhotoNotes(raw:Raw,notes:readonly(readonly[table:string,id:string,count:number,place:string|null])[]):Promise<boolean>{
  const had=await raw.getAllAsync<{table_name:string;record_id:string;photo_count:number;place:string|null}>('SELECT table_name,record_id,photo_count,place FROM sharing_photo_notes ORDER BY rowid');
  if(JSON.stringify(had.map(row=>[row.table_name,row.record_id,row.photo_count,row.place]))===JSON.stringify(notes))return false;
  await raw.runAsync('DELETE FROM sharing_photo_notes');
  for(const some of parts(notes,1))await raw.runAsync("INSERT INTO sharing_photo_notes (table_name,record_id,photo_count,place) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]') FROM json_each(?)",JSON.stringify(some));
  return true;
}

export function photosElsewhere(raw:Raw,records:readonly{table:string;id:string}[]):Promise<{count:number;place:string|null}[]>{
  return raw.getAllAsync("SELECT sum(photo_count) AS count,place FROM sharing_photo_notes JOIN json_each(?) ON table_name=json_extract(value,'$.table') AND record_id=json_extract(value,'$.id') GROUP BY place ORDER BY place IS NULL,place",JSON.stringify(records));
}
