import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {
  contractLoadStatus,contractMoveHelper,contractRemoveHelper,groupDeliveredRecordsByDay,
  type ContractItem,type ContractLoad,
} from '../src/domain/contractQuantities';
import {emptyLoadDraft} from '../src/domain/loads';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/**
 * A Linked manual target logs Used by hand; its linked loads are listed as delivered records, per unit, never added to Used and never
 * shown as errors (approved mockup output/phase1-linked-manual-records-mockup.html).
 */
const item=(over:Partial<ContractItem>={}):ContractItem=>({id:'i',projectId:'p',name:'Drain pipe',unitId:'u_m',unitSymbol:'m',quantity:100,unitPriceUsd:null,materialIds:['pipe'],status:'in_progress',completedOn:null,cancelledAt:null,trackingMode:'linked_manual',...over});
const load=(id:string,date:string,quantity:number|null,unitId:string,over:Partial<ContractLoad>={}):ContractLoad=>({id,source:'supplier',reference:id,materialId:'pipe',unitId,unitSymbol:unitId.replace('u_',''),quantity,date,status:'Active',contractItemId:'i',...over});
const text=(totals:{quantity:number;unitSymbol:string}[])=>totals.map(total=>`${total.quantity} ${total.unitSymbol}`);

/** Newest first, as the repository returns them. */
const sample=[
  load('SUP-15','2026-12-08',18,'u_m'),load('SUP-14','2026-12-08',12,'u_pcs'),load('CMP-32','2026-12-08',6,'u_pcs',{source:'company'}),
  load('SUP-11','2026-12-05',12,'u_pcs'),load('SUP-9','2026-12-05',null,'u_pcs'),load('SUP-10','2026-12-05',10,'u_pcs',{status:'Cancelled'}),
];

describe('delivered records grouped by day',()=>{
  it('groups newest day first, keeps the order within a day, and totals each unit on its own',()=>{
    const records=groupDeliveredRecordsByDay(item(),sample);
    expect(records.days.map(day=>[day.day,day.loads.map(value=>value.id),text(day.totals),day.noQuantityCount])).toEqual([
      ['2026-12-08',['SUP-15','SUP-14','CMP-32'],['18 pcs','18 m'],0],
      ['2026-12-05',['SUP-11','SUP-9'],['12 pcs'],1],
    ]);
    expect(text(records.totals)).toEqual(['30 pcs','18 m']);
    expect(records.recordCount).toBe(5);
  });
  it('keeps cancelled loads apart and in no total, and leaves out other targets',()=>{
    const records=groupDeliveredRecordsByDay(item(),[...sample,load('OTHER','2026-12-08',99,'u_m',{contractItemId:'x'}),load('FREE','2026-12-08',99,'u_m',{contractItemId:null})]);
    expect(records.cancelled.map(value=>value.id)).toEqual(['SUP-10']);
    expect(text(records.totals)).toEqual(['30 pcs','18 m']);
    expect(records.recordCount).toBe(5);
  });
  it('lists a day with no quantity at all with no total, and is empty without loads',()=>{
    expect(groupDeliveredRecordsByDay(item(),[load('a','2026-12-01',null,'u_pcs'),load('b','2026-12-01',0,'u_pcs')]).days[0]).toMatchObject({totals:[],noQuantityCount:2});
    expect(groupDeliveredRecordsByDay(item(),[])).toEqual({days:[],totals:[],recordCount:0,cancelled:[]});
  });
});

describe('load details status',()=>{
  const linked=item(),automatic=item({trackingMode:'automatic'});
  it('says delivered record for a Linked manual target, in either unit, with no quantity or cancelled',()=>{
    expect(contractLoadStatus(linked,load('a','2026-12-08',18,'u_m'))).toBe('Active · delivered record, not added to Used');
    expect(contractLoadStatus(linked,load('a','2026-12-08',12,'u_pcs'))).toBe('Active · delivered record, not added to Used');
    expect(contractLoadStatus(linked,load('a','2026-12-08',null,'u_pcs'))).toBe('Active · no quantity, not in the delivered totals');
    expect(contractLoadStatus(linked,load('a','2026-12-08',10,'u_pcs',{status:'Cancelled'}))).toBe('Cancelled · not in the totals');
  });
  it('is unchanged for an Automatic target',()=>{
    expect(contractLoadStatus(automatic,load('a','2026-12-08',18,'u_m'))).toBe('Active · counted');
    expect(contractLoadStatus(automatic,load('a','2026-12-08',12,'u_pcs'))).toBe('Active · not counted, unit differs (pcs ≠ m)');
    expect(contractLoadStatus(automatic,load('a','2026-12-08',10,'u_m',{status:'Cancelled'}))).toBe('Cancelled · left out of Used');
  });
});

describe('move and remove wording',()=>{
  const linked=item(),automatic=item({trackingMode:'automatic',name:'Base course'});
  const toAutomatic=item({id:'a',name:'Culvert',trackingMode:'automatic'}),toLinked=item({id:'l',name:'Side drain'});
  it('from a Linked manual target never says Used changes',()=>{
    const expected='This delivered record moves to the target you choose. Used on Drain pipe does not change. An Automatic target counts the load if its unit matches. Both histories keep the reason.';
    for(const destination of [null,toAutomatic,toLinked])expect(contractMoveHelper(linked,destination)).toBe(expected);
    expect(contractRemoveHelper(linked)).toBe('The load leaves Delivered records on Drain pipe and becomes not linked. Used does not change. The load itself is not changed.');
  });
  it('from an Automatic target into a Linked manual one does not say it will be counted there',()=>{
    expect(contractMoveHelper(automatic,toLinked)).toBe('The load stops counting in Base course and becomes a delivered record on Side drain. It is not added to Used there. Both histories keep the reason.');
  });
  it('is unchanged between Automatic targets, and for Remove',()=>{
    const expected='The load stops counting in Base course and counts in the item you choose. Both histories keep the reason.';
    expect(contractMoveHelper(automatic,null)).toBe(expected);
    expect(contractMoveHelper(automatic,toAutomatic)).toBe(expected);
    expect(contractRemoveHelper(automatic)).toBe('The load stops counting in Base course and becomes not linked. The load itself is not changed.');
  });
});

describe('repository: a Linked manual target',()=>{
  const databases:SqliteTestDatabase[]=[];
  beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-24T10:00:00'));});
  afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

  async function setup(){
    const db=await migratedDatabaseWithProject(databases);
    db.raw.exec(`
      INSERT INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','${SEED_TIME}');
      INSERT INTO tax_settings (id,vat_rate_basis_points,updated_at) VALUES ('tax',1000,'${SEED_TIME}');
      INSERT INTO categories (id,name,created_at,updated_at) VALUES ('cat','Aggregates','${SEED_TIME}','${SEED_TIME}');
      INSERT INTO catalog_items (id,category_id,name,default_unit_id,loads_enabled,quarry_enabled,created_at,updated_at) VALUES ('asphalt','cat','Asphalt','unit_ton',1,1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO truck_profiles (id,plate,is_active,created_at,updated_at) VALUES ('truck','B123',1,'${SEED_TIME}','${SEED_TIME}');
      INSERT INTO driver_profiles (id,name,is_active,created_at,updated_at,person_role) VALUES ('driver','Omar',1,'${SEED_TIME}','${SEED_TIME}','driver');
    `);
    const loads=new SqliteLoadRepository(db as never),contracts=new SqliteContractQuantitiesRepository(db as never);
    const company=()=>loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:'2026-10-20',customerId:'customer',projectId:'road',itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'weighbridge',emptyWeightKg:'10000',fullWeightKg:'29500',conversionId:'conversion_kg_ton',unitPriceUsd:''});
    const linkedManual=(name='Curb installed')=>contracts.createItem('road',{name,unitId:'unit_metre',quantity:'1200',unitPriceUsd:'',materialIds:['asphalt'],trackingMode:'linked_manual'});
    const automatic=()=>contracts.createItem('road',{name:'Binder',unitId:'unit_ton',quantity:'300',unitPriceUsd:'',materialIds:['asphalt']});
    return {contracts,company,linkedManual,automatic};
  }

  it('keeps Used unchanged when older loads are linked, and lists them as delivered records',async()=>{
    const {contracts,company,linkedManual}=await setup();
    const target=await linkedManual();
    await contracts.addSiteEntry(target.id,{date:'2026-10-20',amount:'60',note:''});
    const first=await company(),second=await company();
    await contracts.linkLoads(target.id,[{source:'company',loadId:first.id},{source:'company',loadId:second.id}],'Delivered before the target');
    const {item:saved,usage,loadsByDay}=await contracts.getItem(target.id);
    expect(usage).toMatchObject({used:60,fromLoads:0,notCounted:[]});
    const records=groupDeliveredRecordsByDay(saved,loadsByDay.days.flatMap(day=>day.loads.map(entry=>entry.load)));
    expect(records.recordCount).toBe(2);
    expect(records.totals.map(total=>[total.unitSymbol,total.quantity])).toEqual([['t',39]]);
  });

  it('refuses a second link or move with the word linked, not counted',async()=>{
    const {contracts,company,linkedManual}=await setup();
    const target=await linkedManual(),other=await linkedManual('Side drain');
    const load=await company(),ref={source:'company' as const,loadId:load.id};
    await contracts.linkLoad(target.id,ref,'Older');
    await expect(contracts.linkLoad(target.id,ref,'again')).rejects.toThrow('This load is already linked to this target.');
    await expect(contracts.moveLoad(ref,target.id,'again')).rejects.toThrow('This load is already linked to this target.');
    await expect(contracts.linkLoad(other.id,ref,'again')).rejects.toThrow('is already linked to another target. Move it instead.');
  });

  it('takes a load moved from an Automatic target without adding it to Used',async()=>{
    const {contracts,company,linkedManual,automatic}=await setup();
    const from=await automatic(),to=await linkedManual();
    const load=await company(),ref={source:'company' as const,loadId:load.id};
    await contracts.linkLoad(from.id,ref,'Older');
    await contracts.moveLoad(ref,to.id,'Used on the curb');
    expect((await contracts.getItem(from.id)).usage.used).toBe(0);
    expect((await contracts.getItem(to.id)).usage.used).toBe(0);
    expect((await contracts.getItem(to.id)).usage.deliveredFromLoads).toMatchObject([{quantity:19.5,loadCount:1}]);
  });
});

describe('screen wiring and wording',()=>{
  const read=(path:string)=>readFileSync(join(__dirname,'..',path),'utf8');
  const page=read('src/ui/screens/ContractItemScreen.tsx');
  const sheets=read('src/ui/components/contracts/ContractItemSheets.tsx');
  const card=()=>{const from=page.indexOf('title={`Delivered records (');return page.slice(from,page.indexOf('</AppCard>',from));};

  it('has the Delivered records card between Site entries and Adjustments, for Linked manual with a material or a linked load only',()=>{
    expect(page).toContain("mode==='linked_manual'&&(detail.materials.length||records.recordCount||records.cancelled.length)?<AppCard title={`Delivered records (${records.recordCount})`}");
    expect(page.indexOf('title={`Site entries (')).toBeLessThan(page.indexOf('title={`Delivered records ('));
    expect(page.indexOf('title={`Delivered records (')).toBeLessThan(page.indexOf('title="Adjustments"'));
    expect(page).toContain('groupDeliveredRecordsByDay(detail.item,');
  });
  it('shows the totals, the tabs, the empty line, the cancelled group and Link older loads, with no error styling',()=>{
    for(const value of ['What the linked loads brought, each in its own unit. Never added to Used.','Total delivered','unitTotals(records.totals)',"mode=\"tabs\"",'are linked to this target yet.',"===1?'':'s'",'with no quantity','Cancelled loads','· not in the totals','label="Link older loads"'])expect(card()).toContain(value);
    expect(card()).not.toMatch(/notCounted|struck|unitBad|Not counted/);
    expect(card().split('<LoadRow delivered').length-1).toBe(2);
    expect(page).toContain('No quantity · not in the totals');
  });
  it('drops the From loads helper line and words the empty Adjustments line by how Used is tracked',()=>{
    expect(page).toContain('<Text style={styles.deliveredLabel}>FROM LOADS</Text>');
    expect(page).not.toContain('Two units. Nothing is converted.');
    expect(page).toContain("{byHand?'No adjustments. Used is exactly the site entries.':'No adjustments. Used is exactly the loads counted.'}");
  });
  it('words the success messages for Linked manual and keeps the Automatic ones',()=>{
    for(const value of ['Loads linked. They are listed under Delivered records. Used did not change.','Loads linked. They now count toward this item.','Load moved to the other target. Used here did not change.','Load moved to the other item.','Load removed from Delivered records. Used did not change.','Load removed from this item.'])expect(page).toContain(value);
  });
  it('uses the domain wording in the sheets, and a neutral unit chip when linking to a Linked manual target',()=>{
    expect(sheets).toContain('value={contractLoadStatus(item,load)}');
    expect(sheets).toContain('contractMoveHelper(item,targets?.find(value=>value.id===target)??null)');
    expect(sheets).toContain('contractRemoveHelper(item)');
    expect(sheets).toContain("Loads of this project and of this target's materials that are not linked to any target yet. Linking lists them under Delivered records; Used does not change. The reason is kept in the history.");
    expect(sheets).toContain('!linkedManual&&load.unitId!==item.unitId&&styles.unitBad');
  });
});
