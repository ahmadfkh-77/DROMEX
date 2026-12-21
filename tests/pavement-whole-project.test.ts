import {describe,expect,it} from 'vitest';

import type {PavementCalculation} from '../src/domain/pavement';
import {buildPavementPdfHtml,buildPavementSheets} from '../src/domain/pavementReport';
import {MAIN_OWN_RECORDS_LABEL,type ProjectFamily} from '../src/domain/projectPlace';

/** Step D (D7). The Pavement PDF and workbook opened from a main project: sections per location, own records last, one combined total. */
const family:ProjectFamily={main:{id:'main',name:'Sample Towers'},locations:[{id:'a',name:'Location A'},{id:'b',name:'Location B'}],isWhole:true};
const record=(id:string,projectId:string,projectName:string,name:string,plannedT:number,extra:Partial<PavementCalculation>={}):PavementCalculation=>({
  id,projectId,projectName,name,lengthM:null,widthM:null,areaM2:1000,spreadRateKgM2:90,densityTM3:2.4,thicknessMm:37.5,looseThicknessFactor:null,looseThicknessMm:null,
  theoreticalKg:plannedT*1000,allowancePercent:0,allowanceKg:0,plannedKg:plannedT*1000,notes:'',areaSections:null,createdAt:'2026-12-01T09:00:00.000Z',updatedAt:'2026-12-01T09:00:00.000Z',...extra,
} as PavementCalculation);
// Deliberately out of order: own records first, B before A, and one record of an archived location that is not in the family.
const records=[
  record('r1','main','Sample Towers','Access road',22.1),
  record('r2','b','Sample Towers · Location B','Wearing course',60.25),
  record('r3','a','Sample Towers · Location A','Binder course',118.08),
  record('r4','a','Sample Towers · Location A','Wearing course',96.5),
  record('gone','z','Sample Towers · Location Z','Removed layer',999),
];

describe('the Pavement PDF of a main project',()=>{
  const html=buildPavementPdfHtml(records,'Sample Towers','20 Dec 2026',family);
  it('names the project and its locations, and adds a Location column',()=>{
    expect(html).toContain('<p class="meta">Sample Towers · Locations: Location A, Location B · 20 Dec 2026</p>');
    expect(html).toContain('<th>Location</th><th>Layer / section</th>');
  });
  it('has one section per location in project order, the main project\'s own records last, then the whole project',()=>{
    const order=['Total · Location A','Total · Location B',`Total · ${MAIN_OWN_RECORDS_LABEL}`,'Whole project'].map(text=>html.indexOf(text));
    expect(order.every(index=>index>0)).toBe(true);
    expect([...order].sort((x,y)=>x-y)).toEqual(order);
    expect(html).toContain('<td colspan="10">Total · Location A</td><td>214.580</td>');
    expect(html).toContain('<td colspan="10">Total · Location B</td><td>60.250</td>');
    expect(html).toContain(`<td colspan="10">Total · ${MAIN_OWN_RECORDS_LABEL}</td><td>22.100</td>`);
    expect(html).toContain('<td colspan="10">Whole project</td><td>296.930</td>');
  });
  it('counts each calculation once and leaves out a record that is not in the family',()=>{
    expect(html).not.toContain('Removed layer');
    expect(html).toContain('4 calculations · 4000.00 m² entered area');
    expect(html).toContain('296.930 t planned');
  });
});

describe('without a whole view the export is exactly what it was',()=>{
  const plain=records.slice(0,4);
  it('PDF',()=>{
    const before=buildPavementPdfHtml(plain,'Sample Towers · Location A','20 Dec 2026');
    expect(buildPavementPdfHtml(plain,'Sample Towers · Location A','20 Dec 2026',null)).toBe(before);
    expect(buildPavementPdfHtml(plain,'Sample Towers · Location A','20 Dec 2026',{...family,locations:[],isWhole:false})).toBe(before);
    expect(before).not.toContain('<th>Location</th>');
  });
  it('workbook',()=>{
    const before=buildPavementSheets(plain,'Sample Towers · Location A');
    expect(buildPavementSheets(plain,'Sample Towers · Location A',null)).toEqual(before);
    expect(Object.keys(before[1]!.rows[0]!)).not.toContain('Location');
  });
});

describe('the Pavement workbook of a main project',()=>{
  const sheets=buildPavementSheets(records,'Sample Towers',family);
  it('keeps the existing columns and puts Location at the end, rows in section order with own records last',()=>{
    const calculations=sheets.find(sheet=>sheet.name==='Pavement Calculations')!;
    const plain=Object.keys(buildPavementSheets(records,'Sample Towers')[1]!.rows[0]!);
    expect(Object.keys(calculations.rows[0]!)).toEqual([...plain,'Location']);
    expect(calculations.rows.map(row=>[row['Layer / section'],row['Location']])).toEqual([
      ['Binder course','Location A'],['Wearing course','Location A'],['Wearing course','Location B'],['Access road',MAIN_OWN_RECORDS_LABEL]]);
  });
  it('totals the whole project once in the summary',()=>{
    expect(sheets[0]!.rows[0]).toMatchObject({'Project':'Sample Towers · Locations: Location A, Location B','Calculations':4,'Planned total t':296.93});
  });
  it('adds the Location to every road-section row too',()=>{
    const withSections=[record('s1','a','Sample Towers · Location A','Wearing',10,{areaM2:146,areaSections:[{name:'S1',lengthM:10,widthStartM:4,widthEndM:4.4}]})];
    const result=buildPavementSheets(withSections,'Sample Towers',family);
    expect(result.find(sheet=>sheet.name==='Area Sections')!.rows[0]).toMatchObject({'Location':'Location A'});
    const html=buildPavementPdfHtml(withSections,'Sample Towers','20 Dec 2026',family);
    expect(html).toContain('<td colspan="11"><div class="sectionsTitle">Road sections of Wearing</div>');
  });
});
