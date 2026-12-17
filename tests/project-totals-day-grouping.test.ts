import {describe,expect,it} from 'vitest';

import type {CompanyTotalsRecord} from '../src/data/repositories/CompanyTotalsRepository';
import type {RecordSnapshot} from '../src/domain/businessDocuments';
import {emptyInclusion,type CompanyTotalsData} from '../src/domain/companyTotals';
import {formatTotalQuantity} from '../src/domain/projectTotals';
import {customerBox,unitTotals} from '../src/domain/projectTotalsPdf';
import {dayBandLabel,groupRecordsByDay,recordDayKey} from '../src/domain/totalsDays';
import {buildTotalsHtml} from '../src/services/totalsTemplate';

/** Project Totals PDF: record sections grouped by day (Owner-approved mockup output/pdf-day-grouping-mockup.html). */
const noWbr=(html:string)=>html.replace(/<wbr>/g,'');
let serial=0;
const load=(type:'company_load'|'supplier_load',recordedAt:string,quantity:number,unit:'m3'|'t'='m3',over:Partial<RecordSnapshot>={}):CompanyTotalsRecord=>{
  serial+=1;
  const id=`r${serial}`;
  const snapshot:RecordSnapshot={recordType:type,recordId:id,reference:`SUP-${String(serial).padStart(5,'0')}`,loadNumber:type==='company_load'?`ASP-${String(serial).padStart(5,'0')}`:null,loadNumberSeriesName:null,
    itemKey:'id:base',itemName:'BaseCourse',unitKey:unit,unitSymbol:unit==='m3'?'m³':'t',quantity,projectId:'p1',projectName:'Highway Link',partyId:'s1',partyName:'Choukine supplier',recordedAt,enteredAt:null,
    unitPriceCents:null,priceBasis:'per_unit',subtotalCents:null,vatRateBasisPoints:null,vatCents:null,totalCents:null,supplierReference:null,...over};
  return {key:`k:${id}`,snapshot,seriesId:null,status:'Active',cancellationReason:null,correctionCount:0,links:[],inclusion:{...emptyInclusion()} as never,
    details:{destination:null,driverName:'Bou Hussien',truckPlate:'M358645',deliveredBy:'company',supplierName:'Choukine supplier',customerName:'Fakih Brothers'}};
};
const data:CompanyTotalsData={usageHiddenReason:null,deliveries:[],usage:[]};
const base={companyName:'DROMEX Asphalt Co.',logo:null,title:'Project Totals',scope:'project' as const,filters:['1 Oct 2026 to 31 Oct 2026'],generatedAt:'2026-10-31T16:30:00',data,includePrices:false};
const html=(loads:CompanyTotalsRecord[],extra:Record<string,unknown>={})=>noWbr(buildTotalsHtml({...base,...extra,project:{name:'Highway Link',location:'Zahle',status:'Active',customer:customerBox({name:'Fakih Brothers',isOwnCompany:false}),loads}}));
const section=(page:string,kind:'company'|'supplier')=>{
  const part=page.split(`data-kind="project-${kind}-loads"`)[1];
  return part?part.split('</section>')[0]!:'';
};
const bands=(table:string)=>[...table.matchAll(/<tr class="day-row"><td colspan="(\d+)">([^<]*)<\/td><td class="num">(.*?)<\/td>/g)].map(match=>({colspan:Number(match[1]),label:match[2]!,totals:match[3]!}));
const quantities=(records:CompanyTotalsRecord[])=>unitTotals(records).map(unit=>formatTotalQuantity(unit.quantity,unit.unitSymbol)).join('<br/>');

// Supplier loads over three days, given out of order; 21 Oct mixes m³ and t.
const s19a=load('supplier_load','2026-10-19T15:45:00',20),s19b=load('supplier_load','2026-10-19T15:50:00',20),s19c=load('supplier_load','2026-10-19T15:50:00',20);
const s20a=load('supplier_load','2026-10-20T08:42:00',20),s20b=load('supplier_load','2026-10-20T10:02:00',20);
const s21a=load('supplier_load','2026-10-21T10:37:00',20),s21t=load('supplier_load','2026-10-21T11:22:00',18.5,'t'),s21b=load('supplier_load','2026-10-21T13:34:00',20);
const supplierLoads=[s21b,s20a,s19c,s21t,s19a,s20b,s21a,s19b];
const companyLoads=[load('company_load','2026-10-22T09:00:00',12,'t'),load('company_load','2026-10-20T07:30:00',10,'t'),load('company_load','2026-10-22T11:15:00',8,'m3')];
const page=html([...supplierLoads,...companyLoads]);
const supplierTable=section(page,'supplier');
const companyTable=section(page,'company');

describe('day helpers',()=>{
  it('keys a record by its recorded day in the local time zone and labels it with the weekday',()=>{
    expect(recordDayKey('2026-10-19T23:59:00')).toBe('2026-10-19');
    expect(recordDayKey('2026-10-20T00:00:00')).toBe('2026-10-20');
    expect(dayBandLabel('2026-10-19')).toBe('Mon 19 Oct 2026');
    expect(dayBandLabel('2026-10-21')).toBe('Wed 21 Oct 2026');
    expect(dayBandLabel('not a day')).toBe('not a day');
  });
  it('groups days oldest first, keeps the given order inside a day, and shows no empty day',()=>{
    const groups=groupRecordsByDay([s19a,s19b,s21a,s21t,s20a]);
    expect(groups.map(group=>group.day)).toEqual(['2026-10-19','2026-10-20','2026-10-21']);
    expect(groups[2]!.records).toEqual([s21a,s21t]);
    expect(groupRecordsByDay([])).toEqual([]);
  });
});

describe('Project Totals PDF grouped by day',()=>{
  it('prints a band per day, in day order, before that day\'s rows',()=>{
    const found=bands(supplierTable);
    expect(found.map(band=>band.label)).toEqual(['Mon 19 Oct 2026 · 3 loads','Tue 20 Oct 2026 · 2 loads','Wed 21 Oct 2026 · 3 loads']);
    expect(found.every(band=>band.colspan===7)).toBe(true);
    // Rows keep their order (time, then number) and sit under their own day's band.
    const order=[s19a,s19b,s19c,s20a,s20b,s21a,s21t,s21b].map(record=>supplierTable.indexOf(`>${record.snapshot.reference}<`));
    expect(order.every(position=>position>0)).toBe(true);
    expect([...order].sort((a,b)=>a-b)).toEqual(order);
    expect(supplierTable.indexOf('Tue 20 Oct 2026')).toBeGreaterThan(order[2]!);
    expect(supplierTable.indexOf('Tue 20 Oct 2026')).toBeLessThan(order[3]!);
    // The date is in the band, so the first column shows only the time.
    expect(supplierTable).toContain('<th>Time</th>');
    expect(supplierTable).not.toContain('<th>Date, time</th>');
    expect(supplierTable).toContain('<tr><td>15:45</td>');
  });
  it('gives each day the count and per-unit total of its own rows, never adding units together',()=>{
    const found=bands(supplierTable);
    expect(found[0]!.totals).toBe(quantities([s19a,s19b,s19c]));
    expect(found[0]!.totals).toBe('60 m³');
    expect(found[1]!.totals).toBe('40 m³');
    expect(found[2]!.totals).toBe(quantities([s21a,s21t,s21b]));
    expect(found[2]!.totals).toBe('40 m³<br/>18.5 t');
    expect(supplierTable).not.toContain('58.5');
    const counts=found.map(band=>Number(/· (\d+) loads?$/.exec(band.label)![1]));
    expect(counts.reduce((sum,count)=>sum+count,0)).toBe(supplierLoads.length);
  });
  it('keeps the section total at the top and the bottom exactly as before',()=>{
    expect(supplierTable).toContain('<span class="pill">140 m³</span><span class="pill">18.5 t</span><span class="pill">8 loads</span>');
    expect(supplierTable).toContain(`<tr class="total-row"><td colspan="7">Total · 8 loads</td><td class="num">${quantities(supplierLoads)}</td></tr>`);
    expect(quantities(supplierLoads)).toBe('140 m³<br/>18.5 t');
    expect(supplierTable).not.toContain('158.5');
    // The contents list keeps its count.
    expect(page).toContain('<span class="contents-name">Supplier loads delivered</span><span class="contents-figures">8 loads</span>');
  });
  it('groups the company loads section the same way',()=>{
    const found=bands(companyTable);
    expect(found.map(band=>band.label)).toEqual(['Tue 20 Oct 2026 · 1 load','Thu 22 Oct 2026 · 2 loads']);
    expect(found.map(band=>band.totals)).toEqual(['10 t','8 m³<br/>12 t']);
    expect(companyTable).toContain('<tr class="total-row"><td colspan="7">Total · 3 loads</td><td class="num">8 m³<br/>22 t</td></tr>');
  });
  it('prints one band for a single-day list',()=>{
    const single=section(html([s19a,s19b,s19c]),'supplier');
    expect(bands(single)).toEqual([{colspan:7,label:'Mon 19 Oct 2026 · 3 loads',totals:'60 m³'}]);
    expect(single).toContain('<tr class="total-row"><td colspan="7">Total · 3 loads</td><td class="num">60 m³</td></tr>');
  });
  it('spans the band over the price columns on a priced export',()=>{
    const priced=section(html([s19a,s21t],{includePrices:true}),'supplier');
    expect(priced).toContain('<tr class="day-row"><td colspan="7">Mon 19 Oct 2026 · 1 load</td><td class="num">20 m³</td><td colspan="2"></td></tr>');
  });
  it('leaves an empty section out, as before',()=>{
    const onlyCompany=html(companyLoads);
    expect(onlyCompany).not.toContain('data-kind="project-supplier-loads"');
    expect(onlyCompany).not.toContain('Supplier loads delivered');
    expect(html([])).not.toContain('class="day-row"');
  });
  it('does not group the driver list, the Loads History or the Company Totals list',()=>{
    const drivers=html(companyLoads,{drivers:{keys:['bou hussien'],names:'Bou Hussien'}});
    expect(drivers).not.toContain('class="day-row"');
    expect(drivers).toContain('<th>Date, time</th>');
    const history=noWbr(buildTotalsHtml({...base,title:'Loads History',scope:'company',records:supplierLoads}));
    expect(history).not.toContain('class="day-row"');
    expect(history).toContain('<th>Date, time</th>');
    const companyTotals=noWbr(buildTotalsHtml({...base,title:'Company Totals',scope:'company',loads:supplierLoads}));
    expect(companyTotals).not.toContain('class="day-row"');
    expect(companyTotals).toContain('<th>Date, time</th>');
  });
});
