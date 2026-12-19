import {createHash} from 'node:crypto';
import {strFromU8,unzipSync} from 'fflate';
import {afterEach,describe,expect,it} from 'vitest';

import {SqliteContractQuantitiesRepository} from '../src/data/repositories/SqliteContractQuantitiesRepository';
import {SqliteLoadRepository} from '../src/data/repositories/SqliteLoadRepository';
import {SqliteQuarryRepository} from '../src/data/repositories/SqliteQuarryRepository';
import {SqliteWholeTargetRepository} from '../src/data/repositories/SqliteWholeTargetRepository';
import {emptyQuarryPurchaseDraft} from '../src/domain/quarry';
import {MAIN_OWN_RECORDS_LABEL} from '../src/domain/projectPlace';
import {computeWholeTarget,type WholeTarget} from '../src/domain/wholeTargets';
import type {ContractRowView} from '../src/data/repositories/ContractQuantitiesRepository';
import {buildContractReport} from '../src/domain/contractReport';
import {computeContractUsage,summarizeContractProject,type ContractItem,type ContractLoad} from '../src/domain/contractQuantities';
import {buildContractReportHtml} from '../src/services/contractReportTemplate';
import {buildContractWorkbook,contractWorkbookSheets} from '../src/services/contractWorkbook';
import {SEED_TIME,SqliteTestDatabase,migratedDatabaseWithProject} from './support/sqliteTestDatabase';

const item=(over:Partial<ContractItem>):ContractItem=>({id:'i',projectId:'p',name:'Item',unitId:'u_m3',unitSymbol:'m³',quantity:100,unitPriceUsd:null,materialIds:['m'],status:'in_progress',completedOn:null,cancelledAt:null,...over});
const load=(itemId:string,quantity:number,over:Partial<ContractLoad>={}):ContractLoad=>({id:`${itemId}-${quantity}`,source:'company',reference:`L-${quantity}`,materialId:'m',unitId:'u_m3',unitSymbol:'m³',quantity,date:'2026-10-14',status:'Active',contractItemId:itemId,...over});
function row(value:ContractItem,loads:ContractLoad[]):ContractRowView{
  return{item:value,usage:computeContractUsage(value,loads,[]),materials:[{id:'m',name:`${value.name} material`,unitId:value.unitId,unitSymbol:value.unitSymbol}]};
}
const AT='2026-10-23T10:00:00.000Z';
const header={companyName:'DROMEX "Asphalt" Co.',logo:null,contactLine:'Jbaa'};
/** The "As of" line prints local time, so it is masked before hashing. */
const sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
/** The zip's own entry times change every second, so the workbook is hashed by its files. */
const bookHash=(bytes:Uint8Array)=>sha(Object.entries(unzipSync(bytes)).map(([name,data])=>`${name}:${strFromU8(data)}`).join('\n'));
const htmlHash=(html:string)=>sha(html.replace(/As of [^·]+·/,'As of X ·'));

function single(prices:boolean){
  const rows=[
    row(item({id:'base',name:'Base "course"',quantity:500,unitPriceUsd:18}),[load('base',455),load('base',22,{id:'odd',unitId:'u_t',unitSymbol:'t'})]),
    row(item({id:'sub',name:'Sub-base',quantity:200,unitPriceUsd:12,status:'complete',completedOn:'2026-10-18'}),[load('sub',160)]),
  ];
  return buildContractReport(rows,summarizeContractProject(rows),{name:'Ain Qana',customerName:'Hashem',location:'Jbaa'},{includePrices:prices,generatedAt:AT});
}

describe('a project without sub-projects exports byte-identical to before D5',()=>{
  it('PDF and Excel',()=>{
    const seen=[false,true].flatMap(prices=>[htmlHash(buildContractReportHtml(single(prices),header)),bookHash(buildContractWorkbook(single(prices),{name:header.companyName}))]);
    // Taken from the code at d10d264, before D5: without prices (PDF, Excel), then with prices (PDF, Excel).
    expect(seen).toEqual([
      '73105534f275b9890629143fc222b6d6ce7af89a999fe8f7336dc69ed82b58e6','22e1ce6a59872a3f79aae0d77de9b29effce981d7ae7f587dba81c5423b576ab',
      'fa743183861e9dea845d716ec8efd0e7957c3afe7d73d76c23257c9bffe76169','47be29059c85a964b38289e88d97c814f1116d3c0749b48c37e6fafdcf6cdf44',
    ]);
    // A sub-project, or a project whose view has no sub-projects, takes the same path.
    const rows=[row(item({id:'x'}),[load('x',5)])],summary=summarizeContractProject(rows),who={name:'P',customerName:'C',location:'L'};
    const none={hasSubProjects:false,sum:[],set:[],cancelled:[],subProjects:[],notGrouped:[]};
    expect(buildContractReport(rows,summary,who,{includePrices:true,generatedAt:AT,whole:none})).toEqual(buildContractReport(rows,summary,who,{includePrices:true,generatedAt:AT}));
  });
});

const databases:SqliteTestDatabase[]=[];
afterEach(()=>{for(const database of databases.splice(0))database.close();});

/** Made-up data: main own target, a set total (A linked, B linked under another name), an add-up total, and unlinked targets. */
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
  const view=await wholes.getWholeView('road'),mine=await contracts.listProject('road');
  const report=(prices:boolean)=>buildContractReport(mine.rows,mine.summary,{name:'Sample "Towers"',customerName:'Cust',location:'Here'},{includePrices:prices,generatedAt:AT,whole:view});
  return{report,view,mine,wholes,contracts};
}

describe('a main project with sub-projects (DEC-591 D5)',()=>{
  it("leaves an archived location out of the screen figures, so screen and export match",async()=>{
    const {view}=await family();
    const card=view.set[0]!;
    expect(card.figures.members.map(member=>member.label)).toEqual(['Location "A"','Location B']);
    expect({used:card.figures.used,assigned:card.figures.assigned,unassigned:card.figures.unassigned}).toEqual({used:226,assigned:250,unassigned:570});
  });

  it('lists each target once, split by location, with Unassigned for a set total and the other targets apart',async()=>{
    const {report}=await family();
    const value=report(true),whole=value.whole!;
    expect(value.project.name).toBe('Sample "Towers" · Locations: Location "A", Location B');
    expect(value.fileName).toBe('DROMEX-Quantity-Targets-Sample-Towers-With-Prices-2026-10-23.pdf');
    expect(whole.groups).toHaveLength(1);
    expect(whole.groups[0]!.header).toMatchObject({contract:820,fromLoads:226,used:226,remaining:594,savingUsd:90,unpricedPart:true});
    expect(whole.groups[0]!.rows.map(row=>[row.location,row.rowType,row.contract,row.used])).toEqual([
      ['Sample "Towers" · Location "A"','Location target',150,141],
      ['Sample "Towers" · Location B','Location target',100,85],
      ['Unassigned','Unassigned',570,0],
    ]);
    expect(whole.groups[0]!.rows[1]).toMatchObject({subName:'Location B',otherName:'Other name'});
    expect(whole.unlinked.map(row=>[row.name,row.location])).toEqual([['Parking','Sample "Towers" · Location "A"']]);
    expect(whole.own.map(row=>[row.name,row.location])).toEqual([['Temporary "works"',MAIN_OWN_RECORDS_LABEL]]);
    expect(whole.unassigned).toEqual([{unit:'t',quantity:570}]);
  });

  it('appends Location and Row Type after the unchanged columns, with no whole-project row, so sums never double count',async()=>{
    const {report,mine}=await family();
    for(const prices of [false,true]){
      const sheet=(value:ReturnType<typeof report>)=>contractWorkbookSheets(value,{name:'DROMEX'}).find(entry=>entry.name==='Targets')!.rows;
      const rows=sheet(report(prices));
      const before=sheet(buildContractReport(mine.rows,mine.summary,{name:'P',customerName:'C',location:'L'},{includePrices:prices,generatedAt:AT}));
      expect(Object.keys(rows[0]!)).toEqual([...Object.keys(before[0]!),'Location','Row Type']);
      expect(rows.map(row=>row['Row Type'])).toEqual(['Location target','Location target','Unassigned','Unlinked location target',"Main project's own target"]);
      const inWhole=rows.filter(row=>row.Item==='Foundation "F"');
      expect(inWhole.reduce((sum,row)=>sum+Number(row.Used),0)).toBe(226);
      expect(inWhole.reduce((sum,row)=>sum+Number(row['Target Quantity']),0)).toBe(820);
      expect(inWhole[2]).toMatchObject({Location:'Unassigned','% Used':null,Status:'Not yet split'});
      expect(Object.keys(rows[0]!).includes('Saving USD')).toBe(prices);
    }
    expect(()=>buildContractWorkbook(report(true),{name:'DROMEX "Co"'})).not.toThrow();
  });

  it('PDF keeps every column, has the three sections in order, shows money only with prices and escapes quotes',async()=>{
    const {report}=await family();
    const html=buildContractReportHtml(report(true),header);
    for(const column of ['Item · materials','Unit','Target','From loads','Site entries','Adjust.','Used','Remaining','% used','Status','Leftover','Saving'])expect(html).toContain(`>${column}</th>`);
    const at=['Whole-project targets</span><b>','Location targets not linked to a whole-project target</span></div>',"Main project&#39;s own targets</span></div>"].map(text=>html.indexOf(text));
    expect(at.every(value=>value>0)).toBe(true);
    expect([...at].sort((x,y)=>x-y)).toEqual(at);
    expect(html).toContain('Foundation &quot;F&quot;');
    expect(html).not.toContain('Foundation "F"');
    expect(html).toContain('Location &quot;A&quot;');
    expect(html).toContain('>Unassigned</td>');
    expect(html).toContain('570 t');
    expect(html).toContain('priced only');
    // The running footer is a CSS string: quotes are removed so it cannot be broken out of.
    expect(html).toContain('content:"DROMEX Asphalt Co. · Quantity Targets and Savings · Sample Towers · Locations: Location A, Location B"');
    const without=buildContractReportHtml(report(false),header);
    expect(without).not.toContain('$');
    expect(without).not.toContain('>Leftover</th>');
  });

  it('exports when the main project has no target of its own, and leaves cancelled targets out',async()=>{
    const {view}=await family();
    const value=buildContractReport([],summarizeContractProject([]),{name:'M',customerName:'C',location:'L'},{includePrices:false,generatedAt:AT,whole:view});
    expect(value.empty).toBe(false);
    expect(value.whole!.own).toEqual([]);
    expect(buildContractReportHtml(value,header)).toContain('None.');
  });
});

/** One add-up total: A is over (130 of 100), "Block · North" is under (50 of 200), both at $10. */
function overAndUnder(names:[string,string]=['Base','Base']){
  const rows=[['a',100,130,'Location A',names[0]],['b',200,50,'Block · North',names[1]]].map(([id,quantity,used,subProjectName,name])=>({
    ...row(item({id:id as string,projectId:id as string,name:name as string,quantity:quantity as number,unitPriceUsd:10}),[load(id as string,used as number)]),
    projectId:id as string,subProjectName:subProjectName as string,wholeTargetId:'w'}));
  const whole:WholeTarget={id:'w',projectId:'main',name:'Base',unitId:'u_m3',unitSymbol:'m³',totalMode:'sum',setQuantity:null,status:'in_progress',completedOn:null,cancelledAt:null};
  const figures=computeWholeTarget(whole,rows.map(value=>({itemId:value.item.id,projectId:value.projectId,label:value.subProjectName,name:value.item.name,unitId:value.item.unitId,
    quantity:value.item.quantity,used:value.usage.used,unitPriceUsd:value.item.unitPriceUsd,status:value.item.status,completedOn:null,tracking:'automatic' as const})));
  const view={hasSubProjects:true,sum:[{whole,figures}],set:[],cancelled:[],notGrouped:[],subProjects:rows.map(value=>({projectId:value.projectId,name:value.subProjectName,rows:[value]}))};
  return{figures,report:buildContractReport([],summarizeContractProject([]),{name:'Main',customerName:'C',location:'L'},{includePrices:true,generatedAt:AT,whole:view})};
}

describe('the whole-project line',()=>{
  it('nets one location overrun in Saving as in Leftover, matching the money the screen shows',()=>{
    const {figures,report}=overAndUnder();
    const line=report.whole!.groups[0]!.header;
    expect(line).toMatchObject({leftover:120,savingUsd:1200,unpricedPart:false});
    expect(line.savingUsd).toBe(figures.money!.valueUsd-figures.money!.valueUsedUsd);
  });

  it('keeps a sub-project name containing " · " whole, and shows only a different target name under it',()=>{
    const same=buildContractReportHtml(overAndUnder().report,header);
    expect(same).toContain('Main · Block · North</span> <span class="mode');
    expect(same).not.toContain('<span class="muted"><span dir="auto">North</span></span>');
    const other=overAndUnder(['Base','Kerb · East']).report;
    expect(other.whole!.groups[0]!.rows[1]).toMatchObject({subName:'Block · North',otherName:'Kerb · East'});
    expect(buildContractReportHtml(other,header)).toContain('<span class="muted"><span dir="auto">Kerb · East</span></span>');
  });
});
