import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';

import {SqliteCompanyTotalsRepository} from '../src/data/repositories/SqliteCompanyTotalsRepository';
import {buildCompanyLoadTree,buildMaterialTree,emptyCompanyTotalsFilters,familyProjectKey,treeTotals,type CompanyTotalsData,type MaterialNode} from '../src/domain/companyTotals';
import {groupByMainProject,lineName,ownRecordsName,projectFilterChoices,sumLoadProjects,sumProjectNodes} from '../src/domain/companyTotalsGroups';
import {customerDeliveryFilters,emptyCustomerDeliveryScope} from '../src/domain/customerDeliveries';
import {MAIN_OWN_RECORDS_LABEL} from '../src/domain/projectPlace';
import {buildCompanyLoadTotalsHtml} from '../src/services/companyLoadTotalsTemplate';
import {buildTotalsHtml} from '../src/services/totalsTemplate';
import {recordsDatabase} from './support/recordFixtures';
import {SEED_TIME,type SqliteTestDatabase} from './support/sqliteTestDatabase';

/**
 * Step D, phase D8 (DEC-591 (5), DEC-593). Company Totals, Company Load Totals and the Customer page group a main project's
 * locations under it (approved mockup output/step-d-d8-mockups.html). Company grand totals never change.
 */
const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});
const T=SEED_TIME;
const noWbr=(html:string)=>html.replace(/<wbr>/g,'');
const source=(path:string)=>readFileSync(join(__dirname,'..',path),'utf8');

/**
 * Mountain Road ('road', customer Road Co) with its own records, Location B and Location A (A sorts first), an archived
 * (removed) Location C, and Coastal Road ('other') without sub-projects. Sand in t (company loads) and m³ (a supplier load).
 */
async function fixture(){
  const {db,companyLoad,supplierLoad,report}=await recordsDatabase(databases);
  const sub=(id:string,name:string,archived=0)=>db.raw.exec(`INSERT INTO projects (id,customer_id,name,location,status,start_date,created_at,updated_at,is_archived,parent_project_id) VALUES ('${id}','customer','${name}','Site','active','2026-08-01','${T}','${T}',${archived},'road')`);
  sub('loc_b','Location B');sub('loc_a','Location A');sub('loc_c','Location C',1);
  companyLoad('sand',{project:'road',quantity:7,priceCents:500});supplierLoad('gravel',{project:'road',quantity:8,unit:'m³'});
  companyLoad('sand',{project:'loc_a',quantity:10,priceCents:1000});companyLoad('sand',{project:'loc_a',quantity:2.5});companyLoad('concrete',{project:'loc_a',quantity:5,unit:'m³'});
  companyLoad('sand',{project:'loc_a',quantity:40,status:'Cancelled'});
  supplierLoad('sand',{project:'loc_a',quantity:12,unit:'m³',supplier:'sup_b'});supplierLoad('gravel',{project:'loc_a',quantity:4,unit:'m³'});
  companyLoad('sand',{project:'loc_b',quantity:4});
  companyLoad('sand',{project:'loc_c',quantity:70});companyLoad('sand',{project:'other',quantity:99});
  db.raw.exec("UPDATE loads SET project_name='Mountain Road · Location A' WHERE project_id='loc_a'");db.raw.exec("UPDATE loads SET project_name='Mountain Road · Location B' WHERE project_id='loc_b'");db.raw.exec("UPDATE loads SET project_name='Mountain Road · Location C' WHERE project_id='loc_c'");
  report('loc_a','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:9,movement:'used'},{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:1,movement:'transported'}]);
  report('road','2026-08-10',[{itemId:'gravel',itemName:'Gravel',unitId:'unit_m3',unitSymbol:'m³',quantity:3,movement:'used'}]);
  report('loc_b','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:2,movement:'used'}]);
  report('loc_c','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:50,movement:'used'}]);
  report('other','2026-08-10',[{itemId:'sand',itemName:'Sand',unitId:'unit_ton',unitSymbol:'t',quantity:90,movement:'used'}]);
  return {db,totals:new SqliteCompanyTotalsRepository(db as never)};
}

/** The rows as they were before D8: no `place`. */
const unplaced=(data:CompanyTotalsData):CompanyTotalsData=>({...data,deliveries:data.deliveries.map(({place,...row})=>{void place;return row;}),usage:data.usage.map(({place,...row})=>{void place;return row;})});
/** Every figure of a material without its project lines. */
const materialFigures=(tree:MaterialNode[])=>tree.map(({projects,...material})=>{void projects;return material;});
const sand=(tree:MaterialNode[])=>tree.find(material=>material.itemName==='Sand')!;

describe('company grand totals are unchanged by the grouping',()=>{
  it('keeps every material figure, record count and value exactly as before',async()=>{
    const {totals}=await fixture();
    const data=await totals.getCompanyTotals(emptyCompanyTotalsFilters());
    const tree=buildMaterialTree(data),before=buildMaterialTree(unplaced(data));
    expect(materialFigures(tree)).toEqual(materialFigures(before));
    expect(treeTotals(tree)).toEqual(treeTotals(before));
    // The archived (removed) location stays counted company-wide (DEC-593 (1)): 7 + 10 + 2.5 + 4 + 70 + 99.
    expect(sand(tree).units.find(unit=>unit.unitKey==='unit_ton')!.delivered).toEqual({quantity:192.5,recordCount:6});
    expect(sand(tree).units.find(unit=>unit.unitKey==='unit_ton')!.used).toEqual({quantity:151,recordCount:4});
    // Company Load Totals and the customer page keep their figures too.
    const loads=await totals.getCompanyLoadTotals(emptyCompanyTotalsFilters());
    const strip=(rows:typeof loads)=>rows.map(({place,...row})=>{void place;return row;});
    for(const by of ['series','item'] as const){
      const figures=(groups:ReturnType<typeof buildCompanyLoadTree>)=>groups.map(group=>[group.key,group.loadCount,group.units,group.cancelledCount]);
      expect(figures(buildCompanyLoadTree(loads,by))).toEqual(figures(buildCompanyLoadTree(strip(loads),by)));
    }
    const customer=await totals.getCompanyTotals(customerDeliveryFilters('customer',emptyCustomerDeliveryScope()));
    expect(materialFigures(buildMaterialTree(customer))).toEqual(materialFigures(buildMaterialTree(unplaced(customer))));
  });

  it('leaves a project without sub-projects with the same rows and figures (no place at all)',async()=>{
    const {totals}=await fixture();
    const data=await totals.getCompanyTotals(emptyCompanyTotalsFilters());
    for(const row of [...data.deliveries,...data.usage].filter(value=>value.projectKey==='other'))expect('place' in row).toBe(false);
    const entry=groupByMainProject(sand(buildMaterialTree(data)).projects).find(value=>value.key==='other')!;
    expect(entry.kind).toBe('single');
    expect(entry.kind==='single'&&entry.label).toBe('Coastal Road');
    expect(entry.kind==='single'&&entry.node.units.map(unit=>[unit.unitSymbol,unit.delivered?.quantity,unit.used?.quantity])).toEqual([['t',99,90]]);
  });
});

describe('locations grouped under their main project (Company Totals)',()=>{
  it('nests the locations in project order, the main project\'s own records last; a removed location stays apart',async()=>{
    const {totals}=await fixture();
    const entries=groupByMainProject(sand(buildMaterialTree(await totals.getCompanyTotals(emptyCompanyTotalsFilters()))).projects);
    expect(entries.map(entry=>[entry.kind,entry.label])).toEqual([['single','Coastal Road'],['main','Mountain Road'],['single','Mountain Road · Location C (removed)']]);
    const main=entries[1]!;
    expect(main.kind==='main'&&main.lines.map(line=>[line.label,line.isMainOwn,line.node.projectKey])).toEqual([['Location A',false,'loc_a'],['Location B',false,'loc_b'],[MAIN_OWN_RECORDS_LABEL,true,'road']]);
  });

  it('gives the main project the sum of its nested lines per unit, equal to the same SQL over the family (R3)',async()=>{
    const {totals}=await fixture();
    const all=buildMaterialTree(await totals.getCompanyTotals(emptyCompanyTotalsFilters()));
    const family=buildMaterialTree(await totals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:familyProjectKey('road')}));
    for(const material of all){
      const entries=groupByMainProject(material.projects);
      const same=family.find(value=>value.itemKey===material.itemKey);
      // One line only (Concrete: Location A alone) is a single line, not a main project; it is still the family's figure.
      const members=entries.flatMap(entry=>entry.kind==='main'?entry.lines.map(line=>line.node):entry.node.place&&entry.node.place.kind!=='removed'?[entry.node]:[]);
      if(!members.length){expect(same).toBeUndefined();continue;}
      const sum=sumProjectNodes(members);
      expect(sum.units).toEqual(same!.units);
      expect(sum.value).toEqual(same!.value);
      expect(sum.inclusion.total).toBe(same!.inclusion.total);
    }
    const sandMain=groupByMainProject(sand(all).projects).find(entry=>entry.kind==='main')!;
    const sandSum=sumProjectNodes(sandMain.kind==='main'?sandMain.lines.map(line=>line.node):[]);
    // Units are never added: 7 + 10 + 2.5 + 4 t and 12 m³ stay apart; Used 9 + 2 t.
    expect(sandSum.units.map(unit=>[unit.unitSymbol,unit.delivered?.quantity,unit.used?.quantity??null])).toEqual([['m³',12,null],['t',23.5,11]]);
    expect(sandSum.value).toEqual({totalCents:13500,pricedCount:2,unpricedCount:3});
  });

  it('counts each record once: the single lines and the nested lines add up to the material',async()=>{
    const {totals}=await fixture();
    for(const material of buildMaterialTree(await totals.getCompanyTotals(emptyCompanyTotalsFilters()))){
      const nodes=groupByMainProject(material.projects).flatMap(entry=>entry.kind==='single'?[entry.node]:entry.lines.map(line=>line.node));
      expect(nodes).toHaveLength(material.projects.length);
      const sum=sumProjectNodes(nodes);
      expect(sum.units).toEqual(material.units);
      expect(sum.value).toEqual(material.value);
    }
  });

  it('offers the main project as one Project filter choice covering its family; each location stays a choice',async()=>{
    const {totals}=await fixture();
    const data=await totals.getCompanyTotals(emptyCompanyTotalsFilters());
    const choices=projectFilterChoices([...data.deliveries,...data.usage]).sort((a,b)=>a.label.localeCompare(b.label));
    expect(choices).toEqual([
      {id:'other',label:'Coastal Road'},{id:familyProjectKey('road'),label:'Mountain Road'},
      {id:'loc_a',label:'Mountain Road · Location A'},{id:'loc_b',label:'Mountain Road · Location B'},{id:'loc_c',label:'Mountain Road · Location C (removed)'},
      {id:'road',label:`Mountain Road · ${MAIN_OWN_RECORDS_LABEL}`},
    ]);
    // Review fix 1: the own-records choice (the main project's id) keeps the main project's own records only.
    const own=buildMaterialTree(await totals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:'road'}));
    expect(new Set(own.flatMap(material=>material.projects.map(project=>project.projectKey)))).toEqual(new Set(['road']));
    // The family choice keeps the main project and its non-archived locations only (R1); the removed location is its own choice.
    const family=buildMaterialTree(await totals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:familyProjectKey('road')}));
    expect(new Set(family.flatMap(material=>material.projects.map(project=>project.projectKey)))).toEqual(new Set(['road','loc_a','loc_b']));
  });
});

describe('Company Totals PDF',()=>{
  const html=async(extra:Partial<Parameters<typeof buildTotalsHtml>[0]>={})=>{
    const {totals}=await fixture();
    const data=await totals.getCompanyTotals(emptyCompanyTotalsFilters());
    const loads=await totals.listRecords(emptyCompanyTotalsFilters(),5000);
    return noWbr(buildTotalsHtml({companyName:'DROMEX',logo:null,title:'Company Totals',scope:'company',filters:['All recorded dates'],generatedAt:'2026-12-20T10:00:00',includePrices:true,data,loads,columnLines:true,...extra}));
  };
  it('nests the locations under the main project with a Total row per unit, then the company Total, as in the mockup',async()=>{
    const pdf=await html();
    const block=pdf.slice(pdf.indexOf('<span class="block-name"><span dir="auto">Sand</span>'));
    const at=(text:string)=>block.indexOf(text);
    for(const text of ['<tr class="group-row"><td colspan="5"><span dir="auto">Mountain Road</span></td></tr>','<tr class="loc-row"><td colspan="5"><span dir="auto">Location A</span></td></tr>',
      `<tr class="loc-row own"><td colspan="5"><span dir="auto">${MAIN_OWN_RECORDS_LABEL.replace("'",'&#39;')}</span></td></tr>`,'<td>Total · <span dir="auto">Mountain Road</span></td><td>t</td><td class="num">23.5 t</td><td class="num">4 records</td>',
      '<span dir="auto">Mountain Road · Location C (removed)</span>','<td class="indent2">'])expect(at(text)).toBeGreaterThan(-1);
    expect(at('Location A</span></td></tr>')).toBeLessThan(at('Location B</span></td></tr>'));
    expect(at('Location B</span></td></tr>')).toBeLessThan(at('loc-row own'));
    expect(at('loc-row own')).toBeLessThan(at('Total · <span dir="auto">Mountain Road</span>'));
    // The company Total row is unchanged: every record, the removed location included.
    expect(block).toContain('<tr class="total-row"><td>Total</td><td>t</td><td class="num">192.5 t</td><td class="num">6 records</td>');
    // Recorded on site: grouped the same way, with the main project's Total (delivered 23.5 minus used 11).
    expect(block).toContain('<tr class="ind"><td><span dir="auto">Location A</span></td><td>t</td>');
    expect(block).toMatch(/<tr class="proj-total"><td><span dir="auto">Total · Mountain Road<\/span><\/td><td>t<\/td>\s*<td class="num">11 t<\/td><td class="num">1 t<\/td>\s*<td class="num">12\.5 t<\/td><\/tr>/);
  });
  it('keeps the main project\'s name on its own loads in the load list (DEC-593 (3))',async()=>{
    const pdf=await html();
    const list=pdf.slice(pdf.indexOf('data-kind="loads-delivered"'));
    expect(list).not.toContain(MAIN_OWN_RECORDS_LABEL.replace("'",'&#39;'));
    expect(list).toContain('<span dir="auto">Mountain Road</span>');
    expect(list).toContain('<span dir="auto">Mountain Road · Location A</span>');
  });
  it('draws thin column lines only when asked (look only)',async()=>{
    expect(await html()).toContain('<body class="col-lines">');
    expect(await html({columnLines:false})).toContain('<body>');
  });
  it('does not group a single project\'s Project Totals PDF (a sub-project keeps its PDF)',async()=>{
    const {totals}=await fixture();
    const data=await totals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:'loc_a'});
    const pdf=buildTotalsHtml({companyName:'DROMEX',logo:null,title:'Project Totals',scope:'project',filters:[],generatedAt:'2026-12-20T10:00:00',includePrices:false,data});
    expect(pdf).not.toContain('<tr class="loc-row');expect(pdf).not.toContain('<tr class="proj-total"');
  });
});

describe('Customer Deliveries PDF',()=>{
  it('prints no "Used: Not recorded" figure (DEC-593 (6)); it was printed before',async()=>{
    const {totals}=await fixture();
    const filters=customerDeliveryFilters('customer',emptyCustomerDeliveryScope());
    const data=await totals.getCompanyTotals(filters),records=await totals.listRecords(filters,5000);
    const base={companyName:'DROMEX',logo:null,title:'Customer Deliveries',scope:'company' as const,filters:[],generatedAt:'2026-12-20T10:00:00',includePrices:false,showProject:true,data,records,issuedTo:'Road Co'};
    const before=buildTotalsHtml(base);
    expect(before).toContain('<div class="figure-cell used"><span class="figure-label">Used</span><b><span class="missing">Not recorded</span></b></div>');
    const after=noWbr(buildTotalsHtml({...base,columnLines:true,hideUsed:true}));
    expect(after).not.toContain('figure-cell used');
    expect(after).not.toContain('>Used<');
    // Grouped like Company Totals: Mountain Road's locations, then its Total (company loads only: 7 + 10 + 2.5 + 4 t).
    expect(after).toContain('<td>Total · <span dir="auto">Mountain Road</span></td><td>t</td><td class="num">23.5 t</td><td class="num">4 records</td>');
    expect(after).toContain('<body class="col-lines">');
  });
});

describe('Company Load Totals',()=>{
  it('groups the projects under their main project, the main project\'s row being the sum of its lines',async()=>{
    const {totals}=await fixture();
    const tree=buildCompanyLoadTree(await totals.getCompanyLoadTotals(emptyCompanyTotalsFilters()),'item');
    const sandGroup=tree.find(group=>group.label==='Sand')!;
    const entries=groupByMainProject(sandGroup.projects);
    expect(entries.map(entry=>entry.label)).toEqual(['Coastal Road','Mountain Road','Mountain Road · Location C (removed)']);
    const main=entries[1]!;
    if(main.kind!=='main')throw new Error('expected a main project');
    expect(main.lines.map(line=>[line.label,line.node.loadCount,line.node.cancelledCount])).toEqual([['Location A',2,1],['Location B',1,0],[MAIN_OWN_RECORDS_LABEL,1,0]]);
    expect(sumLoadProjects(main.lines.map(line=>line.node))).toEqual({loadCount:4,units:[{unitKey:'unit_ton',unitSymbol:'t',quantity:23.5,loadCount:4}],cancelledCount:1});
    // Every load once: the lines add up to the group.
    const nodes=entries.flatMap(entry=>entry.kind==='single'?[entry.node]:entry.lines.map(line=>line.node));
    expect(sumLoadProjects(nodes)).toMatchObject({loadCount:sandGroup.loadCount,units:sandGroup.units,cancelledCount:sandGroup.cancelledCount});
  });

  it('splits a number series by item, so different items are never added (DEC-593 (5))',async()=>{
    const {totals}=await fixture();
    const [legacy]=buildCompanyLoadTree(await totals.getCompanyLoadTotals(emptyCompanyTotalsFilters()),'series');
    expect(legacy!.items!.map(item=>[item.label,item.loadCount,item.units.map(unit=>`${unit.quantity} ${unit.unitSymbol}`)])).toEqual([['Concrete',1,['5 m³']],['Sand',6,['192.5 t']]]);
    expect(legacy!.items!.reduce((sum,item)=>sum+item.loadCount,0)).toBe(legacy!.loadCount);
    expect(buildCompanyLoadTree(await totals.getCompanyLoadTotals(emptyCompanyTotalsFilters()),'item').every(group=>group.items===undefined)).toBe(true);
  });

  it('prints the grouped projects table with column lines, a table per item by series, and never a cancelled load',async()=>{
    const {totals}=await fixture();
    const rows=await totals.getCompanyLoadTotals(emptyCompanyTotalsFilters());
    const loads=await totals.listCompanyLoads(emptyCompanyTotalsFilters(),'active',5000);
    const byItem=noWbr(buildCompanyLoadTotalsHtml({companyName:'DROMEX',logo:null,generatedAt:'2026-12-20T10:00:00',filters:[],groupBy:'item',groups:buildCompanyLoadTree(rows.filter(row=>row.status==='Active'),'item'),loads}));
    expect(byItem).toContain('<tr class="group-row"><td colspan="3"><span dir="auto">Mountain Road</span></td></tr><tr class="ind"><td><span dir="auto">Location A</span></td><td class="num nowrap">2 loads</td><td class="num nowrap">12.5 t</td></tr>');
    expect(byItem).toContain(`<tr class="ind own"><td><span dir="auto">${MAIN_OWN_RECORDS_LABEL.replace("'",'&#39;')}</span></td>`);
    expect(byItem).toContain('<tr class="proj-total"><td>Total · <span dir="auto">Mountain Road</span></td><td class="num nowrap">4 loads</td><td class="num nowrap">23.5 t</td></tr>');
    expect(byItem).toContain('<tr><td><span dir="auto">Mountain Road · Location C (removed)</span></td><td class="num nowrap">1 load</td><td class="num nowrap">70 t</td></tr>');
    expect(byItem).toContain('<table class="projects lines">');expect(byItem).toContain('<table class="loads lines">');
    expect(byItem).not.toContain('40 t');
    const bySeries=noWbr(buildCompanyLoadTotalsHtml({companyName:'DROMEX',logo:null,generatedAt:'2026-12-20T10:00:00',filters:[],groupBy:'series',groups:buildCompanyLoadTree(rows.filter(row=>row.status==='Active'),'series'),loads}));
    expect(bySeries).toContain('<tr class="caption"><th colspan="3"><span dir="auto">Concrete</span> · 1 load</th></tr>');
    expect(bySeries).toContain('<tr class="caption"><th colspan="3"><span dir="auto">Sand</span> · 6 loads</th></tr>');
    expect(bySeries).toContain('<span dir="auto">Concrete</span> 5 m³<br/><span dir="auto">Sand</span> 192.5 t');
  });
});

describe('D8 review fixes',()=>{
  it('2: one location or only the own records is a single line under its full name, never a main project with a Total',async()=>{
    const {totals}=await fixture();
    const pdfOf=(data:CompanyTotalsData)=>noWbr(buildTotalsHtml({companyName:'DROMEX',logo:null,title:'Company Totals',scope:'company',filters:[],generatedAt:'2026-12-20T10:00:00',includePrices:false,data}));
    for(const [key,label] of [['loc_a','Mountain Road · Location A'],['road',`Mountain Road · ${MAIN_OWN_RECORDS_LABEL}`]] as const){
      const data=await totals.getCompanyTotals({...emptyCompanyTotalsFilters(),projectKey:key});
      for(const material of buildMaterialTree(data)){
        const entries=groupByMainProject(material.projects);
        expect(entries.map(entry=>[entry.kind,entry.label])).toEqual([['single',label]]);
      }
      const pdf=pdfOf(data);
      expect(pdf).not.toContain('<tr class="proj-total"');expect(pdf).not.toContain('<tr class="loc-row');
      expect(pdf).not.toContain('Total · <span dir="auto">Mountain Road</span>');
      expect(pdf).toContain(`<tr class="group-row"><td colspan="4"><span dir="auto">${label.replace("'",'&#39;')}</span></td></tr>`);
    }
    // Without a filter, a material delivered to one location only (Concrete) is a single line too.
    const concrete=buildMaterialTree(await totals.getCompanyTotals(emptyCompanyTotalsFilters())).find(material=>material.itemName==='Concrete')!;
    expect(groupByMainProject(concrete.projects).map(entry=>[entry.kind,entry.label])).toEqual([['single','Mountain Road · Location A']]);
    // Company Load Totals: the same rule.
    const loads=buildCompanyLoadTree(await totals.getCompanyLoadTotals({...emptyCompanyTotalsFilters(),projectKey:'loc_b'}),'item');
    expect(loads.flatMap(group=>groupByMainProject(group.projects).map(entry=>[entry.kind,entry.label]))).toEqual([['single','Mountain Road · Location B']]);
  });

  it('3: the own records opened on their own are named "<Main> · Main project\'s own records"',async()=>{
    const {totals}=await fixture();
    const sandMain=groupByMainProject(sand(buildMaterialTree(await totals.getCompanyTotals(emptyCompanyTotalsFilters()))).projects).find(entry=>entry.kind==='main')!;
    if(sandMain.kind!=='main')throw new Error('expected a main project');
    expect(sandMain.lines.map(line=>lineName(sandMain.label,line))).toEqual(['Mountain Road · Location A','Mountain Road · Location B',`Mountain Road · ${MAIN_OWN_RECORDS_LABEL}`]);
    expect(ownRecordsName('Mountain Road')).toBe(`Mountain Road · ${MAIN_OWN_RECORDS_LABEL}`);
    for(const screen of ['src/ui/components/totals/TotalsExplorer.tsx','src/ui/components/customers/CustomerDeliveries.tsx','src/ui/screens/CompanyLoadTotalsScreen.tsx'])
      expect(source(screen)).toContain('lineName(entry.label,line)');
  });

  it('4: the Company Load Totals PDF has no group, item table or project row with 0 loads',async()=>{
    const {totals}=await fixture();
    const rows=await totals.getCompanyLoadTotals(emptyCompanyTotalsFilters());
    const ghost=(itemKey:string,itemName:string,projectKey:string,projectName:string)=>({...rows[0]!,itemKey,itemName,projectKey,projectName,status:'Cancelled' as const,quantity:33,loadCount:1,place:undefined});
    const all=[...rows,ghost('id:gravel','Gravel','ghost_a','Ghost Yard'),ghost('id:sand','Sand','ghost_b','Phantom Site')];
    const loads=await totals.listCompanyLoads(emptyCompanyTotalsFilters(),'active',5000);
    for(const groupBy of ['item','series'] as const){
      const html=noWbr(buildCompanyLoadTotalsHtml({companyName:'DROMEX',logo:null,generatedAt:'2026-12-20T10:00:00',filters:[],groupBy,groups:buildCompanyLoadTree(all,groupBy),loads}));
      for(const text of ['Ghost Yard','Phantom Site','0 loads','Gravel','33 t'])expect(html).not.toContain(text);
      expect(html).toContain('Total · <span dir="auto">Mountain Road</span>');
    }
  });
});

describe('screens (approved mockup output/step-d-d8-mockups.html)',()=>{
  const parts=source('src/ui/components/totals/TotalsParts.tsx');
  const explorer=source('src/ui/components/totals/TotalsExplorer.tsx');
  const loadTotals=source('src/ui/screens/CompanyLoadTotalsScreen.tsx');
  const customer=source('src/ui/components/customers/CustomerDeliveries.tsx');
  it('shows a main project card that is not tappable, tagged Main project, with tappable location rows inside',()=>{
    const card=parts.slice(parts.indexOf('export function MainProjectCard'),parts.indexOf('/** A row for a recorded-use'));
    expect(card).toContain('Main project');
    expect(card).not.toContain('Pressable');expect(card).not.toContain('onPress');
    for(const screen of [explorer,customer]){expect(screen).toContain('groupByMainProject(material.projects)');expect(screen).toContain('<MainProjectCard');}
    expect(explorer).toContain('title="By project" note="Only projects with records for this material appear."');
  });
  it('lists Company Load Totals grouped, the main project row not tappable, and a series split by item',()=>{
    const ledger=loadTotals.slice(loadTotals.indexOf('function ProjectLedger'));
    expect(ledger).toContain('groupByMainProject(group.projects)');
    expect(ledger).toContain("<View key={`main:${entry.key}`}");
    expect(loadTotals).toContain('currentGroup.items');
    expect(loadTotals).toContain('itemKey:item.key');
  });
  it('exports the Customer Deliveries PDF without Used and with column lines',()=>{
    expect(customer).toContain('columnLines:true,hideUsed:true');
    expect(explorer).toContain('columnLines:summaryScope');
  });
});
