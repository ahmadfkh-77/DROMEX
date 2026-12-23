import {readFileSync} from 'node:fs';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';

import {projectFamily,projectScopeSql} from '../src/data/repositories/projectPlace';
import {SqliteCompanyHeaderRepository} from '../src/data/repositories/SqliteCompanyHeaderRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {exportableLoads,loadHistoryFileName,loadHistoryHeaderProjectId,loadHistoryRows,loadHistorySummary,loadHistoryUnitTotals,loadHistoryWhole} from '../src/domain/loadHistoryPdf';
import {emptyLoadDraft,type ConfirmedLoad,type LoadDraft} from '../src/domain/loads';
import {ALL_LOCATIONS_LABEL,inLoadRecordsScope,loadLocationChip,loadRecordsCountLine,locationFilterOptions} from '../src/domain/projectLoadRecords';
import {familyFromProjects,MAIN_OWN_RECORDS_LABEL,type ProjectFamily} from '../src/domain/projectPlace';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {buildLoadHistoryHtml} from '../src/services/loadHistoryTemplate';
import {recordsDatabase} from './support/recordFixtures';
import type {SqliteTestDatabase} from './support/sqliteTestDatabase';

/** Step D, phase D3 (answer 3). Project Load Records and the Load History PDF opened from a main project with sub-projects. */
const databases:SqliteTestDatabase[]=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-14T10:00:00'));});
afterEach(()=>{vi.useRealTimers();for(const database of databases.splice(0))database.close();});

const DAY='2026-12-14';
const GENERATED='2026-12-14T10:00:00';
const NO_FILTERS={fromDate:'',toDate:'',customer:'',item:''};

/** Mountain Road ('road') with own loads, sub-projects B and A (A sorts first), an archived C, and Coastal Road ('other'). */
async function fixture(){
  const {db}=await recordsDatabase(databases);
  db.raw.exec("INSERT OR REPLACE INTO company_settings (id,company_name,updated_at) VALUES ('company','DROMEX','2026-09-01')");
  const d=db as never;
  const loads=new SqliteLoadRepository(d),quarry=new SqliteQuarryRepository(d),headers=new SqliteCompanyHeaderRepository(d);
  const load=(projectId:string,extra:Partial<LoadDraft>={})=>loads.confirmLoad({...emptyLoadDraft,vat:{mode:'none',ratePercent:''},recordDate:DAY,customerId:'customer',projectId,itemId:'asphalt',driverId:'driver',driverName:'Omar',truckId:'truck',truckPlate:'B123',quantityMethod:'direct',directQuantity:'10',directUnitId:'unit_ton',...extra});
  const sand:Partial<LoadDraft>={itemId:'sand',directQuantity:'6',directUnitId:'unit_m3'};
  await load('road',{directQuantity:'7'});await load('road',sand);
  await load('other',{directQuantity:'99'});
  const b=(await loads.createSubProject('road',{name:'Location B',location:'South side',startDate:'2026-09-01'})).id;
  const a=(await loads.createSubProject('road',{name:'Location A',location:'North side',startDate:'2026-09-01'})).id;
  const c=(await loads.createSubProject('road',{name:'Location C',location:'East side',startDate:'2026-09-01'})).id;
  await load(a,{directQuantity:'10'});await load(a,{directQuantity:'2.5'});await load(a,sand);
  const cancelled=await load(a,{directQuantity:'40'});
  await loads.cancelLoad(cancelled.id,'Duplicate ticket');
  await load(b,{directQuantity:'4'});
  await load(c,{directQuantity:'70'});
  const supplier=await quarry.confirmPurchase({...emptyQuarryPurchaseDraft,recordDate:DAY,supplierId:'sup_a',destinationType:'project',projectId:a,itemId:'sand',unitId:'unit_m3',quantityCubicMetres:'12',deliveryMethod:'supplier',supplierTruckPlate:'T-1'});
  db.raw.prepare('UPDATE projects SET is_archived=1 WHERE id=?').run(c);
  const family=familyFromProjects(await loads.listProjects(),'road')!;
  return {db,a,b,c,loads,headers,family,cancelled,supplier,all:await loads.listLoads()};
}

/** What Project Load Records lists for the family (status "All"), as the screen filters it. */
const scoped=(all:ConfirmedLoad[],family:ProjectFamily,locationId='')=>all.filter(load=>inLoadRecordsScope(load,family,locationId));

describe('Project Load Records opened from a main project with sub-projects',()=>{
  it('builds the same family on the screen as the repository helper (archived sub-projects left out)',async()=>{
    const {db,a,b,family,loads}=await fixture();
    expect(family).toEqual(await projectFamily(db as never,'road'));
    expect(family).toEqual({main:{id:'road',name:'Mountain Road'},locations:[{id:a,name:'Location A'},{id:b,name:'Location B'}],isWhole:true});
    // A sub-project and a project without sub-projects have no whole view: their list stays as it was.
    expect(familyFromProjects(await loads.listProjects(),a)).toMatchObject({main:{id:a,name:'Mountain Road · Location A'},isWhole:false});
    expect(familyFromProjects(await loads.listProjects(),'other')).toMatchObject({isWhole:false,locations:[]});
    expect(locationFilterOptions(familyFromProjects(await loads.listProjects(),'other'))).toEqual([]);
  });

  it('lists every company load of the family by default, matched by project id, never by name',async()=>{
    const {db,a,b,c,family,all}=await fixture();
    const listed=scoped(all,family);
    const expected=all.filter(load=>['road',a,b].includes(load.projectId??''));
    expect(listed.map(load=>load.id).sort()).toEqual(expected.map(load=>load.id).sort());
    expect(listed).toHaveLength(7); // 2 own + 4 in A (one cancelled, still listed on screen) + 1 in B; none of C or Coastal Road
    expect(listed.some(load=>load.projectId===c||load.projectId==='other')).toBe(false);
    // The same set as the R1 SQL condition over the loads table.
    const condition=projectScopeSql('project_id','road','family');
    const sqlIds=db.raw.prepare(`SELECT id FROM loads WHERE is_archived=0 AND ${condition.sql}`).all(...condition.params).map(row=>(row as {id:string}).id).sort();
    expect(listed.map(load=>load.id).sort()).toEqual(sqlIds);
    // A renamed main project does not lose its loads: names are not used to match.
    db.raw.prepare("UPDATE projects SET name='Renamed Road' WHERE id='road'").run();
    expect(scoped(all,family)).toHaveLength(7);
    expect(loadRecordsCountLine(listed.length,family,'')).toBe("7 company loads · all locations");
  });

  it('filters by location and labels own loads "Main project\'s own records", always last',async()=>{
    const {a,b,family,all}=await fixture();
    expect(locationFilterOptions(family)).toEqual([{id:'',label:ALL_LOCATIONS_LABEL},{id:a,label:'Location A'},{id:b,label:'Location B'},{id:'road',label:MAIN_OWN_RECORDS_LABEL}]);
    expect(scoped(all,family,a).every(load=>load.projectId===a)).toBe(true);
    expect(scoped(all,family,a)).toHaveLength(4);
    expect(scoped(all,family,b)).toHaveLength(1);
    expect(scoped(all,family,'road').map(load=>load.projectId)).toEqual(['road','road']);
    expect(loadRecordsCountLine(1,family,b)).toBe('1 company load · Location B');
    expect(loadRecordsCountLine(2,family,'road')).toBe(`2 company loads · ${MAIN_OWN_RECORDS_LABEL}`);
    const own=all.find(load=>load.projectId==='road')!,inA=all.find(load=>load.projectId===a)!,inB=all.find(load=>load.projectId===b)!;
    expect(loadLocationChip(own,family)).toEqual({label:MAIN_OWN_RECORDS_LABEL,index:-1});
    expect(loadLocationChip(inA,family)).toEqual({label:'Location A',index:0});
    expect(loadLocationChip(inB,family)).toEqual({label:'Location B',index:1});
    expect(loadLocationChip(own,null)).toBeNull();
  });
});

describe('the Load History PDF of a whole project',()=>{
  it('still lists company Active loads only: no supplier load and no cancelled load',async()=>{
    const {family,all,cancelled,supplier}=await fixture();
    const exportable=exportableLoads(scoped(all,family));
    const rows=loadHistoryRows(exportable,'DROMEX',family);
    expect(rows).toHaveLength(6);
    expect(rows.some(row=>row.transaction===cancelled.transactionNumber)).toBe(false);
    const html=buildLoadHistoryHtml({companyName:'DROMEX',logo:null,contactLine:null,generatedAt:GENERATED,summary:loadHistorySummary(NO_FILTERS,rows.length),rows,totals:loadHistoryUnitTotals(exportable),whole:loadHistoryWhole(exportable,family)});
    expect(html).not.toContain(cancelled.transactionNumber);
    expect(html).not.toContain(supplier.purchaseNumber);
    expect(html).not.toContain('Alpha Quarry');
    expect(html).toContain('Active loads');
  });

  it('gives every row its Location, with the Location column after Load No., and the header names the locations',async()=>{
    const {a,b,family,all}=await fixture();
    const exportable=exportableLoads(scoped(all,family));
    const rows=loadHistoryRows(exportable,'DROMEX',family);
    const byProject=new Map(exportable.map(load=>[load.transactionNumber,load.projectId]));
    for(const row of rows)expect(row.location).toBe({road:MAIN_OWN_RECORDS_LABEL,[a]:'Location A',[b]:'Location B'}[byProject.get(row.transaction)!]);
    const whole=loadHistoryWhole(exportable,family)!;
    expect(whole).toMatchObject({title:'Mountain Road · Locations: Location A, Location B',location:ALL_LOCATIONS_LABEL,filtered:false});
    const html=buildLoadHistoryHtml({companyName:'DROMEX',logo:null,contactLine:null,generatedAt:GENERATED,summary:loadHistorySummary(NO_FILTERS,rows.length),rows,totals:loadHistoryUnitTotals(exportable),whole});
    const heads=[...html.matchAll(/<th(?: class="num")?>([^<]+)<\/th>/g)].map(match=>match[1]);
    expect(heads.slice(0,10)).toEqual(['Date, time','Load No.','Location','Item','Supplier','Customer','Driver','Truck plate','Quantity','Status']);
    expect(html).toContain('<div class="proj"><span dir="auto">Mountain Road · Locations: Location A, Location B</span></div>');
    expect(html).toContain('Totals per unit');
    expect(html).toContain('COMBINED TOTAL');
    // Approved mockup, page 4: the Project tile in the summary strip, then Location, and the bar's count line.
    expect(html).toContain('<div class="tile"><span class="figure-label">Project</span><b><span dir="auto">Mountain Road (whole project)</span></b></div><div class="tile"><span class="figure-label">Location</span><b><span dir="auto">All locations</span></b></div><div class="tile"><span class="figure-label">Period</span>');
    expect(html).toContain('<span class="block-figures">6 company loads · all locations</span>');
    const dated=buildLoadHistoryHtml({companyName:'DROMEX',logo:null,contactLine:null,generatedAt:GENERATED,summary:loadHistorySummary({...NO_FILTERS,fromDate:'2026-12-01',toDate:'2026-12-14'},rows.length),rows,totals:loadHistoryUnitTotals(exportable),whole});
    expect(dated).toContain('<span class="block-figures">6 company loads in the period · all locations</span>');
    // Names are escaped.
    const escaped=buildLoadHistoryHtml({companyName:'DROMEX',logo:null,contactLine:null,generatedAt:GENERATED,summary:loadHistorySummary(NO_FILTERS,rows.length),rows,totals:[],whole:{...whole,projectName:'A & <B>',title:'A & <B> · Locations: <x>'}});
    expect(escaped).toContain('A &amp; &lt;B&gt; (whole project)');expect(escaped).not.toContain('<B>');
    // The list's colgroup has one width per column, 100% in all.
    const widths=[...html.match(/<table class="loads grid"><colgroup>(.*?)<\/colgroup>/)![1]!.matchAll(/width:([\d.]+)%/g)].map(match=>Number(match[1]));
    expect(widths).toHaveLength(10);expect(widths.reduce((sum,value)=>sum+value,0)).toBeCloseTo(100,6);
  });

  it('totals each unit per location, own records last, and the combined per unit is the sum of the locations',async()=>{
    const {family,all}=await fixture();
    const exportable=exportableLoads(scoped(all,family));
    const whole=loadHistoryWhole(exportable,family)!;
    expect(whole.sections.map(section=>section.label)).toEqual(['Location A','Location B',MAIN_OWN_RECORDS_LABEL]);
    const units=new Set(whole.combined.map(total=>total.unitSymbol));
    expect(units.size).toBe(2); // tonnes and cubic metres are never added together
    for(const unit of units){
      const sum=whole.sections.flatMap(section=>section.totals).filter(total=>total.unitSymbol===unit);
      const combined=whole.combined.find(total=>total.unitSymbol===unit)!;
      expect(combined.quantity).toBeCloseTo(sum.reduce((value,total)=>value+total.quantity,0),6);
      expect(combined.loadCount).toBe(sum.reduce((value,total)=>value+total.loadCount,0));
    }
    // The combined block equals the list's own per-unit totals, and Location A's tonnes leave the cancelled 40 t out.
    expect(whole.combined).toEqual(loadHistoryUnitTotals(exportable));
    const tonnes=whole.combined.find(total=>total.loadCount===4)!;
    expect(whole.sections[0]!.totals.find(total=>total.unitSymbol===tonnes.unitSymbol)).toEqual({unitSymbol:tonnes.unitSymbol,quantity:12.5,loadCount:2});
  });

  it('with one location chosen drops the Location column and titles the list "Loads · <location>"',async()=>{
    const {a,family,all}=await fixture();
    const exportable=exportableLoads(scoped(all,family,a));
    const whole=loadHistoryWhole(exportable,family,a)!;
    expect(whole).toMatchObject({location:'Location A',filtered:true,sections:[],combined:[]});
    const rows=loadHistoryRows(exportable,'DROMEX',null);
    const html=buildLoadHistoryHtml({companyName:'DROMEX',logo:null,contactLine:null,generatedAt:GENERATED,summary:loadHistorySummary(NO_FILTERS,rows.length),rows,totals:loadHistoryUnitTotals(exportable),whole});
    expect(html).toContain('<span class="block-name"><span dir="auto">Loads · Location A</span></span>');
    expect(html).not.toContain('<th>Location</th>');
    expect(html).not.toContain('COMBINED TOTAL');
    expect(html).toContain('Total · 2 loads');
    expect(html).toContain('<span class="block-figures">3 loads</span>');
    expect(html).toContain('<span class="figure-label">Project</span><b><span dir="auto">Mountain Road (whole project)</span></b>');
    expect(html).toContain('<span class="figure-label">Location</span><b><span dir="auto">Location A</span></b>');
  });

  it('puts the project in the file name, and a single project keeps today\'s name',async()=>{
    const {a,family,all}=await fixture();
    const exportable=exportableLoads(scoped(all,family));
    expect(loadHistoryFileName(NO_FILTERS,GENERATED,loadHistoryWhole(exportable,family)!.fileProject)).toBe('Load-History-Mountain-Road-2026-12-14.pdf');
    expect(loadHistoryFileName({fromDate:'2026-12-01',toDate:''},GENERATED,loadHistoryWhole(exportable,family,a)!.fileProject)).toBe('Load-History-Mountain-Road-Location-A-2026-12-01_to_today.pdf');
    expect(loadHistoryFileName(NO_FILTERS,GENERATED,null)).toBe('Load-History-2026-12-14.pdf');
  });

  it('resolves the Header company default to the main project',async()=>{
    const {a,family,all,headers}=await fixture();
    const exportable=exportableLoads(scoped(all,family));
    expect(new Set(exportable.map(load=>load.projectId)).size).toBe(3);
    expect(loadHistoryHeaderProjectId(exportable,family)).toBe('road');
    expect(loadHistoryHeaderProjectId(exportableLoads(scoped(all,family,a)),family)).toBe('road');
    await headers.setProjectHeaderDefault('road','plant');
    expect(await headers.getProjectHeaderDefault(loadHistoryHeaderProjectId(exportable,family)!)).toBe('plant');
    // Without a whole view the rule is as before: one project in the list, or none.
    expect(loadHistoryHeaderProjectId(exportableLoads(scoped(all,family,a)),null)).toBe(a);
    expect(loadHistoryHeaderProjectId(exportable,null)).toBeNull();
  });

  it('leaves a project without sub-projects exactly as before',async()=>{
    const {all,loads}=await fixture();
    const single=familyFromProjects(await loads.listProjects(),'other');
    const exportable=exportableLoads(all.filter(load=>load.projectId==='other'));
    expect(loadHistoryWhole(exportable,single)).toBeNull();
    const rows=loadHistoryRows(exportable,'DROMEX',single);
    expect(rows).toEqual(loadHistoryRows(exportable,'DROMEX'));
    expect('location' in rows[0]!).toBe(false);
    const input={companyName:'DROMEX',logo:null,contactLine:null,generatedAt:GENERATED,summary:loadHistorySummary(NO_FILTERS,rows.length),rows,totals:loadHistoryUnitTotals(exportable)};
    const html=buildLoadHistoryHtml(input);
    expect(buildLoadHistoryHtml(input)).toBe(html); // deterministic
    expect(buildLoadHistoryHtml({...input,whole:loadHistoryWhole(exportable,single)})).toBe(html);
    // Nothing of the whole view reaches a single project's PDF: no project line or its CSS, no Location tile or column,
    // no per-location totals block, the list titled as before.
    for(const text of ['.proj{','class="proj"','<th>Location</th>','>Location<','Totals per unit','COMBINED TOTAL','company load','in the period','(whole project)','>Project<','<span class="block-figures">','load-history-location-totals'])expect(html).not.toContain(text);
    expect(html).toContain('<tr class="bar-row"><th colspan="9"><div class="block-bar"><span class="block-index">1</span><span class="block-name">All loads, newest first</span></div></th></tr>');
    // The style block ends exactly as the committed (pre-D3) template's did.
    const style=html.slice(html.indexOf('<style>'),html.indexOf('</style>')+'</style>'.length);
    expect(style.endsWith(`    .grid{table-layout:fixed}
    .ln{font-weight:700;color:#173F67}.legacy{color:#52606D;font-style:italic}
    .empty{margin:0;padding:3mm 3.5mm;color:#6B7681;font-style:italic}
  </style>`)).toBe(true);
    // The whole view does add its project-line CSS.
    expect(buildLoadHistoryHtml({...input,whole:{title:'X · Locations: A',location:'All locations',filtered:false,sections:[],combined:[],fileProject:'X',projectName:'X'}})).toContain('.proj{');
  });

  it('prints a combined total that equals the printed location totals added up (rounded per location first)',async()=>{
    const {a,b,family,all}=await fixture();
    const pick=(projectId:string)=>({...all.find(load=>load.projectId===projectId&&load.status!=='Cancelled'&&load.outputUnitSymbol===all.find(value=>value.projectId==='road')!.outputUnitSymbol)!,billedQuantity:0.0004});
    const tiny=[pick(a),pick(b),pick('road')];
    const whole=loadHistoryWhole(tiny,family)!;
    expect(whole.sections.map(section=>section.totals[0]!.quantity)).toEqual([0,0,0]);
    // Rounded from the unrounded sum (0.0012) this would print 0.001; the printed lines add up to 0.
    expect(whole.combined).toEqual([{unitSymbol:tiny[0]!.outputUnitSymbol,quantity:0,loadCount:3}]);
    const sumOfPrinted=whole.sections.reduce((value,section)=>value+section.totals[0]!.quantity,0);
    expect(whole.combined[0]!.quantity).toBe(Math.round(sumOfPrinted*1000)/1000);
  });
});

describe('screen wiring (static: no React Native renderer in the test stack)',()=>{
  const app=readFileSync('src/ui/DromexApp.tsx','utf8');
  const screen=readFileSync('src/ui/screens/LoadHistoryScreen.tsx','utf8');
  const exporter=readFileSync('src/ui/components/LoadHistoryExport.tsx','utf8');
  it('passes the family of a main project to Project Load Records and keeps the project id match',()=>{
    expect(app).toMatch(/<LoadHistoryScreen [^\n]*initialProjectFamily=\{loadFamily\?\.isWhole\?loadFamily:null\}/);
    expect(app).toContain('familyFromProjects(projectList,searchTarget.projectId)');
    expect(app).toMatch(/<LoadHistoryScreen [^\n]*initialProjectId=\{projectName\?searchTarget\?\.projectId\?\?'':''\}/);
    expect(screen).toContain('if(family){if(!inLoadRecordsScope(load,family))return false;}else if(projectFilter&&(projectIdFilter?load.projectId!==projectIdFilter:');
    // DEC-600: the location is applied in a second step; opened from a project it is still the one-choice filter.
    expect(screen).toContain('pickedWhole?inLocationsScope(load,family,locationIds):inLoadRecordsScope(load,family,locationFilter)');
  });
  it('shows a wrapping location chip on each row and a Location filter, and hands both to the export',()=>{
    expect(screen).toContain('<LocationChip label={chip.label} index={chip.index}/>');
    expect(screen).toContain('locationFilterOptions(family)');
    expect(screen).toMatch(/locationChoices:\{flexDirection:'row',flexWrap:'wrap'/);
    expect(screen).toContain('family={family} locationId={exportLocationId}');
    expect(screen).toContain('return ids.length===1?ids[0]!:\'\';})():locationFilter;');
    expect(exporter).toContain('loadHistoryHeaderProjectId(exportable,family)');
    expect(exporter).toContain('loadHistoryFileName(filters,generatedAt,whole?.fileProject)');
  });
});
