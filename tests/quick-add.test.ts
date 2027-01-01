import * as fs from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';

import {SqliteCatalogRepository} from '../src/data/repositories/SqliteCatalogRepository';
import {SqliteCustomDirectoryRepository} from '../src/data/repositories/SqliteCustomDirectoryRepository';
import {SqliteFuelRepository} from '../src/data/repositories/SqliteFuelRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteProfileRepository} from '../src/data/repositories/SqliteProfileRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {
  findQuickAddMatch,quickAddFitsGroup,quickAddGroupChoices,quickAddLinkLabel,quickAddProblem,quickAddStartCategory,quickAddStartGroup,quickAddStartRole,
} from '../src/domain/quickAdd';
import {makeQuickAddService} from '../src/ui/quickAddService';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** DEC-601. "+ New …" on every saved-record picker. */
const groups=[{id:'d1',name:'Night Shift',belongsTo:'driver' as const},{id:'o1',name:'Day operators',belongsTo:'operator' as const},{id:'t1',name:'Tippers',belongsTo:'truck' as const}];

describe('quick-add rules',()=>{
  it('starts on the tapped group, and only groups the new record may go into are offered',()=>{
    expect(quickAddGroupChoices('driver','driver',groups).map(group=>group.id)).toEqual(['d1']);
    expect(quickAddStartGroup('driver','driver',groups,'d1')).toBe('d1');
    expect(quickAddStartGroup('driver','driver',groups,'o1')).toBeNull();
    expect(quickAddStartGroup('truck',null,groups,'t1')).toBe('t1');
    expect(quickAddFitsGroup('driver',groups,'o1')).toBe(false);
    expect(quickAddFitsGroup('crew',groups,'o1')).toBe(true);
    expect(quickAddFitsGroup('driver',groups,'no_group')).toBe(false);
    expect(quickAddFitsGroup('truck',groups,'used_today')).toBe(false);
  });
  it('a Driver / Operator picker takes its role from the tapped group',()=>{
    expect(quickAddStartRole('crew',groups,'o1')).toBe('operator');
    expect(quickAddStartRole('crew',groups,null)).toBe('driver');
    expect(quickAddStartRole('truck',groups,'t1')).toBeNull();
  });
  it('finds the saved record ignoring capitals and spaces; a plate also ignores spaces inside it',()=>{
    expect(findQuickAddMatch('driver','  test   DRIVER sami ',[{id:'1',label:'Test Driver Sami'}])?.id).toBe('1');
    expect(findQuickAddMatch('truck','t 4471',[{id:'2',label:'T4471'}])?.id).toBe('2');
    expect(findQuickAddMatch('driver','TestDriver Sami',[{id:'1',label:'Test Driver Sami'}])).toBeNull();
    expect(findQuickAddMatch('driver','  ',[{id:'1',label:''}])).toBeNull();
  });
  it('starts the item sheet on the tapped category, by id or by name',()=>{
    const categories=[{id:'c1',name:'Aggregates'},{id:'c2',name:'Asphalt'}];
    expect(quickAddStartCategory(categories,{id:'Asphalt',label:'Asphalt'})).toBe('c2');
    expect(quickAddStartCategory(categories,{id:'c1',label:'x'})).toBe('c1');
    expect(quickAddStartCategory(categories,null)).toBe('');
  });
  it('says what is missing, and words the links',()=>{
    expect(quickAddProblem({kind:'truck',name:' '})).toBe('Enter the truck plate.');
    expect(quickAddProblem({kind:'item',name:'Sand',unitId:'u',itemUse:'quarry'})).toBe('Choose the category.');
    expect(quickAddProblem({kind:'item',name:'Sand',categoryId:'c',itemUse:'quarry'})).toBe('Choose the unit.');
    expect(quickAddProblem({kind:'site',name:'Yard'})).toBeNull();
    expect([quickAddLinkLabel('driver'),quickAddLinkLabel('site'),quickAddLinkLabel('crew')]).toEqual(['+ New driver','+ New site','+ New person']);
  });
});

const open:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of open.splice(0))database.close();});
async function setup(){
  const {db}=await recordsDatabase(open);
  const load=new SqliteLoadRepository(db as never),catalog=new SqliteCatalogRepository(db as never),profiles=new SqliteProfileRepository(db as never),quarry=new SqliteQuarryRepository(db as never),fuel=new SqliteFuelRepository(db as never);
  return {db,load,catalog,profiles,quarry,fuel,directories:new SqliteCustomDirectoryRepository(db as never),service:makeQuickAddService({load,catalog,profiles,quarry,fuel})};
}
const row=(db:SqliteTestDatabase,sql:string,id:string)=>db.raw.prepare(sql).get(id) as Record<string,unknown>;
const queued=(db:SqliteTestDatabase,id:string)=>(db.raw.prepare('SELECT COUNT(*) AS n FROM sync_outbox WHERE entity_id=?').get(id) as {n:number}).n;

describe('quick-add saves in the ordinary lists',()=>{
  it('a driver, an operator, a truck and a machine go straight into their group and are offered by the pickers',async()=>{
    const {db,directories,load,quarry,service}=await setup();
    const night=await directories.createDirectory({name:'Night Shift',belongsTo:'driver'}),tippers=await directories.createDirectory({name:'Tippers',belongsTo:'truck'}),rollers=await directories.createDirectory({name:'Rollers',belongsTo:'machine'});
    const driver=await service.create({kind:'driver',name:' Quick  Karim ',role:'driver',groupId:night.id});
    const operator=await service.create({kind:'crew',name:'Quick Ziad',role:'operator'});
    const truck=await service.create({kind:'truck',name:'qk 4471',makeModel:'Volvo',groupId:tippers.id});
    const machine=await service.create({kind:'machine',name:'Quick Roller',groupId:rollers.id});
    expect(driver.label).toBe('Quick Karim');expect(truck.label).toBe('QK 4471');
    expect(row(db,'SELECT person_role,group_id FROM driver_profiles WHERE id=?',driver.id)).toEqual({person_role:'driver',group_id:night.id});
    expect(row(db,'SELECT person_role,group_id FROM driver_profiles WHERE id=?',operator.id)).toEqual({person_role:'operator',group_id:null});
    expect(row(db,'SELECT group_id FROM truck_profiles WHERE id=?',truck.id).group_id).toBe(tippers.id);
    expect(row(db,'SELECT group_id FROM machine_profiles WHERE id=?',machine.id).group_id).toBe(rollers.id);
    const supplierLoad=await quarry.getSetup(),receipt=await load.getSetupOptions();
    expect(supplierLoad.drivers.some(value=>value.id===driver.id)).toBe(true);
    expect(supplierLoad.trucks.some(value=>value.id===truck.id)).toBe(true);
    expect(receipt.drivers.some(value=>value.id===operator.id)).toBe(true);
    for(const record of [driver,operator,truck,machine])expect(queued(db,record.id)).toBe(1);
  });

  it('a new item goes into its category with its unit and only the picker it came from offers it',async()=>{
    const {catalog,load,quarry,service}=await setup();
    const category=await catalog.createCategory('Quick Aggregates'),unit=(await catalog.listUnits())[0]!;
    const item=await service.create({kind:'item',name:'Quick Stone',categoryId:category.id,unitId:unit.id,itemUse:'quarry'});
    expect((await quarry.getSetup()).items.find(value=>value.id===item.id)).toMatchObject({categoryName:'Quick Aggregates',defaultUnitId:unit.id});
    expect((await load.getSetupOptions()).items.some(value=>value.id===item.id)).toBe(false);
    expect((await service.loadCatalog()).categories).toContainEqual({id:category.id,name:'Quick Aggregates'});
  });

  it('an item saved for another use is switched on, not copied, and keeps everything else',async()=>{
    const {catalog,quarry,service}=await setup();
    const category=await catalog.createCategory('Quick Mixes'),unit=(await catalog.listUnits())[0]!;
    const saved=await catalog.createItem({categoryId:category.id,name:'Quick Mix',internalCode:'QM-1',description:'Binder',defaultUnitId:unit.id,defaultReceiptPriceUsd:42.5,usageAreas:['loads']});
    const draft={kind:'item' as const,name:'quick mix',categoryId:category.id,unitId:unit.id,itemUse:'quarry' as const};
    const found=await service.findSaved(draft);
    expect(found).toMatchObject({id:saved.id,action:'Switch on and choose'});
    await service.useSaved(found!,draft);
    const after=(await catalog.listItems()).filter(value=>value.name==='Quick Mix');
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({internalCode:'QM-1',description:'Binder',defaultUnitId:unit.id,defaultReceiptPriceUsd:42.5,loadNumberSeriesId:saved.loadNumberSeriesId??null});
    expect([...after[0]!.usageAreas].sort()).toEqual(['loads','quarry']);
    expect((await quarry.getSetup()).items.some(value=>value.id===saved.id)).toBe(true);
    expect((await service.findSaved(draft))?.action).toBe('Choose saved');
  });

  it('a customer, a supplier and a company site are saved and offered',async()=>{
    const {profiles,quarry,service}=await setup();
    const customer=await service.create({kind:'customer',name:'Quick Builders',customerType:'company',phone:'70 000000'}),supplier=await service.create({kind:'supplier',name:'Quick Quarry'}),site=await service.create({kind:'site',name:'Quick Yard'});
    expect((await profiles.listCustomers()).find(value=>value.id===customer.id)).toMatchObject({type:'company',phone:'70 000000',isOwnCompany:false});
    const options=await quarry.getSetup();
    expect(options.suppliers.some(value=>value.id===supplier.id)).toBe(true);
    expect(options.companySites!.some(value=>value.id===site.id)).toBe(true);
    await expect(service.create({kind:'site',name:'quick  YARD'})).rejects.toThrow();
  });

  it('never makes a second copy: a saved record is found, an inactive one is named, a person in another role is refused',async()=>{
    const {load,service}=await setup();
    const truck=await service.create({kind:'truck',name:'QK 1'});
    expect((await service.findSaved({kind:'truck',name:'qk1'}))?.id).toBe(truck.id);
    await load.setTruckActive(truck.id,false);
    await expect(service.findSaved({kind:'truck',name:'qk 1'})).rejects.toThrow('inactive');
    await service.create({kind:'driver',name:'Quick Sami',role:'driver'});
    await expect(service.create({kind:'operator',name:'quick sami',role:'operator'})).rejects.toThrow('already in People');
  });

  it('checks the draft before any write',async()=>{
    const createPerson=vi.fn();
    const service=makeQuickAddService({load:{createPerson},catalog:{},profiles:{},quarry:{},fuel:{}} as never);
    await expect(service.create({kind:'driver',name:'  ',role:'driver'})).rejects.toThrow('Enter the name.');
    expect(createPerson).not.toHaveBeenCalled();
  });
});

describe('where "+ New …" appears',()=>{
  const read=(file:string)=>fs.readFileSync(`src/ui/${file}`,'utf8');
  const count=(file:string,text:string)=>read(file).split(text).length-1;
  it('covers every entry and correction form of DEC-601',()=>{
    expect(count('screens/QuarryPurchasesScreen.tsx','<QuickAddItemSelect itemUse="quarry"')).toBe(2);
    expect(count('screens/QuarryPurchasesScreen.tsx','onSiteAdded={reloadLists}')).toBe(2);
    expect(count('screens/QuarryPurchasesScreen.tsx','quickAdd={{')).toBe(2);
    expect(count('components/SupplierLoadCorrectionPage.tsx','quickAdd={{')).toBe(3);
    expect(count('screens/MakeReceiptScreen.tsx','quickAdd={{')).toBe(3);
    expect(count('components/LoadCorrectionForm.tsx','quickAdd={{')).toBe(3);
    for(const file of ['screens/MakeReceiptScreen.tsx','components/LoadCorrectionForm.tsx'])expect(count(file,'<QuickAddItemSelect itemUse="loads"')).toBe(1);
    for(const file of ['components/fuel/FuelFillForm.tsx','screens/FuelTrackingScreen.tsx','components/BitumenFillPanels.tsx']){expect(count(file,'quickAdd={{')).toBe(1);expect(count(file,'onSiteAdded=')).toBe(1);}
    expect(count('screens/WasteDumpScreen.tsx','quickAdd={{')).toBe(4);
    expect(read('DromexApp.tsx')).toContain('<QuickAddProvider service={quickAddService}>');
  });
  it('filters and the daily report only pick what is saved',()=>{
    for(const file of ['screens/ReportsScreen.tsx','screens/LoadHistoryScreen.tsx','components/fuel/FuelHistoryView.tsx','components/WasteHistoryView.tsx'])expect(read(file)).not.toContain('quickAdd');
  });
});
