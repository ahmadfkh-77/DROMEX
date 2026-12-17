import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteWholeTargetRepository} from '../src/data/repositories/SqliteWholeTargetRepository';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {linkCardTotals,previewForChoice,quantityTargetSections,targetLabel,willLinkNote,wholeLocationDraft,type WholeTargetDraft} from '../src/domain/wholeTargets';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** DEC-590. Linking sub-project targets to whole-project targets one at a time: by choice, by name, never duplicated, never automatic. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-15T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

async function setup(){
  const db=await migratedDatabaseWithProject(databases);
  db.raw.exec(`
    INSERT INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','${SEED_TIME}');
    INSERT INTO tax_settings (id,vat_rate_basis_points,updated_at) VALUES ('tax',1000,'${SEED_TIME}');
    INSERT INTO categories (id,name,created_at,updated_at) VALUES ('cat','Aggregates','${SEED_TIME}','${SEED_TIME}');
    INSERT INTO catalog_items (id,category_id,name,default_unit_id,loads_enabled,quarry_enabled,created_at,updated_at) VALUES ('subbase','cat','Sub base','unit_ton',1,1,'${SEED_TIME}','${SEED_TIME}');
    INSERT INTO suppliers (id,name,is_active,created_at,updated_at) VALUES ('sup','Quarry',1,'${SEED_TIME}','${SEED_TIME}');
  `);
  const loads=new SqliteLoadRepository(db as never),quarry=new SqliteQuarryRepository(db as never);
  const contracts=new SqliteContractQuantitiesRepository(db as never),wholes=new SqliteWholeTargetRepository(db as never);
  const target=(projectId:string,name:string,quantity:string,unitId='unit_ton')=>contracts.createItem(projectId,{name,unitId,quantity,unitPriceUsd:'',materialIds:['subbase']});
  const load=(projectId:string,tons:number,contractItemId:string)=>quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:'2026-12-10',supplierId:'sup',destinationType:'project',projectId,itemId:'subbase',unitId:'unit_ton',quantityCubicMetres:String(tons),deliveryMethod:'supplier',supplierTruckPlate:'T-1',contractItemId});
  const sub=async(name:string)=>(await loads.createSubProject('road',{name,location:name,startDate:'2026-09-01'})).id;
  const draft=(extra:Partial<WholeTargetDraft>):WholeTargetDraft=>({name:'Sub base - road',unitId:'unit_ton',totalMode:'sum',locations:[],newTargets:{trackingMode:'automatic',materialIds:['subbase']},...extra});
  const count=(sql:string)=>(db.raw.prepare(sql).get() as {n:number}).n;
  const items=()=>count('SELECT COUNT(*) n FROM contract_items');
  const outbox=()=>count('SELECT COUNT(*) n FROM sync_outbox');
  const wholeOf=async(id:string)=>(await contracts.item(id)).wholeTargetId??null;
  return {db,loads,contracts,wholes,target,load,sub,draft,items,outbox,wholeOf};
}

/** The mockup: Sample Towers with Location A linked to "Sub base - road" (1,500 t); B has road 70 t and parking 40 t; C has none. */
async function mockup(){
  const ctx=await setup();
  const a=await ctx.sub('Location A'),b=await ctx.sub('Location B'),c=await ctx.sub('Location C');
  const roadA=await ctx.target(a,'Sub base - road','1500');await ctx.load(a,900,roadA.id);
  // A's target is ticked "Link it when I save"; the form never links a target by itself.
  const whole=await ctx.wholes.createWholeTarget('road',ctx.draft({locations:[{subProjectId:a,itemId:roadA.id}]}));
  return {...ctx,a,b,c,roadA,whole};
}

describe('the whole-project target page lists every sub-project not linked (B)',()=>{
  it('lists B and C with their targets in the unit, and a sub-project added later at once',async()=>{
    const {wholes,target,sub,whole,b,c}=await mockup();
    const parking=await target(b,'Sub base - parking','40'),road=await target(b,'Sub base - road','70');
    await target(c,'Concrete','30','unit_m3');
    let list=await wholes.listUnlinkedSubProjects(whole.id);
    expect(list.map(value=>[value.name,value.candidates.length])).toEqual([['Location B',2],['Location C',0]]);
    // Same name first, then the rest; each by name, then material and unit.
    expect(list[0]!.candidates.map(value=>[value.itemId,value.label,value.sameName])).toEqual([
      [road.id,'Sub base - road - Sub base, t',true],[parking.id,'Sub base - parking - Sub base, t',false]]);
    expect(list[0]!.newTargetTemplate).toMatchObject({trackingMode:'automatic',materialIds:['subbase']});
    const d=await sub('Location D');
    await target(d,'Sub base - road','100');
    list=await wholes.listUnlinkedSubProjects(whole.id);
    expect(list.map(value=>value.name)).toEqual(['Location B','Location C','Location D']);
    expect(list[2]).toMatchObject({subProjectId:d,addedOn:'2026-12-15'});
  });
});

describe('linking from the whole-project target page (C)',()=>{
  it('links a differently named target without creating a duplicate, with the total before and after',async()=>{
    const {db,wholes,target,load,items,outbox,wholeOf,whole,b}=await mockup();
    const parking=await target(b,'Sub base - parking','40');await load(b,10,parking.id);
    const before=items(),sent=outbox();
    const preview=await wholes.previewLink(whole.id,{itemId:parking.id});
    expect(preview).toMatchObject({ok:true,before:{allowed:1500,used:900},after:{allowed:1540,used:910},target:{label:'Sub base - parking - Sub base, t',subProjectName:'Location B'}});
    expect(outbox()).toBe(sent);
    await wholes.linkTarget(whole.id,{itemId:parking.id});
    expect(items()).toBe(before);
    expect(db.raw.prepare("SELECT COUNT(*) n FROM contract_items WHERE project_id=? AND name='Sub base - road'").get(b)).toEqual({n:0});
    expect(await wholeOf(parking.id)).toBe(whole.id);
    const detail=await wholes.getWholeTarget(whole.id);
    expect(detail.figures).toMatchObject({allowed:1540,used:910});
    expect(detail.history[0]).toMatchObject({kind:'linked',details:{label:'Sub base - parking - Sub base, t',subProjectName:'Location B'}});
    expect(outbox()).toBe(sent+2);
    expect((await wholes.listUnlinkedSubProjects(whole.id)).map(value=>value.name)).toEqual(['Location C']);
  });

  it('suggests the same-name target first but never links it by itself',async()=>{
    const {wholes,target,wholeOf,whole,b}=await mockup();
    const road=await target(b,'Sub base - road','70');
    const sub=(await wholes.listUnlinkedSubProjects(whole.id))[0]!;
    expect(sub.candidates[0]).toMatchObject({itemId:road.id,sameName:true});
    await wholes.previewLink(whole.id,{itemId:road.id});
    expect(await wholeOf(road.id)).toBeNull();
    expect((await wholes.getWholeTarget(whole.id)).figures.members).toHaveLength(1);
    expect((await wholes.targetLinkOffer(road.id))).toMatchObject({linked:null,canLink:true,options:[{wholeTargetId:whole.id,sameName:true,refusal:null}]});
    expect(await wholeOf(road.id)).toBeNull();
  });

  it('creates a target only when the sub-project has none in the unit, and a second tap is refused',async()=>{
    const {wholes,items,whole,c}=await mockup();
    const input={subProjectId:c,create:{name:'Sub base - road',quantity:'120',trackingMode:'automatic' as const,materialIds:['subbase']}};
    expect(await wholes.previewLink(whole.id,input)).toMatchObject({ok:true,before:{allowed:1500},after:{allowed:1620}});
    const before=items();
    const results=await Promise.allSettled([wholes.linkTarget(whole.id,input),wholes.linkTarget(whole.id,input)]);
    expect(results.map(value=>value.status).sort()).toEqual(['fulfilled','rejected']);
    expect(String((results.find(value=>value.status==='rejected') as PromiseRejectedResult).reason)).toContain('already has a target in t');
    expect(items()).toBe(before+1);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:1620});
  });

  it('a double tap on Link saves once and the second is refused clearly',async()=>{
    const {db,wholes,target,whole,b}=await mockup();
    const parking=await target(b,'Sub base - parking','40');
    const results=await Promise.allSettled([wholes.linkTarget(whole.id,{itemId:parking.id}),wholes.linkTarget(whole.id,{itemId:parking.id})]);
    expect(results.map(value=>value.status)).toEqual(['fulfilled','rejected']);
    expect(String((results[1] as PromiseRejectedResult).reason)).toContain('This target is already in Sub base - road total.');
    expect(db.raw.prepare("SELECT COUNT(*) n FROM contract_whole_target_history WHERE whole_target_id=? AND kind='linked'").get(whole.id)).toEqual({n:2});
  });
});

describe('refusals (E)',()=>{
  it('refuses a finished total, a target in another total, a second target of one sub-project and another unit',async()=>{
    const {wholes,contracts,target,items,whole,a,b}=await mockup();
    const parking=await target(b,'Sub base - parking','40'),road=await target(b,'Sub base - road','70');
    const metres=await target(b,'Sub base - road m3','5','unit_m3');
    const other=await wholes.createWholeTarget('road',{name:'Sub base - parking',unitId:'unit_ton',totalMode:'sum',locations:[{subProjectId:b,itemId:parking.id}]});
    expect(await wholes.getWholeTarget(other.id)).toMatchObject({figures:{members:[{itemId:parking.id}]}});
    // Already in another total.
    await expect(wholes.linkTarget(whole.id,{itemId:parking.id})).rejects.toThrow('This target is already in Sub base - parking total.');
    // Another unit.
    await expect(wholes.linkTarget(whole.id,{itemId:metres.id})).rejects.toThrow('Units are never converted.');
    // A second target from the same sub-project.
    const second=await target(a,'Sub base - road extra','10');
    await expect(wholes.linkTarget(whole.id,{itemId:second.id})).rejects.toThrow('Location A already has Sub base - road in Sub base - road total.');
    await expect(wholes.createTargetAndLink(a,{name:'Another',unitId:'unit_ton',quantity:'5',unitPriceUsd:'',materialIds:['subbase']},whole.id)).rejects.toThrow('one target from each sub-project');
    // A create where the sub-project already has a target in the unit.
    const before=items();
    await expect(wholes.linkTarget(whole.id,{subProjectId:b,create:{name:'Sub base - road',quantity:'9',trackingMode:'automatic',materialIds:['subbase']}})).rejects.toThrow('Location B already has a target in t');
    expect(items()).toBe(before);
    // A finished total.
    await wholes.finishWholeTarget(whole.id,'2026-12-15');
    await expect(wholes.linkTarget(whole.id,{itemId:road.id})).rejects.toThrow('Reopen the whole-project target first.');
    expect((await wholes.targetLinkOffer(road.id)).options.find(value=>value.wholeTargetId===whole.id)).toMatchObject({refusal:'Reopen the whole-project target first.'});
    await wholes.reopenWholeTarget(whole.id,'More work');
    await wholes.linkTarget(whole.id,{itemId:road.id});
    expect((await contracts.item(road.id)).wholeTargetId).toBe(whole.id);
  });
});

describe('both total types, before and after (E)',()=>{
  it('add-up adds limit and used; set-total keeps the total and changes the unassigned amount',async()=>{
    const {wholes,target,load,draft,b,c,whole}=await mockup();
    const road=await target(b,'Sub base - road','70');await load(b,28,road.id);
    expect(await wholes.previewLink(whole.id,{itemId:road.id})).toMatchObject({before:{allowed:1500,used:900},after:{allowed:1570,used:928}});
    const set=await wholes.createWholeTarget('road',draft({name:'Binder',totalMode:'set',setQuantity:'1000'}));
    const binder=await target(c,'Binder course','300');await load(c,30,binder.id);
    expect(await wholes.previewLink(set.id,{itemId:binder.id})).toMatchObject({before:{allowed:1000,unassigned:1000,used:0},after:{allowed:1000,unassigned:700,used:30}});
    await wholes.linkTarget(set.id,{itemId:binder.id});
    expect((await wholes.getWholeTarget(set.id)).figures).toMatchObject({allowed:1000,assigned:300,unassigned:700});
  });
});

describe('two targets of one material in one sub-project (F, G)',()=>{
  it('join different whole-project targets, and a load counts only toward the target chosen when recording it',async()=>{
    const {wholes,contracts,target,load,wholeOf,whole,b}=await mockup();
    const road=await target(b,'Sub base - road','70'),parking=await target(b,'Sub base - parking','40');
    const parkingWhole=await wholes.createWholeTarget('road',{name:'Parking total',unitId:'unit_ton',totalMode:'set',setQuantity:'100',locations:[]});
    // Nothing linked by material: the parking total took nothing, though both targets use Sub base.
    expect((await wholes.getWholeTarget(parkingWhole.id)).figures.members).toEqual([]);
    await wholes.linkTarget(whole.id,{itemId:road.id});
    await wholes.linkTarget(parkingWhole.id,{itemId:parking.id});
    expect([await wholeOf(road.id),await wholeOf(parking.id)]).toEqual([whole.id,parkingWhole.id]);
    await load(b,12,parking.id);
    expect((await contracts.getItem(parking.id)).usage.used).toBe(12);
    expect((await contracts.getItem(road.id)).usage.used).toBe(0);
    expect((await wholes.getWholeTarget(parkingWhole.id)).figures.used).toBe(12);
    expect((await wholes.getWholeTarget(whole.id)).figures.used).toBe(900);
    // Moving the load to the other target moves the count with it, and only there.
    const loadId=(await contracts.getItem(parking.id)).loadsByDay.days[0]!.loads[0]!.load.id;
    await contracts.moveLoad({source:'supplier',loadId},road.id,'Was the road');
    expect([(await wholes.getWholeTarget(whole.id)).figures.used,(await wholes.getWholeTarget(parkingWhole.id)).figures.used]).toEqual([912,0]);
  });
});

describe('the sub-project side (D)',()=>{
  it('offers the whole-project targets in the unit, same name first, and adds a new target in one save',async()=>{
    const {wholes,contracts,items,draft,whole,b,roadA}=await mockup();
    const parkingWhole=await wholes.createWholeTarget('road',draft({name:'Sub base - parking',totalMode:'set',setQuantity:'600'}));
    const offered=await wholes.wholeTargetsForNewTarget(b,'unit_ton','Sub base - road');
    expect(offered.map(value=>[value.name,value.sameName,value.detail])).toEqual([['Sub base - road',true,'Sub base, t'],['Sub base - parking',false,'t']]);
    expect(await wholes.wholeTargetsForNewTarget(b,'unit_m3','Sub base - road')).toEqual([]);
    const made=await wholes.createTargetAndLink(b,{name:'Sub base - road',unitId:'unit_ton',quantity:'70',unitPriceUsd:'',materialIds:['subbase']},whole.id);
    expect(made.wholeTargetId).toBe(whole.id);
    expect((await wholes.getWholeTarget(whole.id)).figures.allowed).toBe(1570);
    // A main-project target is never offered; a linked one shows its total.
    const own=await contracts.createItem('road',{name:'Sub base - road',unitId:'unit_ton',quantity:'80',unitPriceUsd:'',materialIds:['subbase']});
    expect(await wholes.targetLinkOffer(own.id)).toEqual({linked:null,canLink:false,options:[]});
    expect(await wholes.targetLinkOffer(roadA.id)).toMatchObject({linked:{id:whole.id},canLink:false});
    // A failed add leaves no target behind.
    const before=items();
    await expect(wholes.createTargetAndLink(b,{name:'Second',unitId:'unit_ton',quantity:'5',unitPriceUsd:'',materialIds:['subbase']},whole.id)).rejects.toThrow('one target from each sub-project');
    expect(items()).toBe(before);
    expect(parkingWhole.id).toBeTruthy();
  });

  it('unlinks with a reason only, and the target and its loads stay',async()=>{
    const {wholes,contracts,whole,roadA}=await mockup();
    await expect(wholes.unlinkTarget(roadA.id,' ')).rejects.toThrow('reason');
    await wholes.unlinkTarget(roadA.id,'Wrong total');
    expect((await contracts.getItem(roadA.id)).usage.used).toBe(900);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:0,used:0});
    expect((await wholes.listUnlinkedSubProjects(whole.id)).map(value=>value.name)).toEqual(['Location A','Location B','Location C']);
  });
});

describe('the Edit form never duplicates (H)',()=>{
  it('refuses to create a target where the sub-project already has one in the unit under another name',async()=>{
    const {wholes,target,items,draft,whole,b}=await mockup();
    await target(b,'Sub base - parking','40');
    const before=items();
    const edit=draft({locations:[{subProjectId:b,quantity:'70'}]});
    const preview=await wholes.previewWholeTarget('road',edit,whole.id);
    expect(preview.ok).toBe(false);
    expect(preview.creates).toEqual([]);
    expect(preview.errors.join(' ')).toContain('Location B already has a target in t. Use Link');
    await expect(wholes.editWholeTarget(whole.id,edit)).rejects.toThrow('Use Link');
    expect(items()).toBe(before);
    const location=(await wholes.wholeFormLocations('road','Sub base - road','unit_ton',whole.id)).find(value=>value.subProjectId===b)!;
    expect(location).toMatchObject({match:null,otherTargets:1});
  });
});

describe('the New and Edit form saves one at a time (DEC-590 E)',()=>{
  it('two saves of a new whole-project target with one name give one target and one clear refusal, with nothing half written',async()=>{
    const {db,wholes,draft,outbox}=await mockup();
    const count=(sql:string)=>(db.raw.prepare(sql).get() as {n:number}).n;
    const wholesBefore=count('SELECT COUNT(*) n FROM contract_whole_targets'),historyBefore=count('SELECT COUNT(*) n FROM contract_whole_target_history'),sent=outbox();
    const binder=draft({name:'Binder',totalMode:'set',setQuantity:'1000'});
    const results=await Promise.allSettled([wholes.createWholeTarget('road',binder),wholes.createWholeTarget('road',binder)]);
    expect(results.map(value=>value.status)).toEqual(['fulfilled','rejected']);
    expect(String((results[1] as PromiseRejectedResult).reason)).toContain('There is already a whole-project target "Binder" in this unit.');
    expect(count("SELECT COUNT(*) n FROM contract_whole_targets WHERE name='Binder'")).toBe(1);
    expect(count('SELECT COUNT(*) n FROM contract_whole_targets')).toBe(wholesBefore+1);
    expect(count('SELECT COUNT(*) n FROM contract_whole_target_history')).toBe(historyBefore+1);
    expect(outbox()).toBe(sent+1);
  });

  it('a save never moves a target that joined another total while the form was being saved',async()=>{
    const {db,wholes,target,wholeOf,draft,whole,b}=await mockup();
    const road=await target(b,'Sub base - road','70');
    const other=await wholes.createWholeTarget('road',draft({name:'Parking total',totalMode:'set',setQuantity:'100'}));
    // The Edit form picks up B's free same-name target; it joins the other total after the form was checked and before the save writes.
    const repository=wholes as unknown as {plan:(...args:unknown[])=>Promise<unknown>};
    const plan=repository.plan.bind(wholes);
    repository.plan=async(...args:unknown[])=>{const result=await plan(...args);db.raw.prepare('UPDATE contract_items SET whole_target_id=? WHERE id=?').run(other.id,road.id);return result;};
    await expect(wholes.editWholeTarget(whole.id,draft({locations:[{subProjectId:b,itemId:road.id}]}))).rejects.toThrow('This target is already in Parking total');
    repository.plan=plan;
    expect(await wholeOf(road.id)).toBe(other.id);
    // Fired together with the link, the save waits for it and then finds nothing to take.
    await wholes.unlinkTarget(road.id,'Test again');
    const results=await Promise.allSettled([wholes.linkTarget(other.id,{itemId:road.id}),wholes.editWholeTarget(whole.id,draft({locations:[{subProjectId:b,itemId:road.id}]}))]);
    expect(results.map(value=>value.status)).toEqual(['fulfilled','rejected']);
    expect(await wholeOf(road.id)).toBe(other.id);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:1500,used:900});
    expect((await wholes.getWholeTarget(whole.id)).history.filter(line=>line.kind==='linked')).toHaveLength(1);
  });
});

describe('the form wording for a same-name target already in another total (DEC-590 H)',()=>{
  it('reports it as taken, not as a target under another name',async()=>{
    const {wholes,target,draft,b}=await mockup();
    const road=await target(b,'Sub base - road','70');
    const other=await wholes.createWholeTarget('road',draft({name:'Parking total',totalMode:'set',setQuantity:'100'}));
    await wholes.linkTarget(other.id,{itemId:road.id});
    const locations=await wholes.wholeFormLocations('road','Sub base - road','unit_ton');
    expect(locations.find(value=>value.subProjectId===b)).toMatchObject({match:null,otherTargets:0,taken:{name:'Sub base - road',wholeName:'Parking total'}});
    // A target under another name is still counted beside it.
    await target(b,'Sub base - parking','40');
    expect((await wholes.wholeFormLocations('road','Sub base - road','unit_ton')).find(value=>value.subProjectId===b)).toMatchObject({match:null,otherTargets:1,taken:{name:'Sub base - road'}});
  });
});

describe('the link sheet preview follows the choice (DEC-590 C)',()=>{
  it('shows nothing for a new choice until its own preview arrives',()=>{
    const held={key:JSON.stringify({itemId:'a'}),value:{allowed:1570}};
    expect(previewForChoice(held,JSON.stringify({itemId:'a'}))).toEqual({allowed:1570});
    expect(previewForChoice(held,JSON.stringify({itemId:'b'}))).toBeNull();
    expect(previewForChoice(null,JSON.stringify({itemId:'b'}))).toBeNull();
  });
});

describe('the main project\'s own targets stay visible (A)',()=>{
  it('are returned for a project with sub-projects, and the page shows them above the whole-project section',async()=>{
    const ctx=await setup();
    const own=await ctx.target('road','Sub base - road','80');await ctx.load('road',60,own.id);
    const a=await ctx.sub('Location A');
    const subRoad=await ctx.target(a,'Sub base - road','500');
    await ctx.wholes.createWholeTarget('road',ctx.draft({locations:[{subProjectId:a,itemId:subRoad.id}]}));
    expect((await ctx.wholes.getWholeView('road')).hasSubProjects).toBe(true);
    const {rows,summary}=await ctx.contracts.listProject('road');
    expect(rows.map(row=>[row.item.id,row.usage.allowed,row.usage.used])).toEqual([[own.id,80,60]]);
    expect(summary.itemCount).toBe(1);
    // + Add target still works on the main project once it has sub-projects.
    const added=await ctx.target('road','Kerbs','20');
    expect((await ctx.contracts.listProject('road')).rows.map(row=>row.item.id)).toEqual([own.id,added.id]);
    expect((await ctx.wholes.getWholeView('road')).notGrouped.map(row=>row.item.id)).not.toContain(added.id);
    // A sub-project page lists only its own targets.
    expect((await ctx.contracts.listProject(a)).rows.map(row=>row.item.name)).toEqual(['Sub base - road']);
    expect(quantityTargetSections(true)).toEqual({ownTargets:true,ownTargetsFolded:true,wholeProjectSection:true});
    expect(quantityTargetSections(false)).toEqual({ownTargets:true,ownTargetsFolded:false,wholeProjectSection:false});
    expect(targetLabel('Sub base - road',['Sub base'],'t')).toBe('Sub base - road - Sub base, t');
  });
});

/** Mockup output/whole-form-same-name-mockup.html (approved): "Link it when I save", off by default, and never a duplicate. */
describe('the New and Edit form: a same-name target not linked yet',()=>{
  /** Sample Towers: A's "Sub base - road" 1,500 t (900 used) and B's own "Sub base - road" 70 t (28 used), neither in a total; C has none. */
  async function towers(){
    const ctx=await setup();
    const a=await ctx.sub('Location A'),b=await ctx.sub('Location B'),c=await ctx.sub('Location C');
    const roadA=await ctx.target(a,'Sub base - road','1500');await ctx.load(a,900,roadA.id);
    const roadB=await ctx.target(b,'Sub base - road','70');await ctx.load(b,28,roadB.id);
    return {...ctx,a,b,c,roadA,roadB};
  }

  it('(a) with the box off, saving a new whole-project target links nothing and creates nothing',async()=>{
    const {db,wholes,items,wholeOf,draft,a,b,c,roadA,roadB}=await towers();
    const before=items();
    // The form sends no itemId for A and B: their boxes were left off.
    const form=draft({totalMode:'set',setQuantity:'2000',locations:[{subProjectId:a},{subProjectId:b},{subProjectId:c}]});
    const preview=await wholes.previewWholeTarget('road',form);
    expect(preview).toMatchObject({ok:true,total:2000,assigned:0,unassigned:2000,used:0,links:[],creates:[],changes:[]});
    const whole=await wholes.createWholeTarget('road',form);
    expect([await wholeOf(roadA.id),await wholeOf(roadB.id)]).toEqual([null,null]);
    expect(items()).toBe(before);
    expect(db.raw.prepare("SELECT COUNT(*) n FROM contract_items WHERE project_id=? AND name='Sub base - road'").get(b)).toEqual({n:1});
    const detail=await wholes.getWholeTarget(whole.id);
    expect(detail.figures).toMatchObject({allowed:2000,assigned:0,used:0});
    expect(detail.history.map(line=>line.kind)).toEqual(['created']);
    // Typing a quantity for B with the box off is refused: no second "Sub base - road" is ever made there.
    const typed=draft({locations:[{subProjectId:b,quantity:'70'}]});
    await expect(wholes.editWholeTarget(whole.id,typed)).rejects.toThrow('Location B already has a target in t. Use Link');
    // An Edit with every box off has nothing to save.
    await expect(wholes.editWholeTarget(whole.id,draft({totalMode:'set',setQuantity:'2000',locations:[{subProjectId:a},{subProjectId:b}]}))).rejects.toThrow('nothing to change');
    expect([await wholeOf(roadA.id),await wholeOf(roadB.id)]).toEqual([null,null]);
    expect(items()).toBe(before);
  });

  it('(b) with the box on, the same-name target is linked and the total matches the mockup',async()=>{
    const {wholes,items,wholeOf,draft,a,b,roadA,roadB}=await towers();
    const whole=await wholes.createWholeTarget('road',draft({locations:[{subProjectId:a,itemId:roadA.id}]}));
    // Screen 1: B is offered, not linked; A is in the total; a target in another total is not offered (see DEC-590 H above).
    const slots=await wholes.wholeFormLocations('road','Sub base - road','unit_ton',whole.id);
    expect(slots.find(value=>value.subProjectId===a)!.match).toMatchObject({itemId:roadA.id,linked:true});
    expect(slots.find(value=>value.subProjectId===b)!.match).toMatchObject({itemId:roadB.id,linked:false,label:'Sub base - road - Sub base, t',quantity:70,used:28});
    const before=items();
    // Screens 2 and 4: the box on for B. Now 1,500 t (900 used); after saving 1,570 t (928 used).
    const form=draft({locations:[{subProjectId:a},{subProjectId:b,itemId:roadB.id}]});
    const preview=await wholes.previewWholeTarget('road',form,whole.id);
    expect(preview).toMatchObject({ok:true,before:{allowed:1500,used:900},total:1570,assigned:1570,used:928,creates:[],changes:[],
      links:[{itemId:roadB.id,subProjectName:'Location B',label:'Sub base - road - Sub base, t',quantity:70,used:28}]});
    await wholes.editWholeTarget(whole.id,form);
    expect(await wholeOf(roadB.id)).toBe(whole.id);
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:1570,used:928});
    expect(items()).toBe(before);
    // Screen 3: set and divide, 2,000 t. The total stays; unassigned 500 -> 430 t.
    await wholes.unlinkTarget(roadB.id,'Test set and divide');
    await wholes.changeTotalMode(whole.id,'set',{setQuantity:'2000',reason:'Contract total'});
    expect((await wholes.getWholeTarget(whole.id)).figures).toMatchObject({allowed:2000,unassigned:500});
    const set=await wholes.previewWholeTarget('road',draft({totalMode:'set',setQuantity:'2000',locations:[{subProjectId:b,itemId:roadB.id}]}),whole.id);
    expect(set).toMatchObject({ok:true,total:2000,assigned:1570,unassigned:430,links:[{itemId:roadB.id}]});
    expect(items()).toBe(before);
  });

  it('(c) the box is off by default: the draft the form builds carries no itemId',async()=>{
    const {wholes,draft,a,b,roadA,roadB}=await towers();
    const whole=await wholes.createWholeTarget('road',draft({locations:[{subProjectId:a,itemId:roadA.id}]}));
    const slots=await wholes.wholeFormLocations('road','Sub base - road','unit_ton',whole.id);
    const slotB=slots.find(value=>value.subProjectId===b)!;
    // Opened fresh: nothing ticked.
    const opened=slots.map(slot=>wholeLocationDraft(slot,undefined,new Set(),false));
    expect(opened.every(line=>!('itemId' in line))).toBe(true);
    // Typing on the card is ignored while the box is off, and a finished total never takes it.
    expect(wholeLocationDraft(slotB,{quantity:'70'},new Set(),false)).toEqual({subProjectId:b});
    expect(wholeLocationDraft(slotB,undefined,new Set([roadB.id]),true)).toEqual({subProjectId:b});
    // Only a tick sets it.
    expect(wholeLocationDraft(slotB,undefined,new Set([roadB.id]),false)).toEqual({subProjectId:b,itemId:roadB.id});
  });
});

/** DEC-590 (amendment, review fixes). Five fixes from the review of the DEC-590 build. */
describe('DEC-590 review fixes',()=>{
  /** A's "Sub base - road" 1,500 t (900 used) in the total; B (70 t, 28 used) and C (50 t, 5 used) have free same-name targets. */
  async function three(){
    const ctx=await mockup();
    const roadB=await ctx.target(ctx.b,'Sub base - road','70');await ctx.load(ctx.b,28,roadB.id);
    const roadC=await ctx.target(ctx.c,'Sub base - road','50');await ctx.load(ctx.c,5,roadC.id);
    return {...ctx,roadB,roadC};
  }

  it('(1) with two cards ticked, each card\'s "Now" is the saved total from the repository, without the other tick',async()=>{
    const {wholes,draft,whole,a,b,c,roadB,roadC}=await three();
    const preview=await wholes.previewWholeTarget('road',draft({locations:[{subProjectId:a},{subProjectId:b,itemId:roadB.id},{subProjectId:c,itemId:roadC.id}]}),whole.id);
    expect(preview).toMatchObject({ok:true,before:{allowed:1500,used:900},total:1620,used:933});
    const saved=(await wholes.getWholeTarget(whole.id)).figures;
    expect(saved).toMatchObject({allowed:1500,used:900});
    const cardB=linkCardTotals(preview.before,{quantity:70,used:28},'sum',null),cardC=linkCardTotals(preview.before,{quantity:50,used:5},'sum',null);
    expect(cardB).toMatchObject({now:{allowed:1500,used:900},with:{allowed:1570,used:928}});
    expect(cardC).toMatchObject({now:{allowed:1500,used:900},with:{allowed:1550,used:905}});
    // Set and divide: the total stays; the unassigned amount comes from the saved members only.
    expect(linkCardTotals(saved,{quantity:70,used:28},'set',2000)).toMatchObject({now:{allowed:2000,unassigned:500},with:{allowed:2000,unassigned:430}});
    // A whole-project target not saved yet has nothing now.
    expect(linkCardTotals(null,{quantity:70,used:28},'sum',null)).toMatchObject({now:{allowed:0,used:0},with:{allowed:70,used:28}});
  });

  it('(2) the Add sheet shows no preview for a new choice until its own preview arrives',()=>{
    const first={allowed:1570};
    let held:{key:string;value:{allowed:number}}|null={key:'whole_1',value:first};
    expect(previewForChoice(held,'whole_1')).toBe(first);
    // The Owner picks another whole-project target: the old figures and Add are gone at once.
    expect(previewForChoice(held,'whole_2')).toBeNull();
    held={key:'whole_2',value:{allowed:640}};
    expect(previewForChoice(held,'whole_2')).toEqual({allowed:640});
    expect(previewForChoice(held,'whole_1')).toBeNull();
  });

  it('(3) the "Will be linked" line reads right for one sub-project and for several',()=>{
    expect(willLinkNote(['Location B'])).toBe('Nothing is created. Location B\'s target will be linked when you save. It and its loads stay as they are; it can be unlinked later with a reason.');
    expect(willLinkNote(['Location B','Location C'])).toContain('Location B and Location C: their targets will be linked when you save.');
    expect(willLinkNote(['Location B','Location C','Location D'])).toContain('Location B, Location C and Location D: their targets will be linked when you save.');
    expect(willLinkNote(['Location B','Location C'])).not.toContain('\'s target');
  });

  it('(4a) a link racing a finish never leaves an unfinished member in a finished total',async()=>{
    const {db,wholes,contracts,whole,roadB}=await three();
    const results=await Promise.allSettled([wholes.linkTarget(whole.id,{itemId:roadB.id}),wholes.finishWholeTarget(whole.id,'2026-12-15')]);
    expect(results.map(value=>value.status)).toEqual(['fulfilled','fulfilled']);
    const detail=await wholes.getWholeTarget(whole.id);
    expect(detail.whole.status).toBe('complete');
    expect(detail.figures.members.map(value=>value.itemId)).toContain(roadB.id);
    expect(detail.figures.members.every(value=>value.status==='complete')).toBe(true);
    expect((await contracts.item(roadB.id)).status).toBe('complete');
    expect(db.raw.prepare("SELECT COUNT(*) n FROM contract_items WHERE whole_target_id=? AND status<>'complete'").get(whole.id)).toEqual({n:0});
    // Fired the other way round, the link waits for the finish and is refused.
    const {wholes:other,whole:second,roadC,db:db2}=await three();
    const reversed=await Promise.allSettled([other.finishWholeTarget(second.id,'2026-12-15'),other.linkTarget(second.id,{itemId:roadC.id})]);
    expect(reversed.map(value=>value.status)).toEqual(['fulfilled','rejected']);
    expect(String((reversed[1] as PromiseRejectedResult).reason)).toContain('Reopen the whole-project target first.');
    expect(db2.raw.prepare("SELECT COUNT(*) n FROM contract_items WHERE whole_target_id=? AND status<>'complete'").get(second.id)).toEqual({n:0});
  });

  it('(4b) a link racing a cancel leaves no member on a cancelled total',async()=>{
    const {db,wholes,contracts,wholeOf,whole,roadB}=await three();
    const results=await Promise.allSettled([wholes.linkTarget(whole.id,{itemId:roadB.id}),wholes.cancelWholeTarget(whole.id,'Wrong total')]);
    expect(results.map(value=>value.status)).toEqual(['fulfilled','fulfilled']);
    expect((await wholes.getWholeTarget(whole.id)).whole.cancelledAt).not.toBeNull();
    expect(db.raw.prepare('SELECT COUNT(*) n FROM contract_items WHERE whole_target_id=?').get(whole.id)).toEqual({n:0});
    expect(await wholeOf(roadB.id)).toBeNull();
    // The target and its loads stay; it is free to join another total.
    expect((await contracts.getItem(roadB.id)).usage.used).toBe(28);
    // Fired the other way round, the link waits for the cancel and is refused.
    const {wholes:other,whole:second,roadC,db:db2}=await three();
    const reversed=await Promise.allSettled([other.cancelWholeTarget(second.id,'Wrong total'),other.linkTarget(second.id,{itemId:roadC.id})]);
    expect(reversed.map(value=>value.status)).toEqual(['fulfilled','rejected']);
    expect(String((reversed[1] as PromiseRejectedResult).reason)).toContain('cancelled');
    expect(db2.raw.prepare('SELECT COUNT(*) n FROM contract_items WHERE whole_target_id=?').get(second.id)).toEqual({n:0});
  });

  it('(5) a finished total refuses a rename and a change to a linked target until reopened',async()=>{
    const {db,wholes,contracts,draft,outbox,whole,a,roadA}=await mockup();
    await wholes.finishWholeTarget(whole.id,'2026-12-15');
    const count=(sql:string)=>(db.raw.prepare(sql).get() as {n:number}).n;
    const history=()=>count('SELECT COUNT(*) n FROM contract_whole_target_history')+count('SELECT COUNT(*) n FROM contract_item_history');
    const written=history(),sent=outbox();
    const rename=draft({name:'Sub base - main road',reason:'New name',locations:[{subProjectId:a}]});
    expect((await wholes.previewWholeTarget('road',rename,whole.id)).errors).toContain('Reopen the whole-project target first.');
    await expect(wholes.editWholeTarget(whole.id,rename)).rejects.toThrow('Reopen the whole-project target first.');
    const bigger=draft({locations:[{subProjectId:a,quantity:'1600',reason:'More road'}]});
    await expect(wholes.editWholeTarget(whole.id,bigger)).rejects.toThrow('Reopen the whole-project target first.');
    const priced=draft({locations:[{subProjectId:a,unitPriceUsd:'12',reason:'Priced'}]});
    await expect(wholes.editWholeTarget(whole.id,priced)).rejects.toThrow('Reopen the whole-project target first.');
    expect([(await wholes.getWholeTarget(whole.id)).whole.name,(await contracts.item(roadA.id)).quantity,(await contracts.item(roadA.id)).unitPriceUsd]).toEqual(['Sub base - road',1500,null]);
    expect([history(),outbox()]).toEqual([written,sent]);
    await wholes.reopenWholeTarget(whole.id,'More work',[roadA.id]);
    await wholes.editWholeTarget(whole.id,rename);
    await wholes.editWholeTarget(whole.id,draft({name:'Sub base - main road',locations:[{subProjectId:a,quantity:'1600',reason:'More road'}]}));
    expect([(await wholes.getWholeTarget(whole.id)).whole.name,(await contracts.item(roadA.id)).quantity]).toEqual(['Sub base - main road',1600]);
  });
});

/** DEC-590 (amendment, bypass closures). Owner rule 5 holds on every path, not only the whole-project form. */
describe('DEC-590 bypass closures: a finished total changes only after it is reopened',()=>{
  async function finished(){
    const ctx=await mockup();
    await ctx.wholes.finishWholeTarget(ctx.whole.id,'2026-12-15');
    const count=(sql:string)=>(ctx.db.raw.prepare(sql).get() as {n:number}).n;
    const written=()=>[count('SELECT COUNT(*) n FROM contract_whole_target_history'),count('SELECT COUNT(*) n FROM contract_item_history'),ctx.outbox()];
    return {...ctx,written};
  }

  it('(1) changeTotalMode on a finished add-up total is refused and the set total stays',async()=>{
    const {db,wholes,whole,written}=await finished();
    const before=written();
    await expect(wholes.previewTotalMode(whole.id,'set','9000')).rejects.toThrow('Reopen the whole-project target first.');
    await expect(wholes.changeTotalMode(whole.id,'set',{setQuantity:'9000',reason:'Contract total'})).rejects.toThrow('Reopen the whole-project target first.');
    expect(db.raw.prepare('SELECT total_mode,set_quantity,status FROM contract_whole_targets WHERE id=?').get(whole.id)).toEqual({total_mode:'sum',set_quantity:null,status:'complete'});
    expect(written()).toEqual(before);
  });

  it('(1b) a finished set-and-divide total refuses a set-total change and a change of total type',async()=>{
    const {db,wholes,draft,written}=await mockup().then(async ctx=>{
      const count=(sql:string)=>(ctx.db.raw.prepare(sql).get() as {n:number}).n;
      return {...ctx,written:()=>[count('SELECT COUNT(*) n FROM contract_whole_target_history'),count('SELECT COUNT(*) n FROM contract_item_history'),ctx.outbox()]};
    });
    const set=await wholes.createWholeTarget('road',draft({name:'Binder',totalMode:'set',setQuantity:'1000'}));
    await wholes.finishWholeTarget(set.id,'2026-12-15');
    const before=written();
    await expect(wholes.editWholeTarget(set.id,draft({name:'Binder',totalMode:'set',setQuantity:'3000',reason:'Bigger'}))).rejects.toThrow('Reopen the whole-project target first.');
    await expect(wholes.changeTotalMode(set.id,'sum',{reason:'Add up'})).rejects.toThrow('Reopen the whole-project target first.');
    expect(db.raw.prepare('SELECT total_mode,set_quantity,status FROM contract_whole_targets WHERE id=?').get(set.id)).toEqual({total_mode:'set',set_quantity:1000,status:'complete'});
    expect(written()).toEqual(before);
  });

  it('(2) editing a member of a finished total to 2,500 t at 7 is refused and nothing is written',async()=>{
    const {wholes,contracts,whole,roadA,written}=await finished();
    const figures=(await wholes.getWholeTarget(whole.id)).figures,before=written();
    await expect(contracts.editItem(roadA.id,{name:'Sub base - road',unitId:'unit_ton',quantity:'2500',unitPriceUsd:'7',materialIds:['subbase']},'Bigger contract')).rejects.toThrow('Reopen the whole-project target first.');
    expect([(await contracts.item(roadA.id)).quantity,(await contracts.item(roadA.id)).unitPriceUsd]).toEqual([1500,null]);
    expect((await wholes.getWholeTarget(whole.id)).figures).toEqual(figures);
    expect(written()).toEqual(before);
  });

  it('(3) reopening a member of a finished total on its own is refused and the total stays finished',async()=>{
    const {wholes,contracts,whole,roadA,written}=await finished();
    const before=written();
    await expect(contracts.reopenItem(roadA.id,'More work')).rejects.toThrow('Reopen the whole-project target first.');
    expect((await contracts.item(roadA.id)).status).toBe('complete');
    expect((await wholes.getWholeTarget(whole.id)).whole.status).toBe('complete');
    expect(written()).toEqual(before);
    // Once the total is reopened, the member reopens on its own as before.
    await wholes.reopenWholeTarget(whole.id,'More work');
    await contracts.reopenItem(roadA.id,'More work');
    expect((await contracts.item(roadA.id)).status).toBe('in_progress');
  });

  it('(4) cancelling a member of a finished total is refused and nothing is written',async()=>{
    const {wholes,contracts,whole,roadA,written}=await finished();
    const figures=(await wholes.getWholeTarget(whole.id)).figures,before=written();
    await expect(contracts.cancelItem(roadA.id,'Wrong target')).rejects.toThrow('Reopen the whole-project target first.');
    expect((await contracts.item(roadA.id)).cancelledAt).toBeNull();
    expect((await wholes.getWholeTarget(whole.id)).figures).toEqual(figures);
    expect(written()).toEqual(before);
    // Once the total is reopened, the member can be cancelled as before.
    await wholes.reopenWholeTarget(whole.id,'More work');
    await contracts.cancelItem(roadA.id,'Wrong target');
    expect((await contracts.item(roadA.id)).cancelledAt).not.toBeNull();
  });

  it('(5) two reopen taps with no wait between them reopen once; the second is refused and writes nothing',async()=>{
    const {db,wholes,contracts,whole,roadA,written}=await finished();
    const before=written();
    const results=await Promise.allSettled([wholes.reopenWholeTarget(whole.id,'More work',[roadA.id]),wholes.reopenWholeTarget(whole.id,'More work',[roadA.id])]);
    expect(results.map(value=>value.status)).toEqual(['fulfilled','rejected']);
    expect(String((results[1] as PromiseRejectedResult).reason)).toContain('This whole-project target is not finished.');
    expect((await wholes.getWholeTarget(whole.id)).whole.status).toBe('in_progress');
    expect((await contracts.item(roadA.id)).status).toBe('in_progress');
    const n=(sql:string,...params:string[])=>(db.raw.prepare(sql).get(...params) as {n:number}).n;
    expect(n("SELECT COUNT(*) n FROM contract_whole_target_history WHERE whole_target_id=? AND kind='reopened'",whole.id)).toBe(1);
    expect(n("SELECT COUNT(*) n FROM contract_item_history WHERE contract_item_id=? AND kind='reopened'",roadA.id)).toBe(1);
    // One outbox entry for the total and one for its reopened member, no more.
    const [wholeLines=0,itemLines=0,sent=0]=before;
    expect(written()).toEqual([wholeLines+1,itemLines+1,sent+2]);
  });
});

/** DEC-590 (amendment, bypass closures). The re-checks inside the transaction refuse a total finished between the read and the write. */
describe('DEC-590 bypass closures: the checks inside the transaction',()=>{
  /** Finishes the total with a raw write just before the next transaction starts, after every outer check has passed. */
  function finishBeforeNextTransaction(db:SqliteTestDatabase,wholeTargetId:string){
    const original=db.withTransactionAsync.bind(db);
    const state={fired:false};
    db.withTransactionAsync=async(action)=>{
      db.withTransactionAsync=original;
      state.fired=true;
      db.raw.prepare("UPDATE contract_whole_targets SET status='complete',completed_on='2026-12-15' WHERE id=?").run(wholeTargetId);
      return original(action);
    };
    return state;
  }
  async function open(){
    const ctx=await mockup();
    const count=(sql:string)=>(ctx.db.raw.prepare(sql).get() as {n:number}).n;
    const written=()=>[count('SELECT COUNT(*) n FROM contract_whole_target_history'),count('SELECT COUNT(*) n FROM contract_item_history'),ctx.outbox()];
    return {...ctx,written};
  }

  it('changeTotalMode refuses inside the transaction when the total was finished after the check',async()=>{
    const {db,wholes,whole,written}=await open();
    const before=written(),race=finishBeforeNextTransaction(db,whole.id);
    await expect(wholes.changeTotalMode(whole.id,'set',{setQuantity:'9000',reason:'Contract total'})).rejects.toThrow('Reopen the whole-project target first.');
    expect(race.fired).toBe(true);
    expect(db.raw.prepare('SELECT total_mode,set_quantity FROM contract_whole_targets WHERE id=?').get(whole.id)).toEqual({total_mode:'sum',set_quantity:null});
    expect(written()).toEqual(before);
  });

  it('editItem refuses a quantity and price change inside the transaction when the total was finished after the check',async()=>{
    const {db,contracts,whole,roadA,written}=await open();
    const before=written(),race=finishBeforeNextTransaction(db,whole.id);
    await expect(contracts.editItem(roadA.id,{name:'Sub base - road',unitId:'unit_ton',quantity:'2500',unitPriceUsd:'7',materialIds:['subbase']},'Bigger contract')).rejects.toThrow('Reopen the whole-project target first.');
    expect(race.fired).toBe(true);
    expect([(await contracts.item(roadA.id)).quantity,(await contracts.item(roadA.id)).unitPriceUsd]).toEqual([1500,null]);
    expect(written()).toEqual(before);
  });

  it('reopenItem refuses inside the transaction when the total was finished after the check',async()=>{
    const {db,wholes,contracts,whole,roadA,written}=await open();
    // The total and its member are finished, then the total alone is reopened: the member is finished in an open total.
    await wholes.finishWholeTarget(whole.id,'2026-12-15');
    await wholes.reopenWholeTarget(whole.id,'More work');
    expect((await contracts.item(roadA.id)).status).toBe('complete');
    const before=written(),race=finishBeforeNextTransaction(db,whole.id);
    await expect(contracts.reopenItem(roadA.id,'More work')).rejects.toThrow('Reopen the whole-project target first.');
    expect(race.fired).toBe(true);
    expect((await contracts.item(roadA.id)).status).toBe('complete');
    expect(written()).toEqual(before);
  });
});
