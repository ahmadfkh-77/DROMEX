import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it} from 'vitest';

import {projectFamily,projectKeyCondition} from '../src/data/repositories/projectPlace';
import {SqliteBusinessDocumentRepository} from '../src/data/repositories/SqliteBusinessDocumentRepository';
import {SqliteCompanyTotalsRepository} from '../src/data/repositories/SqliteCompanyTotalsRepository';
import {SqliteProjectTotalsRepository} from '../src/data/repositories/SqliteProjectTotalsRepository';
import {buildMaterialTree,emptyCompanyTotalsFilters,familyIdOfKey,familyProjectKey,type CompanyTotalsData} from '../src/domain/companyTotals';
import {MAIN_OWN_RECORDS_LABEL,fileSafeName,type ProjectFamily} from '../src/domain/projectPlace';
import {summarizeFuel,summarizeFuelFills,type ProjectTotalsData} from '../src/domain/projectTotals';
import {customerBox} from '../src/domain/projectTotalsPdf';
import {combineSections,locationPlaceName,materialByLocation,projectTotalsBack,projectTotalsWhole,splitSiteTotals} from '../src/domain/projectTotalsWhole';
import {totalsFileName} from '../src/domain/recordFormat';
import {buildTotalsHtml} from '../src/services/totalsTemplate';
import {recordsDatabase} from './support/recordFixtures';
import {SEED_TIME,type SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D, phase D4 (answer 1). Project Totals and its PDF opened on a main project that has sub-projects. */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});

const T=SEED_TIME;
const ALL={fromDate:'',toDate:''};

/**
 * Mountain Road ('road') with its own records, sub-projects Location B and Location A (A sorts first), an archived
 * Location C, and Coastal Road ('other'). Sand is delivered in t (company loads) and in m³ (a supplier load), so one item
 * carries two units that must never be added together.
 */
async function fixture(){
  const {db,companyLoad,supplierLoad,report}=await recordsDatabase(databases);
  db.raw.exec("INSERT OR REPLACE INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','2026-09-01')");
  const sub=(id:string,name:string,archived=0)=>db.raw.exec(`INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived,parent_project_id) VALUES ('${id}','customer','${name}','Site','active','2026-08-01','${T}','${T}',${archived},'road')`);
  sub('loc_b','Location B');sub('loc_a','Location A');sub('loc_c','Location C',1);
  // Main project's own records (old "General" records).
  companyLoad('sand',{project:'road',quantity:7});supplierLoad('gravel',{project:'road',quantity:8,unit:'m³'});
  // Location A.
  companyLoad('sand',{project:'loc_a',quantity:10,priceCents:1000});companyLoad('sand',{project:'loc_a',quantity:2.5});companyLoad('concrete',{project:'loc_a',quantity:5,unit:'m³'});
  companyLoad('sand',{project:'loc_a',quantity:40,status:'Cancelled'});
  supplierLoad('sand',{project:'loc_a',quantity:12,unit:'m³',supplier:'sup_b'});supplierLoad('gravel',{project:'loc_a',quantity:4,unit:'m³'});
  // Location B.
  companyLoad('sand',{project:'loc_b',quantity:4});
  // Outside the family: an archived sub-project and another project.
  companyLoad('sand',{project:'loc_c',quantity:70});companyLoad('sand',{project:'other',quantity:99});
  // A sub-project's record is saved as "Main · Sub" (DEC-585, migration 73), as the repositories store it.
  db.raw.exec("UPDATE loads SET project_name='Mountain Road · Location A' WHERE project_id='loc_a'");db.raw.exec("UPDATE loads SET project_name='Mountain Road · Location B' WHERE project_id='loc_b'");
  // Daily Report use.
  report('loc_a','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:9,movement:'used'},{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:1,movement:'transported'}]);
  report('road','2026-08-10',[{itemId:'gravel',itemName:'Gravel',unitId:'unit_m3',unitSymbol:'m³',quantity:3,movement:'used'}]);
  report('loc_b','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:2,movement:'used'}]);
  report('loc_c','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:50,movement:'used'}]);
  // Equipment fills: consumption, never deliveries.
  let n=0;
  const fill=(project:string,fuelType:string,equipment:string,litres:number,status='Active',cost:number|null=null)=>{n+=1;db.raw.exec(`INSERT INTO fuel_movements (id,movement_type,confirmed_at,litres,equipment_name,fuel_type,project_id,destination_type,status,created_at,consumption_cost_usd_cents) VALUES ('f${n}','fill','2026-08-10T08:00:0${n}',${litres},'${equipment}','${fuelType}','${project}','project','${status}','${T}',${cost??'NULL'})`);};
  fill('loc_a','diesel','Excavator',100,'Active',15000);fill('loc_a','diesel','Excavator',500,'Cancelled');fill('loc_b','diesel','Loader',50);fill('road','gasoline','Generator',15);
  fill('loc_c','diesel','Excavator',999);fill('other','diesel','Excavator',300);
  const family=await projectFamily(db as never,'road');
  return {db,family,projectTotals:new SqliteProjectTotalsRepository(db as never),companyTotals:new SqliteCompanyTotalsRepository(db as never)};
}

const familyFilters=()=>({...emptyCompanyTotalsFilters(),projectKey:familyProjectKey('road')});
type Key=string;
const add=(map:Map<Key,{quantity:number;records:number}>,key:Key,quantity:number,records:number)=>{const at=map.get(key)??{quantity:0,records:0};map.set(key,{quantity:Math.round((at.quantity+quantity)*1e6)/1e6,records:at.records+records});};

describe('the family of a main project',()=>{
  it('is the main project and its non-archived locations, in project order; a sub-project has no whole view',async()=>{
    const {db,family}=await fixture();
    expect(family).toEqual({main:{id:'road',name:'Mountain Road'},locations:[{id:'loc_a',name:'Location A'},{id:'loc_b',name:'Location B'}],isWhole:true});
    const data=await new SqliteCompanyTotalsRepository(db as never).getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:'loc_a'});
    expect(projectTotalsWhole(data,await projectFamily(db as never,'loc_a'))).toBeNull();
    expect(projectTotalsWhole(data,await projectFamily(db as never,'other'))).toBeNull();
    expect(familyIdOfKey(familyProjectKey('road'))).toBe('road');
    expect(familyIdOfKey('road')).toBeNull();expect(familyIdOfKey('family:')).toBeNull();
  });
});

describe('ProjectTotalsRepository in family scope',()=>{
  it('leaves the default (own) scope exactly as before: no projectId, only the project\'s own records',async()=>{
    const {projectTotals}=await fixture();
    const before=await projectTotals.getProjectTotals('road',ALL);
    expect(await projectTotals.getProjectTotals('road',ALL,'own')).toEqual(before);
    for(const rows of [before.deliveries,before.usage,before.fuel,before.construction])for(const row of rows)expect('projectId' in row).toBe(false);
    expect(before.deliveries.map(row=>[row.itemName,row.unitSymbol,row.quantity]).sort()).toEqual([['Gravel','m³',8],['Sand','t',7]]);
    const fills=await projectTotals.listFuelFills('road',ALL);
    expect(fills.map(fill=>[fill.equipmentName,fill.litres])).toEqual([['Generator',15]]);
    expect('projectId' in fills[0]!).toBe(false);
  });

  it('counts each record once, in its own location; the family rows add up to the members\' own rows',async()=>{
    const {projectTotals}=await fixture();
    const whole=await projectTotals.getProjectTotals('road',ALL,'family');
    const members=['road','loc_a','loc_b'];
    for(const rows of [whole.deliveries,whole.usage,whole.fuel])expect(new Set(rows.map(row=>row.projectId))).toEqual(new Set(members));
    // Per member, the family rows are exactly that member's own rows.
    for(const member of members){
      const own=await projectTotals.getProjectTotals(member,ALL);
      const strip=<T extends {projectId?:string}>(rows:T[])=>rows.filter(row=>row.projectId===member).map(({projectId,...rest})=>{void projectId;return rest;});
      expect(strip(whole.deliveries)).toEqual(own.deliveries);
      expect(strip(whole.usage)).toEqual(own.usage);
      expect(strip(whole.fuel)).toEqual(own.fuel);
    }
    // Archived Location C and Coastal Road are left out; the cancelled 40 t and the cancelled 500 L too.
    const sandTonnes=whole.deliveries.filter(row=>row.itemName==='Sand'&&row.unitSymbol==='t');
    expect(sandTonnes.reduce((sum,row)=>sum+row.quantity,0)).toBe(23.5); // 7 + 10 + 2.5 + 4
    expect(whole.fuel.reduce((sum,row)=>sum+row.litres,0)).toBe(165); // 100 + 50 + 15
    // Fuel is never a delivery: no delivered row is in litres, and every litre is in the fuel rows.
    expect(whole.deliveries.some(row=>row.unitSymbol==='L')).toBe(false);
    // The combined fuel (summarizeFuel over the family) is the sum of the locations' fuel.
    const sites=splitSiteTotals(whole,{main:{id:'road',name:'Mountain Road'},locations:[{id:'loc_a',name:'Location A'},{id:'loc_b',name:'Location B'}],isWhole:true})!;
    expect(sites.map(site=>site.label)).toEqual(['Location A','Location B',MAIN_OWN_RECORDS_LABEL]);
    expect(sites.map(site=>site.chipIndex)).toEqual([0,1,-1]);
    const byType=new Map<string,number>();
    for(const site of sites)for(const type of site.fuel)byType.set(type.fuelType,(byType.get(type.fuelType)??0)+type.litres);
    expect(Object.fromEntries(byType)).toEqual(Object.fromEntries(summarizeFuel(whole.fuel).map(type=>[type.fuelType,type.litres])));
  });

  it('lists the family fills with their project, and the contributing records of the family',async()=>{
    const {projectTotals}=await fixture();
    const fills=await projectTotals.listFuelFills('road',ALL,'family');
    expect(fills.map(fill=>[fill.projectId,fill.equipmentName,fill.litres])).toEqual([['loc_a','Excavator',100],['loc_b','Loader',50],['road','Generator',15]]);
    const records=await projectTotals.listContributingRecords('road',{kind:'delivery',itemKey:'id:sand',unitKey:'unit_ton',...ALL},100,'family');
    expect(records.map(record=>record.quantity).sort((a,b)=>a-b)).toEqual([2.5,4,7,10]);
    expect(await projectTotals.listContributingRecords('road',{kind:'delivery',itemKey:'id:sand',unitKey:'unit_ton',...ALL})).toHaveLength(1);
    const usage=await projectTotals.listContributingRecords('road',{kind:'usage',movement:'used',itemKey:'id:sand',unitKey:'unit_ton',...ALL},100,'family');
    expect(usage.map(record=>record.quantity).sort()).toEqual([2,9]);
  });

  it('splits wall and foundation materials by location too, without adding sources together',()=>{
    const family:ProjectFamily={main:{id:'road',name:'Mountain Road'},locations:[{id:'loc_a',name:'Location A'}],isWhole:true};
    const data:ProjectTotalsData={deliveries:[],usage:[],fuel:[],construction:[
      {source:'wall_consumption',materialKey:'stone',materialLabel:'Stone',unitKey:'m3',unitSymbol:'m³',quantity:4,recordCount:2,projectId:'road'},
      {source:'lift_stone',materialKey:'stone',materialLabel:'Stone',unitKey:'m3',unitSymbol:'m³',quantity:3,recordCount:1,projectId:'loc_a'}]};
    const sites=splitSiteTotals(data,family)!;
    expect(sites.map(site=>[site.label,site.construction.map(group=>group.sources.map(source=>[source.source,source.quantity]))])).toEqual([
      ['Location A',[[['lift_stone',3]]]],[MAIN_OWN_RECORDS_LABEL,[[['wall_consumption',4]]]]]);
    expect(splitSiteTotals(data,{...family,locations:[],isWhole:false})).toBeNull();
  });
});

describe('Project Totals whole view (Delivered, Recorded on site and Fuel per location, then combined)',()=>{
  it('reads the family through the company totals key, matched by project id, never by name',async()=>{
    const {db,companyTotals}=await fixture();
    const data=await companyTotals.getCompanyTotals(familyFilters());
    expect(new Set([...data.deliveries,...data.usage].map(row=>row.projectKey))).toEqual(new Set(['road','loc_a','loc_b']));
    db.raw.prepare("UPDATE projects SET name='Renamed Road' WHERE id='road'").run();
    const renamed=await companyTotals.getCompanyTotals(familyFilters());
    expect(renamed.deliveries.reduce((sum,row)=>sum+row.recordCount,0)).toBe(data.deliveries.reduce((sum,row)=>sum+row.recordCount,0));
    // The records level and the Daily Reports behind Used cover the family as well.
    expect(await companyTotals.listRecords(familyFilters())).toHaveLength(8); // 5 company loads (the cancelled one left out) + 3 supplier loads
    const usage=await companyTotals.listUsageRecords({...familyFilters(),itemKey:'id:sand',unitKey:'unit_ton'});
    expect(usage.map(row=>row.projectId).sort()).toEqual(['loc_a','loc_b']);
    // A single project's key is unchanged.
    expect((await companyTotals.listRecords({...emptyCompanyTotalsFilters(),projectKey:'road'})).map(record=>record.snapshot.projectId)).toEqual(['road','road']);
  });

  it('splits per location in project order, own records LAST, and the combined is the sum of the sections',async()=>{
    const {companyTotals,family}=await fixture();
    const data=await companyTotals.getCompanyTotals(familyFilters());
    const whole=projectTotalsWhole(data,family)!;
    expect(whole.title).toBe('Mountain Road · Locations: Location A, Location B');
    expect(whole.sections.map(section=>section.label)).toEqual(['Location A','Location B',MAIN_OWN_RECORDS_LABEL]);
    expect(whole.sections.map(section=>section.chipIndex)).toEqual([0,1,-1]);
    expect(whole.sections.at(-1)!.isMainOwn).toBe(true);
    // R3: per item and unit, the combined equals the sum of the sections, and equals the same SQL over the family.
    const sum=new Map<Key,{quantity:number;records:number}>(),used=new Map<Key,{quantity:number;records:number}>();
    for(const section of whole.sections)for(const material of section.tree)for(const unit of material.units){
      if(unit.delivered)add(sum,`${material.itemKey}|${unit.unitKey}`,unit.delivered.quantity,unit.delivered.recordCount);
      if(unit.used)add(used,`${material.itemKey}|${unit.unitKey}`,unit.used.quantity,unit.used.recordCount);
    }
    const tree=buildMaterialTree(data);
    for(const material of whole.combined){
      const same=tree.find(value=>value.itemKey===material.itemKey)!;
      expect(material.units).toEqual(same.units);
      expect(material.value).toEqual(same.value);
      for(const unit of material.units){
        if(unit.delivered)expect(sum.get(`${material.itemKey}|${unit.unitKey}`)).toEqual({quantity:unit.delivered.quantity,records:unit.delivered.recordCount});
        if(unit.used)expect(used.get(`${material.itemKey}|${unit.unitKey}`)).toEqual({quantity:unit.used.quantity,records:unit.used.recordCount});
      }
    }
    expect(combineSections(whole.sections)).toEqual(whole.combined);
    // Units are never added: Sand keeps t and m³ apart; different items are never one line.
    const sand=whole.combined.find(material=>material.itemName==='Sand')!;
    expect(sand.units.map(unit=>[unit.unitSymbol,unit.delivered?.quantity,unit.used?.quantity??null])).toEqual([['m³',12,null],['t',23.5,11]]);
    expect(whole.combined.map(material=>material.itemName)).toEqual(['Concrete','Gravel','Sand']);
    // Recorded on site per location: Used and Transported, and the difference only where both exist.
    const a=whole.sections[0]!.tree.find(material=>material.itemName==='Sand')!;
    expect(a.units.find(unit=>unit.unitSymbol==='t')).toMatchObject({delivered:{quantity:12.5,recordCount:2},used:{quantity:9,recordCount:1},transported:{quantity:1,recordCount:1}});
    // The archived Location C (70 t, 50 t used) is nowhere.
    expect(JSON.stringify(whole)).not.toContain('loc_c');
  });

  it('keeps fuel fills in the Fuel block per location and never adds them to Delivered',async()=>{
    const {companyTotals,projectTotals,family}=await fixture();
    const data=await companyTotals.getCompanyTotals(familyFilters());
    const fills=await projectTotals.listFuelFills('road',ALL,'family');
    const whole=projectTotalsWhole(data,family,fills)!;
    expect(whole.sections.map(section=>[section.label,section.fills!.map(fill=>fill.litres)])).toEqual([['Location A',[100]],['Location B',[50]],[MAIN_OWN_RECORDS_LABEL,[15]]]);
    expect(whole.fills!.map(fill=>fill.id).sort()).toEqual(fills.map(fill=>fill.id).sort());
    expect(summarizeFuelFills(whole.fills!).types.map(type=>[type.fuelType,type.litres])).toEqual([['diesel',150],['gasoline',15]]);
    // The material figures are the same with or without fuel.
    expect(whole.combined).toEqual(projectTotalsWhole(data,family)!.combined);
    expect(whole.combined.flatMap(material=>material.units).some(unit=>unit.unitSymbol==='L')).toBe(false);
    // Without fuel the sections carry no fills.
    expect(projectTotalsWhole(data,family)!.fills).toBeNull();
  });

  it('orders a material\'s locations for the "By location" list, and names a location "Main · Location"',async()=>{
    const {companyTotals,family}=await fixture();
    const tree=buildMaterialTree(await companyTotals.getCompanyTotals(familyFilters()));
    const sand=materialByLocation(tree.find(material=>material.itemName==='Sand')!,family)!;
    expect(sand.map(entry=>[entry.label,entry.chipIndex,entry.node.projectKey])).toEqual([['Location A',0,'loc_a'],['Location B',1,'loc_b'],[MAIN_OWN_RECORDS_LABEL,-1,'road']]);
    expect(materialByLocation(tree[0]!,{...family,locations:[],isWhole:false})).toBeNull();
    expect(locationPlaceName('loc_a',family)).toBe('Mountain Road · Location A');
    expect(locationPlaceName('road',family)).toBe('Mountain Road');
  });

  it('lets Create document reach the family records through the same key',async()=>{
    const {db}=await fixture();
    const documents=new SqliteBusinessDocumentRepository(db as never);
    const customer=await documents.listEligibleRecords({side:'customer',projectId:familyProjectKey('road')});
    expect(new Set(customer.map(record=>record.snapshot.projectId))).toEqual(new Set(['road','loc_a','loc_b']));
    expect((await documents.listEligibleRecords({side:'customer',projectId:'road'})).map(record=>record.snapshot.projectId)).toEqual(['road']);
  });
});

describe('the Project Totals PDF of a whole project',()=>{
  const base={companyName:'DROMEX',logo:null,title:'Project Totals',scope:'project' as const,filters:['All recorded dates','Whole project, all locations'],generatedAt:'2026-08-12T09:00:00'};
  async function pdf(includePrices=false,withFuel=true){
    const {companyTotals,projectTotals,family}=await fixture();
    const data=await companyTotals.getCompanyTotals(familyFilters());
    const fills=withFuel?await projectTotals.listFuelFills('road',ALL,'family'):undefined;
    const loads=await companyTotals.listRecords(familyFilters(),5000);
    const whole=projectTotalsWhole(data,family,fills)!;
    const html=buildTotalsHtml({...base,includePrices,data,fuel:fills,whole,project:{name:whole.title,location:'Site',status:'Active',customer:customerBox({name:'Road Co',isOwnCompany:false}),loads}});
    return {html,whole,data,fills,loads};
  }

  /** One material's block, by its name. */
  const blockOf=(html:string,name:string)=>{const start=html.indexOf(`<span class="block-name"><span dir="auto">${name}</span></span>`);return html.slice(start,html.indexOf('</section>',start));};

  it('heads the page with the whole project and its locations, then one block per material (approved mockup v2)',async()=>{
    const {html}=await pdf();
    expect(html).toContain('<div class="proj"><div><span class="figure-label">Project</span><b><span dir="auto">Mountain Road</span> (whole project)</b></div><div><span class="figure-label">Locations</span><b><span dir="auto">Location A, Location B</span></b></div><div><span class="figure-label">Status</span><b>Active</b></div></div>');
    expect(html).toContain('Whole project, all locations');
    // One block per material, never one per location and no combined block.
    expect([...html.matchAll(/data-kind="([a-z-]+)"/g)].map(match=>match[1])).toEqual(['material','material','material','fuel-whole','project-company-loads','project-supplier-loads']);
    for(const text of ['COMBINED TOTAL','data-kind="location"','data-kind="combined"','.block-bar.combined','Delivered — by project and supplier'])expect(html).not.toContain(text);
    const contents=html.slice(html.indexOf('<nav class="contents">'),html.indexOf('</nav>'));
    expect([...contents.matchAll(/<span class="contents-name">(?:<span dir="auto">)?([^<]+)/g)].map(match=>match[1])).toEqual(['Concrete','Gravel','Sand','Fuel used · whole project','Company loads delivered','Supplier loads delivered']);
    // Each block has the single-project details: unit tiles, Records, and the two tables with Location as the first column.
    const sand=blockOf(html,'Sand');
    expect(sand).toContain('<span class="pill delivered">Delivered 12 m³ · 23.5 t</span><span class="pill used">Used 11 t</span>');
    expect(sand).toContain('<div class="figure-unit">t</div>');expect(sand).toContain('<div class="figure-unit">m³</div>');
    expect(sand).toContain('<span class="figure-label">Records</span><b>5</b>');
    expect(sand).toContain('<h4 class="sub">Delivered — by location and supplier</h4>');
    expect(sand).toContain('<th>Location · supplier or source</th><th>Unit</th><th class="num">Delivered</th><th class="num">Records</th></tr>');
    expect(sand).toContain('<th>Location</th><th>Unit</th><th class="num">Used</th><th class="num">Transported</th><th class="num">Delivered minus recorded use</th>');
    expect(html).toContain('<th>Fuel type · equipment</th><th class="num">Litres</th><th class="num">Fills</th>');
    // Thin lines between every column, only in the whole view's tables.
    expect(html).toContain('.whole .grid td,.whole .grid th{border:.2mm solid #C3CED9}');
    expect(html.match(/<section class="block whole"/g)).toHaveLength(4);
  });

  it('groups each material by location in project order, own records LAST, with a Total row per unit that is the sum of the locations',async()=>{
    const {html,whole}=await pdf();
    const sand=blockOf(html,'Sand');
    const delivered=sand.slice(sand.indexOf('Delivered — by location'),sand.indexOf('Recorded on site'));
    expect([...delivered.matchAll(/<tr class="group-row( own)?"><td colspan="4"><span dir="auto">([^<]+)<\/span>/g)].map(match=>`${match[2]}${match[1]??''}`)).toEqual(['Location A','Location B','Main project&#39;s own records own']);
    expect(delivered).toContain('<tr class="total-row"><td>Total · <span dir="auto">Sand</span></td><td>m³</td><td class="num">12 m³</td><td class="num">1 record</td></tr><tr class="total-row"><td>Total · <span dir="auto">Sand</span></td><td>t</td><td class="num">23.5 t</td><td class="num">4 records</td></tr>');
    expect(delivered).not.toContain('35.5'); // 23.5 t + 12 m³ would be a false sum
    const used=sand.slice(sand.indexOf('Recorded on site'));
    expect([...used.matchAll(/<tr(?: class="(own|total-row)")?><td>(?:<span dir="auto">)?([^<]*)/g)].map(match=>match[2])).toEqual(['Location A','Location B','Total · Sand']);
    expect(used).toContain('<td class="num">9 t</td><td class="num">1 t</td>\n      <td class="num">3.5 t</td>');
    expect(used).toContain('<tr class="total-row"><td><span dir="auto">Total · Sand</span></td><td>t</td>\n      <td class="num">11 t</td><td class="num">1 t</td>\n      <td class="num">12.5 t</td></tr>');
    // R3: per material and unit, the Total row is the sum of its location rows (and of the same SQL over the family).
    for(const entry of whole.materials)for(const unit of entry.material.units){
      const parts=entry.locations.flatMap(location=>location.node.units.filter(value=>value.unitKey===unit.unitKey));
      if(unit.delivered)expect(parts.reduce((sum,value)=>Math.round((sum+(value.delivered?.quantity??0))*1e6)/1e6,0)).toBe(unit.delivered.quantity);
      if(unit.used)expect(parts.reduce((sum,value)=>Math.round((sum+(value.used?.quantity??0))*1e6)/1e6,0)).toBe(unit.used.quantity);
    }
    expect(whole.materials.map(entry=>entry.locations.map(location=>location.label))).toEqual([['Location A'],['Location A',MAIN_OWN_RECORDS_LABEL],['Location A','Location B',MAIN_OWN_RECORDS_LABEL]]);
    // Gravel: the own records' Recorded on site row is labelled and last.
    const gravel=blockOf(html,'Gravel');
    expect(gravel).toContain('<tr class="own"><td><span dir="auto">Main project&#39;s own records</span></td><td>m³</td>');
    expect(html).not.toContain('Location C');
    // Fuel stays in its own block and is never in a material block.
    const fuel=html.slice(html.indexOf('data-kind="fuel-whole"'));
    expect(fuel).toContain('Diesel · 150 L · 2 fills');
    for(const name of ['Concrete','Gravel','Sand'])expect(blockOf(html,name)).not.toMatch(/ L</);
  });

  it('adds the Recorded value column with prices, as the single-project block does',async()=>{
    const {html}=await pdf(true);
    const sand=blockOf(html,'Sand');
    expect(sand).toContain('<th>Location · supplier or source</th><th>Unit</th><th class="num">Delivered</th><th class="num">Records</th><th class="num">Recorded value</th></tr>');
    expect(sand).toContain('<span class="figure-label spaced">Recorded value</span><b>$100.00');
    expect(sand).toContain('<tr class="group-row"><td colspan="5"><span dir="auto">Location A</span></td></tr>');
  });

  it('lists the family loads with a Location column (R2 labels), keeps the day bands, and shows values only with prices',async()=>{
    const {html,loads}=await pdf();
    expect(loads.every(record=>record.status!=='Cancelled')).toBe(true);
    const company=html.slice(html.indexOf('data-kind="project-company-loads"'),html.indexOf('data-kind="project-supplier-loads"'));
    const supplier=html.slice(html.indexOf('data-kind="project-supplier-loads"'));
    expect(company).toContain('<th>Location</th>');expect(company).not.toContain('<th>Project</th>');
    expect(company).toContain('class="day-row"');
    // A location's loads carry its name; loads saved on the main project itself carry "Main project's own records", never the main name.
    const cells=(part:string)=>[...part.matchAll(/<td><span dir="auto">(Location A|Location B|Main project&#39;s own records|Mountain Road[^<]*)<\/span><\/td>(?:<\/tr>|<td class="num)/g)].map(match=>match[1]);
    expect(new Set(cells(company))).toEqual(new Set(['Location A','Location B','Main project&#39;s own records']));
    expect(new Set(cells(supplier))).toEqual(new Set(['Location A','Main project&#39;s own records']));
    expect(company).not.toContain('Mountain Road · Location A');
    expect(html).not.toContain('Recorded value');
    const priced=(await pdf(true)).html;
    expect(priced).toContain('<th class="num">Recorded value</th>');
    expect(priced).toContain('Fuel cost of priced fills: <b>$150.00</b>');
  });

  it('escapes project and location names',async()=>{
    const {data}=await pdf();
    const family:ProjectFamily={main:{id:'road',name:'A & <B>'},locations:[{id:'loc_a',name:'<script>x</script>'},{id:'loc_b',name:'"Q" \'R\''}],isWhole:true};
    const whole=projectTotalsWhole(data,family)!;
    const html=buildTotalsHtml({...base,includePrices:false,data,whole,project:{name:whole.title,location:null,status:'Active',customer:customerBox(null),loads:[]}});
    expect(html).not.toContain('<script>x</script>');expect(html).not.toContain('A & <B>');
    expect(html).toContain('<b><span dir="auto">A &amp; &lt;B&gt;</span> (whole project)</b>');
    expect(html).toContain('<b><span dir="auto">&lt;script&gt;x&lt;/script&gt;, &quot;Q&quot; &#39;R&#39;</span></b>');
    expect(html).toContain('<td colspan="4"><span dir="auto">&lt;script&gt;x&lt;/script&gt;</span></td>');
  });

  it('carries the project in the file name, file-safe',()=>{
    expect(totalsFileName({title:'Project Totals',scopeName:fileSafeName('Mountain Road'),fromDate:'',toDate:'',includePrices:false})).toBe('Project Totals - Mountain-Road - All dates - No prices.pdf');
    expect(totalsFileName({title:'Project Totals',scopeName:fileSafeName('Mountain Road · Location A'),fromDate:'',toDate:'',includePrices:true})).toBe('Project Totals - Mountain-Road-Location-A - All dates - With prices.pdf');
    const explorer=readFileSync('src/ui/components/totals/TotalsExplorer.tsx','utf8');
    expect(explorer).toContain('wholeView?fileSafeName(level.project?locationPlaceName(level.project.key,wholeView):wholeView.main.name):scope.projectName');
  });
});

describe('a malicious or empty family key',()=>{
  it('is bound as a parameter and matches nothing',async()=>{
    const {db,companyTotals}=await fixture();
    for(const key of ["family:x' OR '1'='1","family:road' OR 1=1 --",'family:']){
      const params:unknown[]=[];
      const sql=projectKeyCondition('recs.project_id',key,params);
      expect(sql).not.toContain("'1'");expect(sql).not.toContain('OR 1=1');
      // "family:" alone is no family key: it is matched as one plain project id, which no project has.
      expect(params).toEqual(familyIdOfKey(key)?[key.slice('family:'.length),key.slice('family:'.length)]:[key]);
      expect(sql).toBe(familyIdOfKey(key)?'recs.project_id IN (SELECT id FROM projects WHERE id = ? OR (parent_project_id = ? AND is_archived = 0))':'recs.project_id = ?');
      const data=await companyTotals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:key});
      expect(data.deliveries).toEqual([]);expect(data.usage).toEqual([]);
      expect(await companyTotals.listRecords({...emptyCompanyTotalsFilters(),projectKey:key})).toEqual([]);
      expect(await companyTotals.listUsageRecords({...emptyCompanyTotalsFilters(),projectKey:key})).toEqual([]);
      expect(await new SqliteBusinessDocumentRepository(db as never).listEligibleRecords({side:'customer',projectId:key})).toEqual([]);
    }
    // The tables are intact afterwards.
    expect((await companyTotals.getCompanyTotals(familyFilters())).deliveries.length).toBeGreaterThan(0);
  });
});

describe('Back on Project Totals',()=>{
  const material={key:'id:sand',name:'Sand'},location={key:'loc_a',name:'Location A'},supplier={key:'company',name:'Company loads'};
  it('on the whole view returns from a location to the material\'s "By location" list, one level at a time',()=>{
    expect(projectTotalsBack({material,project:location,supplier},true)).toEqual({material,project:location});
    expect(projectTotalsBack({material,project:location},true)).toEqual({material});
    expect(projectTotalsBack({material},true)).toEqual({});
    expect(projectTotalsBack({},true)).toBeNull();
  });
  it('on a single project keeps today\'s steps (it has no project level of its own)',()=>{
    expect(projectTotalsBack({material,supplier},false)).toEqual({material,project:undefined});
    expect(projectTotalsBack({material,project:location},false)).toEqual({});
    expect(projectTotalsBack({material},false)).toEqual({});
    expect(projectTotalsBack({},false)).toBeNull();
  });
  it('is what the screen\'s Back button uses',()=>{
    const screen=readFileSync('src/ui/screens/ProjectTotalsScreen.tsx','utf8');
    expect(screen).toContain('onBack={()=>{const next=projectTotalsBack(level,Boolean(whole));if(next)setLevel(next);else onBack();}}');
    expect(screen).not.toContain('stepUp(');
  });
});

describe('a sub-project and a project without sub-projects stay exactly as before',()=>{
  it('prints the same PDF with or without the whole argument, and nothing of the whole view reaches it',async()=>{
    const {companyTotals,projectTotals,db}=await fixture();
    for(const id of ['other','loc_a']){
      const own=await projectFamily(db as never,id);
      const data:CompanyTotalsData=await companyTotals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:id});
      const fills=await projectTotals.listFuelFills(id,ALL);
      const loads=await companyTotals.listRecords({...emptyCompanyTotalsFilters(),projectKey:id},5000);
      const input={companyName:'DROMEX',logo:null,title:'Project Totals',scope:'project' as const,filters:['All recorded dates'],generatedAt:'2026-08-12T09:00:00',includePrices:false,data,fuel:fills,
        project:{name:own.main.name,location:'Site',status:'Active',customer:customerBox(null),loads}};
      const html=buildTotalsHtml(input);
      expect(projectTotalsWhole(data,own,fills)).toBeNull();
      expect(buildTotalsHtml({...input,whole:projectTotalsWhole(data,own,fills)})).toBe(html);
      for(const whole of [undefined,null])expect(buildTotalsHtml({...input,whole})).toBe(html);
      for(const text of ['data-kind="location"','data-kind="combined"','data-kind="material"','block whole','.whole .grid','by location and supplier','(whole project)','COMBINED TOTAL','.block-bar.combined','Whole project','Split by location',MAIN_OWN_RECORDS_LABEL.replace("'",'&#39;'),'Locations:','<th>Location</th>'])expect(html).not.toContain(text);
      expect(html).toContain('<span class="block-name">Fuel used on this project</span>');
      // The load lists keep their columns: no Project column.
      const lists=html.slice(html.indexOf('data-kind="project-company-loads"'));
      expect(lists).toContain('<th>Load No.</th>');expect(lists).not.toContain('<th>Project</th>');
      // The style block ends exactly as the committed (pre-D4) template's did.
      const style=html.slice(html.indexOf('<style>'),html.indexOf('</style>')+'</style>'.length);
      expect(style.endsWith(`    .history tbody tr.day-row td{background:#EAF0F6;font-weight:700;color:#173F67;font-size:8.2pt;border-top:.35mm solid #9FB0C2;border-bottom:.35mm solid #9FB0C2;padding-top:1.8mm;padding-bottom:1.8mm;break-after:avoid}
    .ln{font-weight:700;color:#173F67}.legacy{color:#52606D;font-style:italic;font-weight:400}.ok{color:#2F6B3A;font-weight:700;font-size:7.5pt}
  </style>`)).toBe(true);
    }
  });

  it('wires the family only for a main project with sub-projects (static: no React Native renderer)',()=>{
    const app=readFileSync('src/ui/DromexApp.tsx','utf8');
    const screen=readFileSync('src/ui/screens/ProjectTotalsScreen.tsx','utf8');
    const explorer=readFileSync('src/ui/components/totals/TotalsExplorer.tsx','utf8');
    expect(app).toMatch(/<ProjectTotalsScreen project=\{commandPlace!\} family=\{wholeFamily\(familyFromProjects\(projectList,commandProject\.id\)\)\}/);
    expect(screen).toContain("const scope=whole?'family':'own';");
    expect(screen).toContain('repository.getProjectTotals(project.id,{fromDate:filters.fromDate,toDate:filters.toDate},scope)');
    expect(screen).toContain('repository.listFuelFills(project.id,range,scope)');
    expect(screen).toContain('<LocationChip label={site.label} index={site.chipIndex}/>');
    expect(screen).toMatch(/const\[open,setOpen\]=useState<Set<string>>\(\(\)=>new Set\(\)\)/); // folds closed by default
    expect(screen).toMatch(/chipRow:\{flexDirection:'row',flexWrap:'wrap'/);
    expect(explorer).toContain("const fixedProject=scope.kind==='project'?(wholeView?familyProjectKey(scope.projectId):scope.projectId):'';");
    expect(explorer).toMatch(/\[splitOpen,setSplitOpen\]=useState\(false\)/);
    expect(explorer).toContain('<LocationChip label={section.label} index={section.chipIndex}/>');
    expect(explorer).toMatch(/chipRow:\{flexDirection:'row',flexWrap:'wrap'/);
    expect(explorer).toContain('materialByLocation(material,wholeView)');
    expect(explorer).toContain('whole:wholePdf?projectTotalsWhole(current,wholeView,fuel):undefined');
  });
});
