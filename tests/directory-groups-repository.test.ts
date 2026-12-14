import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';

import {SqliteCustomDirectoryRepository} from '../src/data/repositories/SqliteCustomDirectoryRepository';
import {SqliteDirectoryGroupRepository} from '../src/data/repositories/SqliteDirectoryGroupRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {addCustomResourceEntry} from '../src/domain/customDirectories';
import {emptyDailyReport} from '../src/domain/projectReports';
import {recordsDatabase} from './support/recordFixtures';
import {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** DEC-563. Directory groups over the real People, Trucks and Machines records. */
const open:SqliteTestDatabase[]=[];const files:string[]=[];
afterEach(()=>{for(const database of open.splice(0))database.close();for(const file of files.splice(0))fs.rmSync(file,{force:true});});

async function setup(){
  const fixture=await recordsDatabase(open);
  const db=fixture.db;
  return {...fixture,db,directories:new SqliteCustomDirectoryRepository(db as never),groups:new SqliteDirectoryGroupRepository(db as never),loads:new SqliteLoadRepository(db as never),reports:new SqliteProjectReportRepository(db as never)};
}
const groupOf=(db:SqliteTestDatabase,table:string,id:string)=>(db.raw.prepare(`SELECT group_id FROM ${table} WHERE id=?`).get(id) as {group_id:string|null}).group_id;
const outbox=(db:SqliteTestDatabase)=>db.raw.prepare('SELECT entity_type,entity_id FROM sync_outbox ORDER BY id').all() as {entity_type:string;entity_id:string}[];

describe('Belongs to',()=>{
  it('creates directories that belong to a kind or a typed title; title is kept only for a title',async()=>{
    const {directories}=await setup();
    const drivers=await directories.createDirectory({name:'Outside drivers',belongsTo:'driver',title:'ignored'});
    const tanks=await directories.createDirectory({name:'Water tanks',belongsTo:'title',title:'  Site   supplies '});
    const engineers=await directories.createDirectory({name:'Engineers'});
    expect([drivers,tanks,engineers].map(value=>[value.belongsTo,value.title])).toEqual([['driver',null],['title','Site supplies'],['own',null]]);
    await expect(directories.createDirectory({name:'X',belongsTo:'boss' as never})).rejects.toThrow('Choose what the directory belongs to.');
    await expect(directories.createDirectory({name:'Y',belongsTo:'title',title:'x'.repeat(61)})).rejects.toThrow('60 characters or fewer');
  });

  it('keeps Belongs to when an update omits it; changing an own list to a group keeps its typed entries',async()=>{
    const {directories}=await setup();
    const hired=await directories.createDirectory({name:'Hired'});
    const entry=await directories.createEntry(hired.id,{name:'Walid'});
    expect((await directories.updateDirectory(hired.id,{name:'Hired drivers',belongsTo:'driver'})).belongsTo).toBe('driver');
    expect((await directories.updateDirectory(hired.id,{name:'Hired drivers 2'})).belongsTo).toBe('driver');
    expect((await directories.listEntries(hired.id)).map(value=>[value.id,value.isActive])).toEqual([[entry.id,true]]);
  });

  it('refuses to change Belongs to while the group has members of another kind',async()=>{
    const {directories,groups,db}=await setup();
    const group=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    await groups.setGroupMembers(group.id,['driver']);
    await expect(directories.updateDirectory(group.id,{name:'Company drivers',belongsTo:'truck'})).rejects.toThrow('Company drivers has 1 member that would not fit. Move them to another group or to No group first.');
    await expect(directories.updateDirectory(group.id,{name:'Company drivers',belongsTo:'own'})).rejects.toThrow('would not fit');
    expect(groupOf(db,'driver_profiles','driver')).toBe(group.id);
    await groups.setGroupMembers(group.id,[]);
    expect((await directories.updateDirectory(group.id,{name:'Company trucks',belongsTo:'truck'})).belongsTo).toBe('truck');
  });
});

describe('membership',()=>{
  it('adds a new person, truck and machine straight into a group, and refuses a group that does not fit',async()=>{
    const {directories,loads}=await setup();
    const drivers=await directories.createDirectory({name:'Outside drivers',belongsTo:'driver'});
    const operators=await directories.createDirectory({name:'Day operators',belongsTo:'operator'});
    const tippers=await directories.createDirectory({name:'Tippers',belongsTo:'truck'});
    const generators=await directories.createDirectory({name:'Generators',belongsTo:'machine'});
    const own=await directories.createDirectory({name:'Engineers'});
    expect((await loads.createPerson({name:'Fadi',role:'driver',groupId:drivers.id})).groupId).toBe(drivers.id);
    expect((await loads.createTruck({plate:'t 404',groupId:tippers.id})).groupId).toBe(tippers.id);
    expect((await loads.createMachine({name:'Generator 1',groupId:generators.id})).groupId).toBe(generators.id);
    await expect(loads.createPerson({name:'Rami',role:'driver',groupId:operators.id})).rejects.toThrow('Day operators is a group of Operators.');
    await expect(loads.createTruck({plate:'T 1',groupId:own.id})).rejects.toThrow('Engineers is not a group of Trucks.');
    await expect(loads.createMachine({name:'M',groupId:'missing'})).rejects.toThrow('The group was not found.');
    await directories.setDirectoryActive(tippers.id,false);
    await expect(loads.createTruck({plate:'T 2',groupId:tippers.id})).rejects.toThrow('Tippers is archived.');
    expect((await loads.getDirectoryProfiles()).people.find(person=>person.name==='Rami')).toBeUndefined();
  });

  it('an edit of a truck or machine keeps its group unless the edit names another group or No group',async()=>{
    const {directories,loads}=await setup();
    const tippers=await directories.createDirectory({name:'Tippers',belongsTo:'truck'});
    const generators=await directories.createDirectory({name:'Generators',belongsTo:'machine'});
    const truck=await loads.createTruck({plate:'T 1',groupId:tippers.id});
    expect((await loads.updateTruck(truck.id,{plate:'T 1',notes:'Blue'})).groupId).toBe(tippers.id);
    await expect(loads.updateTruck(truck.id,{plate:'T 1',groupId:generators.id})).rejects.toThrow('Generators is not a group of Trucks.');
    expect((await loads.updateTruck(truck.id,{plate:'T 1',groupId:null})).groupId).toBeNull();
    const machine=await loads.createMachine({name:'Gen'});
    expect((await loads.updateMachine(machine.id,{name:'Gen',groupId:generators.id})).groupId).toBe(generators.id);
    expect((await loads.updateMachine(machine.id,{name:'Gen 1'})).groupId).toBe(generators.id);
  });

  it('a role change removes the person from their group; an edit that keeps the role keeps it',async()=>{
    const {directories,groups,loads,db}=await setup();
    const drivers=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    await groups.setGroupMembers(drivers.id,['driver']);
    expect((await loads.updatePerson('driver',{name:'Omar K',role:'driver'})).groupId).toBe(drivers.id);
    const changed=await loads.updatePerson('driver',{name:'Omar K',role:'worker'});
    expect(changed.groupId).toBeNull();
    expect(groupOf(db,'driver_profiles','driver')).toBeNull();
    expect(changed.roleHistory.at(-1)).toMatchObject({fromRole:'driver',toRole:'worker'});
  });

  it('Choose existing sets exactly the ticked members in one step; unticking leaves the group; a person of another role is refused',async()=>{
    const {directories,groups,loads,db}=await setup();
    const company=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    const outside=await directories.createDirectory({name:'Outside drivers',belongsTo:'driver'});
    const samir=await loads.createPerson({name:'Samir',role:'driver',groupId:company.id});
    const fadi=await loads.createPerson({name:'Fadi',role:'driver'});
    const ziad=await loads.createPerson({name:'Ziad',role:'operator'});
    expect(await groups.setGroupMembers(outside.id,[samir.id,fadi.id])).toEqual({added:2,removed:0});
    expect(groupOf(db,'driver_profiles',samir.id)).toBe(outside.id);
    expect(await groups.setGroupMembers(outside.id,[fadi.id])).toEqual({added:0,removed:1});
    expect(groupOf(db,'driver_profiles',samir.id)).toBeNull();
    await expect(groups.setGroupMembers(outside.id,[fadi.id,ziad.id])).rejects.toThrow('Ziad is an Operator; Outside drivers is a group of Drivers.');
    await expect(groups.setGroupMembers(outside.id,['nobody'])).rejects.toThrow('A selected record was not found.');
    expect(groupOf(db,'driver_profiles',fadi.id)).toBe(outside.id);
    expect((await groups.listGroupMembers(outside.id)).people.map(person=>person.name)).toEqual(['Fadi']);
  });

  it('moves several records at once, to a group or to No group, all or nothing',async()=>{
    const {directories,groups,loads,db}=await setup();
    const tippers=await directories.createDirectory({name:'Tippers',belongsTo:'truck'});
    const second=await loads.createTruck({plate:'T 202'});
    const before=outbox(db).length;
    expect(await groups.moveRecordsToGroup('truck',['truck',second.id],tippers.id)).toEqual({moved:2});
    expect([groupOf(db,'truck_profiles','truck'),groupOf(db,'truck_profiles',second.id)]).toEqual([tippers.id,tippers.id]);
    expect(outbox(db).slice(before).map(row=>row.entity_type)).toEqual(['truckProfile','truckProfile']);
    await expect(groups.moveRecordsToGroup('truck',[second.id,'missing'],null)).rejects.toThrow('A selected record was not found.');
    expect(groupOf(db,'truck_profiles',second.id)).toBe(tippers.id);
    await expect(groups.moveRecordsToGroup('machine',['truck'],null)).rejects.toThrow('A selected record was not found.');
    await expect(groups.moveRecordsToGroup('truck',[],tippers.id)).rejects.toThrow('Select at least one record.');
    expect(await groups.moveRecordsToGroup('truck',[second.id],null)).toEqual({moved:1});
    expect(groupOf(db,'truck_profiles',second.id)).toBeNull();
  });

  it('an archived group keeps its members stored but lists them under No group until it is restored',async()=>{
    const {directories,groups}=await setup();
    const company=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    await groups.setGroupMembers(company.id,['driver']);
    await directories.setDirectoryActive(company.id,false);
    let people=(await groups.listGroupedRecords()).people;
    expect(people.map(section=>[section.group?.name??'No group',section.records.map(person=>person.id)])).toEqual([['No group',['driver']]]);
    expect(people[0]!.records[0]!.groupId).toBe(company.id);
    await expect(groups.moveRecordsToGroup('person',['driver'],company.id)).rejects.toThrow('Company drivers is archived.');
    await directories.setDirectoryActive(company.id,true);
    people=(await groups.listGroupedRecords()).people;
    expect(people.map(section=>[section.group?.name??'No group',section.records.map(person=>person.id)])).toEqual([['Company drivers',['driver']],['No group',[]]]);
  });

  it('lists groups in directory display order with No group last, active records only by default',async()=>{
    const {directories,groups,loads}=await setup();
    const company=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    const operators=await directories.createDirectory({name:'Day operators',belongsTo:'operator'});
    const outside=await directories.createDirectory({name:'Outside drivers',belongsTo:'driver'});
    await directories.moveDirectory(outside.id,-1);
    await loads.createPerson({name:'Ziad',role:'operator',groupId:operators.id});
    await loads.createPerson({name:'Fadi',role:'driver',groupId:outside.id});
    const gone=await loads.createPerson({name:'Gone',role:'driver',groupId:company.id});
    await loads.setPersonActive(gone.id,false);
    const machine=await loads.createMachine({name:'Loader'});
    const grouped=await groups.listGroupedRecords();
    expect(grouped.people.map(section=>[section.group?.name??'No group',section.records.map(person=>person.name)])).toEqual([['Company drivers',[]],['Outside drivers',['Fadi']],['Day operators',['Ziad']],['No group',['Omar']]]);
    expect(grouped.trucks.map(section=>[section.group?.name??'No group',section.records.map(truck=>truck.plate)])).toEqual([['No group',['B123']]]);
    expect(grouped.machines.at(-1)!.records.map(value=>value.id)).toEqual([machine.id]);
    expect((await groups.listGroupedRecords({includeInactive:true})).people[0]!.records.map(person=>person.name)).toEqual(['Gone']);
  });
});

describe('moving typed names into the real list',()=>{
  async function hiredDrivers(){
    const context=await setup();
    const hired=await context.directories.createDirectory({name:'Hired drivers'});
    const walid=await context.directories.createEntry(hired.id,{name:'Walid Henn',identifier:'Staff 17',notes:'Night shift'});
    const omar=await context.directories.createEntry(hired.id,{name:'omar'});
    const tarek=await context.directories.createEntry(hired.id,{name:'Tarek'});
    await context.loads.createPerson({name:'Tarek',role:'worker'});
    const snapshots=addCustomResourceEntry([],hired,walid,[hired.id]);
    await context.reports.saveReport({...emptyDailyReport('road'),workDate:'2026-08-20',workDescription:'Work',customResources:snapshots});
    await context.directories.updateDirectory(hired.id,{name:'Hired drivers',belongsTo:'driver'});
    return {...context,hired,walid,omar,tarek,snapshots};
  }

  it('previews new, existing and other-role names without saving anything',async()=>{
    const {groups,hired,walid,omar,tarek,db}=await hiredDrivers();
    const before=outbox(db).length;
    const preview=await groups.previewEntryMove(hired.id,[walid.id,omar.id,tarek.id]);
    expect(preview.map(item=>[item.name,item.status,item.includedByDefault,item.existing?.id??null])).toEqual([['Walid Henn','new',true,null],['omar','exists',true,'driver'],['Tarek','other_role',false,expect.any(String)]]);
    expect(outbox(db).length).toBe(before);
    await expect(groups.previewEntryMove(hired.id,['missing'])).rejects.toThrow('An entry was not found in Hired drivers.');
  });

  it('moves in one step: creates, links, archives the moved entries, leaves the rest, and keeps Daily Reports unchanged',async()=>{
    const {groups,directories,loads,reports,hired,walid,omar,tarek,snapshots,db}=await hiredDrivers();
    const result=await groups.moveEntries(hired.id,[{entryId:walid.id},{entryId:omar.id}]);
    expect(result).toMatchObject({created:1,linked:1,roleChanged:0,reactivated:0,archivedEntryIds:[walid.id,omar.id]});
    const people=(await loads.getDirectoryProfiles()).people;
    const created=people.find(person=>person.name==='Walid Henn')!;
    expect(created).toMatchObject({role:'driver',groupId:hired.id,notes:'Staff 17\nNight shift'});
    expect(people.filter(person=>person.name.toLowerCase()==='omar')).toHaveLength(1);
    expect(groupOf(db,'driver_profiles','driver')).toBe(hired.id);
    expect(result.recordIdsByEntryId).toEqual({[walid.id]:created.id,[omar.id]:'driver'});
    expect((await directories.listEntries(hired.id)).map(entry=>[entry.name,entry.isActive])).toEqual([['Walid Henn',false],['omar',false],['Tarek',true]]);
    expect((await reports.listReports('road'))[0]!.customResources).toEqual(snapshots);
    expect(people.find(person=>person.name==='Tarek')!.role).toBe('worker');
    expect((await directories.listSelectionOptions()).map(option=>[option.directory.name,option.entries.map(entry=>entry.name)])).toEqual([['Hired drivers',['Tarek']]]);
  });

  it('changes the role of a person saved with another role only when chosen, and refuses a left-out case named without the choice',async()=>{
    const {groups,directories,loads,hired,tarek}=await hiredDrivers();
    await expect(groups.moveEntries(hired.id,[{entryId:tarek.id}])).rejects.toThrow('Tarek is saved as a Worker. Choose to change the role, or leave this name out.');
    expect((await directories.listEntries(hired.id)).find(entry=>entry.id===tarek.id)!.isActive).toBe(true);
    expect(await groups.moveEntries(hired.id,[{entryId:tarek.id,changeRole:true}])).toMatchObject({linked:1,roleChanged:1});
    const person=(await loads.getDirectoryProfiles()).people.find(value=>value.name==='Tarek')!;
    expect(person).toMatchObject({role:'driver',groupId:hired.id});
    expect(person.roleHistory.at(-1)).toMatchObject({fromRole:'worker',toRole:'driver'});
    expect((await directories.listSelectionOptions()).map(option=>option.entries.map(entry=>entry.name))).toEqual([['Walid Henn','omar']]);
  });

  it('links a deactivated match only when reactivation is chosen, never creating a duplicate',async()=>{
    const {groups,loads,directories}=await setup();
    const hired=await directories.createDirectory({name:'Hired',belongsTo:'driver'});
    const entry=await directories.createEntry(hired.id,{name:'Omar'});
    await loads.setPersonActive('driver',false);
    expect((await groups.previewEntryMove(hired.id,[entry.id]))[0]).toMatchObject({status:'inactive',includedByDefault:false,needsReactivation:true});
    await expect(groups.moveEntries(hired.id,[{entryId:entry.id}])).rejects.toThrow('Omar is deactivated. Choose to reactivate it, or leave this name out.');
    expect(await groups.moveEntries(hired.id,[{entryId:entry.id,reactivate:true}])).toMatchObject({linked:1,reactivated:1});
    expect((await loads.getDirectoryProfiles()).people.filter(person=>person.name==='Omar')).toEqual([expect.objectContaining({isActive:true,groupId:hired.id})]);
  });

  it('moves trucks with the plate from the identifier, the name, or an edited value; two entries with one plate become one truck',async()=>{
    const {groups,loads,directories,db}=await setup();
    const hired=await directories.createDirectory({name:'Hired trucks',belongsTo:'truck'});
    const blue=await directories.createEntry(hired.id,{name:'Blue tipper',identifier:'t 000404'});
    const known=await directories.createEntry(hired.id,{name:'b123'});
    const water=await directories.createEntry(hired.id,{name:'Old water truck'});
    const twin=await directories.createEntry(hired.id,{name:'Twin',identifier:'T 000404'});
    const preview=await groups.previewEntryMove(hired.id,[blue.id,known.id,water.id,twin.id],{[water.id]:'w 55'});
    expect(preview.map(item=>[item.status,item.plate,item.plateSource,item.plateCheck])).toEqual([['new','T 000404','identifier',false],['exists','B123','name',false],['new','W 55','edited',false],['duplicate','T 000404','identifier',false]]);
    await expect(groups.moveEntries(hired.id,[{entryId:water.id,plate:'   '}])).rejects.toThrow('Old water truck needs a number plate.');
    const result=await groups.moveEntries(hired.id,[{entryId:blue.id},{entryId:known.id},{entryId:water.id,plate:'w 55'},{entryId:twin.id}]);
    expect(result).toMatchObject({created:2,linked:2});
    const trucks=(await loads.getDirectoryProfiles()).trucks.filter(truck=>!truck.id.startsWith('system_'));
    expect(trucks.map(truck=>[truck.plate,truck.groupId]).sort()).toEqual([['B123',hired.id],['T 000404',hired.id],['W 55',hired.id]]);
    expect(trucks.find(truck=>truck.plate==='T 000404')!.notes).toBe('Blue tipper');
    expect(result.recordIdsByEntryId[twin.id]).toBe(result.recordIdsByEntryId[blue.id]);
    expect(db.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('moves machines and keeps an identifier already used by another machine in the notes',async()=>{
    const {groups,loads,directories}=await setup();
    await loads.createMachine({name:'Excavator',identifier:'EX-1'});
    const generators=await directories.createDirectory({name:'Generators',belongsTo:'machine'});
    const entry=await directories.createEntry(generators.id,{name:'Generator 1',identifier:'EX-1'});
    const other=await directories.createEntry(generators.id,{name:'Generator 2',identifier:'G-2'});
    await groups.moveEntries(generators.id,[{entryId:entry.id},{entryId:other.id}]);
    const machines=(await loads.getDirectoryProfiles()).machines;
    expect(machines.find(machine=>machine.name==='Generator 1')).toMatchObject({identifier:null,notes:'EX-1',groupId:generators.id});
    expect(machines.find(machine=>machine.name==='Generator 2')).toMatchObject({identifier:'G-2',groupId:generators.id});
  });

  it('refuses to move from a directory that is not a group, is archived, or with an entry already moved',async()=>{
    const {groups,directories}=await setup();
    const own=await directories.createDirectory({name:'Engineers'});
    const entry=await directories.createEntry(own.id,{name:'Rami'});
    await expect(groups.previewEntryMove(own.id,[entry.id])).rejects.toThrow('Engineers is not a group of people, trucks or machines.');
    await directories.updateDirectory(own.id,{name:'Engineers',belongsTo:'worker'});
    await directories.setEntryActive(entry.id,false);
    await expect(groups.moveEntries(own.id,[{entryId:entry.id}])).rejects.toThrow('An entry was not found in Engineers.');
    await directories.setEntryActive(entry.id,true);
    await directories.setDirectoryActive(own.id,false);
    await expect(groups.moveEntries(own.id,[{entryId:entry.id}])).rejects.toThrow('Engineers is archived.');
  });
});

describe('Make Receipt hints',()=>{
  it('lists trucks used today from non-cancelled loads and the last eligible driver of each truck',async()=>{
    const {groups,loads,companyLoad,db}=await setup();
    const samir=await loads.createPerson({name:'Samir',role:'driver'});
    const ziad=await loads.createPerson({name:'Ziad',role:'operator'});
    const worker=await loads.createPerson({name:'Wael',role:'worker'});
    const other=await loads.createTruck({plate:'T 303'});
    const idle=await loads.createTruck({plate:'T 909'});
    const set=(id:string,driver:string,truck:string)=>db.raw.prepare('UPDATE loads SET driver_profile_id=?,truck_profile_id=? WHERE id=?').run(driver,truck,id);
    set(companyLoad('sand',{day:'2026-09-02',time:'08:15:00'}),samir.id,'truck');
    set(companyLoad('sand',{day:'2026-09-02',time:'10:40:00'}),ziad.id,other.id);
    set(companyLoad('sand',{day:'2026-09-02',time:'11:00:00',status:'Cancelled'}),samir.id,idle.id);
    set(companyLoad('sand',{day:'2026-09-01',time:'07:00:00'}),samir.id,idle.id);
    set(companyLoad('sand',{day:'2026-09-02',time:'12:00:00'}),worker.id,other.id);
    const hints=await groups.getTruckCrewHints('2026-09-02');
    expect(hints.usedToday.map(value=>[value.truck.plate,value.trips,value.lastTripAt.slice(11,16),value.lastDriver?.name??null])).toEqual([['T 303',2,'12:00','Ziad'],['B123',1,'08:15','Samir']]);
    expect(hints.lastDriverByTruckId[idle.id]).toMatchObject({personId:samir.id,name:'Samir',role:'driver'});
    expect(hints.lastDriverByTruckId[other.id]).toMatchObject({personId:ziad.id,role:'operator'});
    await loads.setPersonActive(ziad.id,false);
    expect((await groups.getTruckCrewHints('2026-09-02')).lastDriverByTruckId[other.id]).toBeUndefined();
  });
});

describe('backup',()=>{
  it('a restored copy keeps directories, Belongs to, titles and group membership',async()=>{
    const {directories,groups,db}=await setup();
    const company=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    await directories.createDirectory({name:'Tanks',belongsTo:'title',title:'Site supplies'});
    await groups.setGroupMembers(company.id,['driver']);
    const file=path.join(os.tmpdir(),`dromex-dec563-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);files.push(file);
    db.raw.exec(`VACUUM INTO '${file.replace(/'/g,"''")}'`);
    const restored=new SqliteTestDatabase(file);open.push(restored);
    const after=new SqliteDirectoryGroupRepository(restored as never);
    expect((await new SqliteCustomDirectoryRepository(restored as never).listDirectories()).map(value=>[value.name,value.belongsTo,value.title])).toEqual([['Company drivers','driver',null],['Tanks','title','Site supplies']]);
    expect((await after.listGroupedRecords()).people[0]).toMatchObject({group:{id:company.id},records:[expect.objectContaining({id:'driver'})]});
  });
});

describe('review fixes',()=>{
  it('moving to No group leaves a stored archived group, so restoring the directory brings the record back',async()=>{
    const {directories,groups,db}=await setup();
    const group=await directories.createDirectory({name:'Company drivers',belongsTo:'driver'});
    await groups.setGroupMembers(group.id,['driver']);
    await directories.setDirectoryActive(group.id,false);
    const before=outbox(db).length;
    expect(await groups.moveRecordsToGroup('person',['driver'],null)).toEqual({moved:0});
    expect(groupOf(db,'driver_profiles','driver')).toBe(group.id);
    expect(outbox(db)).toHaveLength(before);
  });

  it('reports a typed plate that belongs to an internal truck as invalid, in plain words',async()=>{
    const {directories,groups}=await setup();
    const tippers=await directories.createDirectory({name:'Tippers',belongsTo:'truck'});
    const entry=await directories.createEntry(tippers.id,{name:'supplier-delivery'});
    const [item]=await groups.previewEntryMove(tippers.id,[entry.id]);
    expect([item!.status,item!.includedByDefault]).toEqual(['invalid',false]);
    expect(item!.message).toBe('This plate is reserved by the app. Change the plate, or untick this one.');
    await expect(groups.moveEntries(tippers.id,[{entryId:entry.id}])).rejects.toThrow('supplier-delivery: This plate is reserved by the app.');
  });
});
