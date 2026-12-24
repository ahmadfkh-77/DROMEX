import {afterEach,describe,expect,it} from 'vitest';

import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteProjectReportRepository} from '../src/data/repositories/SqliteProjectReportRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteWholeTargetRepository} from '../src/data/repositories/SqliteWholeTargetRepository';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {buildProjectCompletionHtml} from '../src/services/projectCompletionTemplate';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

/** DEC-599. The whole-project Completed Project Report lists every location's targets in the three D5 groups. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});

/** Same made-up data as the D5 report test: main own target, a set total (A linked, B linked under another name), an unlinked target, an archived location. */
async function family(){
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
  const target=(projectId:string,quantity:string,name:string,price='')=>contracts.createItem(projectId,{name,unitId:'unit_ton',quantity,unitPriceUsd:price,materialIds:['asphalt']});
  const deliver=(projectId:string,tons:number,contractItemId:string)=>quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:'2026-12-10',supplierId:'sup',destinationType:'project',projectId,itemId:'asphalt',unitId:'unit_ton',quantityCubicMetres:String(tons),deliveryMethod:'supplier',supplierTruckPlate:'T-1',contractItemId});
  const own=await target('road','40','Temporary "works"','5');
  await deliver('road',36,own.id);
  const sub=async(name:string)=>(await loads.createSubProject('road',{name,location:name,startDate:'2026-09-01'})).id;
  const a=await sub('Location "A"'),b=await sub('Location B'),gone=await sub('Location Z');
  const ta=await target(a,'150','Foundation "F"','10'),tb=await target(b,'100','Other name'),loose=await target(a,'60','Parking'),tz=await target(gone,'500','Foundation "F"');
  await deliver(a,141,ta.id);await deliver(b,85,tb.id);await deliver(a,55,loose.id);await deliver(gone,7,tz.id);
  const draft=(name:string,extra:object)=>({name,unitId:'unit_ton',locations:[],newTargets:{trackingMode:'automatic' as const,materialIds:['asphalt']},...extra});
  await wholes.createWholeTarget('road',draft('Foundation "F"',{totalMode:'set',setQuantity:'820',locations:[{subProjectId:a,itemId:ta.id},{subProjectId:gone,itemId:tz.id}]}) as never);
  const whole=(await wholes.getWholeView('road')).set[0]!.whole;
  await wholes.linkTarget(whole.id,{itemId:tb.id});
  // The archived location is left out of every section and total.
  db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id=?').run(gone);
  return{db,reports:new SqliteProjectReportRepository(db as never),a,b};
}

const project={id:'road',name:'Sample \"Towers\"',location:'Here',status:'completed'} as never;
const company={name:'DROMEX',logoUri:null,address:'',phone:'',email:''} as never;
const html=(targets:Parameters<typeof buildProjectCompletionHtml>[7])=>buildProjectCompletionHtml(project,[],[],[],company,null,[],targets).replace(/\s+/g,' ');

describe('whole-project Quantity Targets in the Completed Project Report (DEC-599)',()=>{
  it('loads every live target once, in the D5 groups, leaving the archived location out',async()=>{
    const {reports}=await family();
    const whole=(await reports.listProjectContractWhole('road'))!;
    expect(whole.groups).toHaveLength(1);
    expect(whole.groups[0]!.header).toMatchObject({contract:820,used:226});
    expect(whole.groups[0]!.rows.map(row=>[row.rowType,row.subName,row.contract,row.used])).toEqual([
      ['Location target','Location "A"',150,141],['Location target','Location B',100,85],['Unassigned','',570,0]]);
    expect(whole.unlinked.map(row=>[row.name,row.subName])).toEqual([['Parking','Location "A"']]);
    expect(whole.own.map(row=>[row.name,row.used])).toEqual([['Temporary "works"',36]]);
    expect(JSON.stringify(whole)).not.toContain('Location Z');
  });

  it('prints the three groups with the locations under their whole-project target, and no cross-unit percent row',async()=>{
    const {reports}=await family();
    const whole=await reports.listProjectContractWhole('road');
    const out=html({report:await reports.listProjectContractFinal('road'),includeWholeProject:true,whole});
    expect(out).toContain('1 &middot; Whole-project targets');
    expect(out).toContain('2 &middot; Location targets not linked to a whole-project target');
    expect(out).toContain("3 &middot; Main project's own targets");
    expect(out).toContain('<tr class="target-group"><td dir="auto">Foundation &quot;F&quot; <span class="target-note">&middot; whole project</span></td><td class="number">820 t</td><td class="number">226 t</td>');
    expect(out).toContain('<tr class="target-loc"><td dir="auto">Location B <span class="target-note">&middot; Other name</span></td><td class="number">100 t</td><td class="number">85 t</td><td class="number">15 t</td>');
    expect(out).toContain('<tr class="target-loc"><td>Unassigned</td><td class="number">570 t</td>');
    expect(out).toContain('Parking');
    expect(out).toContain('Temporary &quot;works&quot;');
    expect(out).not.toContain('class="target-whole"');
    expect(out.indexOf('Foundation')).toBeLessThan(out.indexOf('Parking'));
    expect(out.indexOf('Parking')).toBeLessThan(out.indexOf('Temporary'));
  });

  it('shows how far a location is over its share',()=>{
    const row={name:'Sand',materials:'',unit:'m³',tracking:'AUTOMATIC',manual:false,siteEntries:null,delivered:'',contract:200,fromLoads:208,adjustments:0,used:208,remaining:0,percentUsed:104,status:'Over target',tone:'over' as const,contractPriceUsd:null,leftover:null,savingUsd:null,savingIsEstimate:false};
    const header={...row,contract:440,used:429,remaining:11,percentUsed:97.5,status:'In progress',tone:'progress' as const,noPercent:false,unpricedPart:false,fromAutomatic:true};
    const out=html({report:null,includeWholeProject:true,whole:{groups:[{header,rows:[{...row,location:'',subName:'Block B',otherName:'',rowType:'Location target'}]}],unlinked:[],own:[],unassigned:[]}});
    expect(out).toContain('<td class="number">over 8 m³</td><td class="number">104.0%</td><td><span class="status-pill o">Over target</span></td>');
    expect(out).toContain('<p class="target-none">None.</p>');
  });

  it('keeps a project without locations exactly as before',async()=>{
    const {reports,a}=await family();
    expect(await reports.listProjectContractWhole(a)).toBeNull();
    const final=await reports.listProjectContractFinal(a);
    expect(html({report:final,includeWholeProject:true,whole:null})).toBe(html({report:final,includeWholeProject:true}));
    expect(html({report:final,includeWholeProject:true})).toContain('class="target-whole"');
  });
});
