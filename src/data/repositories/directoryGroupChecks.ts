import type {SQLiteDatabase} from 'expo-sqlite';

import {directoryGroupKindLabels,isDirectoryGroupKind,type DirectoryBelongsTo,type DirectoryGroupKind} from '../../domain/customDirectories';
import {groupFitsRecord,type GroupRecordShape} from '../../domain/directoryGroups';
import {personRolePluralLabels} from '../../domain/people';

/**
 * DEC-563. The one place that decides whether a group id may be written onto a person, truck or machine
 * row. Shared by the profile writes (SqliteLoadRepository) and the group writes
 * (SqliteDirectoryGroupRepository) so the rule cannot drift between them.
 */
export type GroupRow = {id:string;name:string;belongs_to:DirectoryBelongsTo;is_active:number};

const recordPlural=(record:GroupRecordShape)=>record.kind==='person'?personRolePluralLabels[record.role]:record.kind==='truck'?'Trucks':'Machines';

export async function readGroup(db:SQLiteDatabase,groupId:string):Promise<GroupRow>{
  if(typeof groupId!=='string'||!groupId)throw new Error('The group was not found.');
  const row=await db.getFirstAsync<GroupRow>('SELECT id,name,belongs_to,is_active FROM custom_directories WHERE id=?',groupId);
  if(!row)throw new Error('The group was not found.');
  return row;
}

/** An active group of a record kind (any role for people), else a clear error. */
export async function requireActiveGroup(db:SQLiteDatabase,groupId:string):Promise<GroupRow&{belongs_to:DirectoryGroupKind}>{
  const row=await readGroup(db,groupId);
  if(row.is_active!==1)throw new Error(`${row.name} is archived.`);
  if(!isDirectoryGroupKind(row.belongs_to))throw new Error(`${row.name} is not a group of people, trucks or machines.`);
  return row as GroupRow&{belongs_to:DirectoryGroupKind};
}

/** Checks that the group exists, is active and fits the record; returns the group. */
export async function requireGroupFor(db:SQLiteDatabase,groupId:string,record:GroupRecordShape):Promise<GroupRow>{
  const row=await readGroup(db,groupId);
  if(row.is_active!==1)throw new Error(`${row.name} is archived.`);
  if(groupFitsRecord({belongsTo:row.belongs_to},record))return row;
  if(record.kind==='person'&&isDirectoryGroupKind(row.belongs_to)&&row.belongs_to!=='truck'&&row.belongs_to!=='machine')
    throw new Error(`${row.name} is a group of ${directoryGroupKindLabels[row.belongs_to]}.`);
  throw new Error(`${row.name} is not a group of ${recordPlural(record)}.`);
}

/** The group id to store for a draft: undefined means "not given", null clears; anything else is checked. */
export async function resolveDraftGroupId(db:SQLiteDatabase,groupId:string|null|undefined,record:GroupRecordShape):Promise<string|null|undefined>{
  if(groupId===undefined)return undefined;
  if(groupId===null||groupId==='')return null;
  return (await requireGroupFor(db,groupId,record)).id;
}
