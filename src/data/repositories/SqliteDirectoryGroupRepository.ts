import type {SQLiteDatabase} from 'expo-sqlite';

import {customDirectoryNameKey,directoryGroupKindLabels,normalizeCustomDirectoryText,type DirectoryBelongsTo,type DirectoryGroupKind} from '../../domain/customDirectories';
import {
  classifyEntryMove,groupFitsRecord,groupRecordsByDirectory,normalizeTruckPlate,recordKindOfGroup,
  type EntryMovePreviewItem,type EntryMoveSelection,type GroupHeadingSource,type GroupRecordKind,
} from '../../domain/directoryGroups';
import {loadLocalDate} from '../../domain/loadCorrection';
import type {MachineProfile,TruckProfile} from '../../domain/loads';
import {isPersonRole,personNameKey,personRoleLabels,type PersonProfile,type PersonRole,type PersonRoleChange,type TruckCrewRole} from '../../domain/people';
import type {DirectoryGroupRepository,EntryMoveResult,GroupedRecords,GroupMembers,TruckCrewHints,TruckLastDriver} from './DirectoryGroupRepository';
import {requireActiveGroup,type GroupRow} from './directoryGroupChecks';
import {SqliteLoadRepository} from './SqliteLoadRepository';

type DirectoryRow={id:string;name:string;belongs_to:DirectoryBelongsTo;display_order:number;is_active:number};
type EntryRow={id:string;directory_id:string;name:string;identifier:string|null;notes:string|null;is_active:number};
type MemberRow={id:string;name:string;group_id:string|null;person_role?:PersonRole;role_history_json?:string|null;is_active:number};

const TABLES:Record<GroupRecordKind,{table:'driver_profiles'|'truck_profiles'|'machine_profiles';entity:string;label:string}>={
  person:{table:'driver_profiles',entity:'person',label:'name'},
  truck:{table:'truck_profiles',entity:'truckProfile',label:'plate'},
  machine:{table:'machine_profiles',entity:'machineProfile',label:'name'},
};
const isSystem=(id:string)=>id.startsWith('system_');
const makeId=(prefix:string)=>`${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,10)}`;
const joinNotes=(...values:(string|null|undefined)[])=>values.map(value=>(value??'').trim()).filter(Boolean).join('\n')||null;
const article=(role:PersonRole)=>role==='operator'?'an':'a';

function history(value:string|null|undefined):PersonRoleChange[]{
  try{const parsed:unknown=JSON.parse(value||'[]');return Array.isArray(parsed)?parsed.filter((entry):entry is PersonRoleChange=>!!entry&&typeof entry==='object'&&isPersonRole((entry as PersonRoleChange).fromRole)&&isPersonRole((entry as PersonRoleChange).toRole)):[];}
  catch{return [];}
}

function uniqueIds(values:unknown,empty:string):string[]{
  if(!Array.isArray(values))throw new Error(empty);
  const ids=[...new Set(values)];
  if(!ids.length)throw new Error(empty);
  if(ids.some(id=>typeof id!=='string'||!id))throw new Error('A selected record was not found.');
  return ids as string[];
}

/**
 * DEC-563. Groups of real records. Reads go through the same profile mapping the People, Trucks and
 * Machines screens use (SqliteLoadRepository.getDirectoryProfiles); writes are parameterized, checked in
 * full before anything is written, and run in one transaction with their sync_outbox entries.
 */
export class SqliteDirectoryGroupRepository implements DirectoryGroupRepository{
  private readonly profiles:SqliteLoadRepository;
  constructor(private readonly db:SQLiteDatabase){this.profiles=new SqliteLoadRepository(db);}

  async listGroupedRecords(options:{includeInactive?:boolean}={}):Promise<GroupedRecords>{
    const [all,groups]=await Promise.all([this.profiles.getDirectoryProfiles(),this.groupHeadings()]);
    // Each list gets only its own kind of heading: people groups (any role), truck groups, machine groups.
    const headings=(kind:GroupRecordKind)=>groups.filter(group=>group.belongsTo!=='own'&&group.belongsTo!=='title'&&recordKindOfGroup(group.belongsTo)===kind);
    const keep=<T extends {id:string;isActive:boolean}>(records:T[])=>records.filter(record=>!isSystem(record.id)&&(options.includeInactive||record.isActive));
    return {
      people:groupRecordsByDirectory(keep(all.people),headings('person'),(person,group)=>groupFitsRecord(group,{kind:'person',role:person.role})),
      trucks:groupRecordsByDirectory(keep(all.trucks),headings('truck'),(_truck,group)=>groupFitsRecord(group,{kind:'truck'})),
      machines:groupRecordsByDirectory(keep(all.machines),headings('machine'),(_machine,group)=>groupFitsRecord(group,{kind:'machine'})),
    };
  }

  async listGroupMembers(groupId:string):Promise<GroupMembers>{
    const all=await this.profiles.getDirectoryProfiles();
    const member=<T extends {id:string;groupId?:string|null}>(records:T[])=>records.filter(record=>!isSystem(record.id)&&record.groupId===groupId);
    return {people:member(all.people),trucks:member(all.trucks),machines:member(all.machines)};
  }

  async setGroupMembers(groupId:string,recordIds:readonly string[]):Promise<{added:number;removed:number}>{
    const group=await requireActiveGroup(this.db,groupId);
    const kind=recordKindOfGroup(group.belongs_to);
    const ids=Array.isArray(recordIds)&&recordIds.length===0?[]:uniqueIds(recordIds,'Select at least one record.');
    const rows=await this.readMembers(kind,ids);
    for(const row of rows)this.assertFits(group,kind,row);
    const {table,entity}=TABLES[kind];
    const current=(await this.db.getAllAsync<{id:string}>(`SELECT id FROM ${table} WHERE group_id=?`,group.id)).map(row=>row.id);
    const added=ids.filter(id=>!current.includes(id)),removed=current.filter(id=>!ids.includes(id));
    const now=new Date().toISOString();
    await this.db.withTransactionAsync(async()=>{
      for(const id of added)await this.writeGroup(table,entity,id,group.id,now);
      for(const id of removed)await this.writeGroup(table,entity,id,null,now);
    });
    return {added:added.length,removed:removed.length};
  }

  async moveRecordsToGroup(kind:GroupRecordKind,recordIds:readonly string[],groupId:string|null):Promise<{moved:number}>{
    if(!(kind in TABLES))throw new Error('Choose people, trucks or machines.');
    const ids=uniqueIds(recordIds,'Select at least one record.');
    const rows=await this.readMembers(kind,ids);
    let target:GroupRow&{belongs_to:DirectoryGroupKind}|null=null;
    if(groupId!==null){
      target=await requireActiveGroup(this.db,groupId);
      if(recordKindOfGroup(target.belongs_to)!==kind)throw new Error(`${target.name} is a group of ${directoryGroupKindLabels[target.belongs_to]}.`);
      for(const row of rows)this.assertFits(target,kind,row);
    }
    const {table,entity}=TABLES[kind];const now=new Date().toISOString();
    // A record of an archived group already reads as No group; its stored group is kept for a restore.
    const archived=new Set(target?[]:(await this.groupHeadings()).filter(group=>!group.isActive).map(group=>group.id));
    const moving=rows.filter(row=>!row.group_id||!archived.has(row.group_id)).map(row=>row.id);
    await this.db.withTransactionAsync(async()=>{for(const id of moving)await this.writeGroup(table,entity,id,target?.id??null,now);});
    return {moved:moving.length};
  }

  async previewEntryMove(directoryId:string,entryIds:readonly string[],plates?:Readonly<Record<string,string>>):Promise<EntryMovePreviewItem[]>{
    const group=await requireActiveGroup(this.db,directoryId);
    const entries=await this.readEntries(group,uniqueIds(entryIds,'Select at least one name.'));
    return this.classify(group,entries,plates);
  }

  async moveEntries(directoryId:string,selections:readonly EntryMoveSelection[]):Promise<EntryMoveResult>{
    const group=await requireActiveGroup(this.db,directoryId);
    if(!Array.isArray(selections))throw new Error('Select at least one name.');
    const ids=uniqueIds(selections.map(selection=>selection?.entryId),'Select at least one name.');
    if(ids.length!==selections.length)throw new Error('A name was selected twice.');
    const plates:Record<string,string>={};
    for(const selection of selections){
      if(selection.plate!==undefined){if(typeof selection.plate!=='string')throw new Error('Enter the number plate as text.');plates[selection.entryId]=selection.plate;}
    }
    const entries=await this.readEntries(group,ids);
    const items=await this.classify(group,entries,plates);
    const byEntry=new Map(entries.map(entry=>[entry.id,entry]));
    const kind=recordKindOfGroup(group.belongs_to);
    // Every refusal happens here, before anything is written.
    for(const [index,item] of items.entries()){
      const choice=selections[index]!;
      if(item.status==='ambiguous')throw new Error(`${item.name}: more than one saved record has this name. Choose the right one with Choose existing instead.`);
      if(item.status==='invalid')throw new Error(item.plate?`${item.name}: ${item.message}`:`${item.name} needs a number plate.`);
      if(item.needsReactivation&&choice.reactivate!==true)throw new Error(`${item.name} is deactivated. Choose to reactivate it, or leave this name out.`);
      if(item.needsRoleChange&&choice.changeRole!==true)throw new Error(`${item.name} is saved as ${article(item.existing!.role!)} ${personRoleLabels[item.existing!.role!]}. Choose to change the role, or leave this name out.`);
    }
    const takenIdentifiers=new Set((await this.db.getAllAsync<{identifier:string}>("SELECT identifier FROM machine_profiles WHERE identifier IS NOT NULL AND identifier<>''")).map(row=>row.identifier.toLocaleLowerCase('en-US')));
    const existingRows=new Map<string,MemberRow>();
    for(const item of items)if(item.existing)existingRows.set(item.existing.id,(await this.readMembers(kind,[item.existing.id]))[0]!);
    const result:EntryMoveResult={created:0,linked:0,roleChanged:0,reactivated:0,archivedEntryIds:[],recordIdsByEntryId:{}};
    const now=new Date().toISOString();
    const {table,entity}=TABLES[kind];
    await this.db.withTransactionAsync(async()=>{
      const createdByKey=new Map<string,string>();
      for(const item of items){
        const entry=byEntry.get(item.entryId)!;
        let recordId:string;
        if(item.existing){
          recordId=item.existing.id;
          const row=existingRows.get(recordId)!;
          const role=kind==='person'?group.belongs_to as PersonRole:null;
          const changeRole=kind==='person'&&row.person_role!==role;
          const nextHistory=changeRole?JSON.stringify([...history(row.role_history_json),{changedAt:now,fromRole:row.person_role!,toRole:role!}]):null;
          if(kind==='person'){
            await this.db.runAsync('UPDATE driver_profiles SET group_id=?,is_active=1,person_role=?,role_history_json=COALESCE(?,role_history_json),updated_at=? WHERE id=?',group.id,role,nextHistory,now,recordId);
          }else{
            await this.db.runAsync(`UPDATE ${table} SET group_id=?,is_active=1,updated_at=? WHERE id=?`,group.id,now,recordId);
          }
          await this.enqueue(entity,recordId,{id:recordId,groupId:group.id,isActive:true,...(changeRole?{role}:{}),updatedAt:now});
          result.linked+=1;if(changeRole)result.roleChanged+=1;if(row.is_active!==1)result.reactivated+=1;
        }else{
          const key=kind==='truck'?item.plate!:kind==='person'?personNameKey(item.name):customDirectoryNameKey(item.name);
          const already=createdByKey.get(key);
          if(already){
            recordId=already;result.linked+=1;
          }else{
            recordId=await this.createRecord(group.belongs_to,item,entry,takenIdentifiers,now);
            createdByKey.set(key,recordId);result.created+=1;
          }
        }
        await this.db.runAsync('UPDATE custom_directory_entries SET is_active=0,updated_at=? WHERE id=?',now,entry.id);
        await this.enqueue('customDirectoryEntry',entry.id,{id:entry.id,isActive:false,movedTo:{kind,recordId},updatedAt:now});
        result.archivedEntryIds.push(entry.id);result.recordIdsByEntryId[entry.id]=recordId;
      }
    });
    return result;
  }

  async getTruckCrewHints(today?:string):Promise<TruckCrewHints>{
    const day=today??loadLocalDate(new Date().toISOString());
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||Number.isNaN(Date.parse(`${day}T00:00:00Z`)))throw new Error('Choose a valid date.');
    const shift=(days:number)=>{const date=new Date(`${day}T00:00:00Z`);date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);};
    const [trucks,todayRows,lastRows]=await Promise.all([
      this.profiles.getDirectoryProfiles().then(all=>all.trucks),
      // A one-day margin on each side covers any time zone; the exact local date is checked below.
      this.db.getAllAsync<{truck_profile_id:string;confirmed_at:string}>(`SELECT l.truck_profile_id,l.confirmed_at FROM loads l
        WHERE l.status<>'Cancelled' AND COALESCE(l.is_archived,0)=0 AND l.truck_profile_id IS NOT NULL AND l.confirmed_at>=? AND l.confirmed_at<?`,shift(-1),shift(2)),
      this.db.getAllAsync<{truck_profile_id:string;driver_profile_id:string;name:string;person_role:string;confirmed_at:string}>(`SELECT truck_profile_id,driver_profile_id,name,person_role,confirmed_at FROM (
        SELECT l.truck_profile_id,l.driver_profile_id,d.name,d.person_role,l.confirmed_at,
          ROW_NUMBER() OVER (PARTITION BY l.truck_profile_id ORDER BY l.confirmed_at DESC,l.entered_at DESC,l.id DESC) rn
        FROM loads l JOIN driver_profiles d ON d.id=l.driver_profile_id
        WHERE l.status<>'Cancelled' AND COALESCE(l.is_archived,0)=0 AND l.truck_profile_id IS NOT NULL
          AND d.is_active=1 AND d.person_role IN ('driver','operator') AND substr(d.id,1,7)<>'system_'
      ) WHERE rn=1`),
    ]);
    const lastDriverByTruckId:Record<string,TruckLastDriver>={};
    for(const row of lastRows)lastDriverByTruckId[row.truck_profile_id]={personId:row.driver_profile_id,name:row.name,role:row.person_role as TruckCrewRole,lastTripAt:row.confirmed_at};
    const usage=new Map<string,{trips:number;lastTripAt:string}>();
    for(const row of todayRows){
      if(loadLocalDate(row.confirmed_at)!==day)continue;
      const current=usage.get(row.truck_profile_id);
      if(!current)usage.set(row.truck_profile_id,{trips:1,lastTripAt:row.confirmed_at});
      else{current.trips+=1;if(Date.parse(row.confirmed_at)>Date.parse(current.lastTripAt))current.lastTripAt=row.confirmed_at;}
    }
    const usedToday=trucks
      .filter(truck=>truck.isActive&&!isSystem(truck.id)&&usage.has(truck.id))
      .map(truck=>({truck,...usage.get(truck.id)!,lastDriver:lastDriverByTruckId[truck.id]??null}))
      .sort((a,b)=>Date.parse(b.lastTripAt)-Date.parse(a.lastTripAt));
    return {usedToday,lastDriverByTruckId};
  }

  private async groupHeadings():Promise<GroupHeadingSource[]>{
    return (await this.db.getAllAsync<DirectoryRow>('SELECT id,name,belongs_to,display_order,is_active FROM custom_directories ORDER BY display_order, name COLLATE NOCASE, id'))
      .map(row=>({id:row.id,name:row.name,belongsTo:row.belongs_to??'own',displayOrder:row.display_order,isActive:row.is_active===1}));
  }

  /** Every id must be a real (non-system) record of the kind; otherwise nothing is changed. */
  private async readMembers(kind:GroupRecordKind,ids:readonly string[]):Promise<MemberRow[]>{
    const {table,label}=TABLES[kind];
    const columns=kind==='person'?`id,${label} name,group_id,person_role,role_history_json,is_active`:`id,${label} name,group_id,is_active`;
    const rows:MemberRow[]=[];
    for(const id of ids){
      const row=isSystem(id)?null:await this.db.getFirstAsync<MemberRow>(`SELECT ${columns} FROM ${table} WHERE id=?`,id);
      if(!row)throw new Error('A selected record was not found.');
      rows.push(row);
    }
    return rows;
  }

  private assertFits(group:GroupRow&{belongs_to:DirectoryGroupKind},kind:GroupRecordKind,row:MemberRow):void{
    if(kind==='person'){
      if(row.person_role!==group.belongs_to)throw new Error(`${row.name} is ${article(row.person_role!)} ${personRoleLabels[row.person_role!]}; ${group.name} is a group of ${directoryGroupKindLabels[group.belongs_to]}.`);
    }else if(recordKindOfGroup(group.belongs_to)!==kind)throw new Error(`${group.name} is a group of ${directoryGroupKindLabels[group.belongs_to]}.`);
  }

  private async readEntries(group:GroupRow,ids:readonly string[]):Promise<EntryRow[]>{
    const entries:EntryRow[]=[];
    for(const id of ids){
      const row=await this.db.getFirstAsync<EntryRow>('SELECT id,directory_id,name,identifier,notes,is_active FROM custom_directory_entries WHERE id=? AND directory_id=? AND is_active=1',id,group.id);
      if(!row)throw new Error(`An entry was not found in ${group.name}.`);
      entries.push(row);
    }
    return entries;
  }

  private async classify(group:GroupRow&{belongs_to:DirectoryGroupKind},entries:readonly EntryRow[],plates?:Readonly<Record<string,string>>):Promise<EntryMovePreviewItem[]>{
    const all=await this.profiles.getDirectoryProfiles();
    const real=<T extends {id:string}>(records:T[])=>records.filter(record=>!isSystem(record.id));
    return classifyEntryMove({
      kind:group.belongs_to,entries,plates,
      reservedPlates:all.trucks.filter(truck=>isSystem(truck.id)).map(truck=>truck.plate),
      people:real(all.people).map((person:PersonProfile)=>({id:person.id,name:person.name,role:person.role,isActive:person.isActive,groupId:person.groupId??null})),
      trucks:real(all.trucks).map((truck:TruckProfile)=>({id:truck.id,plate:truck.plate,isActive:truck.isActive,groupId:truck.groupId??null})),
      machines:real(all.machines).map((machine:MachineProfile)=>({id:machine.id,name:machine.name,isActive:machine.isActive,groupId:machine.groupId??null})),
    });
  }

  /** A new record in the group from a typed entry. The entry's identifier and notes are kept on the record. */
  private async createRecord(kind:DirectoryGroupKind,item:EntryMovePreviewItem,entry:EntryRow,takenIdentifiers:Set<string>,now:string):Promise<string>{
    const name=normalizeCustomDirectoryText(item.name);
    if(kind==='truck'){
      const id=makeId('truck');
      const notes=joinNotes(item.plateSource!=='name'&&normalizeTruckPlate(name)!==item.plate?name:null,entry.notes);
      await this.db.runAsync('INSERT INTO truck_profiles (id,plate,notes,group_id,is_active,created_at,updated_at) VALUES (?,?,?,?,1,?,?)',id,item.plate,notes,entry.directory_id,now,now);
      await this.enqueue('truckProfile',id,{id,plate:item.plate,makeModel:null,capacityKg:null,ownerName:null,notes,isActive:true,groupId:entry.directory_id});
      return id;
    }
    if(kind==='machine'){
      const id=makeId('machine');
      const identifier=normalizeCustomDirectoryText(entry.identifier)||null;
      const free=identifier!==null&&!takenIdentifiers.has(identifier.toLocaleLowerCase('en-US'));
      if(free)takenIdentifiers.add(identifier.toLocaleLowerCase('en-US'));
      const notes=joinNotes(free?null:identifier,entry.notes);
      await this.db.runAsync('INSERT INTO machine_profiles (id,name,machine_type,identifier,notes,group_id,is_active,created_at,updated_at) VALUES (?,?,NULL,?,?,?,1,?,?)',id,name,free?identifier:null,notes,entry.directory_id,now,now);
      await this.enqueue('machineProfile',id,{id,name,machineType:null,identifier:free?identifier:null,notes,isActive:true,groupId:entry.directory_id});
      return id;
    }
    const id=makeId('person');
    const notes=joinNotes(entry.identifier,entry.notes);
    await this.db.runAsync(`INSERT INTO driver_profiles (id,name,phone,license_number,notes,is_active,created_at,updated_at,person_role,job_title,role_history_json,group_id)
      VALUES (?,?,NULL,NULL,?,1,?,?,?,NULL,'[]',?)`,id,name,notes,now,now,kind,entry.directory_id);
    await this.enqueue('person',id,{id,name,role:kind,notes,isActive:true,roleHistory:[],groupId:entry.directory_id,createdAt:now,updatedAt:now});
    return id;
  }

  private async writeGroup(table:string,entity:string,id:string,groupId:string|null,now:string):Promise<void>{
    await this.db.runAsync(`UPDATE ${table} SET group_id=?,updated_at=? WHERE id=?`,groupId,now,id);
    await this.enqueue(entity,id,{id,groupId,updatedAt:now});
  }

  private async enqueue(entityType:string,entityId:string,payload:unknown):Promise<void>{
    await this.db.runAsync("INSERT INTO sync_outbox (entity_type,entity_id,operation,payload_json,created_at) VALUES (?,?,'upsert',?,?)",entityType,entityId,JSON.stringify(payload),new Date().toISOString());
  }
}
