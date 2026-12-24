import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {DATABASE_VERSION,migrateDatabase} from '../src/data/database/migrations';
import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteWholeTargetRepository} from '../src/data/repositories/SqliteWholeTargetRepository';
import {BACKUP_COUNT_TABLES} from '../src/domain/backup';
import {correctionBaseline} from '../src/domain/loadCorrection';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {emptyLoadDraft} from '../src/domain/loads';
import {computeWholeTarget,type WholeMemberInput,type WholeTargetDraft} from '../src/domain/wholeTargets';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** DEC-586. Whole-project Quantity Targets: totals are read from the sub-project targets, and nothing is counted twice. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

async function setup(){
  const db=await migratedDatabaseWithProject(databases);
  db.raw.exec(`
    INSERT INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','${SEED_TIME}');
    INSERT INTO tax_settings (id,vat_rate_basis_points,updated_at) VALUES ('tax',1000,'${SEED_TIME}');
    INSERT INTO categories (id,name,created_at,updated_at) VALUES ('cat','Aggregates','${SEED_TIME}','${SEED_TIME}');
    INSERT INTO catalog_items (id,category_id,name,default_unit_id,loads_enabled,quarry_enabled,created_at,updated_at) VALUES ('asphalt','cat','Asphalt','unit_ton',1,1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO suppliers (id,name,is_active,created_at,updated_at) VALUES ('sup','Quarry',1,'${SEED_TIME}','${SEED_TIME}');
  `);
  const loads=new SqliteLoadRepository(db as never),quarry=new SqliteQuarryRepository(db as never);
  const contracts=new SqliteContractQuantitiesRepository(db as never),wholes=new SqliteWholeTargetRepository(db as never);
  const target=(projectId:string,quantity:string,extra:{name?:string;price?:string;unitId?:string}={})=>contracts.createItem(projectId,{name:extra.name??'Asphalt',unitId:extra.unitId??'unit_ton',quantity,unitPriceUsd:extra.price??'',materialIds:['asphalt']});
  /** A supplier load of so many tons, linked to a target (main-project loads are recorded before the sub-projects exist). */
  const load=(projectId:string,tons:number,contractItemId:string)=>quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:'2026-12-10',supplierId:'sup',destinationType:'project',projectId,itemId:'asphalt',unitId:'unit_ton',quantityCubicMetres:String(tons),deliveryMethod:'supplier',supplierTruckPlate:'T-1',contractItemId});
  const sub=async(name:string)=>(await loads.createSubProject('road',{name,location:name,startDate:'2026-09-01'})).id;
  const threeSubs=async()=>({a:await sub('Location A'),b:await sub('Location B'),c:await sub('Location C')});
  const draft=(extra:Partial<WholeTargetDraft>):WholeTargetDraft=>({name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[],newTargets:{trackingMode:'automatic',materialIds:['asphalt']},...extra});
  const outbox=(type:string)=>(db.raw.prepare('SELECT COUNT(*) n FROM sync_outbox WHERE entity_type=?').get(type) as {n:number}).n;
  const loadRows=()=>db.raw.prepare('SELECT * FROM quarry_purchases ORDER BY rowid').all();
  const quantityOf=async(id:string)=>(await contracts.getItem(id)).usage;
  return {db,loads,contracts,wholes,target,load,sub,threeSubs,draft,outbox,loadRows,quantityOf};
}

/** The mockup's example: the main project's own Asphalt 60 of 80 t; A 186 of 300 t; B 174 of 200 t; C has none. */
async function mockupExample(){
  const ctx=await setup();
  const main=await ctx.target('road','80');
  await ctx.load('road',60,main.id);
  const subs=await ctx.threeSubs();
  const targetA=await ctx.target(subs.a,'300',{price:'90'}),targetB=await ctx.target(subs.b,'200',{price:'95'});
  await ctx.load(subs.a,186,targetA.id);await ctx.load(subs.b,174,targetB.id);
  // Both same-name targets are ticked "Link it when I save": the form never links them by itself.
  const whole=await ctx.wholes.createWholeTarget('road',ctx.draft({locations:[{subProjectId:subs.a,itemId:targetA.id},{subProjectId:subs.b,itemId:targetB.id}]}));
  return {...ctx,subs,main,targetA,targetB,whole};
}

describe('computeWholeTarget',()=>{
  const member=(extra:Partial<WholeMemberInput>):WholeMemberInput=>({itemId:'a',projectId:'pa',label:'A',name:'X',unitId:'t',quantity:100,used:0,unitPriceUsd:null,status:'in_progress',completedOn:null,tracking:'automatic',...extra});
  const sum={unitId:'t',totalMode:'sum' as const,setQuantity:null};

  it('adds up members with mixed prices, warns at 90 and 100 percent and leaves cancelled ones out',()=>{
    const figures=computeWholeTarget(sum,[
      member({used:90,unitPriceUsd:10}),member({itemId:'b',projectId:'pb',label:'B',used:100,unitPriceUsd:20}),member({itemId:'c',projectId:'pc',label:'C',used:10}),
      member({itemId:'d',projectId:'pd',used:999,cancelled:true}),
    ]);
    expect(figures).toMatchObject({allowed:300,used:200,remaining:100,percentUsed:66.7,warning:'none',unassigned:0});
    expect(figures.attention.map(value=>[value.label,value.warning])).toEqual([['A','near'],['B','full']]);
    expect(figures.money).toMatchObject({valueUsedUsd:2900,valueUsd:3000,unpriced:[{label:'C',used:10,quantity:100}]});
  });

  it('shows the unassigned part and an over-assigned total, and never divides by zero',()=>{
    expect(computeWholeTarget({unitId:'t',totalMode:'set',setQuantity:1000},[member({used:950})])).toMatchObject({allowed:1000,unassigned:900,overAssigned:0,percentUsed:95,warning:'near'});
    expect(computeWholeTarget({unitId:'t',totalMode:'set',setQuantity:50},[member({used:60})])).toMatchObject({unassigned:0,overAssigned:50,warning:'over',overBy:10});
    expect(computeWholeTarget(sum,[])).toMatchObject({allowed:0,percentUsed:0,warning:'none',money:null});
  });

  it('refuses another unit, two targets of one sub-project and the same target twice',()=>{
    expect(()=>computeWholeTarget(sum,[member({unitId:'m3'})])).toThrow('another unit');
    expect(()=>computeWholeTarget(sum,[member({}),member({itemId:'b'})])).toThrow('Only one target');
    expect(()=>computeWholeTarget(sum,[member({}),member({projectId:'pb'})])).toThrow('twice');
  });
});

describe('migration 74',()=>{
  const COLUMNS=['whole_target_id'];
  const columns=(db:SqliteTestDatabase)=>db.raw.prepare('PRAGMA table_info(contract_items)').all().map(row=>(row as {name:string}).name);
  const to73=`PRAGMA foreign_keys = OFF;DROP TABLE contract_whole_target_history;DROP TABLE contract_whole_targets;DROP INDEX idx_contract_items_whole;
    ${COLUMNS.map(name=>`ALTER TABLE contract_items DROP COLUMN ${name};`).join('')}PRAGMA foreign_keys = ON;PRAGMA user_version = 73;`;

  it('upgrades a copy of a version-73 database, as a restore does, changing nothing and safe to run twice',async()=>{
    const {db,target,load}=await setup();
    const item=await target('road','80');await load('road',60,item.id);
    db.raw.exec(to73);
    const before=db.raw.prepare('SELECT * FROM contract_items').all(),loadsBefore=db.raw.prepare('SELECT * FROM quarry_purchases').all();
    const folder=mkdtempSync(join(tmpdir(),'dromex-v73-')),file=join(folder,'old.db');
    try{
      db.raw.exec(`VACUUM INTO '${file.replace(/'/g,"''")}'`);
      const restored=new SqliteTestDatabase(file);
      try{
        restored.raw.exec('PRAGMA user_version = 73');
        await migrateDatabase(restored as never);
        restored.raw.exec('PRAGMA user_version = 73');
        await migrateDatabase(restored as never);
        expect((restored.raw.prepare('PRAGMA user_version').get() as {user_version:number}).user_version).toBe(DATABASE_VERSION);
        expect(DATABASE_VERSION).toBe(74);
        expect(columns(restored)).toEqual(expect.arrayContaining(COLUMNS));
        // DEC-589. The General link columns are never created.
        expect(columns(restored)).not.toEqual(expect.arrayContaining(['general_project_id']));
        expect(columns(restored)).not.toContain('merged_into_id');
        expect(restored.raw.prepare('SELECT * FROM contract_items').all()).toEqual(before.map(row=>({...row as object,whole_target_id:null})));
        expect(restored.raw.prepare('SELECT * FROM quarry_purchases').all()).toEqual(loadsBefore);
        expect(restored.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      }finally{restored.close();}
    }finally{rmSync(folder,{recursive:true,force:true});}
  });

  it('counts the new tables in backups and keeps the whole-target history append-only',async()=>{
    const {db}=await mockupExample();
    expect(BACKUP_COUNT_TABLES).toEqual(expect.arrayContaining(['contract_whole_targets','contract_whole_target_history']));
    expect(BACKUP_COUNT_TABLES).not.toContain('contract_general_moves');
    expect(db.raw.prepare("SELECT name FROM sqlite_master WHERE name='contract_general_moves'").get()).toBeUndefined();
    expect(()=>db.raw.exec("UPDATE contract_whole_target_history SET reason='x'")).toThrow('cannot change');
    expect(()=>db.raw.exec('DELETE FROM contract_whole_target_history')).toThrow('cannot be deleted');
  });
});

describe('a project without sub-projects',()=>{
  it('keeps its targets and view unchanged',async()=>{
    const {contracts,wholes,target,load}=await setup();
    const item=await target('road','80');await load('road',60,item.id);
    const {rows,summary}=await contracts.listProject('road');
    expect(rows[0]!.item).not.toHaveProperty('wholeTargetId');
    expect(rows[0]!.usage).toMatchObject({used:60,allowed:80});
    expect(rows[0]!.usage).not.toHaveProperty('fromGeneral');
    expect(summary.overallPercentUsed).toBe(75);
    const view=await wholes.getWholeView('road');
    expect(view).toMatchObject({hasSubProjects:false,sum:[],set:[],subProjects:[],notGrouped:[]});
    expect(await wholes.targetContext(item.id)).toEqual({whole:null});
    await expect(wholes.createWholeTarget('road',{name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[]})).rejects.toThrow('with sub-projects');
  });
});

describe('creating and editing',()=>{
  it('previews what will be created and saves nothing until confirmed',async()=>{
    const {contracts,wholes,target,load,threeSubs,draft,outbox}=await setup();
    const {a,b,c}=await threeSubs();
    const existing=await target(a,'400',{price:'120'});await load(a,100,existing.id);
    const form=draft({totalMode:'set',setQuantity:'1000',locations:[{subProjectId:a,itemId:existing.id,quantity:'420'},{subProjectId:b,quantity:'350',unitPriceUsd:'125'},{subProjectId:c,quantity:'130',unitPriceUsd:''}]});
    const missingReason=await wholes.previewWholeTarget('road',form);
    expect(missingReason).toMatchObject({ok:false,errors:['Location A: enter the reason for the change.']});
    form.locations[0]!.reason='Extra floor slab';
    const before=outbox('contractItem');
    const preview=await wholes.previewWholeTarget('road',form);
    expect(preview).toMatchObject({ok:true,total:1000,assigned:900,unassigned:100,overAssigned:0,used:100});
    expect(preview.creates.map(value=>[value.subProjectName,value.quantity,value.unitPriceUsd])).toEqual([['Location B',350,125],['Location C',130,null]]);
    expect(preview.changes).toMatchObject([{itemId:existing.id,quantity:{from:400,to:420},used:100,reason:'Extra floor slab'}]);
    expect(preview.links).toMatchObject([{itemId:existing.id}]);
    expect(outbox('contractItem')).toBe(before);expect(outbox('contractWholeTarget')).toBe(0);
    expect((await contracts.listProject(b)).rows).toEqual([]);

    const whole=await wholes.createWholeTarget('road',form);
    const detail=await wholes.getWholeTarget(whole.id);
    expect(detail.figures).toMatchObject({allowed:1000,used:100,assigned:900,unassigned:100});
    expect(detail.figures.members.map(value=>value.label)).toEqual(['Location A','Location B','Location C']);
    expect(detail.history.filter(value=>value.kind==='linked')).toHaveLength(3);
    expect(outbox('contractWholeTarget')).toBe(4);
    expect(outbox('contractItem')).toBeGreaterThanOrEqual(before+6);
    await expect(wholes.createWholeTarget('road',form)).rejects.toThrow('already a whole-project target');
  });

  it('only warns when the sub-projects exceed a set total, and edits the total with a reason once used',async()=>{
    const {wholes,whole,draft}=await mockupExample();
    await expect(wholes.changeTotalMode(whole.id,'set',{setQuantity:'450',reason:''})).rejects.toThrow('reason');
    const preview=await wholes.previewTotalMode(whole.id,'set','450');
    expect(preview).toMatchObject({needsReason:true,before:{allowed:500,used:360},after:{allowed:450,used:360,overAssigned:50,unassigned:0}});
    await wholes.changeTotalMode(whole.id,'set',{setQuantity:'450',reason:'Contract states 450 t'});
    const edit=draft({totalMode:'set',setQuantity:'600'});
    await expect(wholes.editWholeTarget(whole.id,edit)).rejects.toThrow('reason');
    await wholes.editWholeTarget(whole.id,{...edit,reason:'Revised'});
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:600,unassigned:100});
    await wholes.changeTotalMode(whole.id,'sum',{reason:'Follow the sub-projects'});
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,unassigned:0});
  });

  it('never groups another unit and refuses a unit edit while grouped; a cancelled member is excluded',async()=>{
    const {contracts,wholes,target,sub,whole,targetA}=await mockupExample();
    const c=await sub('Location D');
    await target(c,'50',{unitId:'unit_m3'});
    expect((await wholes.wholeFormLocations('road','Asphalt','unit_ton',whole.id)).find(value=>value.subProjectId===c)!.match).toBeNull();
    expect((await wholes.getWholeView('road')).notGrouped.map(value=>value.subProjectName)).toEqual(['Location D']);
    await expect(contracts.editItem(targetA.id,{name:'Asphalt',unitId:'unit_m3',quantity:'300',unitPriceUsd:'90',materialIds:['asphalt']},'x')).rejects.toThrow('unit cannot change');
    await contracts.cancelItem(targetA.id,'Wrong');
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:200,used:174});
  });
});

describe('both whole-project total types after the General removal (DEC-589)',()=>{
  it('adds up the sub-projects, and sets a total divided among them with the unassigned part and the warnings',async()=>{
    const {wholes,whole,targetA,targetB,subs,target,load,draft}=await mockupExample();
    // Added up: A 186 of 300 t and B 174 of 200 t; the main project's own target is never in it.
    const sum=(await wholes.getWholeTarget(whole.id)).figures;
    expect(sum).toMatchObject({allowed:500,used:360,remaining:140,percentUsed:72,warning:'none',unassigned:0,overAssigned:0});
    expect(sum.members.map(value=>[value.itemId,value.quantity,value.used])).toEqual([[targetA.id,300,186],[targetB.id,200,174]]);
    expect(sum.attention).toEqual([]);
    // Set and divide: a typed 1000 t total, divided between C's own targets, showing the unassigned part.
    const binderC=await target(subs.c,'400',{name:'Binder'});await load(subs.c,380,binderC.id);
    const set=await wholes.createWholeTarget('road',draft({name:'Binder',totalMode:'set',setQuantity:'1000',locations:[{subProjectId:subs.c,itemId:binderC.id}]}));
    const figures=(await wholes.getWholeTarget(set.id)).figures;
    expect(figures).toMatchObject({allowed:1000,assigned:400,unassigned:600,overAssigned:0,used:380,percentUsed:38,warning:'none'});
    expect(figures.attention).toEqual([{itemId:binderC.id,label:'Location C',warning:'near'}]);
    // Shown on the project page: one of each type, and the main project's own target is not a General section.
    const view=await wholes.getWholeView('road');
    expect(view.sum.map(card=>card.whole.id)).toEqual([whole.id]);
    expect(view.set.map(card=>card.whole.id)).toEqual([set.id]);
    expect(view).not.toHaveProperty('general');
    // Switching the type still works both ways.
    await wholes.changeTotalMode(set.id,'sum',{reason:'Back to the sum'});
    expect((await wholes.getWholeTarget(set.id)).figures).toMatchObject({allowed:400,unassigned:0});
    await wholes.changeTotalMode(whole.id,'set',{setQuantity:'450',reason:'Typed total'});
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:450,assigned:500,unassigned:0,overAssigned:50});
  });
});

describe('the main project\'s own targets once it has sub-projects (DEC-589)',()=>{
  it('keep their limit, used and percent exactly as before, and stay out of every whole-project total',async()=>{
    const {contracts,wholes,main,whole}=await mockupExample();
    const {rows,summary}=await contracts.listProject('road');
    expect(rows.map(row=>[row.item.id,row.usage.allowed,row.usage.used,row.usage.percentUsed,row.usage.warning])).toEqual([[main.id,80,60,75,'none']]);
    expect(rows[0]!.usage).not.toHaveProperty('usedOnly');
    expect(summary.overallPercentUsed).toBe(75);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:360});
    expect((await wholes.getWholeTarget(whole.id)).figures.members.map(value=>value.itemId)).not.toContain(main.id);
    expect(await contracts.candidatesFor('road','asphalt')).toMatchObject({candidates:[{id:main.id}]});
    expect((await contracts.totalsTargets('road','2026-12-14'))[0]).toMatchObject({id:main.id,quantity:80,counted:60});
  });

  it('moving a load to a sub-project in a correction takes it off the main target and counts it in the sub-project target',async()=>{
    const {db,loads,contracts,wholes,target,threeSubs}=await setup();
    db.raw.exec(`INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');`);
    const main=await target('road','80');
    const draftFor=(fullKg:string)=>({...emptyLoadDraft,vat:{mode:'none' as const,ratePercent:''},recordDate:'2026-12-10',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'weighbridge' as const,emptyWeightKg:'10000',fullWeightKg:fullKg,conversionId:'conversion_kg_ton',unitPriceUsd:'',contractItemId:main.id});
    const moved=await loads.confirmLoad(draftFor('29500'));
    await loads.confirmLoad(draftFor('30000'));
    const {a}=await threeSubs();
    const subTarget=await target(a,'300');
    const whole=await wholes.createWholeTarget('road',{name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[{subProjectId:a,itemId:subTarget.id}]});
    const before={main:(await contracts.getItem(main.id)).usage.used,sub:(await contracts.getItem(subTarget.id)).usage.used,whole:(await wholes.getWholeTarget(whole.id)).figures.used};
    expect(before).toEqual({main:39.5,sub:0,whole:0});
    // The Owner corrects the load to sub-project A and names A's target in the same correction.
    await loads.correctLoad(moved.id,{...correctionBaseline(moved),correctionReason:'Delivered at A',projectId:a,contractItemId:subTarget.id});
    const after={main:(await contracts.getItem(main.id)).usage.used,sub:(await contracts.getItem(subTarget.id)).usage.used,whole:(await wholes.getWholeTarget(whole.id)).figures.used};
    expect(after).toEqual({main:20,sub:19.5,whole:19.5});
    // Main down by the load, sub-project up by the same amount: the totals agree and nothing is counted twice.
    expect(before.main-after.main).toBe(19.5);
    expect(after.sub-before.sub).toBe(19.5);
    expect(after.main+after.sub).toBe(before.main+before.sub);
    expect(db.raw.prepare('SELECT project_id,contract_item_id FROM loads WHERE id=?').get(moved.id)).toEqual({project_id:a,contract_item_id:subTarget.id});
    expect((await contracts.getItem(main.id)).history.some(line=>line.kind==='load_unlinked')).toBe(true);
  });

  it('a load moved to a sub-project without naming a target loses the old link as before, and can be linked there later',async()=>{
    const {db,loads,contracts,target,threeSubs}=await setup();
    db.raw.exec(`INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');`);
    const main=await target('road','80');
    const made=await loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:'2026-12-10',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'weighbridge',emptyWeightKg:'10000',fullWeightKg:'29500',conversionId:'conversion_kg_ton',unitPriceUsd:'',contractItemId:main.id});
    const {b}=await threeSubs();
    const corrected=await loads.correctLoad(made.id,{...correctionBaseline(made),correctionReason:'Plate',notes:'x'});
    expect((await contracts.getItem(main.id)).usage.used).toBe(19.5);
    await loads.correctLoad(made.id,{...correctionBaseline(corrected),correctionReason:'Wrong place',projectId:b});
    expect((await contracts.getItem(main.id)).usage.used).toBe(0);
    expect(db.raw.prepare('SELECT contract_item_id c FROM loads WHERE id=?').get(made.id)).toEqual({c:null});
    // The existing link feature on the sub-project's own target.
    const subTarget=await target(b,'100');
    expect((await contracts.linkableLoads(subTarget.id)).map(value=>value.id)).toEqual([made.id]);
    await contracts.linkLoads(subTarget.id,[{source:'company',loadId:made.id}],'Delivered at B');
    expect((await contracts.getItem(subTarget.id)).usage.used).toBe(19.5);
    // A main-project target never takes a sub-project load.
    expect(await contracts.linkableLoads(main.id)).toEqual([]);
  });

  it('a load on a sub-project can be corrected from one of its targets to another',async()=>{
    const {contracts,target,load,threeSubs}=await setup();
    const {a}=await threeSubs();
    const first=await target(a,'300'),second=await target(a,'100',{name:'Binder'});
    const made=await load(a,12,first.id);
    await contracts.moveLoad({source:'supplier',loadId:made.id},second.id,'Binder course');
    expect((await contracts.getItem(first.id)).usage.used).toBe(0);
    expect((await contracts.getItem(second.id)).usage.used).toBe(12);
  });
});

describe('finish, reopen and cancel',()=>{
  it('finishes the open members with one day and refuses a future day',async()=>{
    const {contracts,wholes,whole,targetA,targetB}=await mockupExample();
    await contracts.finishItem(targetB.id,'2026-12-01');
    expect(await wholes.previewFinishWhole(whole.id)).toMatchObject({open:[{itemId:targetA.id}],finished:[{itemId:targetB.id}]});
    await expect(wholes.finishWholeTarget(whole.id,'2026-12-15')).rejects.toThrow('today or a past day');
    expect((await wholes.finishWholeTarget(whole.id,'2026-12-10')).completedOn).toBe('2026-12-10');
    expect((await contracts.getItem(targetA.id)).item.completedOn).toBe('2026-12-10');
    expect((await contracts.getItem(targetB.id)).item.completedOn).toBe('2026-12-01');
    await expect(wholes.reopenWholeTarget(whole.id,'')).rejects.toThrow('reason');
    await wholes.reopenWholeTarget(whole.id,'More work');
    expect((await contracts.getItem(targetA.id)).item.status).toBe('complete');
    await wholes.finishWholeTarget(whole.id,'2026-12-11');
    await wholes.reopenWholeTarget(whole.id,'Shoulder',[targetA.id]);
    expect((await contracts.getItem(targetA.id)).item.status).toBe('in_progress');
    expect((await contracts.getItem(targetB.id)).item.status).toBe('complete');
  });

  it('takes nothing new while finished, from the form',async()=>{
    const {contracts,wholes,target,whole,subs,draft,outbox}=await mockupExample();
    const message='Reopen the whole-project target first.';
    await wholes.finishWholeTarget(whole.id,'2026-12-10');
    const sent=outbox('contractWholeTarget');
    const create=draft({locations:[{subProjectId:subs.c,quantity:'50'}]});
    expect(await wholes.previewWholeTarget('road',create,whole.id)).toMatchObject({ok:false,errors:[message]});
    await expect(wholes.editWholeTarget(whole.id,create)).rejects.toThrow(message);
    const late=await target(subs.c,'40');
    await expect(wholes.editWholeTarget(whole.id,draft({locations:[{subProjectId:subs.c,itemId:late.id}]}))).rejects.toThrow(message);
    await contracts.cancelItem(late.id,'x');
    expect(outbox('contractWholeTarget')).toBe(sent);
    await wholes.reopenWholeTarget(whole.id,'More work');
  });

  it('cancelling only unlinks the sub-project targets',async()=>{
    const {contracts,wholes,whole,targetA,quantityOf}=await mockupExample();
    await expect(wholes.cancelWholeTarget(whole.id,' ')).rejects.toThrow('reason');
    expect((await wholes.cancelWholeTarget(whole.id,'By mistake')).cancelledAt).not.toBeNull();
    expect((await contracts.getItem(targetA.id)).item).toEqual(targetA);
    expect((await quantityOf(targetA.id)).used).toBe(186);
    const view=await wholes.getWholeView('road');
    expect(view.sum).toEqual([]);expect(view.cancelled).toHaveLength(1);expect(view.notGrouped).toHaveLength(2);
    await expect(wholes.editWholeTarget(whole.id,{name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[]})).rejects.toThrow('cancelled');
  });
});
