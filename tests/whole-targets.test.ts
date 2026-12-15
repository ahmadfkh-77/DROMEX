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
  /** A supplier load of so many tons, linked to a target (General loads are recorded before the sub-projects exist). */
  const load=(projectId:string,tons:number,contractItemId:string)=>quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:'2026-12-10',supplierId:'sup',destinationType:'project',projectId,itemId:'asphalt',unitId:'unit_ton',quantityCubicMetres:String(tons),deliveryMethod:'supplier',supplierTruckPlate:'T-1',contractItemId});
  const sub=async(name:string)=>(await loads.createSubProject('road',{name,location:name,startDate:'2026-09-01'})).id;
  const threeSubs=async()=>({a:await sub('Location A'),b:await sub('Location B'),c:await sub('Location C')});
  const draft=(extra:Partial<WholeTargetDraft>):WholeTargetDraft=>({name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[],newTargets:{trackingMode:'automatic',materialIds:['asphalt']},...extra});
  const outbox=(type:string)=>(db.raw.prepare('SELECT COUNT(*) n FROM sync_outbox WHERE entity_type=?').get(type) as {n:number}).n;
  const loadRows=()=>db.raw.prepare('SELECT * FROM quarry_purchases ORDER BY rowid').all();
  const quantityOf=async(id:string)=>(await contracts.getItem(id)).usage;
  return {db,loads,contracts,wholes,target,load,sub,threeSubs,draft,outbox,loadRows,quantityOf};
}

/** The mockup's example: General Asphalt 60 of 80 t; A 186 of 300 t; B 174 of 200 t; C has none. */
async function mockupExample(){
  const ctx=await setup();
  const general=await ctx.target('road','80');
  await ctx.load('road',60,general.id);
  const subs=await ctx.threeSubs();
  const targetA=await ctx.target(subs.a,'300',{price:'90'}),targetB=await ctx.target(subs.b,'200',{price:'95'});
  await ctx.load(subs.a,186,targetA.id);await ctx.load(subs.b,174,targetB.id);
  const whole=await ctx.wholes.createWholeTarget('road',ctx.draft({}));
  return {...ctx,subs,general,targetA,targetB,whole};
}

describe('computeWholeTarget',()=>{
  const member=(extra:Partial<WholeMemberInput>):WholeMemberInput=>({itemId:'a',projectId:'pa',label:'A',isGeneral:false,name:'X',unitId:'t',quantity:100,used:0,unitPriceUsd:null,status:'in_progress',completedOn:null,tracking:'automatic',...extra});
  const sum={unitId:'t',totalMode:'sum' as const,setQuantity:null};

  it('adds up members with mixed prices, warns at 90 and 100 percent and leaves cancelled and merged ones out',()=>{
    const figures=computeWholeTarget(sum,[
      member({used:90,unitPriceUsd:10}),member({itemId:'b',projectId:'pb',label:'B',used:100,unitPriceUsd:20}),member({itemId:'c',projectId:'pc',label:'C',used:10}),
      member({itemId:'d',projectId:'pd',used:999,cancelled:true}),member({itemId:'e',projectId:'pe',used:999,merged:true}),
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
  const COLUMNS=['whole_target_id','general_project_id','merged_into_id'];
  const columns=(db:SqliteTestDatabase)=>db.raw.prepare('PRAGMA table_info(contract_items)').all().map(row=>(row as {name:string}).name);
  const to73=`PRAGMA foreign_keys = OFF;DROP TABLE contract_whole_target_history;DROP TABLE contract_whole_targets;DROP INDEX idx_contract_items_whole;DROP INDEX idx_contract_items_merged;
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
        // DEC-588 added migration 75 after this one.
        expect(DATABASE_VERSION).toBeGreaterThanOrEqual(74);
        expect(columns(restored)).toEqual(expect.arrayContaining(COLUMNS));
        expect(restored.raw.prepare('SELECT * FROM contract_items').all()).toEqual(before.map(row=>({...row as object,whole_target_id:null,general_project_id:null,merged_into_id:null})));
        expect(restored.raw.prepare('SELECT * FROM quarry_purchases').all()).toEqual(loadsBefore);
        expect(restored.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      }finally{restored.close();}
    }finally{rmSync(folder,{recursive:true,force:true});}
  });

  it('counts the new tables in backups and keeps the whole-target history append-only',async()=>{
    const {db}=await mockupExample();
    expect(BACKUP_COUNT_TABLES).toEqual(expect.arrayContaining(['contract_whole_targets','contract_whole_target_history']));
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
    expect(rows[0]!.usage).toMatchObject({used:60,fromGeneral:0,allowed:80});
    expect(summary.overallPercentUsed).toBe(75);
    const view=await wholes.getWholeView('road');
    expect(view).toMatchObject({hasSubProjects:false,sum:[],set:[],subProjects:[],notGrouped:[]});
    expect(await wholes.targetContext(item.id)).toMatchObject({generalState:null,canLinkToSubProject:false,links:[]});
    await expect(wholes.createWholeTarget('road',{name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[]})).rejects.toThrow('with sub-projects');
  });
});

describe('creating and editing',()=>{
  it('previews what will be created and saves nothing until confirmed',async()=>{
    const {contracts,wholes,target,load,threeSubs,draft,outbox}=await setup();
    const {a,b,c}=await threeSubs();
    const existing=await target(a,'400',{price:'120'});await load(a,100,existing.id);
    const form=draft({totalMode:'set',setQuantity:'1000',locations:[{subProjectId:a,quantity:'420'},{subProjectId:b,quantity:'350',unitPriceUsd:'125'},{subProjectId:c,quantity:'130',unitPriceUsd:''}]});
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

describe('General targets',()=>{
  it('is never added by itself; adding shows before and after and can be removed',async()=>{
    const {wholes,whole,general}=await mockupExample();
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:360});
    expect((await wholes.generalCandidates(whole.id)).map(value=>value.item.id)).toEqual([general.id]);
    // DEC-588 (1): the General target adds only what it used, never its old 80 t limit.
    expect(await wholes.previewAddGeneral(whole.id,general.id)).toMatchObject({before:{allowed:500,used:360,percentUsed:72},after:{allowed:500,used:420,percentUsed:84}});
    await wholes.addGeneralTarget(whole.id,general.id);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:420});
    expect((await wholes.getWholeView('road')).general[0]!.wholeTargetId).toBe(whole.id);
    await wholes.removeGeneralTarget(whole.id,'Already in A');
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:360});
  });

  it('becomes the sub-project target when there is none, without rewriting a load, and can be undone',async()=>{
    const {contracts,wholes,whole,general,subs,loadRows}=await mockupExample();
    const rows=loadRows();
    const preview=await wholes.previewGeneralLink(general.id,subs.c);
    expect(preview.kind).toBe('move');
    expect(preview.outcomes.move!.whole).toMatchObject({before:{allowed:500,used:360},after:{allowed:580,used:420}});
    await wholes.linkGeneral(general.id,subs.c);
    expect(loadRows()).toEqual(rows);
    expect((await contracts.listProject('road')).rows).toEqual([]);
    expect((await contracts.listProject(subs.c)).rows[0]!.usage.used).toBe(60);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:580,used:420});
    expect(await wholes.targetContext(general.id)).toMatchObject({generalState:'moved',canLinkToSubProject:false,links:[{mode:'move',blockedReason:null}]});
    expect((await wholes.previewUndoGeneralLink(general.id)).whole).toMatchObject({before:{allowed:580},after:{allowed:500,used:360}});
    await expect(wholes.undoGeneralLink(general.id,' ')).rejects.toThrow('reason');
    await wholes.undoGeneralLink(general.id,'Wrong sub-project');
    expect((await contracts.listProject('road')).rows[0]!.item).toEqual(general);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:360});
  });

  for(const [mode,quantity,allowed] of [['extra',380,580],['included',300,500]] as const){
    it(`merges as ${mode} without counting twice, and undo restores everything`,async()=>{
      const {contracts,wholes,whole,general,targetA,subs,loadRows,quantityOf,outbox}=await mockupExample();
      const rows=loadRows();
      await expect(wholes.linkGeneral(general.id,subs.a)).rejects.toThrow('extra work or already included');
      const preview=await wholes.previewGeneralLink(general.id,subs.a);
      expect(preview.outcomes[mode]).toMatchObject({location:{before:{quantity:300,used:186},after:{quantity,used:246}},whole:{before:{allowed:500,used:360},after:{allowed,used:420}}});
      const sent=outbox('contractItem');
      await wholes.linkGeneral(general.id,subs.a,mode);
      expect(outbox('contractItem')-sent).toBeGreaterThanOrEqual(2);
      expect(loadRows()).toEqual(rows);
      expect(await quantityOf(targetA.id)).toMatchObject({allowed:quantity,used:246,fromGeneral:60});
      expect((await contracts.getItem(targetA.id)).item.unitPriceUsd).toBe(90);
      expect((await contracts.listProject('road')).rows).toEqual([]);
      expect((await contracts.finalReport('road')).targets).toEqual([]);
      expect((await contracts.totalsTargets(subs.a,null))[0]).toMatchObject({counted:246,quantity});
      expect((await contracts.progressOn(subs.a,'2026-12-14')).summary.itemCount).toBe(1);
      expect((await contracts.totalsTargets(subs.a,'2026-12-14'))[0]!.counted).toBe(246);
      expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed,used:420});
      await expect(contracts.addAdjustment(general.id,{amount:'1',reason:'x'})).rejects.toThrow('counted in a sub-project');
      await expect(contracts.cancelItem(targetA.id,'x')).rejects.toThrow('Undo that link');
      await wholes.undoGeneralLink(general.id,'Wrong');
      expect(await quantityOf(targetA.id)).toMatchObject({allowed:300,used:186,fromGeneral:0});
      expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:360});
      expect((await contracts.listProject('road')).rows[0]!.usage.used).toBe(60);
    });
  }

  it('leaves a Daily Report dated before the link as it was, and counts the General target under the sub-project from the link day',async()=>{
    for(const merge of ['included',undefined] as const){
      const {contracts,wholes,general,targetA,subs}=await mockupExample();
      const sub=merge?subs.a:subs.c;
      // Whole-project membership is not part of a report and is not dated, so it is left out of the comparison.
      const read=async()=>JSON.parse(JSON.stringify({main:await contracts.progressOn('road','2026-12-10'),sub:await contracts.progressOn(sub,'2026-12-10'),table:await contracts.targetTableOn('road','2026-12-10'),totals:await contracts.totalsTargets(sub,'2026-12-10')},(key,value)=>key==='wholeTargetId'?undefined:value));
      const before=await read();
      await wholes.linkGeneral(general.id,sub,merge);
      expect(await read()).toEqual(before);
      expect(before.main.targets.map((value:{item:{id:string};usage:{used:number}})=>[value.item.id,value.usage.used])).toEqual([[general.id,60]]);
      const linkDay=await contracts.progressOn(sub,'2026-12-14');
      expect(linkDay.summary.itemCount).toBe(1);
      expect((await contracts.totalsTargets(sub,'2026-12-14'))[0]).toMatchObject({id:merge?targetA.id:general.id,counted:merge?246:60});
      expect((await contracts.progressOn('road','2026-12-14')).summary.itemCount).toBe(0);
    }
  });

  it('does not count a General target twice when it was already added to the whole',async()=>{
    const {wholes,whole,general,subs}=await mockupExample();
    await wholes.addGeneralTarget(whole.id,general.id);
    await wholes.linkGeneral(general.id,subs.a,'extra');
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:580,used:420});
    await wholes.undoGeneralLink(general.id,'Back');
    // DEC-588 (1): back in the whole as General, it again adds only its used amount.
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:500,used:420});
  });

  it('refuses the undo once new sub-project loads count against the target',async()=>{
    for(const merge of ['extra',undefined] as const){
      const {wholes,general,targetA,subs,load}=await mockupExample();
      const sub=merge?subs.a:subs.c;
      await wholes.linkGeneral(general.id,sub,merge);
      await load(sub,5,merge?targetA.id:general.id);
      expect((await wholes.previewUndoGeneralLink(general.id)).blockedReason).toContain('cannot be undone');
      await expect(wholes.undoGeneralLink(general.id,'late')).rejects.toThrow('cannot be undone');
    }
  });

  it('keeps a General load linked through a correction, and a move to another sub-project loses the link as before',async()=>{
    const {db,loads,contracts,wholes,target,threeSubs}=await setup();
    db.raw.exec(`INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');`);
    const general=await target('road','80');
    const made=await loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:'2026-12-10',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'weighbridge',emptyWeightKg:'10000',fullWeightKg:'29500',conversionId:'conversion_kg_ton',unitPriceUsd:'',contractItemId:general.id});
    const {a,b}=await threeSubs();
    await wholes.linkGeneral(general.id,a);
    const corrected=await loads.correctLoad(made.id,{...correctionBaseline(made),correctionReason:'Plate',notes:'x'});
    expect((await contracts.getItem(general.id)).usage.used).toBe(19.5);
    await loads.correctLoad(made.id,{...correctionBaseline(corrected),correctionReason:'Wrong place',projectId:b});
    expect((await contracts.getItem(general.id)).usage.used).toBe(0);
    expect(db.raw.prepare('SELECT contract_item_id c FROM loads WHERE id=?').get(made.id)).toEqual({c:null});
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

  it('takes nothing new while finished, from the form, Add General, a link or a merge',async()=>{
    const {contracts,wholes,target,whole,general,subs,sub,draft,outbox}=await mockupExample();
    const message='Reopen the whole-project target first.';
    await wholes.finishWholeTarget(whole.id,'2026-12-10');
    const sent=outbox('contractWholeTarget');
    const create=draft({locations:[{subProjectId:subs.c,quantity:'50'}]});
    expect(await wholes.previewWholeTarget('road',create,whole.id)).toMatchObject({ok:false,errors:[message]});
    await expect(wholes.editWholeTarget(whole.id,create)).rejects.toThrow(message);
    const late=await target(subs.c,'40');
    await expect(wholes.editWholeTarget(whole.id,draft({}))).rejects.toThrow(message);
    await expect(wholes.previewAddGeneral(whole.id,general.id)).rejects.toThrow(message);
    await expect(wholes.addGeneralTarget(whole.id,general.id)).rejects.toThrow(message);
    for(const [to,merge] of [[subs.a,'extra'],[subs.b,'included'],[subs.c,'extra']] as const){
      await expect(wholes.previewGeneralLink(general.id,to)).rejects.toThrow(message);
      await expect(wholes.linkGeneral(general.id,to,merge)).rejects.toThrow(message);
    }
    await contracts.cancelItem(late.id,'x');
    const d=await sub('Location D');
    await expect(wholes.linkGeneral(general.id,d)).rejects.toThrow(message);
    expect((await wholes.linkOptions(general.id)).subProjects.map(value=>value.blockedReason)).toEqual([message,message,message,message]);
    expect(await wholes.targetContext(general.id)).toMatchObject({linkBlockedReason:message});
    expect(outbox('contractWholeTarget')).toBe(sent);
    await wholes.reopenWholeTarget(whole.id,'More work');
    await wholes.addGeneralTarget(whole.id,general.id);
  });

  it('moves a General target already in a finished total, and refuses an undo that would add to one',async()=>{
    const {wholes,whole,general,subs}=await mockupExample();
    await wholes.addGeneralTarget(whole.id,general.id);
    await wholes.finishWholeTarget(whole.id,'2026-12-10');
    await wholes.linkGeneral(general.id,subs.c);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:580,used:420});

    const merged=await mockupExample();
    await merged.wholes.addGeneralTarget(merged.whole.id,merged.general.id);
    await merged.wholes.linkGeneral(merged.general.id,merged.subs.a,'included');
    await merged.wholes.finishWholeTarget(merged.whole.id,'2026-12-10');
    expect((await merged.wholes.previewUndoGeneralLink(merged.general.id)).blockedReason).toBe('Reopen the whole-project target first.');
    await expect(merged.wholes.undoGeneralLink(merged.general.id,'x')).rejects.toThrow('Reopen');
  });

  for(const grouped of [true,false]){
    it(`shows the total a merge takes the General target out of (destination ${grouped?'in another whole':'in none'}) and refuses when it is finished`,async()=>{
      const {contracts,wholes,target,whole,general,subs,draft}=await mockupExample();
      await wholes.addGeneralTarget(whole.id,general.id);
      // Location C's target is grouped under "Base" (or not at all), then renamed so that it matches the General one.
      const d=subs.c,other=await target(d,'100',{name:'Base'});
      const second=grouped?await wholes.createWholeTarget('road',draft({name:'Base'})):null;
      await contracts.editItem(other.id,{name:'Asphalt',unitId:'unit_ton',quantity:'100',unitPriceUsd:'',materialIds:['asphalt']},'rename');
      const preview=await wholes.previewGeneralLink(general.id,d);
      if(second){
        expect(preview.whole).toMatchObject({id:second.id});
        // DEC-588 (1): the General member adds no limit, so only used changes.
        expect(preview.leaves).toMatchObject({id:whole.id,name:'Asphalt',before:{allowed:500,used:420},after:{allowed:500,used:360}});
      }else{
        expect(preview.leaves).toBeNull();
        expect(preview.whole).toMatchObject({id:whole.id});
        // DEC-588 (1): before the merge the General member adds no limit (500, not 580).
        expect(preview.outcomes.included!.whole).toMatchObject({before:{allowed:500,used:420},after:{allowed:600,used:420}});
      }
      await wholes.finishWholeTarget(whole.id,'2026-12-10');
      await expect(wholes.previewGeneralLink(general.id,d)).rejects.toThrow('Reopen the whole-project target first.');
      await expect(wholes.linkGeneral(general.id,d,'extra')).rejects.toThrow('Reopen the whole-project target first.');
    });
  }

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
