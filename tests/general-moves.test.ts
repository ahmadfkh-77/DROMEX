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
import {computeContractUsage,contractChoiceDetail,contractLinkOptionDetail,contractLoadPreview,contractUsageAsOf,movedAsOf,type ContractItem} from '../src/domain/contractQuantities';
import {correctionBaseline} from '../src/domain/loadCorrection';
import {emptyLoadDraft,type LoadDraft} from '../src/domain/loads';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {checkMoveAmount,computeWholeTarget,limitAfterMove} from '../src/domain/wholeTargets';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** DEC-588. The old General target has no limit once a project has sub-projects, and its used amount can be moved to them. */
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
    INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');
  `);
  const loads=new SqliteLoadRepository(db as never),quarry=new SqliteQuarryRepository(db as never);
  const contracts=new SqliteContractQuantitiesRepository(db as never),wholes=new SqliteWholeTargetRepository(db as never);
  const target=(projectId:string,quantity:string,extra:{name?:string;price?:string;unitId?:string}={})=>contracts.createItem(projectId,{name:extra.name??'Asphalt',unitId:extra.unitId??'unit_ton',quantity,unitPriceUsd:extra.price??'',materialIds:['asphalt']});
  const load=(projectId:string,tons:number,contractItemId:string,recordDate='2026-12-10')=>quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate,supplierId:'sup',destinationType:'project',projectId,itemId:'asphalt',unitId:'unit_ton',quantityCubicMetres:String(tons),deliveryMethod:'supplier',supplierTruckPlate:'T-1',contractItemId});
  const sub=async(name:string)=>(await loads.createSubProject('road',{name,location:name,startDate:'2026-09-01'})).id;
  const outbox=(type:string)=>(db.raw.prepare('SELECT COUNT(*) n FROM sync_outbox WHERE entity_type=?').get(type) as {n:number}).n;
  const loadRows=()=>[db.raw.prepare('SELECT * FROM quarry_purchases ORDER BY rowid').all(),db.raw.prepare('SELECT * FROM loads ORDER BY rowid').all()];
  /** A company load of 19.5 t (29,500 - 10,000 kg). */
  const company=(contractItemId:string,extra:Partial<LoadDraft>={})=>loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:'2026-12-10',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'weighbridge',emptyWeightKg:'10000',fullWeightKg:'29500',conversionId:'conversion_kg_ton',contractItemId,...extra});
  return {db,loads,quarry,contracts,wholes,target,load,sub,outbox,loadRows,company};
}

/** The mockup's story: Location A 500 t ($90), B 600 t ($95), C 400 t, and General 60 t used of its old 80 t. */
async function story({addGeneral=true,truck=false,patch=false}:{addGeneral?:boolean;truck?:boolean;patch?:boolean}={}){
  const ctx=await setup();
  const general=await ctx.target('road','80');
  await ctx.load('road',60,general.id);
  // A company load of 19.5 t on General too, recorded before the split (a main project with sub-projects takes no new load).
  const truckLoad=truck?await ctx.company(general.id):null;
  // A second General target, made before the split, that a load could be moved to.
  const patching=patch?await ctx.target('road','30',{name:'Asphalt patching'}):null;
  vi.setSystemTime(new Date('2026-12-12T09:00:00'));
  const subs={a:await ctx.sub('Location A'),b:await ctx.sub('Location B'),c:await ctx.sub('Location C')};
  vi.setSystemTime(new Date('2026-12-14T10:00:00'));
  const targetA=await ctx.target(subs.a,'500',{price:'90'}),targetB=await ctx.target(subs.b,'600',{price:'95'}),targetC=await ctx.target(subs.c,'400');
  const whole=await ctx.wholes.createWholeTarget('road',{name:'Asphalt',unitId:'unit_ton',totalMode:'sum',locations:[]});
  if(addGeneral)await ctx.wholes.addGeneralTarget(whole.id,general.id);
  return {...ctx,general,subs,targetA,targetB,targetC,whole,truckLoad,patching};
}
const figures=async(ctx:{wholes:SqliteWholeTargetRepository;whole:{id:string}})=>(await ctx.wholes.getWholeTarget(ctx.whole.id)).figures;

describe('domain',()=>{
  it('checks the amount against what is left and raises the limit only for extra work',()=>{
    expect(checkMoveAmount('40',60,'t')).toEqual({amount:40,error:null});
    expect(checkMoveAmount('70',60,'t')).toEqual({amount:null,error:'You can move 60 t at most.'});
    expect(checkMoveAmount('0',60,'t').error).toBe('The amount must be greater than zero.');
    expect(checkMoveAmount('5',0,'t').error).toBe('Nothing is left to move.');
    expect(checkMoveAmount('',60,'t')).toEqual({amount:null,error:null});
    expect(limitAfterMove(500,40,'included')).toBe(500);
    expect(limitAfterMove(600,20,'extra')).toBe(620);
  });

  it('counts a General member by its used amount only: no limit, percent or warning',()=>{
    const value=computeWholeTarget({unitId:'t',totalMode:'sum',setQuantity:null},[
      {itemId:'a',projectId:'pa',label:'A',isGeneral:false,name:'X',unitId:'t',quantity:500,used:40,unitPriceUsd:90,status:'in_progress',completedOn:null,tracking:'automatic'},
      {itemId:'g',projectId:'main',label:'General',isGeneral:true,name:'X',unitId:'t',quantity:80,used:79,unitPriceUsd:null,status:'in_progress',completedOn:null,tracking:'automatic'},
    ]);
    expect(value).toMatchObject({allowed:500,used:119,assigned:500});
    expect(value.members[1]).toMatchObject({usedOnly:true,quantity:0,percentUsed:0,warning:'none',remaining:0});
    expect(value.attention).toEqual([]);
  });

  it('reads moves by date: from the move day until the undo day',()=>{
    const item:ContractItem={id:'g',projectId:'p',name:'X',unitId:'t',unitSymbol:'t',quantity:80,unitPriceUsd:null,materialIds:[],status:'in_progress',completedOn:null,cancelledAt:null};
    const moves=[{direction:'out' as const,amount:40,day:'2027-03-02',undoneDay:null},{direction:'out' as const,amount:20,day:'2027-03-05',undoneDay:'2027-03-06'}];
    expect(movedAsOf(moves,'out','2027-03-01')).toBe(0);
    expect(movedAsOf(moves,'out','2027-03-05')).toBe(60);
    expect(movedAsOf(moves,'out','2027-03-06')).toBe(40);
    expect(movedAsOf(moves,'out',null)).toBe(40);
    expect(computeContractUsage(item,[],[],[],0,40)).toMatchObject({used:-40,movedOut:40});
    expect(contractUsageAsOf({item,loads:[],adjustments:[],moves:[{direction:'in',amount:5,day:'2027-03-02',undoneDay:null}]},'2027-03-02').usage).toMatchObject({fromGeneral:5,used:5});
  });
});

describe('migration 75',()=>{
  it('upgrades a copy of a version-74 database, as a restore does, changing nothing and safe to run twice',async()=>{
    const {db,target,load}=await setup();
    const item=await target('road','80');await load('road',60,item.id);
    db.raw.exec('DROP TABLE contract_general_moves;PRAGMA user_version = 74;');
    const before=db.raw.prepare('SELECT * FROM contract_items').all(),loadsBefore=db.raw.prepare('SELECT * FROM quarry_purchases').all();
    const folder=mkdtempSync(join(tmpdir(),'dromex-v74-')),file=join(folder,'old.db');
    try{
      db.raw.exec(`VACUUM INTO '${file.replace(/'/g,"''")}'`);
      const restored=new SqliteTestDatabase(file);
      try{
        await migrateDatabase(restored as never);
        restored.raw.exec('PRAGMA user_version = 74');
        await migrateDatabase(restored as never);
        expect(DATABASE_VERSION).toBe(75);
        expect((restored.raw.prepare('PRAGMA user_version').get() as {user_version:number}).user_version).toBe(75);
        expect(restored.raw.prepare('SELECT COUNT(*) n FROM contract_general_moves').get()).toEqual({n:0});
        expect(restored.raw.prepare('SELECT * FROM contract_items').all()).toEqual(before);
        expect(restored.raw.prepare('SELECT * FROM quarry_purchases').all()).toEqual(loadsBefore);
        expect(restored.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      }finally{restored.close();}
    }finally{rmSync(folder,{recursive:true,force:true});}
  });

  it('counts the moves in backups and never lets a move be rewritten or deleted',async()=>{
    const {db,wholes,general,subs}=await story();
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    expect(BACKUP_COUNT_TABLES).toContain('contract_general_moves');
    expect(()=>db.raw.exec('UPDATE contract_general_moves SET amount=1')).toThrow('cannot change');
    expect(()=>db.raw.exec('DELETE FROM contract_general_moves')).toThrow('cannot be deleted');
  });
});

describe('the General target after sub-projects',()=>{
  it('shows used only, adds nothing to the whole limit and counts its used only once added',async()=>{
    const ctx=await story({addGeneral:false});
    const {wholes,whole,general}=ctx;
    expect(await figures(ctx)).toMatchObject({allowed:1500,used:0,remaining:1500});
    const state=await wholes.generalMoveState(general.id);
    expect(state).toMatchObject({usedOnly:true,usedAtFirst:60,moved:0,unmoved:60,storedQuantity:80,splitOn:'2026-12-12',moveBlockedReason:null,moves:[]});
    expect(await wholes.previewAddGeneral(whole.id,general.id)).toMatchObject({before:{allowed:1500,used:0,percentUsed:0},after:{allowed:1500,used:60,percentUsed:4,remaining:1440}});
    await wholes.addGeneralTarget(whole.id,general.id);
    const after=await figures(ctx);
    expect(after).toMatchObject({allowed:1500,used:60});
    expect(after.members.find(value=>value.isGeneral)).toMatchObject({usedOnly:true,used:60,quantity:0,warning:'none'});
  });

  it('keeps a project without sub-projects as it is',async()=>{
    const {wholes,target,load}=await setup();
    const item=await target('road','80');await load('road',60,item.id);
    expect(await wholes.generalMoveState(item.id)).toMatchObject({usedOnly:false,unmoved:60,moveBlockedReason:'Only a General target of a project with sub-projects can be moved.'});
    await expect(wholes.moveDestinations(item.id)).rejects.toThrow('with sub-projects');
  });
});

describe('moving to a sub-project',()=>{
  it('previews both choices with before and after, and saves nothing until a choice is made',async()=>{
    const ctx=await story();
    const {wholes,general,subs,outbox}=ctx;
    const destinations=await wholes.moveDestinations(general.id);
    expect(destinations.map(value=>[value.name,value.targets.map(target=>`${target.used} of ${target.quantity}`)])).toEqual([['Location A',['0 of 500']],['Location B',['0 of 600']],['Location C',['0 of 400']]]);
    const preview=await wholes.previewGeneralMove(general.id,{subProjectId:subs.a,amount:'40'});
    expect(preview).toMatchObject({ok:true,unmoved:60,amount:40,target:{name:'Asphalt',only:true},whole:{joins:false},valueUsd:3600,priceUsd:90});
    expect(preview.outcomes!.included).toMatchObject({general:{before:60,after:20},location:{before:{quantity:500,used:0},after:{quantity:500,used:40,percentUsed:8,remaining:460}},whole:{before:{allowed:1500,used:60},after:{allowed:1500,used:60}}});
    expect(preview.outcomes!.extra).toMatchObject({location:{after:{quantity:540,used:40,percentUsed:7.4,remaining:500}},whole:{after:{allowed:1540,used:60,percentUsed:3.9,remaining:1480}}});
    const sent=outbox('contractGeneralMove');
    await expect(wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40'})).rejects.toThrow('Already included or Extra work');
    expect((await wholes.previewGeneralMove(general.id,{subProjectId:subs.a,amount:'70'})).errors).toEqual(['You can move 60 t at most.']);
    await expect(wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'70',mode:'included'})).rejects.toThrow('at most');
    expect(outbox('contractGeneralMove')).toBe(sent);
  });

  it('follows the mockup story: 40 t included to A, 20 t extra to B, nothing counted twice, loads never rewritten',async()=>{
    const ctx=await story();
    const {contracts,wholes,general,subs,targetA,targetB,loadRows,outbox}=ctx;
    const rows=loadRows();
    const first=await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    expect(first).toMatchObject({amount:40,mode:'included',subProjectName:'Location A',movedOn:'2026-12-14',blockedReason:null,undoneAt:null});
    expect(await wholes.generalMoveState(general.id)).toMatchObject({usedAtFirst:60,moved:40,unmoved:20});
    expect((await contracts.getItem(targetA.id)).usage).toMatchObject({allowed:500,used:40,fromGeneral:40,valueUsedUsd:3600});
    expect(await figures(ctx)).toMatchObject({allowed:1500,used:60});
    await wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'20',mode:'extra'});
    expect((await contracts.getItem(targetB.id)).usage).toMatchObject({allowed:620,used:20,valueUsedUsd:1900});
    const state=await wholes.generalMoveState(general.id);
    expect(state).toMatchObject({moved:60,unmoved:0,moveBlockedReason:'Nothing left to move.'});
    expect(state.moves.map(value=>[value.subProjectName,value.amount,value.mode])).toEqual([['Location B',20,'extra'],['Location A',40,'included']]);
    expect(await figures(ctx)).toMatchObject({allowed:1520,used:60,remaining:1460,percentUsed:3.9});
    expect(loadRows()).toEqual(rows);
    expect((await contracts.getItem(general.id)).item.quantity).toBe(80);
    expect(outbox('contractGeneralMove')).toBe(2);
    expect((await wholes.getWholeTarget(ctx.whole.id)).history.filter(value=>value.kind==='general_moved')).toHaveLength(2);
    expect((await contracts.getItem(general.id)).history.filter(value=>'generalMove' in value.details)).toHaveLength(2);
    await expect(wholes.previewGeneralMove(general.id,{subProjectId:subs.c,amount:'1'})).resolves.toMatchObject({ok:false,errors:['Nothing is left to move.']});
  });

  it('counts a move in its sub-project and in the whole at once when General was never added',async()=>{
    const ctx=await story({addGeneral:false});
    await ctx.wholes.moveGeneral(ctx.general.id,{subProjectId:ctx.subs.a,amount:'40',mode:'included'});
    expect(await figures(ctx)).toMatchObject({allowed:1500,used:40});
  });

  it('uses a target with another name, which joins the whole with its limit and use (screen 3d)',async()=>{
    const ctx=await story();
    const {wholes,general,target,sub,whole}=ctx;
    const d=await sub('Location D');
    const road=await target(d,'200',{name:'Road base asphalt'});
    const preview=await wholes.previewGeneralMove(general.id,{subProjectId:d,amount:'40'});
    expect(preview).toMatchObject({ok:true,target:{itemId:road.id,name:'Road base asphalt',only:true},whole:{id:whole.id,joins:true}});
    expect(preview.outcomes!.included.whole).toMatchObject({before:{allowed:1500,used:60},after:{allowed:1700,used:60,remaining:1640}});
    await wholes.moveGeneral(general.id,{subProjectId:d,amount:'40',mode:'included'});
    expect(await figures(ctx)).toMatchObject({allowed:1700,used:60});
    expect((await ctx.contracts.getItem(road.id)).item.wholeTargetId).toBe(whole.id);
  });

  it('asks which target when there are several in the unit (screen 3e)',async()=>{
    const {wholes,general,target,sub}=await story();
    const e=await sub('Location E');
    const road=await target(e,'200',{name:'Road base asphalt'}),patch=await target(e,'50',{name:'Asphalt patching'});
    const preview=await wholes.previewGeneralMove(general.id,{subProjectId:e,amount:'10'});
    expect(preview.ok).toBe(false);
    expect(preview.choices.map(value=>value.name)).toEqual(['Road base asphalt','Asphalt patching']);
    expect(preview.outcomes).toBeNull();
    expect((await wholes.previewGeneralMove(general.id,{subProjectId:e,targetItemId:patch.id,amount:'10'})).target).toMatchObject({itemId:patch.id,only:false});
    await wholes.moveGeneral(general.id,{subProjectId:e,targetItemId:road.id,amount:'10',mode:'extra'});
    expect((await wholes.moveDestinations(general.id)).find(value=>value.name==='Location E')!.targets.find(value=>value.itemId===patch.id)!.blockedReason).toContain('already has another target');
  });

  it('creates the target when the sub-project has none, after showing what will be created (screen 3f)',async()=>{
    const ctx=await story();
    const {contracts,wholes,general,sub,whole,outbox}=ctx;
    const f=await sub('Location F');
    const items=outbox('contractItem');
    const missing=await wholes.previewGeneralMove(general.id,{subProjectId:f,amount:'40'});
    expect(missing).toMatchObject({ok:false,errors:['Enter the limit for Location F.'],target:null,creates:{name:'Asphalt',quantity:null},outcomes:null});
    const preview=await wholes.previewGeneralMove(general.id,{subProjectId:f,amount:'40',newTarget:{quantity:'100',unitPriceUsd:''}});
    expect(preview).toMatchObject({ok:true,creates:{name:'Asphalt',quantity:100,unitPriceUsd:null,materialNames:['Asphalt'],trackingMode:'automatic'},whole:{joins:true},valueUsd:null});
    expect(preview.outcomes!.included).toMatchObject({location:{before:null,after:{quantity:100,used:40,percentUsed:40,remaining:60}},whole:{after:{allowed:1600,used:60}}});
    expect(preview.outcomes!.extra).toMatchObject({location:{after:{quantity:140,used:40,percentUsed:28.6,remaining:100}},whole:{after:{allowed:1640,used:60}}});
    expect(outbox('contractItem')).toBe(items);
    expect((await contracts.listProject(f)).rows).toEqual([]);
    await wholes.moveGeneral(general.id,{subProjectId:f,amount:'40',mode:'extra',newTarget:{quantity:'100',unitPriceUsd:'80'}});
    const created=(await contracts.listProject(f)).rows[0]!;
    // R2: the typed limit is stored; the 40 t extra counts on top of it from the move day.
    expect(created.item).toMatchObject({name:'Asphalt',quantity:100,unitPriceUsd:80,materialIds:['asphalt'],wholeTargetId:whole.id});
    expect(created.usage).toMatchObject({allowed:140,used:40,valueUsedUsd:3200});
    expect(await figures(ctx)).toMatchObject({allowed:1640,used:60});
  });

  it('refuses a target that belongs to a different whole-project total, and a finished total it would join',async()=>{
    const {wholes,general,target,sub,whole,outbox}=await story();
    const g=await sub('Location G');
    await target(g,'100',{name:'Base'});
    await wholes.createWholeTarget('road',{name:'Base',unitId:'unit_ton',totalMode:'sum',locations:[]});
    const sent=outbox('contractGeneralMove');
    await expect(wholes.previewGeneralMove(general.id,{subProjectId:g,amount:'10'})).rejects.toThrow('belongs to the whole-project "Base" total');
    await expect(wholes.moveGeneral(general.id,{subProjectId:g,amount:'10',mode:'included'})).rejects.toThrow('The move is refused');
    const h=await sub('Location H');
    await wholes.finishWholeTarget(whole.id,'2026-12-14');
    await expect(wholes.moveGeneral(general.id,{subProjectId:h,amount:'10',mode:'included',newTarget:{quantity:'50',unitPriceUsd:''}})).rejects.toThrow('Reopen the whole-project target first.');
    expect(outbox('contractGeneralMove')).toBe(sent);
  });

  it('keeps the old single link from mixing with moves',async()=>{
    const {wholes,general,subs}=await story();
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'10',mode:'included'});
    await expect(wholes.linkGeneral(general.id,subs.c)).rejects.toThrow('Undo those moves first');
  });
});

describe('undoing a move',()=>{
  it('undoes extra work with a reason, lowering the limit, and keeps both lines in history (screens 6a and 6b)',async()=>{
    const ctx=await story();
    const {contracts,wholes,general,subs,targetB,outbox}=ctx;
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'20',mode:'extra'});
    const preview=await wholes.previewUndoGeneralMove(move.id);
    expect(preview).toMatchObject({blockedReason:null,general:{before:0,after:20},location:{before:{quantity:620,used:20},after:{quantity:600,used:0}},whole:{before:{allowed:1520,used:60},after:{allowed:1500,used:60}}});
    await expect(wholes.undoGeneralMove(move.id,' ')).rejects.toThrow('reason');
    await wholes.undoGeneralMove(move.id,'Wrong sub-project');
    expect((await contracts.getItem(targetB.id)).usage).toMatchObject({allowed:600,used:0,fromGeneral:0});
    expect(await figures(ctx)).toMatchObject({allowed:1500,used:60});
    const state=await wholes.generalMoveState(general.id);
    expect(state).toMatchObject({moved:40,unmoved:20});
    expect(state.moves.find(value=>value.id===move.id)).toMatchObject({undoReason:'Wrong sub-project',blockedReason:null});
    expect(state.moves.find(value=>value.id===move.id)!.undoneAt).not.toBeNull();
    await expect(wholes.undoGeneralMove(move.id,'again')).rejects.toThrow('already undone');
    expect(outbox('contractGeneralMove')).toBe(3);
  });

  it('is refused, changing nothing, once new loads count at the destination since the move (screen 6c)',async()=>{
    const {db,wholes,general,subs,targetB,load}=await story();
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'20',mode:'extra'});
    await load(subs.b,5,targetB.id,'2026-12-14');
    const before=db.raw.prepare('SELECT * FROM contract_general_moves').all();
    const preview=await wholes.previewUndoGeneralMove(move.id);
    expect(preview.blockedReason).toBe('New loads have counted in Location B since this move. It can no longer be undone. Nothing was changed.');
    await expect(wholes.undoGeneralMove(move.id,'late')).rejects.toThrow('can no longer be undone');
    expect(db.raw.prepare('SELECT * FROM contract_general_moves').all()).toEqual(before);
  });

  it('takes a joined target out of the whole again, and keeps a created one with its typed limit',async()=>{
    const ctx=await story();
    const {contracts,wholes,general,target,sub}=ctx;
    const d=await sub('Location D');
    const road=await target(d,'200',{name:'Road base asphalt'});
    const joined=await wholes.moveGeneral(general.id,{subProjectId:d,amount:'10',mode:'included'});
    await wholes.undoGeneralMove(joined.id,'Wrong place');
    expect((await contracts.getItem(road.id)).item.wholeTargetId).toBeUndefined();
    expect(await figures(ctx)).toMatchObject({allowed:1500,used:60});
    const f=await sub('Location F');
    const created=await wholes.moveGeneral(general.id,{subProjectId:f,amount:'10',mode:'extra',newTarget:{quantity:'100',unitPriceUsd:''}});
    await wholes.undoGeneralMove(created.id,'Wrong place');
    expect((await contracts.getItem(created.targetItemId)).item).toMatchObject({quantity:100});
    expect(await figures(ctx)).toMatchObject({allowed:1600,used:60});
  });
});

describe('reports',()=>{
  it('leaves reports dated before a move as they were and counts the move from its day',async()=>{
    const {contracts,wholes,general,subs,targetA}=await story();
    const read=async()=>JSON.parse(JSON.stringify({main:await contracts.progressOn('road','2026-12-10'),sub:await contracts.totalsTargets(subs.a,'2026-12-13'),table:await contracts.targetTableOn('road','2026-12-10')},(key,value)=>key==='wholeTargetId'?undefined:value));
    const before=await read();
    expect(before.main.targets[0].item.quantity).toBe(80);
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    expect(await read()).toEqual(before);
    expect((await contracts.totalsTargets(subs.a,'2026-12-14')).find(value=>value.id===targetA.id)).toMatchObject({counted:40});
    // D2: on and after the split day (2026-12-12) General has no limit.
    expect((await contracts.totalsTargets('road','2026-12-14')).find(value=>value.id===general.id)).toMatchObject({counted:20,quantity:0,usedOnly:true});
    expect((await contracts.progressOn(subs.a,'2026-12-14')).targets).toEqual([]);
  });

  it('refuses a minus adjustment on General that would take the unmoved amount below zero, and cancelling a target with a move',async()=>{
    const {contracts,wholes,general,subs,targetA}=await story();
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'50',mode:'included'});
    await expect(contracts.addAdjustment(general.id,{amount:'-11',reason:'x'})).rejects.toThrow('below zero');
    await expect(contracts.cancelItem(targetA.id,'x')).rejects.toThrow('Undo that move first');
    await expect(contracts.cancelItem(general.id,'x')).rejects.toThrow('Undo that move first');
  });
});

const REOPEN='Reopen the whole-project target first.';
const supplierLoadOf=(db:SqliteTestDatabase,itemId:string)=>(db.raw.prepare('SELECT id FROM quarry_purchases WHERE contract_item_id=? ORDER BY rowid').get(itemId) as {id:string}|undefined)?.id;

describe('R1 (D1): a load that a move stands on',()=>{
  const refusal=/Undo the move of 40 t to Location A on 2026-12-14 first\. Nothing was changed\./;

  it('refuses removing or moving a General load the moves stand on, naming the move, and allows it once the move is undone',async()=>{
    const {db,contracts,wholes,general,subs,patching}=await story({patch:true});
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    const other=patching!;
    const id=supplierLoadOf(db,general.id)!;
    await expect(contracts.unlinkLoad({source:'supplier',loadId:id},'Wrong target')).rejects.toThrow(refusal);
    await expect(contracts.moveLoad({source:'supplier',loadId:id},other.id,'Wrong target')).rejects.toThrow(refusal);
    expect(supplierLoadOf(db,general.id)).toBe(id);
    expect(await wholes.generalMoveState(general.id)).toMatchObject({moved:40,unmoved:20});
    expect((await wholes.generalMoveState(general.id)).moves[0]!.undoneAt).toBeNull();
    await wholes.undoGeneralMove(move.id,'Wrong sub-project');
    await contracts.unlinkLoad({source:'supplier',loadId:id},'Wrong target');
    expect((await contracts.getItem(general.id)).usage.used).toBe(0);
  });

  it('refuses cancelling a load, or correcting it smaller or off the target, in Load History and Supplier Loads',async()=>{
    const {db,loads,quarry,contracts,wholes,general,subs,truckLoad}=await story({truck:true});
    expect((await contracts.getItem(general.id)).usage.used).toBe(79.5);
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'70',mode:'included'});
    const why=/Undo the move of 70 t to Location A on 2026-12-14 first/;
    const supplierId=supplierLoadOf(db,general.id)!,supplier=()=>quarry.listPurchases().then(rows=>rows.find(row=>row.id===supplierId)!);
    const rows=()=>[db.raw.prepare('SELECT * FROM loads').all(),db.raw.prepare('SELECT * FROM quarry_purchases').all()];
    const before=rows();
    await expect(loads.cancelLoad(truckLoad!.id,'Wrong truck')).rejects.toThrow(why);
    await expect(loads.correctLoad(truckLoad!.id,{...correctionBaseline(truckLoad!),fullWeightKg:'15000',correctionReason:'Wrong ticket'})).rejects.toThrow(why);
    await expect(loads.correctLoad(truckLoad!.id,{...correctionBaseline(truckLoad!),contractItemId:'',correctionReason:'Not this target'})).rejects.toThrow(why);
    await expect(quarry.cancelPurchase(supplierId,'Wrong supplier')).rejects.toThrow(why);
    await expect(quarry.correctPurchase(supplierId,{...quarry['draftFromPurchase'](await supplier()),quantityCubicMetres:'50',correctionReason:'Ticket says 50'})).rejects.toThrow(why);
    expect(rows()).toEqual(before);
    expect(await wholes.generalMoveState(general.id)).toMatchObject({moved:70,unmoved:9.5});
    // A correction that keeps the unmoved amount at zero or more is allowed.
    await quarry.correctPurchase(supplierId,{...quarry['draftFromPurchase'](await supplier()),quantityCubicMetres:'51',correctionReason:'Ticket says 51'});
    expect((await wholes.generalMoveState(general.id)).unmoved).toBe(0.5);
  });

  it('refuses switching a Linked manual General with site entries back to Automatic when that would go below zero',async()=>{
    const ctx=await setup();
    const general=await ctx.contracts.createItem('road',{name:'Asphalt',unitId:'unit_ton',quantity:'80',unitPriceUsd:'',materialIds:['asphalt'],trackingMode:'linked_manual'});
    await ctx.contracts.addSiteEntry(general.id,{date:'2026-12-10',amount:'60',note:''});
    vi.setSystemTime(new Date('2026-12-12T09:00:00'));
    const a=await ctx.sub('Location A');
    vi.setSystemTime(new Date('2026-12-14T10:00:00'));
    await ctx.target(a,'500');
    await ctx.wholes.moveGeneral(general.id,{subProjectId:a,amount:'40',mode:'included'});
    await expect(ctx.contracts.previewModeChange(general.id,'automatic')).rejects.toThrow(refusal);
    await expect(ctx.contracts.changeTrackingMode(general.id,'automatic',{reason:'Back to loads',confirmed:true})).rejects.toThrow(refusal);
    const after=await ctx.contracts.getItem(general.id);
    expect(after.item.trackingMode).toBe('linked_manual');
    expect(after.usage.used).toBe(20);
  });
});

describe('D2: a General target has no limit in reports from the split day',()=>{
  it('reads General used only on and after the split day, and with its stored limit before it',async()=>{
    const {contracts,general}=await story();
    await contracts.addAdjustment(general.id,{amount:'30',reason:'Spread by hand'});
    // Before the split (2026-12-12): the stored 80 t limit, as the report was issued.
    expect((await contracts.progressOn('road','2026-12-10')).targets[0]!.usage).toMatchObject({allowed:80,used:60,percentUsed:75});
    expect((await contracts.progressOn('road','2026-12-10')).targets[0]!.usage.usedOnly).toBeUndefined();
    expect((await contracts.targetTableOn('road','2026-12-11'))[0]).toMatchObject({quantity:80,used:60,percentUsed:75,left:20});
    expect((await contracts.totalsTargets('road','2026-12-11'))[0]).toMatchObject({quantity:80,counted:60,percentUsed:75});
    // From the split day: used only, never over its old limit.
    const day=await contracts.progressOn('road','2026-12-14');
    expect(day.targets[0]!.usage).toMatchObject({usedOnly:true,allowed:0,used:90,percentUsed:0,warning:'none',overContract:false,remaining:0});
    expect(day.summary.overallPercentUsed).toBeNull();
    expect((await contracts.targetTableOn('road','2026-12-12'))[0]).toMatchObject({usedOnly:true,quantity:0,used:60,percentUsed:0,left:0,warning:'none'});
    expect((await contracts.totalsTargets('road',null))[0]).toMatchObject({usedOnly:true,quantity:0,counted:90,warning:'none'});
    expect((await contracts.finalReport('road')).targets[0]!.usage).toMatchObject({usedOnly:true,used:90,warning:'none'});
    expect((await contracts.listProject('road')).rows[0]!.usage).toMatchObject({usedOnly:true,allowed:0,used:90,overContract:false});
    expect((await contracts.listProject('road')).summary.overruns).toEqual([]);
  });
});

describe('D3 (R2): Extra work counts in the limit from its move day only',()=>{
  it('keeps the stored limit and past reports as they were, and an undo stops it from the undo day',async()=>{
    const {db,contracts,wholes,general,subs,targetB}=await story();
    const stored=()=>(db.raw.prepare('SELECT quantity FROM contract_items WHERE id=?').get(targetB.id) as {quantity:number}).quantity;
    const total=async(day:string)=>(await contracts.totalsTargets(subs.b,day)).find(value=>value.id===targetB.id);
    const row=async(day:string)=>(await contracts.targetTableOn(subs.b,day)).find(value=>value.itemId===targetB.id);
    vi.setSystemTime(new Date('2026-12-16T09:00:00'));
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'20',mode:'extra'});
    expect(stored()).toBe(600);
    expect(await total('2026-12-15')).toMatchObject({quantity:600,counted:0});
    expect(await row('2026-12-15')).toMatchObject({quantity:600,used:0,left:600});
    expect(await total('2026-12-16')).toMatchObject({quantity:620,counted:20});
    expect((await contracts.getItem(targetB.id)).usage).toMatchObject({allowed:620,used:20,remaining:600});
    vi.setSystemTime(new Date('2026-12-17T09:00:00'));
    await wholes.undoGeneralMove(move.id,'Wrong place');
    expect(stored()).toBe(600);
    expect(await total('2026-12-16')).toMatchObject({quantity:620,counted:20});
    expect(await total('2026-12-17')).toMatchObject({quantity:600,counted:0});
  });
});

describe('D4 (R3): a finished whole-project total takes no move and no undo',()=>{
  it('refuses a move into a member of a finished total until it is reopened',async()=>{
    for(const addGeneral of [true,false]){
      const {wholes,general,subs,whole,outbox}=await story({addGeneral});
      await wholes.finishWholeTarget(whole.id,'2026-12-14');
      const sent=outbox('contractGeneralMove');
      await expect(wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'10',mode:'included'})).rejects.toThrow(REOPEN);
      expect((await wholes.moveDestinations(general.id))[0]!.targets[0]!.blockedReason).toBe(REOPEN);
      expect(outbox('contractGeneralMove')).toBe(sent);
      await wholes.reopenWholeTarget(whole.id,'More work');
      await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'10',mode:'included'});
    }
  });

  it('refuses undoing a move while the total is finished, changing nothing, and allows it once reopened',async()=>{
    const {db,wholes,general,subs,whole}=await story();
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    await wholes.finishWholeTarget(whole.id,'2026-12-14');
    const before=db.raw.prepare('SELECT * FROM contract_general_moves').all();
    expect((await wholes.previewUndoGeneralMove(move.id)).blockedReason).toBe(REOPEN);
    await expect(wholes.undoGeneralMove(move.id,'Wrong place')).rejects.toThrow(REOPEN);
    expect(db.raw.prepare('SELECT * FROM contract_general_moves').all()).toEqual(before);
    await wholes.reopenWholeTarget(whole.id,'Correct a move');
    await wholes.undoGeneralMove(move.id,'Wrong place');
    expect(await wholes.generalMoveState(general.id)).toMatchObject({moved:0,unmoved:60});
  });
});

describe("Owner rules of 2026-12-15 (DEC-588 amendment)",()=>{
  const moveRows=(db:SqliteTestDatabase)=>db.raw.prepare('SELECT * FROM contract_general_moves ORDER BY rowid').all();
  const allLoads=(db:SqliteTestDatabase)=>[db.raw.prepare('SELECT * FROM loads').all(),db.raw.prepare('SELECT * FROM quarry_purchases').all()];

  it('rule 1: refuses a supplier load re-date that would leave General below zero on a past day',async()=>{
    const {db,quarry,wholes,general,subs}=await story();
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    vi.setSystemTime(new Date('2026-12-16T09:00:00'));
    const id=supplierLoadOf(db,general.id)!,before=allLoads(db);
    const purchase=(await quarry.listPurchases()).find(row=>row.id===id)!;
    // Today General still has 60 - 40 = 20 t unmoved, but on 2026-12-14 the load would not yet count while the 40 t move did.
    await expect(quarry.correctPurchase(id,{...quarry['draftFromPurchase'](purchase),recordDate:'2026-12-15',correctionReason:'Ticket date'})).rejects.toThrow(/unmoved in General on 2026-12-14, below zero.*Nothing was changed\./);
    expect(allLoads(db)).toEqual(before);
    // A re-date that keeps every day at zero or more is allowed.
    await quarry.correctPurchase(id,{...quarry['draftFromPurchase'](purchase),recordDate:'2026-12-11',correctionReason:'Ticket date'});
    const saved=(await quarry.listPurchases()).find(row=>row.id===id)!;
    expect(quarry['draftFromPurchase'](saved).recordDate).toBe('2026-12-11');
    expect(quarry['draftFromPurchase'](purchase).recordDate).toBe('2026-12-10');
  });

  it('rule 1: refuses a company load re-date that would leave General below zero on a past day',async()=>{
    const {loads,wholes,general,subs,truckLoad,db}=await story({truck:true});
    await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'70',mode:'included'});
    vi.setSystemTime(new Date('2026-12-16T09:00:00'));
    const before=allLoads(db);
    await expect(loads.correctLoad(truckLoad!.id,{...correctionBaseline(truckLoad!),recordDate:'2026-12-15',correctionReason:'Wrong day'})).rejects.toThrow(/-10 t of Asphalt unmoved in General on 2026-12-14/);
    expect(allLoads(db)).toEqual(before);
  });

  it('rule 1: checks every day, so a load cancel is refused even when the move that stood on that day is undone now',async()=>{
    const {db,quarry,contracts,wholes,general,subs}=await story();
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    vi.setSystemTime(new Date('2026-12-15T09:00:00'));
    await wholes.undoGeneralMove(move.id,'Wrong place');
    vi.setSystemTime(new Date('2026-12-16T09:00:00'));
    await contracts.addAdjustment(general.id,{amount:'30',reason:'Spread by hand'});
    const before=allLoads(db);
    await expect(quarry.cancelPurchase(supplierLoadOf(db,general.id)!,'Wrong supplier')).rejects.toThrow(/on 2026-12-14, below zero.*undone on 2026-12-15.*Nothing was changed\./);
    expect(allLoads(db)).toEqual(before);
    expect(moveRows(db)).toHaveLength(1);
  });

  it('rule 2: an older Extra-work link raises the limit from the link day only and never rewrites the stored limit',async()=>{
    const {db,contracts,wholes,general,subs,targetA}=await story();
    const stored=()=>(db.raw.prepare('SELECT quantity FROM contract_items WHERE id=?').get(targetA.id) as {quantity:number}).quantity;
    const total=async(day:string|null)=>(await contracts.totalsTargets(subs.a,day)).find(value=>value.id===targetA.id);
    vi.setSystemTime(new Date('2026-12-15T09:00:00'));
    await wholes.linkGeneral(general.id,subs.a,'extra');
    expect(stored()).toBe(500);
    expect(await total('2026-12-14')).toMatchObject({quantity:500,counted:0});
    expect(await total('2026-12-15')).toMatchObject({quantity:580,counted:60});
    expect((await contracts.getItem(targetA.id)).usage).toMatchObject({allowed:580,used:60});
    vi.setSystemTime(new Date('2026-12-17T09:00:00'));
    await wholes.undoGeneralLink(general.id,'Wrong place');
    expect(stored()).toBe(500);
    expect(await total('2026-12-16')).toMatchObject({quantity:580});
    expect(await total('2026-12-17')).toMatchObject({quantity:500,counted:0});
    expect((await contracts.getItem(targetA.id)).usage).toMatchObject({allowed:500,used:0});
  });

  it('rule 3: refuses undoing an older link while the whole-project total it touches is finished',async()=>{
    const {db,contracts,wholes,general,subs,targetA,whole}=await story({addGeneral:false});
    await wholes.linkGeneral(general.id,subs.a,'extra');
    await wholes.finishWholeTarget(whole.id,'2026-12-14');
    const items=db.raw.prepare('SELECT * FROM contract_items ORDER BY rowid').all();
    expect((await wholes.previewUndoGeneralLink(general.id)).blockedReason).toBe(REOPEN);
    await expect(wholes.undoGeneralLink(general.id,'Wrong place')).rejects.toThrow(REOPEN);
    expect(db.raw.prepare('SELECT * FROM contract_items ORDER BY rowid').all()).toEqual(items);
    await wholes.reopenWholeTarget(whole.id,'Correct a link');
    await wholes.undoGeneralLink(general.id,'Wrong place');
    expect((await contracts.getItem(targetA.id)).usage).toMatchObject({allowed:500,used:0});
  });

  it('rule 4: a double tap on Move saves one move only',async()=>{
    const {db,wholes,general,subs,outbox}=await story();
    const draft={subProjectId:subs.a,amount:'10',mode:'included' as const};
    const results=await Promise.allSettled([wholes.moveGeneral(general.id,draft),wholes.moveGeneral(general.id,draft)]);
    expect(results.map(value=>value.status).sort()).toEqual(['fulfilled','rejected']);
    expect(String((results.find(value=>value.status==='rejected') as PromiseRejectedResult).reason)).toContain('already being saved');
    expect(moveRows(db)).toHaveLength(1);
    expect(outbox('contractGeneralMove')).toBe(1);
  });

  it('rule 4: a double tap on Undo saves one undo only, and a later second undo writes nothing',async()=>{
    const {db,contracts,wholes,general,subs,outbox}=await story();
    const move=await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    const results=await Promise.allSettled([wholes.undoGeneralMove(move.id,'Wrong place'),wholes.undoGeneralMove(move.id,'Wrong place')]);
    expect(results.map(value=>value.status).sort()).toEqual(['fulfilled','rejected']);
    expect(String((results.find(value=>value.status==='rejected') as PromiseRejectedResult).reason)).toContain('already being saved');
    const after=moveRows(db);
    await expect(wholes.undoGeneralMove(move.id,'Again')).rejects.toThrow('already undone');
    expect(moveRows(db)).toEqual(after);
    expect(outbox('contractGeneralMove')).toBe(2);
    expect((await contracts.getItem(general.id)).history.filter(value=>(value.details.generalMove as {action?:string}|undefined)?.action==='undone')).toHaveLength(1);
    expect(await wholes.generalMoveState(general.id)).toMatchObject({moved:0,unmoved:60});
  });

  it('rule 5: Make Receipt and load correction show General after the split with used only: no percent, no limit, never over target',async()=>{
    const {contracts,wholes,general,subs,targetB}=await story();
    await contracts.addAdjustment(general.id,{amount:'30',reason:'Spread by hand'});
    const row=(await contracts.listProject('road')).rows.find(value=>value.item.id===general.id)!;
    expect(contractChoiceDetail(row.item,row.usage,'option')).toBe('90 t used');
    expect(contractChoiceDetail(row.item,row.usage,'chosen')).toBe('90 t used');
    const preview=contractLoadPreview(row.item,row.usage,{loadUnitId:'unit_ton',loadUnitSymbol:'t',loadQuantity:5});
    expect(preview.notes).toEqual([{tone:'quiet',text:'After this load: 95 t used.'}]);
    const found=await contracts.candidatesFor('road','asphalt');
    expect(found).toMatchObject({preselectedId:general.id,usedOnly:{[general.id]:90}});
    expect(contractLinkOptionDetail(found.candidates[0]!,found.usedOnly![general.id])).toBe('90 t used');
    // A real target with a limit keeps its percent and its over-target words, against its limit with Extra work (600 + 20 = 620 t).
    await wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'20',mode:'extra'});
    await contracts.addAdjustment(targetB.id,{amount:'610',reason:'Measured on site'});
    const b=await contracts.getItem(targetB.id);
    expect(b.item.quantity).toBe(600);
    expect(b.usage).toMatchObject({allowed:620,used:630,overContract:true});
    expect(contractChoiceDetail(b.item,b.usage,'option')).toBe('630 of 620 t used · over target');
    expect(contractChoiceDetail(b.item,b.usage,'chosen')).toBe('630 of 620 t used · 101.6%');
  });

  it('Extra work counts in the receipt and correction limit: 540 of 580 t used, and a 10 t load is not over target',async()=>{
    const {contracts,wholes,general,subs,targetA}=await story({addGeneral:false});
    vi.setSystemTime(new Date('2026-12-15T09:00:00'));
    // Stored 500 t, Extra work 80 t (the older link, rule 2), used 60 t from General + 480 t adjusted = 540 t.
    await wholes.linkGeneral(general.id,subs.a,'extra');
    await contracts.addAdjustment(targetA.id,{amount:'480',reason:'Measured on site'});
    const a=await contracts.getItem(targetA.id);
    expect(a.item.quantity).toBe(500);
    expect(a.usage).toMatchObject({allowed:580,used:540,overContract:false});
    expect(contractChoiceDetail(a.item,a.usage,'option')).toBe('540 of 580 t used · 93.1%');
    expect(contractChoiceDetail(a.item,a.usage,'chosen')).toBe('540 of 580 t used · 93.1%');
    const preview=contractLoadPreview(a.item,a.usage,{loadUnitId:'unit_ton',loadUnitSymbol:'t',loadQuantity:10});
    expect(preview.notes).toEqual([{tone:'amber',text:'After this load: 550 of 580 t · 94.8%. You can still confirm.'}]);
    expect(preview.notes.some(note=>note.text.includes('over target'))).toBe(false);
    const found=await contracts.candidatesFor(subs.a,'asphalt');
    expect(found.allowed).toEqual({[targetA.id]:580});
    expect(contractLinkOptionDetail(found.candidates.find(value=>value.id===targetA.id)!,found.usedOnly?.[targetA.id],found.allowed?.[targetA.id])).toBe('580 t target');
  });

  it('refuses a back-dated negative site entry that would leave General below zero on a later day, writing nothing',async()=>{
    const ctx=await setup();
    const general=await ctx.contracts.createItem('road',{name:'Asphalt',unitId:'unit_ton',quantity:'80',unitPriceUsd:'',materialIds:['asphalt'],trackingMode:'linked_manual'});
    await ctx.contracts.addSiteEntry(general.id,{date:'2026-12-01',amount:'10',note:''});
    vi.setSystemTime(new Date('2026-12-03T09:00:00'));
    const a=await ctx.sub('Location A');
    vi.setSystemTime(new Date('2026-12-05T09:00:00'));
    await ctx.target(a,'500');
    await ctx.wholes.moveGeneral(general.id,{subProjectId:a,amount:'10',mode:'included'});
    vi.setSystemTime(new Date('2026-12-14T10:00:00'));
    await ctx.contracts.addSiteEntry(general.id,{date:'2026-12-10',amount:'5',note:''});
    const entries=()=>ctx.db.raw.prepare('SELECT * FROM contract_item_site_entries ORDER BY rowid').all();
    const before=entries(),sent=ctx.outbox('contractSiteEntry');
    // Today General has 10 + 5 - 10 = 5 t unmoved, but from 2026-12-05 to 2026-12-09 it would have 10 - 5 - 10 = -5 t.
    await expect(ctx.contracts.addSiteEntry(general.id,{date:'2026-12-02',amount:'-5',note:'Counted twice'})).rejects.toThrow(/below zero.*Nothing was changed\./);
    expect(entries()).toEqual(before);
    expect(ctx.outbox('contractSiteEntry')).toBe(sent);
    expect((await ctx.contracts.getItem(general.id)).usage.used).toBe(5);
  });

  it('rule 4: a move and an undo of one General target never run at once; one is refused cleanly',async()=>{
    const {db,wholes,general,subs,outbox}=await story();
    const first=await wholes.moveGeneral(general.id,{subProjectId:subs.a,amount:'40',mode:'included'});
    const results=await Promise.allSettled([wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'10',mode:'included'}),wholes.undoGeneralMove(first.id,'Wrong place')]);
    expect(results.map(value=>value.status).sort()).toEqual(['fulfilled','rejected']);
    const reason=String((results.find(value=>value.status==='rejected') as PromiseRejectedResult).reason);
    expect(reason).toContain('A move or undo of this General target is already being saved');
    expect(reason).not.toMatch(/transaction|SQLITE|database/i);
    const rows=moveRows(db) as {id:string;undone_at:string|null}[];
    const moved=results[0]!.status==='fulfilled';
    expect(rows).toHaveLength(moved?2:1);
    expect(rows.find(row=>row.id===first.id)!.undone_at===null).toBe(moved);
    expect(outbox('contractGeneralMove')).toBe(2);
    // Once the first finishes, the refused one can be saved.
    if(moved)await wholes.undoGeneralMove(first.id,'Wrong place');
    else await wholes.moveGeneral(general.id,{subProjectId:subs.b,amount:'10',mode:'included'});
    expect(await wholes.generalMoveState(general.id)).toMatchObject({moved:10,unmoved:50});
  });

  it('rule 6: a General target linked the older way has no limit in reports from the split day to its link day',async()=>{
    for(const merge of ['extra',undefined] as const){
      const {contracts,wholes,general,subs,sub,targetA}=await story({addGeneral:false});
      const d=merge?subs.a:await sub('Location D');
      vi.setSystemTime(new Date('2026-12-15T09:00:00'));
      await wholes.linkGeneral(general.id,d,merge);
      // Before the split (2026-12-12): the stored 80 t limit.
      expect((await contracts.targetTableOn('road','2026-12-11')).find(value=>value.itemId===general.id)).toMatchObject({quantity:80,used:60,percentUsed:75});
      // From the split day until the link day: used only, as General was then.
      expect((await contracts.targetTableOn('road','2026-12-13')).find(value=>value.itemId===general.id)).toMatchObject({usedOnly:true,quantity:0,used:60,percentUsed:0,warning:'none'});
      expect((await contracts.totalsTargets('road','2026-12-14')).find(value=>value.id===general.id)).toMatchObject({usedOnly:true,quantity:0,counted:60});
      // From the link day: the sub-project's own limit.
      const id=merge?targetA.id:general.id,limit=merge?580:80;
      expect((await contracts.totalsTargets(d,'2026-12-15')).find(value=>value.id===id)).toMatchObject({quantity:limit,counted:60});
      expect((await contracts.totalsTargets(d,null)).find(value=>value.id===id)!.usedOnly).toBeUndefined();
      vi.setSystemTime(new Date('2026-12-14T10:00:00'));
    }
  });
});
